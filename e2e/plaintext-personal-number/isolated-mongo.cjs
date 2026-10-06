// Starts a new owned database; never connects to the normal development server.
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const net = require('node:net');
const { spawn } = require('node:child_process');
const mongoose = require('../../tamar-server/node_modules/mongoose');
const { stopOwnedChild } = require('../system-e2e-remediation/supervision.cjs');
const run = JSON.parse(fs.readFileSync(path.resolve('artifacts/plaintext-personal-number/active-run.json')));
const port = 38723;
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
let child, connection, temporary, closed = false;
async function close() {
    if (closed) return;
    closed = true;
    await connection?.close();
    if (child) await stopOwnedChild(child, { graceMs: 2000 });
}
async function main() {
    await new Promise((resolve, reject) => {
        const server = net.createServer(); server.once('error', reject);
        server.listen(port, '127.0.0.1', () => server.close(resolve));
    });
    temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'tamar-plaintext-tests-'));
    const dbPath = path.join(temporary, 'mongo'); fs.mkdirSync(dbPath);
    const replicaSet = `plaintext_${run.runId}`;
    const uri = `mongodb://127.0.0.1:${port}/?replicaSet=${replicaSet}&directConnection=true`;
    const log = fs.createWriteStream(path.join(temporary, 'mongo.log'));
    child = spawn('C:/Program Files/MongoDB/Server/8.3/bin/mongod.exe', [
        '--dbpath', dbPath, '--port', String(port), '--bind_ip', '127.0.0.1',
        '--replSet', replicaSet, '--setParameter', 'diagnosticDataCollectionEnabled=false'
    ], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    child._tamarOwnedStartMs = Date.now(); child.stdout.pipe(log); child.stderr.pipe(log);
    for (let i = 0; i < 100; i++) {
        try { connection = await mongoose.createConnection(`mongodb://127.0.0.1:${port}/?directConnection=true`, { serverSelectionTimeoutMS: 500 }).asPromise(); break; }
        catch { await sleep(100); }
    }
    if (!connection) throw Error('Owned Mongo did not start');
    const options = await connection.db.admin().command({ getCmdLineOpts: 1 });
    if (path.resolve(options.parsed.storage.dbPath) !== path.resolve(dbPath)) throw Error('Database ownership mismatch');
    await connection.db.admin().command({ replSetInitiate: { _id: replicaSet, members: [{ _id: 0, host: `127.0.0.1:${port}` }] } });
    let primary = false;
    for (let i = 0; i < 100; i++) { if ((await connection.db.admin().command({ hello: 1 })).isWritablePrimary) { primary = true; break; } await sleep(100); }
    if (!primary) throw Error('Owned replica set not ready');
    const databases = (await connection.db.admin().listDatabases()).databases;
    if (databases.some(db => !['admin', 'local', 'config'].includes(db.name))) throw Error('Owned database was not empty');
    const record = { runId: run.runId, uri, replicaSet, port, dbPath, temporary, pid: process.pid, mongoPid: child.pid, applicationDatabasesBeforeTests: 0 };
    fs.writeFileSync(path.join(run.output, 'ISOLATED-TEST-DATABASE.json'), JSON.stringify(record, null, 2));
    console.log(JSON.stringify({ status: 'ready', ...record }));
    while (!fs.existsSync(path.join(temporary, 'stop'))) await sleep(500);
}
process.once('SIGINT', () => close().then(() => process.exit(0)));
process.once('SIGTERM', () => close().then(() => process.exit(0)));
main().then(close).catch(async error => { console.error(error.message); await close(); process.exitCode = 1; });
