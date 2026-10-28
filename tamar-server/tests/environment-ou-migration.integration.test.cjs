'use strict';
const assert = require('node:assert/strict');
const { test, before, beforeEach, after } = require('node:test');
const { connectTestDatabase, clearTestCollections, dropAndDisconnectTestDatabase } = require('./helpers/testDatabase.js');
const createServiceContainer = require('../src/infrastructure/bootstrap/createServiceContainer.js');
const factory = require('../src/infrastructure/database/modelFactory.js');
const topology = require('../src/infrastructure/database/topology.js');
const { runEnvironmentOuMigration } = require('../src/modules/organization/services/environmentOuMigration.js');
const { ENVIRONMENT_OU_INDEX } = require('../src/modules/organization/domain/environmentOu.js');
const Environment = require('../src/modules/organization/models/Environment.js');
const SubEnvironment = require('../src/modules/organization/models/SubEnvironment.js');
const mongoose = require('mongoose');
let services;
const legacyValidator = { $jsonSchema: { bsonType: 'object', required: ['recordKind'], properties: { recordKind: { enum: ['SYSTEM', 'ENVIRONMENT'] } } } };
before(async () => { await connectTestDatabase(); services = createServiceContainer(); });
beforeEach(clearTestCollections);
after(dropAndDisconnectTestDatabase);
async function legacyFixture() {
    const system = await services.organization.managementService.createSystem({ key: 'ou-migration', name: 'OU migration synthetic system' });
    const environments = [];
    for (const suffix of ['one', 'two']) environments.push(await services.organization.managementService.createEnvironment({ systemId: system._id, key: `legacy-${suffix}`, name: `Legacy OU migration ${suffix}` }));
    const db = factory.connectionFor('management').db, registry = db.collection('organizationRegistry');
    await db.command({ collMod: 'organizationRegistry', validator: legacyValidator, validationLevel: 'strict', validationAction: 'error' });
    await registry.dropIndex(ENVIRONMENT_OU_INDEX);
    return { system, environments, db, registry };
}

test('OU migration dry-run is read-only; additive apply/repeat preserves every legacy registry record without assigning values', async () => {
    const { db, registry } = await legacyFixture();
    const before = await registry.find({}).sort({ _id: 1 }).toArray();
    const dry = await runEnvironmentOuMigration();
    assert.equal(dry.dryRun, true); assert.equal(dry.applied, false); assert.equal(dry.safeToApply, true);
    assert.equal(dry.environmentCount, 2); assert.equal(dry.missingOuCount, 2); assert.equal(dry.assignedOuCount, 0);
    assert.deepEqual(dry.actions, ['CREATE_GLOBAL_PARTIAL_UNIQUE_OU_INDEX', 'INSTALL_OPTIONAL_OU_VALIDATOR']);
    assert.equal((await registry.listIndexes().toArray()).some(index => index.name === ENVIRONMENT_OU_INDEX), false);
    assert.deepEqual((await db.listCollections({ name: 'organizationRegistry' }).toArray())[0].options.validator, legacyValidator);
    assert.deepEqual(await registry.find({}).sort({ _id: 1 }).toArray(), before);
    const applied = await runEnvironmentOuMigration({ dryRun: false });
    assert.equal(applied.applied, true); assert.equal(applied.safeToApply, true);
    assert.deepEqual(await registry.find({}).sort({ _id: 1 }).toArray(), before);
    const index = (await registry.listIndexes().toArray()).find(item => item.name === ENVIRONMENT_OU_INDEX);
    assert.equal(index.unique, true); assert.deepEqual(index.key, { ou: 1 });
    assert.deepEqual(index.partialFilterExpression, { ou: { $type: 'string' }, recordKind: 'ENVIRONMENT' });
    assert.deepEqual((await db.listCollections({ name: 'organizationRegistry' }).toArray())[0].options.validator, topology.validatorFor('management', 'organizationRegistry'));
    const repeated = await runEnvironmentOuMigration({ dryRun: false });
    assert.equal(repeated.applied, false); assert.deepEqual(repeated.actions, []); assert.equal(repeated.missingOuCount, 2);
    assert.deepEqual(await registry.find({}).sort({ _id: 1 }).toArray(), before);
});

test('OU migration preflights duplicate and invalid legacy identifiers before any index or validator change', async () => {
    const { environments, db, registry } = await legacyFixture();
    await registry.updateMany({ recordKind: 'ENVIRONMENT' }, { $set: { ou: '00123' } });
    const before = await registry.find({}).sort({ _id: 1 }).toArray();
    const blocked = await runEnvironmentOuMigration({ dryRun: false });
    assert.equal(blocked.safeToApply, false); assert.equal(blocked.applied, false);
    assert.ok(blocked.conflicts.some(conflict => conflict.code === 'DUPLICATE_ENVIRONMENT_OU'));
    assert.deepEqual(await registry.find({}).sort({ _id: 1 }).toArray(), before);
    assert.equal((await registry.listIndexes().toArray()).some(index => index.name === ENVIRONMENT_OU_INDEX), false);
    assert.deepEqual((await db.listCollections({ name: 'organizationRegistry' }).toArray())[0].options.validator, legacyValidator);
    await registry.updateOne({ _id: environments[0]._id }, { $set: { ou: '123\n' } });
    const invalidBefore = await registry.find({}).sort({ _id: 1 }).toArray();
    const invalid = await runEnvironmentOuMigration({ dryRun: false });
    assert.equal(invalid.safeToApply, false); assert.equal(invalid.applied, false);
    assert.ok(invalid.conflicts.some(conflict => conflict.code === 'INVALID_ENVIRONMENT_OU'));
    assert.deepEqual(await registry.find({}).sort({ _id: 1 }).toArray(), invalidBefore);
    assert.deepEqual((await db.listCollections({ name: 'organizationRegistry' }).toArray())[0].options.validator, legacyValidator);
});

test('public OU duplicate rejection does not prevent trusted recovery of an interrupted provisioning reservation', async () => {
    const management = services.organization.managementService;
    const system = await management.createSystem({ key: 'ou-recovery', name: 'OU recovery synthetic system' });
    const payload = { _id: new mongoose.Types.ObjectId(), systemId: system._id, key: 'recovery', name: 'OU recovery environment', ou: '000900' };
    const ready = await factory.provisionEnvironment(payload);
    const child = await management.createSubEnvironment({ systemId: system._id, environmentId: ready._id, key: 'retained-child', name: 'Retained child' });
    // Owned fixture injection: model an interruption after DDL but before the
    // completion marker, without clearing any already-provisioned child data.
    await Environment.updateOne({ _id: ready._id }, { $set: { provisioningState: 'FAILED', isActive: false, provisioningError: 'OWNED_TEST_INTERRUPTION' } });
    await factory.connectionFor('management').collection('runtime').updateOne({ _id: `provision:${ready._id}` }, { $set: { state: 'FAILED' } });
    const failed = await Environment.findById(ready._id).lean();
    await assert.rejects(factory.provisionEnvironment(payload, { requireNew: true }), { code: 'ENVIRONMENT_OU_CONFLICT', statusCode: 409 });
    assert.deepEqual(await Environment.findById(ready._id).lean(), failed);
    const recovered = await factory.provisionEnvironment(payload);
    assert.equal(String(recovered._id), String(ready._id)); assert.equal(recovered.ou, '000900'); assert.equal(recovered.databaseName, ready.databaseName);
    assert.equal(recovered.provisioningState, 'READY'); assert.equal(recovered.isActive, true);
    assert.equal(await Environment.countDocuments({ systemId: system._id }), 1);
    assert.equal(String((await SubEnvironment.findById(child._id).lean()).environmentId), String(ready._id));
    assert.equal((await factory.connectionFor('management').collection('runtime').findOne({ _id: `provision:${ready._id}` })).state, 'READY');
});
