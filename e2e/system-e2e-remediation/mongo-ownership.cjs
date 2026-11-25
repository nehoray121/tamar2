'use strict';
// Acceptance harness only. An approved test runtime must be identified explicitly.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
function failure(code) { const error = new Error(code); error.code = code; return error; }
function inspectMongoExecutable(approved) {
    if (!approved || typeof approved.executable !== 'string' || !path.isAbsolute(approved.executable) ||
        !/^[a-f0-9]{64}$/.test(approved.sha256 || '')) throw failure('APPROVED_MONGO_IDENTITY_REQUIRED');
    const executable = fs.realpathSync.native(approved.executable);
    if (!fs.statSync(executable).isFile()) throw failure('APPROVED_MONGO_NOT_FILE');
    const sha256 = crypto.createHash('sha256').update(fs.readFileSync(executable)).digest('hex');
    if (sha256 !== approved.sha256) throw failure('APPROVED_MONGO_HASH_MISMATCH');
    return Object.freeze({ executable, sha256 });
}
function mongoEnvironment(parent = process.env) {
    const allowed = new Set(['systemroot', 'windir', 'comspec', 'temp', 'tmp', 'tmpdir', 'home', 'userprofile', 'path', 'pathext', 'lang', 'lc_all']);
    return Object.fromEntries(Object.entries(parent).filter(([key]) => allowed.has(key.toLowerCase())));
}
function assertAlive(child) {
    if (!child || !Number.isSafeInteger(child.pid) || child.pid <= 0 || child.exitCode !== null ||
        child.signalCode !== null || child.killed) throw failure('OWNED_MONGO_CHILD_NOT_ALIVE');
}
async function replicaStatus(admin) {
    try { return await admin.command({ hello: 1 }, { maxTimeMS: 2000 }); }
    catch (error) {
        if (error.code !== 59) throw error;
        const legacy = await admin.command({ isMaster: 1 }, { maxTimeMS: 2000 });
        return { ...legacy, isWritablePrimary: legacy.ismaster === true };
    }
}
async function verifyOwnedMongo(client, child, expected, { primary = false } = {}) {
    assertAlive(child);
    const admin = client.db('admin');
    const options = await admin.command({ getCmdLineOpts: 1 }, { maxTimeMS: 2000 });
    const status = await admin.command({ serverStatus: 1 }, { maxTimeMS: 2000 });
    const parsed = options.parsed;
    // MongoDB reports the CLI spelling as replSet and the configuration spelling
    // as replSetName. Every reported alias must name the exact owned replica.
    const replication = parsed?.replication;
    const replicaNames = replication && typeof replication === 'object' && !Array.isArray(replication)
        ? ['replSetName', 'replSet'].filter(key => Object.hasOwn(replication, key)).map(key => replication[key])
        : [];
    const replicaMatches = typeof expected.replicaSet === 'string' && expected.replicaSet.length > 0 &&
        replicaNames.length > 0 && replicaNames.every(name => name === expected.replicaSet);
    if (!parsed || typeof parsed.storage?.dbPath !== 'string' || !path.isAbsolute(parsed.storage.dbPath) ||
        fs.realpathSync.native(parsed.storage.dbPath) !== fs.realpathSync.native(expected.dbPath) ||
        parsed.net?.port !== expected.port || parsed.net?.bindIp !== '127.0.0.1' ||
        !replicaMatches || Number(status.pid) !== child.pid) {
        throw failure('OWNED_MONGO_LIVE_IDENTITY_MISMATCH');
    }
    if (primary) {
        const hello = await replicaStatus(admin);
        const host = `127.0.0.1:${expected.port}`;
        if (!hello.isWritablePrimary || hello.setName !== expected.replicaSet || hello.me !== host ||
            !Array.isArray(hello.hosts) || hello.hosts.length !== 1 || hello.hosts[0] !== host) {
            throw failure('OWNED_MONGO_PRIMARY_MISMATCH');
        }
    }
    assertAlive(child);
    return { mongoPid: Number(status.pid), dbPath: expected.dbPath, port: expected.port, replicaSet: expected.replicaSet, primary };
}
async function requireEmptyApplicationDatabases(client) {
    const result = await client.db('admin').admin().listDatabases({ maxTimeMS: 2000 });
    if (result.databases.some(database => !['admin', 'config', 'local'].includes(database.name))) {
        throw failure('OWNED_MONGO_NOT_EMPTY');
    }
}
async function waitForPrimary(client, child, expected, { attempts = 100, sleep = ms => new Promise(resolve => setTimeout(resolve, ms)), stopped = () => false } = {}) {
    if (!Number.isInteger(attempts) || attempts < 1 || attempts > 100) throw failure('INVALID_PRIMARY_WAIT_BOUND');
    for (let attempt = 0; attempt < attempts; attempt++) {
        assertAlive(child);
        if (stopped()) throw failure('OWNED_MONGO_START_CANCELLED');
        const hello = await replicaStatus(client.db('admin'));
        if (hello.isWritablePrimary) return verifyOwnedMongo(client, child, expected, { primary: true });
        if (attempt + 1 < attempts) await sleep(200);
    }
    throw failure('OWNED_MONGO_PRIMARY_TIMEOUT');
}
module.exports = { inspectMongoExecutable, mongoEnvironment, assertAlive, verifyOwnedMongo, requireEmptyApplicationDatabases, waitForPrimary };
