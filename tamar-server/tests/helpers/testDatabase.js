const fs = require('node:fs');
const mongoose = require('mongoose');
const { readReplicaStatus } = require('../../src/infrastructure/database/readReplicaStatus.js');
const { DATABASES, COLLECTIONS, isEnvironmentDatabaseName, loadModelCatalog } = require('../../src/infrastructure/database/topology.js');
const factory = require('../../src/infrastructure/database/modelFactory.js');
loadModelCatalog();
const TEST_DATABASE_NAME = DATABASES.management;
const TEST_MONGODB_URI = process.env.TEST_MONGODB_URI;
const TEST_MODELS = [...factory.definitions.values()].map(row => row.exported);
let connectionPromise;

function assertTestIsolation() {
    if (process.env.NODE_ENV !== 'test' || !TEST_MONGODB_URI || !process.env.TAMAR_TEST_OWNERSHIP) {
        throw new Error('Tests require NODE_ENV=test, explicit TEST_MONGODB_URI and owned fresh-replica manifest TAMAR_TEST_OWNERSHIP');
    }
    const owner = JSON.parse(fs.readFileSync(process.env.TAMAR_TEST_OWNERSHIP, 'utf8'));
    const uri = new URL(TEST_MONGODB_URI);
    if (owner.uri !== TEST_MONGODB_URI || uri.hostname !== '127.0.0.1' || Number(uri.port) !== owner.port ||
        uri.searchParams.get('replicaSet') !== owner.replicaSet || !owner.replicaSet.startsWith('migration_') ||
        !owner.emptyApplicationDatabases || !owner.dbPath || !owner.mongoPid || !owner.ownerPid) {
        throw new Error('Refusing tests without matching ownership of a freshly created isolated replica');
    }
    return owner;
}
async function verifyConnection() {
    const owner = assertTestIsolation();
    if (mongoose.connection.name !== TEST_DATABASE_NAME) throw new Error('Unexpected test database');
    const hello = await readReplicaStatus(mongoose.connection.db.admin());
    if (hello.setName !== owner.replicaSet || !hello.isWritablePrimary) throw new Error('Owned test replica identity mismatch');
}
async function connectTestDatabase() {
    assertTestIsolation();
    connectionPromise ??= mongoose.connect(TEST_MONGODB_URI, {
        dbName: TEST_DATABASE_NAME, autoIndex: false, autoCreate: false, serverSelectionTimeoutMS: 8000
    });
    try { await connectionPromise; } catch (error) { connectionPromise = undefined; throw error; }
    await verifyConnection();
    await factory.prepareTopology();
    await require('../../src/infrastructure/database/requiredIndexes.js').ensureRequiredIndexes();
}
async function clearTestCollections() {
    await verifyConnection();
    const management = factory.connectionFor('management');
    const environments = await management.collection('organizationRegistry').find({ recordKind: 'ENVIRONMENT' }).toArray();
    for (const environment of environments) {
        const database = environment.databaseName;
        if (!isEnvironmentDatabaseName(database, environment._id)) throw new Error('Refusing cleanup of invalid Environment route');
        await mongoose.connection.useDb(database, { useCache: true }).dropDatabase();
    }
    for (const scope of ['users', 'management']) {
        for (const name of COLLECTIONS[scope]) await factory.connectionFor(scope).collection(name).deleteMany({});
    }
    await require('../../src/modules/users/models/UserLifecycleLock.js').updateOne({ _id: 'accounts' }, { $setOnInsert: { revision: 0 } }, { upsert: true });
    // Clear the fixture calculation cache; per-actor/service contexts remain separate.
    factory.getDatabaseContext()?.cache.clear();
}
async function dropAndDisconnectTestDatabase() {
    assertTestIsolation();
    if (mongoose.connection.readyState !== 0) {
        await clearTestCollections();
        for (const scope of ['users', 'management']) await factory.connectionFor(scope).dropDatabase();
        await mongoose.disconnect();
        connectionPromise = undefined;
    }
}
// Registration happens in this explicit fixture context, before node:test creates
// its async resources. Production requests never receive this server-task context.
assertTestIsolation();
factory.enterTestDatabaseContext();
module.exports = { TEST_DATABASE_NAME, TEST_MONGODB_URI, TEST_MODELS, assertTestIsolation,
    connectTestDatabase, clearTestCollections, dropAndDisconnectTestDatabase };
