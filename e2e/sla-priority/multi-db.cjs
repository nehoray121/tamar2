// Separate fresh replica for the existing destructive integration fixture cleanup.
'use strict';
const fs = require('node:fs'), path = require('node:path'), os = require('node:os'), net = require('node:net');
const { spawn } = require('node:child_process');
const { MongoClient } = require('../../tamar-server/node_modules/mongodb');
const out = process.env.TAMAR_REPAIR_OUTPUT, port = 39425;
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
let mongo, client;
(async () => {
    await new Promise((resolve, reject) => { const s = net.createServer(); s.once('error', reject); s.listen(port, '127.0.0.1', () => s.close(resolve)); });
    const dbPath = fs.mkdtempSync(path.join(os.tmpdir(), 'tamar-sla-priority-integration-'));
    const replicaSet = 'migration_sla_priority_' + Date.now(), uri = `mongodb://127.0.0.1:${port}/?replicaSet=${replicaSet}&directConnection=true`;
    const log = fs.openSync(path.join(out, 'multi-db-mongo.log'), 'w');
    mongo = spawn('C:/Program Files/MongoDB/Server/8.3/bin/mongod.exe', ['--dbpath', dbPath, '--port', String(port), '--bind_ip', '127.0.0.1', '--replSet', replicaSet, '--setParameter', 'diagnosticDataCollectionEnabled=false'], { windowsHide: true, stdio: ['ignore', log, log] });
    for (let i = 0; i < 80; i++) {
        try { client = await new MongoClient(`mongodb://127.0.0.1:${port}/?directConnection=true`, { serverSelectionTimeoutMS: 500 }).connect(); break; }
        catch { await pause(200); }
    }
    if (!client) throw Error('Owned test replica unavailable');
    await client.db('admin').command({ replSetInitiate: { _id: replicaSet, members: [{ _id: 0, host: `127.0.0.1:${port}` }] } });
    for (let i = 0; i < 100 && !(await client.db('admin').command({ hello: 1 })).isWritablePrimary; i++) await pause(200);
    const databases = await client.db('admin').admin().listDatabases();
    if (databases.databases.some(db => !['admin', 'config', 'local'].includes(db.name))) throw Error('Unexpected application data');
    const manifest = path.join(out, 'multi-db-ownership.json');
    fs.writeFileSync(manifest, JSON.stringify({ uri, port, replicaSet, dbPath, mongoPid: mongo.pid, ownerPid: process.pid, emptyApplicationDatabases: true }));
    const output = fs.openSync(path.join(out, 'multi-db-tests.log'), 'w');
    const child = spawn(process.execPath, ['--test', 'tamar-server/tests/multi-db-workflows.integration.test.js'], {
        cwd: path.resolve(__dirname, '../..'), windowsHide: true, stdio: ['ignore', output, output],
        env: { ...process.env, NODE_ENV: 'test', TEST_MONGODB_URI: uri, TAMAR_TEST_OWNERSHIP: manifest }
    });
    process.exitCode = await new Promise(resolve => child.once('exit', resolve));
    console.log(fs.readFileSync(path.join(out, 'multi-db-tests.log'), 'utf8'));
})().catch(error => { console.error(error); process.exitCode = 1; }).finally(async () => {
    if (client) { try { await client.db('admin').command({ shutdown: 1, timeoutSecs: 5 }, { timeoutMS: 8000 }); } catch {} await client.close(); }
    if (mongo?.exitCode === null) mongo.kill();
});
