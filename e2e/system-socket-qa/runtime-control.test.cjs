'use strict';
// Control-protocol unit tests. Physical persistence is verified separately.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const source = fs.readFileSync(path.join(__dirname, 'runtime.cjs'), 'utf8');
const body = source.slice(source.indexOf('async function processControl()'), source.indexOf('async function close()'));

function fixture(options = {}) {
    const runId = 'control-unit-only', calls = [], responses = new Map();
    const mongo = { pid: 101, exitCode: null, signalCode: null };
    const backend = { pid: 102, exitCode: null, signalCode: null, connected: false };
    const state = { child: mongo, expected: { dbPath: '/owned/synthetic/mongo', port: 38323, replicaSet: 'test_owned' },
        directUri: 'mongodb://127.0.0.1:38323/?directConnection=true',
        args: ['--dbpath', '/owned/synthetic/mongo', '--port', '38323', '--bind_ip', '127.0.0.1', '--replSet', 'test_owned'] };
    let request;
    const client = { marker: 'owned-client' };
    const connection = { getClient: () => client, async close() { calls.push(['close-connection']); if (options.closeStall) await new Promise(() => {}); } };
    const context = vm.createContext({ path, Date, Error, JSON, Object, Promise, setTimeout, clearTimeout,
        runId, temporary: '/owned/synthetic', audit: { output: '/owned/evidence', approvedMongo: { executable: '/owned/bin/mongod', sha256: 'a'.repeat(64) } },
        process: { execPath: '/owned/node20', env: options.lease === false ? {} : { TAMAR_SOCKET_RUNTIME_CONTROL_LEASE: runId } },
        ports: { backend: 38325, mongo: 38323 }, appEnv: { NODE_ENV: 'test' }, children: [{ label: 'backend', child: backend }],
        mongoRuntimeState: state, connection, closing: false, mongoExecutable: { executable: '/owned/bin/mongod' },
        alive: child => child.exitCode === null && child.signalCode === null,
        assertAlive: child => { if (child.exitCode !== null) throw Error('owned child exited'); },
        async verifyOwnedMongo(actualClient, child, expected, flags) {
            calls.push(['verify', child.pid, expected, flags]); assert.equal(actualClient, client);
            if (options.identityMismatch) throw Error('live Mongo identity mismatch');
        },
        async stopOwnedChild(child) { calls.push(['stop', child.pid]); child.exitCode = 0;
            return { stopped: true, descendantStopVerified: !options.unverifiedStop }; },
        async assertPortFree(port) { calls.push(['port-free', port]); if (options.portBusy) throw Error('port is occupied'); },
        inspectMongoExecutable(approved) { calls.push(['hash', approved.executable]); if (options.hashMismatch) throw Error('executable identity mismatch'); },
        mongoEnvironment: () => ({ PATH: '/owned/bin' }),
        start(label, executable, args, env) { calls.push(['start', label, executable, [...args], env]);
            return { pid: 200, exitCode: null, signalCode: null }; },
        async waitHttp(url) { calls.push(['http', url]); },
        mongoose: { createConnection(uri) { calls.push(['connect', uri]); return { asPromise: async () => connection }; } },
        async waitForPrimary(actualClient, child, expected) { calls.push(['primary', child.pid, expected]); assert.equal(actualClient, client);
            if (options.primaryMismatch) throw Error('owned primary identity mismatch'); return { mongoPid: child.pid, primary: true }; },
        pause: async () => {}, writeOwnership: () => {},
        fs: { readdirSync: () => ['a.request.json'], existsSync: p => responses.has(p), readFileSync: () => JSON.stringify(request),
            writeFileSync: (p, value) => responses.set(p, JSON.parse(value)), appendFileSync() {} }
    });
    vm.runInContext(body + '\nthis.control = processControl;', context);
    return { calls, state, mongo, backend, async act(action, changes = {}) {
        responses.clear(); request = { runId, id: 'abc-123', action, ...changes };
        await context.control(); return [...responses.values()][0];
    } };
}

for (const action of ['restart-backend', 'stop-mongo', 'start-mongo']) {
    test(action + ' refuses an absent exclusive control lease before process or database actions', async () => {
        const f = fixture({ lease: false }); const response = await f.act(action);
        assert.equal(response.ok, false); assert.match(response.error, /lease required/); assert.deepEqual(f.calls, []);
    });
}
test('control rejects wrong run identity before any operation', async () => {
    const f = fixture(); assert.equal((await f.act('stop-mongo', { runId: 'another-run' })).ok, false); assert.deepEqual(f.calls, []);
});
test('backend restart stops only retained backend and checks closure before replacement', async () => {
    const f = fixture(), response = await f.act('restart-backend'); assert.equal(response.ok, true);
    assert.deepEqual(f.calls.map(row => row[0]), ['stop', 'port-free', 'start', 'http']);
    assert.equal(f.calls[0][1], f.backend.pid); assert.equal(f.calls[2][2], '/owned/node20');
    assert.deepEqual(f.calls[2][3], ['tamar-server/src/server.js']); assert.equal(f.mongo.exitCode, null);
});
test('unverified backend closure never launches a replacement', async () => {
    const f = fixture({ unverifiedStop: true }); assert.equal((await f.act('restart-backend')).ok, false);
    assert.deepEqual(f.calls.map(row => row[0]), ['stop']);
});
test('Mongo live identity mismatch prevents stop', async () => {
    const f = fixture({ identityMismatch: true }); assert.equal((await f.act('stop-mongo')).ok, false);
    assert.deepEqual(f.calls.map(row => row[0]), ['verify']); assert.equal(f.mongo.exitCode, null);
});
test('Mongo restart requires an intentionally verified owned stop', async () => {
    const f = fixture(); f.mongo.exitCode = 9;
    const response = await f.act('start-mongo'); assert.equal(response.ok, false); assert.match(response.error, /verified owned Mongo stop/);
    assert.deepEqual(f.calls, []);
});
test('unverified Mongo closure cannot authorize restart', async () => {
    const f = fixture({ unverifiedStop: true }); assert.equal((await f.act('stop-mongo')).ok, false);
    const before = f.calls.length; assert.equal((await f.act('start-mongo')).ok, false); assert.equal(f.calls.length, before);
});
test('Mongo stop/restart preserves exact storage and verifies replacement primary without initialization or reseeding', async () => {
    const f = fixture(), args = [...f.state.args], expected = { ...f.state.expected };
    assert.equal((await f.act('stop-mongo')).ok, true); const response = await f.act('start-mongo');
    assert.equal(response.ok, true); assert.equal(response.storagePreserved, true); assert.equal(response.priorPid, 101); assert.equal(response.pid, 200);
    assert.deepEqual(f.calls.map(row => row[0]), ['verify', 'stop', 'port-free', 'hash', 'close-connection', 'start', 'connect', 'primary']);
    assert.deepEqual(f.calls.find(row => row[0] === 'start').slice(1, 4), ['mongo', '/owned/bin/mongod', args]);
    assert.deepEqual(f.state.expected, expected); assert.equal(f.state.stopVerified, false);
});
for (const [option, message] of [['portBusy', /occupied/], ['hashMismatch', /identity mismatch/], ['primaryMismatch', /primary identity mismatch/]]) {
    test('Mongo restart fails closed on ' + option, async () => {
        const f = fixture({ [option]: true }); assert.equal((await f.act('stop-mongo')).ok, true);
        const response = await f.act('start-mongo'); assert.equal(response.ok, false); assert.match(response.error, message);
        if (option !== 'primaryMismatch') assert.equal(f.calls.some(row => row[0] === 'start'), false);
    });
}
test('stalled Mongo connection closure is bounded and never starts a replacement', { timeout: 6000 }, async () => {
    const f = fixture({ closeStall: true }); assert.equal((await f.act('stop-mongo')).ok, true);
    const started = Date.now(), response = await f.act('start-mongo');
    assert.equal(response.ok, false); assert.match(response.error, /close exceeded 3000ms/);
    assert.ok(Date.now() - started < 5500); assert.equal(f.calls.some(row => row[0] === 'start'), false);
});
