'use strict';
// Owned disposable replica only. Retain storage and evidence after shutdown.
const fs = require('node:fs'), path = require('node:path'), os = require('node:os');
const { spawn } = require('node:child_process'), net = require('node:net');
const { MongoClient } = require('../../tamar-server/node_modules/mongodb');
const { inspectMongoExecutable, mongoEnvironment, assertAlive, verifyOwnedMongo, requireEmptyApplicationDatabases, waitForPrimary } = require('../system-e2e-remediation/mongo-ownership.cjs');
const { stopOwnedChild } = require('../system-e2e-remediation/supervision.cjs');
if (!process.env.TAMAR_E2E_RUN_POINTER || !path.isAbsolute(process.env.TAMAR_E2E_RUN_POINTER)) throw Error('Explicit absolute run pointer required');
const run = JSON.parse(fs.readFileSync(process.env.TAMAR_E2E_RUN_POINTER));
const executable = inspectMongoExecutable(run.approvedMongo);
const instance = process.env.TAMAR_MULTI_DB_INSTANCE || 'regression';
if (!/^[a-z]{1,20}$/.test(instance)) throw Error('Invalid owned instance label');
const port = Number(process.env.TAMAR_MULTI_DB_PORT || 38523);
if (!Number.isInteger(port) || port < 38523 || port > 38530) throw Error('Owned test port outside reserved range');
const replicaSet = 'migration_' + run.runId.replace(/[^a-zA-Z0-9]/g, '') + (instance === 'migration' ? '' : '_' + instance);
const suffix = '-' + instance;
let child, client, log, temporary, expected, closing = false, spawnError, ready = false;
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const alive = () => { if (spawnError) throw spawnError; assertAlive(child); };
async function close() {
    let shutdownError, stop;
    if (child) {
        // On any mismatch, never send a database command to an unverified endpoint.
        if (client && ready && child.exitCode === null && child.signalCode === null) {
            try {
                await verifyOwnedMongo(client, child, expected, { primary: true });
                try { await client.db('admin').command({ shutdown: 1, force: false, timeoutSecs: 5 }, { timeoutMS: 8000 }); }
                catch (error) { if (!/closed|shutdown|network|socket/i.test(error.message)) throw error; }
            } catch (error) { shutdownError = error.message; process.exitCode = 1; }
        }
        try { await client?.close(); }
        catch (error) { shutdownError = [shutdownError, error.message].filter(Boolean).join('; '); process.exitCode = 1; }
        finally { stop = await stopOwnedChild(child, { budgetMs: 10000, graceMs: 1500 }); }
        if (!stop.stopped) process.exitCode = 1;
    }
    if (log) await new Promise(resolve => log.end(resolve));
    if (temporary) fs.writeFileSync(path.join(run.output, 'evidence/ISOLATED-SHUTDOWN' + suffix + '.json'), JSON.stringify({
        at: new Date().toISOString(), mongoPid: child?.pid, exitCode: child?.exitCode, signal: child?.signalCode,
        stop, shutdownError, dataRetained: true, temporary
    }, null, 2), { flag: 'wx' });
}
async function main() {
    await new Promise((resolve, reject) => { const server = net.createServer(); server.once('error', reject); server.listen(port, '127.0.0.1', () => server.close(resolve)); });
    temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'tamar-multi-db-'));
    const dbPath = path.join(temporary, 'mongo'); fs.mkdirSync(dbPath);
    const storage = fs.lstatSync(dbPath);
    if (!storage.isDirectory() || storage.isSymbolicLink() ||
        fs.realpathSync(dbPath) !== path.join(fs.realpathSync(temporary), 'mongo') || fs.readdirSync(dbPath).length !== 0) {
        throw Error('Owned Mongo storage must be a fresh confined empty directory');
    }
    expected = { dbPath, port, replicaSet };
    // Recheck the authorized binary immediately before spawning it.
    inspectMongoExecutable(run.approvedMongo);
    log = fs.createWriteStream(path.join(run.output, 'logs/mongo-owned' + suffix + '.log'), { flags: 'wx' });
    const startedAt = new Date().toISOString();
    child = spawn(executable.executable, ['--dbpath', dbPath, '--port', String(port), '--bind_ip', '127.0.0.1', '--replSet', replicaSet,
        '--setParameter', 'diagnosticDataCollectionEnabled=false'], { env: mongoEnvironment(), windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    child._tamarOwnedStartMs = Date.parse(startedAt);
    child.once('error', error => { spawnError = error; });
    child.stdout.pipe(log, { end: false }); child.stderr.pipe(log, { end: false });
    const uri = 'mongodb://127.0.0.1:' + port + '/?replicaSet=' + replicaSet + '&directConnection=true';
    for (let attempt = 0; attempt < 100; attempt++) {
        alive(); if (closing) throw Error('Owned Mongo startup cancelled');
        client = new MongoClient('mongodb://127.0.0.1:' + port + '/?directConnection=true', { serverSelectionTimeoutMS: 500, connectTimeoutMS: 500, socketTimeoutMS: 3000 });
        try { await client.connect(); break; } catch { await client.close(); client = null; await sleep(200); }
    }
    if (!client) throw Error('Owned mongod did not become ready');
    const beforeInitiate = await verifyOwnedMongo(client, child, expected);
    // The fresh replica cannot list databases until it has become primary.
    await client.db('admin').command({ replSetInitiate: { _id: replicaSet, members: [{ _id: 0, host: '127.0.0.1:' + port }] } }, { maxTimeMS: 10000 });
    const primary = await waitForPrimary(client, child, expected, { stopped: () => closing });
    await requireEmptyApplicationDatabases(client);
    ready = true;
    const value = { runId: run.runId, ownerPid: process.pid, mongoPid: child.pid, startedAt, temporary, dbPath, port, replicaSet, uri,
        executable, beforeInitiate, primary, emptyApplicationDatabases: true, normalDatabaseTouched: false };
    fs.writeFileSync(path.join(temporary, 'owner.json'), JSON.stringify(value, null, 2), { flag: 'wx' });
    fs.writeFileSync(path.join(run.output, 'private/runtime' + suffix + '.json'), JSON.stringify(value, null, 2), { flag: 'wx' });
    fs.writeFileSync(path.join(run.output, 'evidence/ISOLATED-RUNTIME' + suffix + '.json'), JSON.stringify(value, null, 2), { flag: 'wx' });
    console.log(JSON.stringify({ status: 'READY', ...value }));
    while (!closing && !fs.existsSync(path.join(temporary, 'stop'))) { alive(); await sleep(300); }
}
process.once('SIGINT', () => { closing = true; });
process.once('SIGTERM', () => { closing = true; });
main().catch(error => { console.error(error); process.exitCode = 1; }).finally(close).catch(error => { console.error(error); process.exitCode = 1; });
