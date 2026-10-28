'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { inspectMongoExecutable, mongoEnvironment, verifyOwnedMongo, requireEmptyApplicationDatabases, waitForPrimary } = require('./mongo-ownership.cjs');
function fixture(t) {
    const dbPath = fs.mkdtempSync(path.join(os.tmpdir(), 'tamar-mongo-guard-unit-'));
    t.after(() => fs.rmdirSync(dbPath));
    const child = { pid: 424242, exitCode: null, signalCode: null, killed: false };
    const expected = { dbPath, port: 38523, replicaSet: 'unit_only' };
    const state = { primary: true, pid: child.pid, dbPath, port: expected.port, setName: expected.replicaSet,
        bindIp: '127.0.0.1', hosts: ['127.0.0.1:38523'], databases: [], helloCalls: 0 };
    const client = { db() { return {
        async command(value) {
            if (value.getCmdLineOpts) return { parsed: { storage: { dbPath: state.dbPath }, net: { port: state.port, bindIp: state.bindIp }, replication: Object.hasOwn(state, 'replication') ? state.replication : { replSetName: state.setName } } };
            if (value.serverStatus) return { pid: state.pid };
            if (value.hello) { state.helloCalls++; return { isWritablePrimary: state.primary, setName: state.setName, me: '127.0.0.1:38523', hosts: state.hosts }; }
            throw Error('Unexpected command: ' + JSON.stringify(value));
        }, admin() { return { listDatabases: async () => ({ databases: state.databases }) }; }
    }; } };
    return { child, expected, state, client };
}
test('no primary after bounded attempts never becomes READY', async t => {
    const { client, child, expected, state } = fixture(t); state.primary = false;
    await assert.rejects(waitForPrimary(client, child, expected, { attempts: 3, sleep: async () => {} }), { code: 'OWNED_MONGO_PRIMARY_TIMEOUT' });
    assert.equal(state.helloCalls, 3);
});
test('only the live owned primary with exact storage, port, set and PID is accepted', async t => {
    const { client, child, expected } = fixture(t);
    assert.deepEqual(await waitForPrimary(client, child, expected), { mongoPid: child.pid, ...expected, primary: true });
});
for (const [field, value] of [['pid', 555555], ['port', 27017], ['setName', 'other'], ['bindIp', '0.0.0.0']]) {
    test(`rejects an existing server with mismatched ${field}`, async t => {
        const { client, child, expected, state } = fixture(t); state[field] = value;
        await assert.rejects(verifyOwnedMongo(client, child, expected), { code: 'OWNED_MONGO_LIVE_IDENTITY_MISMATCH' });
    });
}
test('rejects wrong storage even on the expected port', async t => {
    const { client, child, expected, state } = fixture(t); state.dbPath = os.tmpdir();
    await assert.rejects(verifyOwnedMongo(client, child, expected), { code: 'OWNED_MONGO_LIVE_IDENTITY_MISMATCH' });
});
test('rejects additional replica members', async t => {
    const { client, child, expected, state } = fixture(t); state.hosts.push('other:27017');
    await assert.rejects(waitForPrimary(client, child, expected), { code: 'OWNED_MONGO_PRIMARY_MISMATCH' });
});
test('rejects already exited child before contacting a database', async t => {
    const { client, child, expected, state } = fixture(t); child.exitCode = 1;
    await assert.rejects(waitForPrimary(client, child, expected), { code: 'OWNED_MONGO_CHILD_NOT_ALIVE' });
    assert.equal(state.helloCalls, 0);
});
test('startup cancellation does not reach READY', async t => {
    const { client, child, expected, state } = fixture(t);
    await assert.rejects(waitForPrimary(client, child, expected, { stopped: () => true }), { code: 'OWNED_MONGO_START_CANCELLED' });
    assert.equal(state.helloCalls, 0);
});
test('fresh runtime rejects application databases before writes', async t => {
    const { client, state } = fixture(t); state.databases = [{ name: 'admin' }, { name: 'tamar_management' }];
    await assert.rejects(requireEmptyApplicationDatabases(client), { code: 'OWNED_MONGO_NOT_EMPTY' });
    state.databases = [{ name: 'admin' }, { name: 'local' }, { name: 'config' }];
    await requireEmptyApplicationDatabases(client);
});
test('mongo child environment excludes real credentials, node preloads and dynamic library overrides', () => {
    assert.deepEqual(mongoEnvironment({ PATH: '/approved/bin', HOME: '/owned/home', MONGODB_URI: 'do-not-copy', SMTP_PASSWORD: 'do-not-copy', NODE_OPTIONS: '--require malicious', LD_PRELOAD: 'do-not-copy' }), { PATH: '/approved/bin', HOME: '/owned/home' });
});
test('requires an explicit absolute executable and matching approved hash without executing it', () => {
    assert.throws(() => inspectMongoExecutable(), { code: 'APPROVED_MONGO_IDENTITY_REQUIRED' });
    assert.throws(() => inspectMongoExecutable({ executable: 'mongod', sha256: 'a'.repeat(64) }), { code: 'APPROVED_MONGO_IDENTITY_REQUIRED' });
    assert.throws(() => inspectMongoExecutable({ executable: process.execPath, sha256: 'a'.repeat(64) }), { code: 'APPROVED_MONGO_HASH_MISMATCH' });
    const sha256 = crypto.createHash('sha256').update(fs.readFileSync(process.execPath)).digest('hex');
    assert.deepEqual(inspectMongoExecutable({ executable: process.execPath, sha256 }), { executable: fs.realpathSync.native(process.execPath), sha256 });
});

test('accepts the CLI replica-set option reported by a live MongoDB server', async t => {
    const { client, child, expected, state } = fixture(t);
    state.replication = { replSet: expected.replicaSet };
    assert.deepEqual(await verifyOwnedMongo(client, child, expected, { primary: true }), { mongoPid: child.pid, ...expected, primary: true });
});
test('accepts both replica-set aliases only when they agree with the owned identity', async t => {
    const { client, child, expected, state } = fixture(t);
    state.replication = { replSet: expected.replicaSet, replSetName: expected.replicaSet };
    assert.deepEqual(await verifyOwnedMongo(client, child, expected), { mongoPid: child.pid, ...expected, primary: false });
});
for (const [label, replication] of [
    ['missing replication', undefined], ['null replication', null], ['empty replication', {}],
    ['array replication', []], ['wrong CLI name', { replSet: 'other' }],
    ['empty CLI name', { replSet: '' }], ['non-string CLI name', { replSet: 123 }],
    ['legacy seed-list form', { replSet: 'unit_only/other:27017' }],
    ['conflicting CLI alias', { replSet: 'other', replSetName: 'unit_only' }],
    ['conflicting configuration alias', { replSet: 'unit_only', replSetName: 'other' }],
    ['empty secondary alias', { replSet: 'unit_only', replSetName: '' }],
    ['undefined secondary alias', { replSet: 'unit_only', replSetName: undefined }]
]) {
    test('rejects ' + label + ' before primary verification', async t => {
        const { client, child, expected, state } = fixture(t);
        state.replication = replication;
        await assert.rejects(verifyOwnedMongo(client, child, expected, { primary: true }), { code: 'OWNED_MONGO_LIVE_IDENTITY_MISMATCH' });
        assert.equal(state.helloCalls, 0);
    });
}
for (const [field, value] of [['pid', 555555], ['port', 27017], ['bindIp', '0.0.0.0'], ['dbPath', os.tmpdir()]]) {
    test('CLI replica-set spelling never bypasses the owned ' + field + ' check', async t => {
        const { client, child, expected, state } = fixture(t);
        state.replication = { replSet: expected.replicaSet };
        state[field] = value;
        await assert.rejects(verifyOwnedMongo(client, child, expected, { primary: true }), { code: 'OWNED_MONGO_LIVE_IDENTITY_MISMATCH' });
        assert.equal(state.helloCalls, 0);
    });
}
test('CLI replica-set spelling never bypasses primary member validation', async t => {
    const { client, child, expected, state } = fixture(t);
    state.replication = { replSet: expected.replicaSet };
    state.hosts.push('other:27017');
    await assert.rejects(verifyOwnedMongo(client, child, expected, { primary: true }), { code: 'OWNED_MONGO_PRIMARY_MISMATCH' });
});
for (const replicaSet of [undefined, '']) {
    test('a missing or empty expected replica identity cannot accept matching empty aliases: ' + String(replicaSet), async t => {
        const { client, child, expected, state } = fixture(t);
        expected.replicaSet = replicaSet;
        state.replication = { replSet: replicaSet, replSetName: replicaSet };
        await assert.rejects(verifyOwnedMongo(client, child, expected), { code: 'OWNED_MONGO_LIVE_IDENTITY_MISMATCH' });
    });
}
