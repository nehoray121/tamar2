const assert = require('node:assert/strict');
const { test, afterEach } = require('node:test');
const mongoose = require('mongoose');
const { connectToDatabase, disconnectFromDatabase } = require('../src/infrastructure/database/database.js');
const OrganizationSetting = require('../src/modules/settings/models/OrganizationSetting.js');
const { createP1Fixture, logger } = require('./helpers/p1Fixture.js');
const { TEST_MONGODB_URI: uri, TEST_DATABASE_NAME, assertTestIsolation,
    connectTestDatabase, dropAndDisconnectTestDatabase } = require('./helpers/testDatabase.js');
const Environment = require('../src/modules/organization/models/Environment.js');
const config = { mongodbUri: uri, mongodbDatabase: TEST_DATABASE_NAME };
let f;
async function fresh() {
    assertTestIsolation();
    await connectTestDatabase();
    await dropAndDisconnectTestDatabase();
}
afterEach(async () => { await f?.close(); f = null; await dropAndDisconnectTestDatabase(); });
const settingsCollection = async (environmentId) => mongoose.connection.getClient()
    .db((await Environment.findById(environmentId).lean()).databaseName).collection('settings');
const uniqueIndex = async (environmentId) => (await (await settingsCollection(environmentId)).listIndexes().toArray())
    .find((x) => x.name === 'uniq_organization_setting_scope_namespace');

test('F02 supported database bootstrap provisions the exact unique key before readiness and is repeatable', async () => {
    await fresh();
    await connectToDatabase(config, logger);
    assert.equal(mongoose.get('autoIndex'), false);
    f = await createP1Fixture();
    const environmentId = f.environment._id;
    const index = await uniqueIndex(environmentId);
    assert.ok(index);
    assert.deepEqual(index.key, { scopeType: 1, scopeId: 1, namespace: 1 });
    assert.equal(index.unique, true);
    await f.close(); f = null;
    await disconnectFromDatabase();
    await connectToDatabase(config, logger);
    assert.deepEqual((await uniqueIndex(environmentId)).key, index.key);
});

test('F02 concurrent initial HTTP writers get 200/409 and exactly one logical settings document', async () => {
    await fresh();
    await connectToDatabase(config, logger);
    f = await createP1Fixture();
    const url = `/api/settings/rooms/${f.rooms[1]._id}`;
    const initial = await f.api(f.admin, url);
    assert.equal(initial.body.data.version, 0);
    const body = { value: initial.body.data.value };
    const writes = await Promise.all([f.api(f.admin, url, 'PUT', body, 0), f.api(f.admin, url, 'PUT', body, 0)]);
    assert.deepEqual(writes.map((r) => r.status).sort(), [200, 409]);
    assert.equal(writes.find((r) => r.status === 409).body.error.code, 'SETTINGS_VERSION_CONFLICT');
    assert.equal(await OrganizationSetting.countDocuments({ scopeType: 'ROOM', scopeId: f.rooms[1]._id, namespace: 'room-settings' }), 1);
    assert.equal((await f.api(f.admin, url, 'PUT', body, 0)).status, 409);
    assert.equal((await f.api(f.admin, url, 'PUT', body, 1)).status, 200);
    assert.equal((await f.api(f.admin, url, 'PUT', body, 1)).status, 409);
    assert.equal((await f.api(f.admin, url)).body.data.version, 2);
});

test('F02 existing duplicate environment settings fail bootstrap without deleting or merging data', async () => {
    await fresh();
    await connectToDatabase(config, logger);
    f = await createP1Fixture();
    const environmentId = f.environment._id;
    await f.close(); f = null;
    const scopeId = new mongoose.Types.ObjectId();
    await (await settingsCollection(environmentId)).dropIndex('uniq_organization_setting_scope_namespace');
    await (await settingsCollection(environmentId)).insertMany([{ scopeType: 'ROOM', scopeId, namespace: 'room-settings', marker: 'one' }, { scopeType: 'ROOM', scopeId, namespace: 'room-settings', marker: 'two' }]);
    await mongoose.disconnect();
    await assert.rejects(connectToDatabase(config, logger), (error) => error.code === 'REQUIRED_INDEX_PROVISION_FAILED' && error.mongoCode === 11000 && /controlled migration/.test(error.message));
    assert.equal(await (await settingsCollection(environmentId)).countDocuments({ scopeId }), 2);
});
