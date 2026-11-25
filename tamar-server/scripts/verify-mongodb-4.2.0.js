'use strict';

// Offline runner: supply an exact mongod binary. Never accepts a database URI.
// Optional arguments after -- are passed to Node with tamar-server as cwd.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { spawn, execFileSync } = require('node:child_process');
const { setTimeout: sleep } = require('node:timers/promises');
const mongoose = require('mongoose');
const { readReplicaStatus } = require('../src/infrastructure/database/readReplicaStatus.js');

async function freePort() {
    const server = net.createServer();
    await new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(0, '127.0.0.1', resolve);
    });
    const port = server.address().port;
    await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
    assert.notEqual(port, 27017);
    return port;
}

async function run() {
    const [executable, separator, ...args] = process.argv.slice(2);
    if (!executable || (separator !== undefined && (separator !== '--' || !args.length))) {
        throw Error('Usage: node scripts/verify-mongodb-4.2.0.js "path/to/mongod.exe" [-- Node arguments]');
    }
    const binary = fs.realpathSync(executable);
    const version = execFileSync(binary, ['--version'], { encoding: 'utf8', windowsHide: true });
    assert.match(version, /^db version v4\.2\.0\s*$/m, 'An exact 4.2.0 binary is required');
    const serverRoot = path.resolve(__dirname, '..');
    const runId = randomUUID().replace(/-/g, '').slice(0, 12);
    const replicaSet = 'migration_check_' + runId;
    const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'tamar-420-'));
    const dbPath = path.join(temporary, 'data');
    const ownership = path.join(temporary, 'ownership.json');
    fs.mkdirSync(dbPath);
    const port = await freePort();
    const host = '127.0.0.1:' + port;
    const uri = 'mongodb://' + host + '/?replicaSet=' + replicaSet + '&directConnection=true';
    const daemon = spawn(binary, ['--dbpath', dbPath, '--bind_ip', '127.0.0.1', '--port', String(port),
        '--replSet', replicaSet, '--oplogSize', '64', '--wiredTigerCacheSizeGB', '0.25',
        '--logpath', path.join(temporary, 'mongod.log')], { windowsHide: true, stdio: 'ignore' });
    const exited = new Promise(resolve => daemon.once('close', resolve));
    let failure;
    daemon.once('error', error => { failure = error; });
    let client, child;
    const interrupt = () => { failure = Error('Interrupted'); child?.kill(); daemon.kill(); };
    process.once('SIGINT', interrupt);
    process.once('SIGTERM', interrupt);
    try {
        for (let i = 0; i < 60; i++) {
            if (failure) throw failure;
            assert.equal(daemon.exitCode, null, 'mongod exited during startup. See ' + temporary);
            client = new mongoose.mongo.MongoClient('mongodb://' + host + '/?directConnection=true', {
                serverSelectionTimeoutMS: 500, connectTimeoutMS: 500
            });
            try { await client.connect(); break; }
            catch (error) {
                await client.close(); client = null;
                if (i === 59) throw error;
                await sleep(100);
            }
        }
        const admin = client.db('admin');
        // Prove that the listener belongs to our fresh child before replica initialization.
        const status = await admin.command({ serverStatus: 1 });
        const { parsed } = await admin.command({ getCmdLineOpts: 1 });
        assert.equal(Number(status.pid), daemon.pid);
        assert.equal(fs.realpathSync(parsed.storage.dbPath), fs.realpathSync(dbPath));
        assert.equal(parsed.net.port, port);
        assert.equal(parsed.net.bindIp, '127.0.0.1');
        assert.equal(parsed.replication.replSet ?? parsed.replication.replSetName, replicaSet);
        const build = await admin.command({ buildInfo: 1 });
        assert.equal(build.version, '4.2.0');
        await admin.command({ replSetInitiate: { _id: replicaSet, members: [{ _id: 0, host }] } });
        let primary;
        for (let i = 0; i < 100; i++) {
            primary = await readReplicaStatus(admin);
            if (primary.isWritablePrimary) break;
            await sleep(200);
        }
        assert.equal(primary.isWritablePrimary, true);
        assert.equal(primary.setName, replicaSet);
        assert.deepEqual(primary.hosts, [host]);
        const { featureCompatibilityVersion: fcv } = await admin.command({ getParameter: 1, featureCompatibilityVersion: 1 });
        assert.equal(fcv.version, '4.2');
        const databases = (await admin.admin().listDatabases()).databases;
        assert.deepEqual(databases.filter(db => !['admin', 'local', 'config'].includes(db.name)), []);
        fs.writeFileSync(ownership, JSON.stringify({ runId, uri, port, replicaSet, dbPath, temporary,
            mongoPid: daemon.pid, ownerPid: process.pid, emptyApplicationDatabases: true, normalDatabaseTouched: false }),
            { flag: 'wx' });
        const driver = require(require.resolve('mongodb/package.json', { paths: [path.dirname(require.resolve('mongoose'))] }));
        console.log(JSON.stringify({ node: process.version, mongoose: mongoose.version, driver: driver.version,
            mongod: build.version, gitVersion: build.gitVersion, featureCompatibilityVersion: fcv.version,
            replicaSet, members: primary.hosts.length, maxWireVersion: primary.maxWireVersion, evidence: temporary }));
        const command = args.length ? args : ['--test', 'tests/mongodb-4.2-queries.integration.test.cjs'];
        child = spawn(process.execPath, command, { cwd: serverRoot, stdio: 'inherit', windowsHide: true, env: {
            ...process.env, NODE_ENV: 'test', NODE_OPTIONS: '', TEST_MONGODB_URI: uri, MONGODB_URI: uri,
            MONGODB_DATABASE: 'tamar_management', TAMAR_TEST_OWNERSHIP: ownership,
            TAMAR_MIGRATION_TEST_OWNER: ownership, TAMAR_EMAIL_QA_OUTPUT: temporary, TAMAR_ITZI_TEST_OUTPUT: temporary
        } });
        const code = await new Promise((resolve, reject) => {
            child.once('error', reject); child.once('exit', resolve);
        });
        assert.equal(code, 0, 'Validation command failed');
    } finally {
        await client?.close();
        // Terminate the process handle we started, never issue shutdown to a network address.
        if (daemon.exitCode === null && daemon.signalCode === null) daemon.kill();
        await exited;
        process.removeListener('SIGINT', interrupt);
        process.removeListener('SIGTERM', interrupt);
        if (fs.realpathSync(dbPath) === path.join(fs.realpathSync(temporary), 'data')) {
            fs.rmSync(dbPath, { recursive: true, maxRetries: 3, retryDelay: 150 });
        }
    }
}

run().catch(error => { console.error(error.message); process.exitCode = 1; });
