'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
const mongoose = require('mongoose');
const Environment = require('../src/modules/organization/models/Environment.js');
const { requireEnvironmentOu, optionalEnvironmentOu, isEnvironmentOuDuplicate, environmentOuConflict, ENVIRONMENT_OU_INDEX } = require('../src/modules/organization/domain/environmentOu.js');
const { parseCreateEnvironmentInput } = require('../src/api/controllers/OrganizationHierarchyController.js');
const factory = require('../src/infrastructure/database/modelFactory.js');
const topology = require('../src/infrastructure/database/topology.js');
const OrganizationHierarchyMutationService = require('../src/modules/organization/services/OrganizationHierarchyMutationService.js');
const base = () => ({ systemId: new mongoose.Types.ObjectId(), key: 'ou-unit', name: 'OU unit environment', databaseName: 'unused-unit-database', provisioningState: 'READY', isActive: true });
const invalid = [undefined, null, '', 0, 123, true, {}, [], ' ', ' 123', '123 ', '1 23', '123\n', '123\r', '123\r\n', '123\t', '12.3', '+123', '-123', '12345678901', '１２３', '١٢٣', 'a123'];

test('OU accepts exact ASCII strings of 1–10 digits and preserves leading zeros without normalization', () => {
    for (const ou of ['0', '1', '0001', '0000000000', '1234567890']) assert.equal(requireEnvironmentOu(ou), ou);
    for (const ou of invalid) assert.throws(() => requireEnvironmentOu(ou), error => error.statusCode === 400 && error.code === 'ENVIRONMENT_OU_INVALID' && Boolean(error.fieldErrors.ou));
    assert.equal(optionalEnvironmentOu(undefined), undefined);
    assert.throws(() => optionalEnvironmentOu(null), { code: 'ENVIRONMENT_OU_INVALID' });
});

test('public create validates OU before any hierarchy provisioning and keeps optional email configuration', () => {
    for (const ou of invalid) assert.throws(() => parseCreateEnvironmentInput({ name: 'New environment', ou }), { code: 'ENVIRONMENT_OU_INVALID' });
    assert.deepEqual(parseCreateEnvironmentInput({ name: 'New environment', ou: '00123' }), { name: 'New environment', description: undefined, ou: '00123' });
    assert.throws(() => parseCreateEnvironmentInput({ name: 'New environment', ou: '00123', ouVersion: 99 }), { code: 'VALIDATION_ERROR' });
});

test('Environment schema permits legacy missing OU but rejects invalid raw values instead of Mongoose string casting', () => {
    const legacy = new Environment(base());
    assert.equal(legacy.ou, undefined); assert.equal(legacy.validateSync(), undefined);
    const valid = new Environment({ ...base(), ou: '000007' });
    assert.equal(valid.ou, '000007'); assert.equal(valid.toObject().ou, '000007'); assert.equal(valid.validateSync(), undefined);
    for (const ou of invalid.filter(value => value !== undefined)) {
        const record = new Environment({ ...base(), ou });
        assert.ok(record.validateSync()?.errors.ou, `Unexpected coercion of ${JSON.stringify(ou)}`);
    }
});

test('direct Environment provisioning rejects invalid OU before touching a database or creating a reservation', async () => {
    for (const ou of [123, null, '12\n', '１２', '12345678901']) await assert.rejects(factory.provisionEnvironment({ ...base(), ou }), { code: 'ENVIRONMENT_OU_INVALID' });
});

test('OU unique index is global, ENVIRONMENT-only and partial so legacy missing values can coexist', () => {
    const index = topology.getIndexContracts('management').organizationRegistry.find(row => row.name === ENVIRONMENT_OU_INDEX);
    assert.deepEqual(index.key, { ou: 1 }); assert.equal(index.unique, true);
    assert.deepEqual(index.partialFilterExpression, { ou: { $type: 'string' }, recordKind: 'ENVIRONMENT' });
    const validator = topology.validatorFor('management', 'organizationRegistry').$jsonSchema;
    assert.deepEqual(validator.required, ['recordKind']);
    const environment = validator.oneOf.find(branch => branch.properties.recordKind.enum[0] === 'ENVIRONMENT');
    assert.equal(environment.required, undefined);
    assert.equal(environment.properties.ou.bsonType, 'string'); assert.equal(environment.properties.ou.pattern, '^[0-9]{1,10}$');
    assert.equal(environment.properties.ou.not.pattern, '[^0-9]', 'reject final newline even where $ permits it');
});

test('duplicate OU errors are distinct from key/database uniqueness and never echo foreign environment details', () => {
    for (const duplicate of [{ code: 11000, keyPattern: { ou: 1 } }, { code: 11000, message: `duplicate key index: ${ENVIRONMENT_OU_INDEX}` }]) {
        assert.equal(isEnvironmentOuDuplicate(duplicate), true);
        const mapped = environmentOuConflict(duplicate);
        assert.equal(mapped.statusCode, 409); assert.equal(mapped.code, 'ENVIRONMENT_OU_CONFLICT'); assert.ok(mapped.fieldErrors.ou);
    }
    assert.equal(isEnvironmentOuDuplicate({ code: 11000, keyPattern: { systemId: 1, key: 1 } }), false);
    assert.equal(isEnvironmentOuDuplicate({ code: 11000, keyPattern: { databaseName: 1 } }), false);
});

test('public environment create requires a new reservation while trusted provisioning stays explicitly resumable', async t => {
    const calls = [];
    const service = new OrganizationHierarchyMutationService({
        authorizationService: { assertCanCreateEnvironment: async () => ({ system: { _id: new mongoose.Types.ObjectId() } }) },
        managementService: { createEnvironment: async (payload, options) => { calls.push({ payload, options }); return { ...payload, _id: new mongoose.Types.ObjectId() }; } }
    });
    await service.createEnvironment(new mongoose.Types.ObjectId(), new mongoose.Types.ObjectId(), { name: 'Parallel public OU', ou: '00022' });
    assert.deepEqual(calls[0].options, { requireNew: true });
    const payload = { ...base(), ou: '00022' };
    t.mock.method(Environment, 'findOne', () => ({ lean: async () => ({ ...payload, _id: new mongoose.Types.ObjectId(), provisioningState: 'PREPARING' }) }));
    await assert.rejects(factory.provisionEnvironment(payload, { requireNew: true }), { code: 'ENVIRONMENT_OU_CONFLICT', statusCode: 409 });
    // For trusted recovery, prove it reaches the original reservation-integrity
    // checks instead of accidentally taking the public duplicate branch.
    await assert.rejects(factory.provisionEnvironment(payload), { code: 'ENVIRONMENT_ROUTING_CONFLICT' });
});
