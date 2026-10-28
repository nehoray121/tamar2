'use strict';
// New empty process-owned replica only. Never accepts an existing database URI.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const net = require('node:net');
const { spawn } = require('node:child_process');
const { randomUUID, createHash } = require('node:crypto');
const { MongoClient } = require('../../tamar-server/node_modules/mongodb');
const root = path.resolve(__dirname, '../..');
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
const freePort = () => new Promise((resolve, reject) => { const s = net.createServer(); s.once('error', reject); s.listen(0, '127.0.0.1', () => { const port = s.address().port; s.close(() => resolve(port)); }); });
function sourceFingerprint() {
    const files = [];
    function walk(relative) { for (const entry of fs.readdirSync(path.join(root, relative), { withFileTypes: true })) { const name = path.join(relative, entry.name); if (entry.isDirectory()) walk(name); else if (entry.isFile()) files.push(name); } }
    for (const directory of ['tamar-front/src', 'tamar-server/src', 'tamar-front/dist']) walk(directory);
    for (const file of ['package.json', 'package-lock.json', 'tamar-server/package.json', 'tamar-server/package-lock.json']) files.push(file);
    const hash = createHash('sha256'); for (const file of files.sort()) { hash.update(file.replaceAll('\\', '/')); hash.update(fs.readFileSync(path.join(root, file))); }
    return { hash: hash.digest('hex'), fileCount: files.length };
}
async function main() {
    const runId = new Date().toISOString().replace(/[-:.]/g, '') + '-' + randomUUID().slice(0, 8);
    const output = path.join(root, 'artifacts/customer-email-notifications', runId);
    const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'tamar-notification-qa-'));
    const dbPath = path.join(temporary, 'mongo');
    fs.mkdirSync(output, { recursive: true }); fs.mkdirSync(dbPath);
    const port = await freePort(), replicaSet = 'migration_email_' + randomUUID().replaceAll('-', '');
    const uri = `mongodb://127.0.0.1:${port}/?replicaSet=${replicaSet}&directConnection=true`;
    const log = fs.createWriteStream(path.join(temporary, 'mongod.log'));
    const mongo = spawn(process.env.TAMAR_QA_MONGOD || 'C:/Program Files/MongoDB/Server/8.3/bin/mongod.exe',
        ['--dbpath', dbPath, '--port', String(port), '--bind_ip', '127.0.0.1', '--replSet', replicaSet, '--setParameter', 'diagnosticDataCollectionEnabled=false'],
        { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    mongo.stdout.pipe(log); mongo.stderr.pipe(log);
    let client, tests;
    try {
        for (let i = 0; i < 60; i++) {
            try { client = await new MongoClient(`mongodb://127.0.0.1:${port}/?directConnection=true`, { serverSelectionTimeoutMS: 500 }).connect(); break; }
            catch { await client?.close(); client = null; await pause(200); }
        }
        if (!client) throw Error('New owned mongod did not become ready');
        await client.db('admin').command({ replSetInitiate: { _id: replicaSet, members: [{ _id: 0, host: `127.0.0.1:${port}` }] } });
        for (let i = 0; i < 100; i++) { if ((await client.db('admin').command({ hello: 1 })).isWritablePrimary) break; await pause(100); }
        const hello = await client.db('admin').command({ hello: 1 });
        const opts = await client.db('admin').command({ getCmdLineOpts: 1 });
        const databases = (await client.db('admin').admin().listDatabases()).databases;
        if (hello.setName !== replicaSet || !hello.isWritablePrimary || opts.parsed.net.port !== port || path.resolve(opts.parsed.storage.dbPath) !== path.resolve(dbPath)
            || databases.some(row => !['admin', 'config', 'local'].includes(row.name))) throw Error('Fresh ownership verification failed');
        const owner = { runId, uri, port, replicaSet, dbPath, mongoPid: mongo.pid, ownerPid: process.pid, emptyApplicationDatabases: true, normalDatabaseTouched: false };
        const ownership = path.join(temporary, 'ownership.json'); fs.writeFileSync(ownership, JSON.stringify(owner, null, 2));
        fs.writeFileSync(path.join(output, 'isolation.json'), JSON.stringify({ runId, loopbackOnly: true, freshReplicaVerified: true, initialApplicationDatabaseCount: 0, normalDatabaseTouched: false }, null, 2));
        console.log(JSON.stringify({ status: 'fixture-ready', runId, output, temporary }));
        const before = sourceFingerprint(); const testLog = fs.createWriteStream(path.join(output, 'integration.log'));
        const selectedTests = process.argv.slice(2).filter(a => a.endsWith('.js'));
        tests = spawn(process.execPath, ['--test', '--test-concurrency=1', ...(process.argv.includes('--browser') ? ['--test-name-pattern=browser'] : []), ...selectedTests.length ? selectedTests : ['tamar-server/tests/customer-notification-integration.test.js']], {
            cwd: root, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, NODE_ENV: 'test', TEST_MONGODB_URI: uri, TAMAR_TEST_OWNERSHIP: ownership, TAMAR_EMAIL_QA_OUTPUT: output }
        });
        tests.stdout.pipe(process.stdout); tests.stderr.pipe(process.stderr); tests.stdout.pipe(testLog); tests.stderr.pipe(testLog);
        const timer = setTimeout(() => { tests.kill(); }, 240000);
        const code = await new Promise(resolve => tests.once('exit', resolve)); clearTimeout(timer); testLog.end();
        const after = sourceFingerprint(); process.exitCode = code === 0 && before.hash === after.hash ? 0 : code || 1;
        fs.writeFileSync(path.join(output, 'result.json'), JSON.stringify({ runId, passed: process.exitCode === 0, exitCode: code, productionFingerprintBefore: before, productionFingerprintAfter: after, sourceAndBuildStable: before.hash === after.hash, finishedAt: new Date().toISOString() }, null, 2));
    } finally {
        if (tests && tests.exitCode === null) tests.kill();
        if (client) { try { await client.db('admin').command({ shutdown: 1, timeoutSecs: 2 }, { timeoutMS: 5000 }); } catch {} await client.close(); }
        for (let i = 0; i < 30 && mongo.exitCode === null; i++) await pause(100);
        if (mongo.exitCode === null) mongo.kill(); log.end();
        fs.writeFileSync(path.join(output, 'shutdown.json'), JSON.stringify({ ownedMongoStopped: mongo.exitCode !== null || mongo.signalCode !== null, normalDatabaseTouched: false, temporaryDataRetainedOutsideArtifacts: true }, null, 2));
    }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
