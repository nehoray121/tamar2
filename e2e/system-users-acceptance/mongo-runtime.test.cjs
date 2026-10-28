'use strict';
// Exercise the actual runtime control flow with no process or database opened.
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), os = require('node:os'), vm = require('node:vm'), crypto = require('node:crypto');
const ownership = require('../system-e2e-remediation/mongo-ownership.cjs');
const invalidStorage = scenario => ['nonempty-storage', 'not-directory-storage', 'symlink-storage', 'escaped-storage'].includes(scenario);
function createStorage(directory, scenario) {
    if (scenario === 'not-directory-storage') { fs.writeFileSync(directory, 'not a directory'); return; }
    if (scenario === 'symlink-storage') {
        const target = path.join(path.dirname(directory), 'owned-link-target'); fs.mkdirSync(target);
        fs.symlinkSync(target, directory, process.platform === 'win32' ? 'junction' : 'dir'); return;
    }
    fs.mkdirSync(directory);
    if (scenario === 'nonempty-storage') fs.writeFileSync(path.join(directory, 'existing-record'), 'must refuse');
}
// Model a path-resolution mismatch without following or touching an external path.
const storageRealpath = scenario => name => scenario === 'escaped-storage' && path.basename(name) === 'mongo'
    ? path.join(fs.realpathSync(path.dirname(name)), 'different-owned-path') : fs.realpathSync(name);
async function exercise(t, scenario) {
    const source = fs.readFileSync(path.join(__dirname, 'mongo-runtime.cjs'), 'utf8');
    assert.equal(source.split('main().catch').length - 1, 1);
    const records = [], commands = [], writes = [], storage = [];
    let stopCalls = 0, connections = 0, environment;
    t.after(() => { for (const directory of storage) {
        const resolved = path.resolve(directory);
        assert.equal(path.dirname(resolved), path.resolve(os.tmpdir()));
        assert.ok(path.basename(resolved).startsWith('tamar-mongo-runtime-unit-'));
        fs.rmSync(resolved, { recursive: true, force: true });
    } });
    const child = { pid: 424242, exitCode: scenario === 'exited' ? 1 : null, signalCode: null, killed: false,
        once() {}, stdout: { pipe() {} }, stderr: { pipe() {} } };
    // The spawn adapter below never executes this marker. Use a small real file
    // to exercise the actual hash/realpath checks without hashing the entire
    // host Node binary inside the runtime-control VM's one-second budget.
    const identityDirectory = fs.mkdtempSync(path.join(os.tmpdir(), 'tamar-mongo-runtime-unit-'));
    storage.push(identityDirectory);
    const identityFile = path.join(identityDirectory, 'inert-identity-fixture.txt');
    fs.writeFileSync(identityFile, 'Synthetic identity marker; not an executable.\n', { flag: 'wx' });
    const run = { runId: 'runtimeunit', output: path.join(os.tmpdir(), 'not-written-runtime-evidence'),
        approvedMongo: { executable: identityFile, sha256: crypto.createHash('sha256').update(fs.readFileSync(identityFile)).digest('hex') } };
    if (scenario === 'hash-mismatch') fs.appendFileSync(identityFile, 'changed bytes');
    let options, initialized = false, primary = false;
    const fileSystem = {
        readFileSync() { return JSON.stringify(run); },
        mkdtempSync() { const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'tamar-mongo-runtime-unit-')); storage.push(directory); return directory; },
        mkdirSync(directory) { createStorage(directory, scenario); },
        lstatSync: fs.lstatSync, realpathSync: storageRealpath(scenario), readdirSync: fs.readdirSync, existsSync() { return true; },
        createWriteStream() { return { end(callback) { callback(); } }; },
        writeFileSync(file, text) { writes.push({ file, value: JSON.parse(text) }); }
    };
    class MongoClient {
        async connect() { connections++; } async close() { if (scenario === 'client-close-error') throw Error('Synthetic client close failed'); }
        db() { return { command: async value => {
            commands.push(value);
            if (value.getCmdLineOpts) return { parsed: { storage: { dbPath: scenario === 'wrong-storage' ? os.tmpdir() : options.dbPath },
                net: { port: options.port, bindIp: '127.0.0.1' }, replication: { replSetName: options.replicaSet } } };
            if (value.serverStatus) return { pid: scenario === 'wrong-pid' ? 555555 : child.pid };
            if (value.hello) { primary = initialized && scenario !== 'never-primary'; return { isWritablePrimary: primary, setName: options.replicaSet, me: '127.0.0.1:38523', hosts: ['127.0.0.1:38523'] }; }
            if (value.shutdown) { child.exitCode = 0; return {}; }
            if (value.replSetInitiate) { initialized = true; return {}; }
            throw Error('Unexpected database command');
        }, admin: () => ({ listDatabases: async () => {
            commands.push({ listDatabases: 1 });
            if (!primary) throw Object.assign(Error('node is not in primary or recovering state'), { code: 13436 });
            if (scenario === 'list-databases-error') throw Error('Synthetic database inventory failure');
            return { databases: scenario === 'nonempty-database' ? [{ name: 'unexpected_business_data' }] : [] };
        } }) }; }
    }
    const modules = {
        'node:fs': fileSystem, 'node:path': path, 'node:os': os,
        'node:child_process': { spawn(binary, args, settings) {
            assert.notEqual(scenario, 'hash-mismatch', 'A rejected identity must never reach spawn');
            assert.equal(binary, fs.realpathSync.native(identityFile)); environment = settings.env;
            const get = key => args[args.indexOf(key) + 1];
            options = { dbPath: get('--dbpath'), port: Number(get('--port')), replicaSet: get('--replSet') }; return child;
        } },
        'node:net': { createServer: () => ({ once() {}, listen(port, host, callback) { assert.equal(host, '127.0.0.1'); callback(); }, close(callback) { callback(); } }) },
        '../../tamar-server/node_modules/mongodb': { MongoClient },
        '../system-e2e-remediation/mongo-ownership.cjs': { ...ownership,
            waitForPrimary(client, owned, expected, settings) { return ownership.waitForPrimary(client, owned, expected, { ...settings, attempts: 3, sleep: async () => {} }); },
            mongoEnvironment() { return ownership.mongoEnvironment({ PATH: '/approved/bin', MONGODB_URI: 'must-not-inherit', NODE_OPTIONS: '--require must-not-inherit' }); }
        },
        '../system-e2e-remediation/supervision.cjs': { async stopOwnedChild(owned) { assert.equal(owned, child); stopCalls++; child.exitCode = 0; return { stopped: true, method: 'unit-owned-handle' }; } }
    };
    const fakeProcess = { pid: 123123, env: { TAMAR_E2E_RUN_POINTER: path.join(os.tmpdir(), 'unit-run-pointer.json') }, once() {}, exitCode: 0 };
    const context = vm.createContext({
        require(name) { assert.ok(Object.hasOwn(modules, name), `Unexpected dependency: ${name}`); return modules[name]; },
        process: fakeProcess, setTimeout(callback) { queueMicrotask(callback); },
        console: { log(value) { records.push(JSON.parse(value)); }, error(error) { records.push({ error: String(error) }); } }
    });
    vm.runInContext(source.replace('main().catch', 'globalThis.completion = main().catch'), context, { timeout: 1000 });
    await context.completion;
    assert.equal(stopCalls, invalidStorage(scenario) ? 0 : 1, 'Every spawned owned handle is closed; nonempty storage refuses spawn');
    if (invalidStorage(scenario)) assert.equal(environment, undefined);
    else assert.deepEqual(environment, { PATH: '/approved/bin' });
    return { records, commands, writes, connections, exitCode: fakeProcess.exitCode };
}
test('runtime never publishes READY when primary wait expires', async t => {
    const result = await exercise(t, 'never-primary');
    assert.equal(result.records.filter(row => row.status === 'READY').length, 0);
    assert.equal(result.writes.some(row => row.file.endsWith('runtime-regression.json')), false);
    assert.equal(result.commands.some(row => row.shutdown), false);
    assert.equal(result.exitCode, 1);
});
for (const scenario of ['wrong-pid', 'wrong-storage']) test(`runtime refuses all persistent commands for ${scenario}`, async t => {
    const result = await exercise(t, scenario);
    assert.equal(result.commands.some(row => row.replSetInitiate || row.shutdown), false);
    assert.equal(result.records.some(row => row.status === 'READY'), false);
    assert.equal(result.exitCode, 1);
});
test('runtime refuses a dead owned child before connecting', async t => {
    const result = await exercise(t, 'exited');
    assert.equal(result.connections, 0);
    assert.equal(result.records.some(row => row.status === 'READY'), false);
    assert.equal(result.exitCode, 1);
});
test('runtime publishes verified READY and rechecks identity before shutdown', async t => {
    const result = await exercise(t, 'valid');
    assert.equal(result.records.filter(row => row.status === 'READY').length, 1);
    assert.equal(result.exitCode, 0);
    const initiate = result.commands.findIndex(row => row.replSetInitiate);
    assert.ok(result.commands.slice(0, initiate).some(row => row.serverStatus));
    const shutdown = result.commands.findIndex(row => row.shutdown);
    assert.ok(shutdown > initiate);
    assert.deepEqual(Object.keys(result.commands[shutdown - 1]), ['hello']);
    assert.deepEqual(Object.keys(result.commands[shutdown - 2]), ['serverStatus']);
    assert.deepEqual(Object.keys(result.commands[shutdown - 3]), ['getCmdLineOpts']);
});
test('runtime still closes the retained process when MongoClient.close rejects', async t => {
    const result = await exercise(t, 'client-close-error');
    assert.equal(result.exitCode, 1);
    assert.ok(result.writes.some(row => row.value.shutdownError === 'Synthetic client close failed' && row.value.stop.stopped));
});

test('runtime rejects changed identity fixture bytes before a mocked process can start', async t => {
    await assert.rejects(exercise(t, 'hash-mismatch'), { code: 'APPROVED_MONGO_HASH_MISMATCH' });
});

test('runtime waits for verified primary before listing databases, without skipping ownership checks', async t => {
    const result = await exercise(t, 'valid');
    const initiate = result.commands.findIndex(row => row.replSetInitiate);
    const inventory = result.commands.findIndex(row => row.listDatabases);
    assert.ok(initiate >= 2 && inventory > initiate);
    assert.deepEqual(Object.keys(result.commands[initiate - 2]), ['getCmdLineOpts']);
    assert.deepEqual(Object.keys(result.commands[initiate - 1]), ['serverStatus']);
    assert.deepEqual(Object.keys(result.commands[inventory - 1]), ['hello']);
    assert.equal(result.records.filter(row => row.status === 'READY').length, 1);
    assert.equal(result.exitCode, 0);
});
for (const scenario of ['nonempty-storage', 'not-directory-storage', 'symlink-storage', 'escaped-storage']) test(`runtime refuses ${scenario} before spawn`, async t => {
    const result = await exercise(t, scenario);
    assert.equal(result.connections, 0);
    assert.equal(result.commands.length, 0);
    assert.equal(result.records.some(row => row.status === 'READY'), false);
    assert.equal(result.exitCode, 1);
});
for (const scenario of ['nonempty-database', 'list-databases-error']) test(`runtime refuses READY after primary for ${scenario}`, async t => {
    const result = await exercise(t, scenario);
    assert.equal(result.commands.filter(row => row.replSetInitiate).length, 1);
    assert.equal(result.commands.filter(row => row.listDatabases).length, 1);
    assert.equal(result.commands.some(row => row.shutdown), false);
    assert.equal(result.records.some(row => row.status === 'READY'), false);
    assert.equal(result.writes.some(row => row.file.endsWith('runtime-regression.json')), false);
    assert.equal(result.exitCode, 1);
});

// Run the actual application/socket initialization statements through the point
// where ownership evidence would permit seeding. No application process or DB
// is opened; the command adapter reproduces Mongo's pre-primary inventory error.
async function exerciseApplicationInitialization(t, filename, scenario) {
    const source = fs.readFileSync(path.join(__dirname, filename), 'utf8');
    const startMarker = 'async function main() {';
    const endMarker = "    fs.writeFileSync(path.join(audit.output, 'OWNERSHIP-BEFORE-SEED.json')";
    assert.equal(source.split(startMarker).length - 1, 1);
    assert.equal(source.split(endMarker).length - 1, 1);
    const startIndex = source.indexOf(startMarker) + startMarker.length, endIndex = source.indexOf(endMarker, startIndex);
    assert.ok(endIndex > startIndex);
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'tamar-mongo-runtime-unit-'));
    t.after(() => { assert.equal(path.dirname(path.resolve(directory)), path.resolve(os.tmpdir())); assert.ok(path.basename(directory).startsWith('tamar-mongo-runtime-unit-')); fs.rmSync(directory, { recursive: true }); });
    const identity = path.join(directory, 'inert-identity.txt'); fs.writeFileSync(identity, 'inert identity; never executed');
    const executable = { executable: identity, sha256: crypto.createHash('sha256').update(fs.readFileSync(identity)).digest('hex') };
    const commands = [], child = { pid: 424242, exitCode: null, signalCode: null, killed: false };
    let options, initialized = false, primary = false, spawned = 0;
    const command = async value => {
        commands.push(value);
        if (value.getCmdLineOpts) return { parsed: { storage: { dbPath: options.dbPath }, net: { port: options.port, bindIp: '127.0.0.1' }, replication: { replSet: options.replicaSet } } };
        if (value.serverStatus) return { pid: scenario === 'wrong-pid' ? 555555 : child.pid };
        if (value.replSetInitiate) { initialized = true; return {}; }
        if (value.hello) { primary = initialized; return { isWritablePrimary: primary, setName: options.replicaSet, me: '127.0.0.1:38323', hosts: ['127.0.0.1:38323'] }; }
        throw Error('Unexpected command in initialization');
    };
    const client = { db: () => ({ command, admin: () => ({ listDatabases: async () => {
        commands.push({ listDatabases: 1 });
        if (!primary) throw Object.assign(Error('node is not in primary or recovering state'), { code: 13436 });
        if (scenario === 'list-databases-error') throw Error('Synthetic database inventory failure');
        return { databases: scenario === 'nonempty-database' ? [{ name: 'unexpected_business_data' }] : [] };
    } }) }) };
    const appRoot = path.join(directory, 'candidate');
    const fileSystem = {
        existsSync: () => true,
        readFileSync: () => JSON.stringify({ status: 'PASS', code: 0, command: { cwd: appRoot } }),
        mkdtempSync() { return fs.mkdtempSync(path.join(directory, 'owned-')); },
        mkdirSync(name) { if (path.basename(name) === 'mongo') createStorage(name, scenario); else fs.mkdirSync(name); },
        lstatSync: fs.lstatSync, realpathSync: storageRealpath(scenario), readdirSync: fs.readdirSync,
        writeFileSync() {}
    };
    const context = vm.createContext({ fs: fileSystem, path, os, process: { pid: 123123 }, appRoot, root: appRoot,
        audit: { output: directory, approvedMongo: executable }, runId: 'runtimeunit', temporary: null, connection: null, closing: false,
        mongoExecutable: executable, mongoRuntimeState: null, ports: { mongo: 38323, auth: 38324, backend: 38325, frontend: 38326, preview: 38327 },
        assertPortFree: async port => assert.ok(port >= 38323 && port <= 38327), record() {}, pause: async () => {},
        ...ownership,
        waitForPrimary: (c, owned, expected, settings) => ownership.waitForPrimary(c, owned, expected, { ...settings, attempts: 3, sleep: async () => {} }),
        mongoose: { createConnection: () => ({ asPromise: async () => ({ getClient: () => client, db: { admin: () => ({ command }) } }) }) },
        start(label, binary, args) { assert.equal(label, 'mongo'); assert.equal(binary, identity); const get = key => args[args.indexOf(key) + 1]; options = { dbPath: get('--dbpath'), port: Number(get('--port')), replicaSet: get('--replSet') }; spawned++; return child; }
    });
    vm.runInContext('globalThis.completion = (async () => {' + source.slice(startIndex, endIndex) + '\nreturn { beforeInitiate, primary }; })();', context, { timeout: 1000 });
    let result, error; try { result = await context.completion; } catch (caught) { error = caught; }
    return { commands, spawned, result, error };
}
for (const filename of ['runtime.cjs', '../system-socket-qa/runtime.cjs']) {
    test(`${filename} verifies identity, initializes, then checks empty databases before seeding`, async t => {
        const result = await exerciseApplicationInitialization(t, filename, 'valid');
        assert.ifError(result.error); assert.equal(result.spawned, 1); assert.equal(result.result.primary.primary, true);
        const initiate = result.commands.findIndex(row => row.replSetInitiate), inventory = result.commands.findIndex(row => row.listDatabases);
        assert.ok(initiate >= 2 && inventory > initiate);
        assert.deepEqual(Object.keys(result.commands[initiate - 2]), ['getCmdLineOpts']);
        assert.deepEqual(Object.keys(result.commands[initiate - 1]), ['serverStatus']);
        assert.deepEqual(Object.keys(result.commands[inventory - 1]), ['hello']);
    });
    for (const scenario of ['wrong-pid', 'nonempty-storage', 'not-directory-storage', 'symlink-storage', 'escaped-storage', 'nonempty-database', 'list-databases-error']) test(`${filename} refuses seed permission for ${scenario}`, async t => {
        const result = await exerciseApplicationInitialization(t, filename, scenario);
        assert.ok(result.error); assert.equal(result.result, undefined);
        if (scenario === 'wrong-pid' || invalidStorage(scenario)) assert.equal(result.commands.some(row => row.replSetInitiate), false);
        if (invalidStorage(scenario)) { assert.equal(result.spawned, 0); assert.equal(result.commands.length, 0); }
        if (scenario === 'nonempty-database') assert.equal(result.error.code, 'OWNED_MONGO_NOT_EMPTY');
        if (scenario === 'list-databases-error') assert.equal(result.error.message, 'Synthetic database inventory failure');
    });
}
