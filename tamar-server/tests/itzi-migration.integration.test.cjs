'use strict';
const assert = require('node:assert/strict');
const { before, after, beforeEach, test } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const mongoose = require('mongoose');
const { connectTestDatabase, clearTestCollections, dropAndDisconnectTestDatabase, assertTestIsolation } = require('./helpers/testDatabase.js');
const createServices = require('../src/infrastructure/bootstrap/createServiceContainer.js');
const factory = require('../src/infrastructure/database/modelFactory.js');
const { addedCollections, runItziMigration } = require('../src/modules/itzi/migration.js');
const { Client } = require('../src/modules/itzi/models.js');
let services;
before(async () => { await connectTestDatabase(); services = createServices(); });
beforeEach(clearTestCollections);
after(dropAndDisconnectTestDatabase);
async function fixture() {
    const system = await services.organization.managementService.createSystem({ key: 'MIGRATE', name: 'בדיקת מיגרציה' });
    const environment = await services.organization.managementService.createEnvironment({ systemId: system._id, key: 'env', name: 'סביבה קיימת' });
    const sub = await services.organization.managementService.createSubEnvironment({ systemId: system._id, environmentId: environment._id, key: 'sub', name: 'תת סביבה' });
    const room = await services.organization.managementService.createRoom({ systemId: system._id, environmentId: environment._id, subEnvironmentId: sub._id, key: 'room', name: 'חדר קיים' });
    const user = await services.userRepository.create({ personalNumber: '000012345', displayName: 'בדיקת מיגרציה בלבד', isActive: true });
    const ticket = await require('../src/modules/tickets/models/Ticket.js').create({ systemId: system._id, environmentId: environment._id,
        subEnvironmentId: sub._id, originalRoomId: room._id, currentRoomId: room._id, visibleRoomIds: [room._id],
        createdBy: user._id, subject: 'פנייה קיימת לפני מיגרציה', description: 'תוכן קיים שאסור לשנות', priority: 'MEDIUM',
        fieldValues: { customerId: '000012345', customerName: 'לקוח סינתטי', phone: '0123' }, sequenceNumber: 1, ticketNumber: 'MIGRATE-00000001' });
    const management = factory.connectionFor('management').db;
    const db = mongoose.connection.useDb(environment.databaseName, { useCache: true }).db;
    return { system, environment, user, ticket, management, db };
}
async function collectionState(db) {
    return (await db.listCollections().toArray()).map(row => ({ name: row.name, options: row.options })).sort((a, b) => a.name.localeCompare(b.name));
}

test('A04 migration: old topology dry-run writes nothing; additive apply installs schemas/indexes and repeats without data loss', async () => {
    assertTestIsolation();
    const data = await fixture();
    const originalTicket = await data.db.collection('tickets').findOne({ _id: data.ticket._id });
    // Only newly provisioned, verified-empty IT-Zi collections in this owned replica are removed to reconstruct the previous physical topology.
    for (const [scope, db] of [['management', data.management], ['environment', data.db]]) {
        for (const collection of addedCollections[scope]) {
            assert.equal(await db.collection(collection).countDocuments(), 0);
            await db.collection(collection).drop();
        }
    }
    const before = { management: await collectionState(data.management), environment: await collectionState(data.db) };
    const plan = await runItziMigration();
    assert.equal(plan.dryRun, true); assert.equal(plan.applied, false); assert.equal(plan.safeToApply, true);
    assert.equal(plan.plan.filter(row => row.actions.includes('CREATE_COLLECTION')).length, 6);
    assert.deepEqual(await collectionState(data.management), before.management);
    assert.deepEqual(await collectionState(data.db), before.environment);
    const applied = await runItziMigration({ dryRun: false });
    assert.equal(applied.applied, true);
    for (const [scope, db] of [['management', data.management], ['environment', data.db]]) {
        const collections = await db.listCollections().toArray();
        for (const collection of addedCollections[scope]) assert.ok(collections.find(row => row.name === collection).options.validator);
    }
    const [client] = await Client.create([{ name: 'חיבור נשמר אחרי מיגרציה', credentialHash: 'b'.repeat(64), scopes: ['intake:write'],
        environmentIds: [data.environment._id], changedBy: data.user._id }]);
    const again = await runItziMigration({ dryRun: false });
    assert.equal(again.applied, true); assert.ok(again.plan.every(row => row.actions.length === 0));
    assert.equal(await Client.countDocuments({ _id: client._id }), 1);
    assert.deepEqual(await data.db.collection('tickets').findOne({ _id: data.ticket._id }), originalTicket);
    const indexes = await data.management.collection('intakeDirectory').indexes();
    assert.ok(indexes.find(index => index.name === 'uniq_itzi_external_request' && index.unique));
    await assert.rejects(data.db.collection('intakeRequests').insertOne({ status: 'APPROVED' }), error => error.code === 121);
    if (process.env.TAMAR_ITZI_TEST_OUTPUT) fs.writeFileSync(path.join(process.env.TAMAR_ITZI_TEST_OUTPUT, 'migration-evidence.json'), JSON.stringify({
        dryRun: plan, applied, repeated: again, existingTicketUnchanged: true, newClientPreserved: true,
        invalidPhysicalRecordRejected: true, normalDatabaseTouched: false
    }, null, 2));
});

test('connection completion migration upgrades scope/person validators without granting scopes, binding history, or rewriting existing records', async () => {
    const data = await fixture();
    const [client] = await Client.create([{ name: 'Existing least-privilege client', credentialHash: 'c'.repeat(64), scopes: ['intake:write'], environmentIds: [data.environment._id], changedBy: data.user._id }]);
    const beforeClient = await data.management.collection('integrationClients').findOne({ _id: client._id });
    const beforeTicket = await data.db.collection('tickets').findOne({ _id: data.ticket._id });
    const legacy = structuredClone(require('../src/modules/itzi/storageContract.js').validators.integrationClients);
    legacy.$jsonSchema.properties.scopes.items.enum = legacy.$jsonSchema.properties.scopes.items.enum.filter(scope => !['intake:on-behalf', 'professional:inquiries', 'professional:inquiries:close'].includes(scope));
    await data.management.command({ collMod: 'integrationClients', validator: legacy, validationLevel: 'strict', validationAction: 'error' });
    const topologyBefore = await collectionState(data.management);
    const dry = await runItziMigration(); assert.equal(dry.safeToApply, true); assert.equal(dry.applied, false);
    assert.ok(dry.plan.some(row => row.collection === 'integrationClients' && row.actions.includes('INSTALL_VALIDATOR')));
    assert.deepEqual(await collectionState(data.management), topologyBefore);
    const applied = await runItziMigration({ dryRun: false }); assert.equal(applied.applied, true);
    assert.deepEqual(await data.management.collection('integrationClients').findOne({ _id: client._id }), beforeClient);
    assert.deepEqual(await data.db.collection('tickets').findOne({ _id: data.ticket._id }), beforeTicket);
    assert.equal(await data.db.collection('integrationTicketLinks').countDocuments(), 0);
    const repeated = await runItziMigration({ dryRun: false }); assert.ok(repeated.plan.every(row => row.actions.length === 0));
    if (process.env.TAMAR_ITZI_TEST_OUTPUT) fs.writeFileSync(path.join(process.env.TAMAR_ITZI_TEST_OUTPUT, 'connection-migration-evidence.json'), JSON.stringify({ dry, applied, repeated, existingClientScopesUnchanged: true, existingTicketsUnchanged: true, historicalBindingsCreated: 0 }, null, 2));
});

test('A04 migration: incompatible pre-existing index fails preflight without partially applying other targets', async () => {
    const data = await fixture();
    await data.management.collection('intakeDirectory').dropIndex('uniq_itzi_external_request');
    await data.management.collection('intakeDirectory').createIndex({ externalRequestId: 1 }, { name: 'uniq_itzi_external_request', unique: false });
    await data.db.collection('intakeCategories').drop();
    const result = await runItziMigration({ dryRun: false });
    assert.equal(result.safeToApply, false); assert.equal(result.applied, false);
    assert.ok(result.conflicts.some(conflict => conflict.code === 'INDEX_NAME_CONFLICT'));
    assert.equal((await data.db.listCollections({ name: 'intakeCategories' }).toArray()).length, 0);
});
