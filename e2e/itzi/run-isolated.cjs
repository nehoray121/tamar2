'use strict';

// Only this process's fresh child replica may be initialized or shut down.
// Usage: node e2e/itzi/run-isolated.cjs -- --test tamar-server/tests/itzi-acceptance.integration.test.cjs
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const net = require('node:net');
const crypto = require('node:crypto');
const { spawn } = require('node:child_process');
const { MongoClient } = require('../../tamar-server/node_modules/mongodb');
const {
    inspectMongoExecutable, mongoEnvironment, assertAlive, verifyOwnedMongo,
    requireEmptyApplicationDatabases, waitForPrimary
} = require('../system-e2e-remediation/mongo-ownership.cjs');

const root = path.resolve(__dirname, '../..');
const runId = new Date().toISOString().replace(/[:.]/g, '-') + '-' + crypto.randomBytes(3).toString('hex');
const artifactRoot = path.resolve(root, process.env.TAMAR_ITZI_ARTIFACT_ROOT || 'artifacts/itzi-20261026');
if (!artifactRoot.startsWith(path.join(root, 'artifacts') + path.sep)) throw Error('Evidence must stay beneath this workspace artifacts directory');
const output = path.join(artifactRoot, 'runs', runId);
fs.mkdirSync(output, { recursive: true });
const executable = process.env.TAMAR_ITZI_MONGOD || 'C:/Program Files/MongoDB/Server/8.3/bin/mongod.exe';
const hash = file => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const approvedMongo = inspectMongoExecutable({ executable: path.resolve(executable), sha256: hash(executable) });
const nodeArgs = process.argv.slice(process.argv.indexOf('--') + 1);
if (process.argv.indexOf('--') < 0 || !nodeArgs.length) throw Error('Pass a Node test/script command after --');
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
let mongo, client, child, expected, mongoLog, testLog, stopped = false, ready = false;
const record = (name, value) => fs.writeFileSync(path.join(output, name), JSON.stringify(value, null, 2));

async function freePort() {
    return new Promise((resolve, reject) => {
        const server = net.createServer();
        server.once('error', reject);
        server.listen(0, '127.0.0.1', () => {
            const port = server.address().port;
            server.close(error => error ? reject(error) : resolve(port));
        });
    });
}
async function awaitExit(processHandle, timeout = 10000) {
    if (!processHandle || processHandle.exitCode !== null || processHandle.signalCode !== null) return true;
    return new Promise(resolve => {
        const timer = setTimeout(() => resolve(false), timeout);
        processHandle.once('exit', () => { clearTimeout(timer); resolve(true); });
    });
}
async function cleanup() {
    stopped = true;
    if (child && child.exitCode === null && child.signalCode === null) {
        child.kill();
        await awaitExit(child);
    }
    let shutdownError;
    if (mongo) {
        if (client && ready && mongo.exitCode === null && mongo.signalCode === null) {
            try {
                await verifyOwnedMongo(client, mongo, expected, { primary: true });
                try { await client.db('admin').command({ shutdown: 1, force: false, timeoutSecs: 5 }, { timeoutMS: 8000 }); }
                catch (error) { if (!/closed|shutdown|network|socket/i.test(error.message)) throw error; }
            } catch (error) { shutdownError = error.message; }
        }
        await client?.close();
        if (!await awaitExit(mongo, 5000)) { mongo.kill(); await awaitExit(mongo, 5000); }
    }
    await Promise.all([mongoLog, testLog].filter(Boolean).map(stream => new Promise(resolve => stream.end(resolve))));
    record('shutdown.json', { at: new Date().toISOString(), mongoPid: mongo?.pid, exitCode: mongo?.exitCode,
        signal: mongo?.signalCode, shutdownError, dataRetained: true, normalDatabaseTouched: false });
}

async function main() {
    const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'tamar-itzi-'));
    const dbPath = path.join(temporary, 'mongo');
    fs.mkdirSync(dbPath);
    if (fs.readdirSync(dbPath).length || fs.lstatSync(dbPath).isSymbolicLink()) throw Error('Fresh owned storage required');
    const port = await freePort();
    const replicaSet = 'migration_itzi_' + runId.replace(/[^a-zA-Z0-9]/g, '');
    const uri = `mongodb://127.0.0.1:${port}/?replicaSet=${replicaSet}&directConnection=true`;
    expected = { dbPath, port, replicaSet };
    mongoLog = fs.createWriteStream(path.join(output, 'mongo.log'), { flags: 'wx' });
    mongo = spawn(approvedMongo.executable, ['--dbpath', dbPath, '--port', String(port), '--bind_ip', '127.0.0.1',
        '--replSet', replicaSet, '--setParameter', 'diagnosticDataCollectionEnabled=false'], {
        env: mongoEnvironment(), windowsHide: true, stdio: ['ignore', 'pipe', 'pipe']
    });
    let spawnError;
    mongo.once('error', error => { spawnError = error; });
    mongo.stdout.pipe(mongoLog, { end: false });
    mongo.stderr.pipe(mongoLog, { end: false });
    for (let attempt = 0; attempt < 100; attempt++) {
        if (spawnError) throw spawnError;
        assertAlive(mongo);
        if (stopped) throw Error('Startup cancelled');
        client = new MongoClient(`mongodb://127.0.0.1:${port}/?directConnection=true`, {
            serverSelectionTimeoutMS: 500, connectTimeoutMS: 500, socketTimeoutMS: 3000
        });
        try { await client.connect(); break; }
        catch { await client.close(); client = null; await sleep(200); }
    }
    if (!client) throw Error('Owned mongod did not become ready');
    const beforeInitiate = await verifyOwnedMongo(client, mongo, expected);
    await client.db('admin').command({ replSetInitiate: { _id: replicaSet, members: [{ _id: 0, host: `127.0.0.1:${port}` }] } }, { maxTimeMS: 10000 });
    const primary = await waitForPrimary(client, mongo, expected, { stopped: () => stopped });
    await requireEmptyApplicationDatabases(client);
    ready = true;
    const ownership = path.join(output, 'ownership.json');
    record('ownership.json', { runId, uri, port, replicaSet, dbPath, mongoPid: mongo.pid, ownerPid: process.pid,
        emptyApplicationDatabases: true, normalDatabaseTouched: false, approvedMongo, beforeInitiate, primary });
    record('command.json', { executable: process.execPath, node: process.version, nodeArgs, startedAt: new Date().toISOString(), output });
    console.log(JSON.stringify({ ready: true, output, ownership, mongoPid: mongo.pid, port }));
    testLog = fs.createWriteStream(path.join(output, 'test.log'), { flags: 'wx' });
    const beforeSource = require('./sourceSnapshot.cjs').sourceSnapshot();
    record('source-before.json', beforeSource);
    const started = Date.now();
    child = spawn(process.execPath, nodeArgs, { cwd: root, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], env: {
        ...process.env, NODE_ENV: 'test', NODE_OPTIONS: '', TEST_MONGODB_URI: uri, MONGODB_URI: uri,
        MONGODB_DATABASE: 'tamar_management', TAMAR_TEST_OWNERSHIP: ownership, TAMAR_ITZI_TEST_OUTPUT: output,
        TAMAR_MIGRATION_TEST_OWNER: ownership, TAMAR_MIGRATION_TEST_RESULTS: path.join(output, 'legacy-migration-evidence.json'),
        TAMAR_EMAIL_QA_OUTPUT: output
    } });
    child.stdout.pipe(process.stdout);
    child.stdout.pipe(testLog, { end: false });
    child.stderr.pipe(process.stderr);
    child.stderr.pipe(testLog, { end: false });
    const result = await new Promise((resolve, reject) => {
        child.once('error', reject);
        child.once('exit', (code, signal) => resolve({ code, signal }));
    });
    const afterSource = require('./sourceSnapshot.cjs').sourceSnapshot();
    record('source-after.json', afterSource);
    const beforeHashes = new Map(beforeSource.files.map(file => [file.path, file.sha256]));
    const afterHashes = new Map(afterSource.files.map(file => [file.path, file.sha256]));
    const sourceChanges = [...new Set([...beforeHashes.keys(), ...afterHashes.keys()])].filter(file => beforeHashes.get(file) !== afterHashes.get(file));
    record('result.json', { ...result, elapsedMs: Date.now() - started, finishedAt: new Date().toISOString(),
        sourceDigest: beforeSource.sourceDigest, sourceUnchanged: beforeSource.sourceDigest === afterSource.sourceDigest, sourceChanges });
    process.exitCode = result.code ?? 1;
    console.log(JSON.stringify({ result, output }));
}

process.once('SIGINT', () => { stopped = true; child?.kill(); });
process.once('SIGTERM', () => { stopped = true; child?.kill(); });
main().catch(error => { record('failure.json', { message: error.message, code: error.code }); console.error(error); process.exitCode = 1; })
    .finally(cleanup).catch(error => { console.error(error); process.exitCode = 1; });
