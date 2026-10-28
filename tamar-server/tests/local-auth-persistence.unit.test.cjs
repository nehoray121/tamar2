const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');
const { PersistentLocalSessions } = require('../scripts/local-auth/persistentSessions.js');
const { createLocalIdentityProvider } = require('../scripts/local-auth/server.js');

const fixture = () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'tamar-persistence-test-'));
    return { root, sessions: new PersistentLocalSessions({ source: { LOCALAPPDATA: root } }) };
};
const leftovers = sessions => fs.readdirSync(path.dirname(sessions.filePath)).filter(name => name.endsWith('.tmp'));
const cleanup = root => {
    const resolved = path.resolve(root), parent = path.resolve(os.tmpdir());
    assert.equal(path.dirname(resolved), parent);
    assert.ok(path.basename(resolved).startsWith('tamar-persistence-test-'));
    fs.rmSync(resolved, { recursive: true, force: true });
};

test('rename failure removes only its temporary file, preserves committed sessions and original error', () => {
    const { root, sessions } = fixture();
    const token = sessions.create('990000005'), before = fs.readFileSync(sessions.filePath, 'utf8');
    const rename = fs.renameSync, failure = Object.assign(new Error('synthetic rename denied'), { code: 'EACCES' });
    try {
        fs.renameSync = (a, b) => { if (b === sessions.filePath) throw failure; return rename(a, b); };
        assert.throws(() => sessions.create('991000006'), error => error === failure);
        assert.deepEqual(leftovers(sessions), []);
        assert.equal(fs.readFileSync(sessions.filePath, 'utf8'), before);
        assert.ok(sessions.get(token));
    } finally { fs.renameSync = rename; cleanup(root); }
});

test('partial temporary write failure closes and removes the owned file without committing a session', () => {
    const { root, sessions } = fixture(), write = fs.writeFileSync;
    const failure = Object.assign(new Error('synthetic disk full'), { code: 'ENOSPC' });
    try {
        fs.writeFileSync = (...args) => { const result = write(...args); if (typeof args[0] === 'number') throw failure; return result; };
        assert.throws(() => sessions.create('990000005'), error => error === failure);
        assert.equal(fs.existsSync(sessions.filePath), false);
        assert.deepEqual(leftovers(sessions), []);
    } finally { fs.writeFileSync = write; cleanup(root); }
});

test('exclusive-create collision never removes a file this operation did not create', () => {
    const { root, sessions } = fixture(), uuid = crypto.randomUUID;
    const temp = `${sessions.filePath}.${process.pid}.synthetic-collision.tmp`;
    fs.mkdirSync(path.dirname(temp), { recursive: true }); fs.writeFileSync(temp, 'owned sentinel');
    try {
        crypto.randomUUID = () => 'synthetic-collision';
        assert.throws(() => sessions.create('990000005'), { code: 'EEXIST' });
        assert.equal(fs.readFileSync(temp, 'utf8'), 'owned sentinel');
        assert.equal(fs.existsSync(sessions.filePath), false);
    } finally { crypto.randomUUID = uuid; cleanup(root); }
});

test('failed logout commit preserves the session and does not claim successful revocation', () => {
    const { root, sessions } = fixture(), token = sessions.create('990000005'), rename = fs.renameSync;
    try {
        fs.renameSync = (a, b) => { if (b === sessions.filePath) throw Object.assign(new Error('synthetic failure'), { code: 'EPERM' }); return rename(a, b); };
        assert.throws(() => sessions.delete(token), { code: 'EPERM' });
        assert.ok(sessions.get(token)); assert.deepEqual(leftovers(sessions), []);
    } finally { fs.renameSync = rename; cleanup(root); }
});

test('cleanup failure retains the original persistence error and exposes only its classification', () => {
    const { root, sessions } = fixture(), rename = fs.renameSync, unlink = fs.unlinkSync;
    const failure = Object.assign(new Error('synthetic original'), { code: 'EACCES' });
    try {
        fs.renameSync = () => { throw failure; };
        fs.unlinkSync = () => { throw Object.assign(new Error('synthetic cleanup denied'), { code: 'EPERM' }); };
        assert.throws(() => sessions.create('990000005'), error => error === failure && error.cleanupErrorCode === 'EPERM');
        assert.equal(fs.existsSync(sessions.filePath), false);
    } finally { fs.renameSync = rename; fs.unlinkSync = unlink; cleanup(root); }
});

test('HTTP persistence failure stays 500 with no returned session, preserves old access and recovers normally', async () => {
    const { root } = fixture(), rename = fs.renameSync;
    const source = { NODE_ENV: 'development', TAMAR_AUTH_MODE: 'local-personal-number', MONGODB_DATABASE: 'tamar_management', LOCAL_AUTH_HOST: '127.0.0.1', LOCAL_AUTH_PORT: '4100', LOCAL_AUTH_ISSUER: 'http://127.0.0.1:4100/', LOCAL_AUTH_AUDIENCE: 'api://tamar-test', LOCAL_AUTH_CLIENT_ORIGIN: 'http://127.0.0.1:5174', LOCAL_AUTH_TOKEN_TTL_SECONDS: '120', SSO_PERSONAL_NUMBER_CLAIM: 'personal_number', SSO_DISPLAY_NAME_CLAIM: 'name', SSO_PROVIDER_KEY: 'local-development', LOCALAPPDATA: root };
    const provider = await createLocalIdentityProvider({ source });
    await new Promise(resolve => provider.server.listen(0, '127.0.0.1', resolve));
    const url = `http://127.0.0.1:${provider.server.address().port}`;
    const post = async (route, body) => { const res = await fetch(url + route, { method: 'POST', headers: { Origin: source.LOCAL_AUTH_CLIENT_ORIGIN, 'Content-Type': 'application/json' }, body: JSON.stringify(body) }); return { status: res.status, body: await res.json() }; };
    try {
        const first = await post('/session/login', { personalNumber: '990000005' }); assert.equal(first.status, 200);
        fs.renameSync = (a, b) => { if (b === provider.sessions.filePath) throw Object.assign(new Error('synthetic commit denied'), { code: 'EACCES' }); return rename(a, b); };
        const failed = await post('/session/login', { personalNumber: '991000006' });
        assert.equal(failed.status, 500); assert.deepEqual(failed.body, { error: 'TOKEN_ISSUANCE_FAILED' }); assert.deepEqual(leftovers(provider.sessions), []);
        fs.renameSync = rename;
        assert.equal((await post('/session/refresh', { sessionToken: first.body.sessionToken })).status, 200);
        const recovered = await post('/session/login', { personalNumber: '991000006' }); assert.equal(recovered.status, 200);
        const { importJWK, jwtVerify } = await import('jose');
        const verified = await jwtVerify(recovered.body.accessToken, await importJWK(provider.publicJwk, 'RS256'), { issuer: source.LOCAL_AUTH_ISSUER, audience: source.LOCAL_AUTH_AUDIENCE, algorithms: ['RS256'] });
        assert.equal(verified.payload.personal_number, '991000006'); assert.equal('roles' in verified.payload, false); assert.equal(verified.payload.exp - verified.payload.iat, 120);
        assert.equal((await post('/session/logout', { sessionToken: recovered.body.sessionToken })).status, 200);
        assert.equal((await post('/session/refresh', { sessionToken: recovered.body.sessionToken })).status, 401);
    } finally { fs.renameSync = rename; await new Promise(resolve => provider.server.close(resolve)); cleanup(root); }
});

test('local issuer HTTP preflight preserves origin boundaries and existing sessions', { timeout: 20000 }, async (t) => {
    const mongoose = require('mongoose');
    const temporaryParent = fs.realpathSync(os.tmpdir());
    const root = fs.mkdtempSync(path.join(temporaryParent, 'tamar-issuer-preflight-test-'));
    const owner = { pid: process.pid, nonce: crypto.randomUUID() };
    fs.writeFileSync(path.join(root, 'owner.json'), JSON.stringify(owner), { flag: 'wx' });
    let provider;
    t.after(async () => {
        if (provider?.server.listening) {
            await new Promise((resolve, reject) => {
                const timer = setTimeout(() => reject(new Error('Owned issuer close deadline')), 3000);
                provider.server.close((error) => {
                    clearTimeout(timer);
                    if (error) reject(error); else resolve();
                });
                provider.server.closeAllConnections();
            });
        }
        if (provider) {
            assert.equal(provider.server.listening, false);
            assert.equal(provider.server.address(), null);
        }
        assert.equal(path.dirname(path.resolve(root)), temporaryParent);
        assert.ok(path.basename(root).startsWith('tamar-issuer-preflight-test-'));
        assert.equal(fs.realpathSync(root), root);
        assert.equal(fs.lstatSync(root).isSymbolicLink(), false);
        assert.deepEqual(JSON.parse(fs.readFileSync(path.join(root, 'owner.json'))), owner);
        const rejectLinks = (directory) => {
            for (const entry of fs.readdirSync(directory)) {
                const item = path.join(directory, entry), stat = fs.lstatSync(item);
                assert.equal(stat.isSymbolicLink(), false);
                if (stat.isDirectory()) rejectLinks(item); else assert.ok(stat.isFile());
            }
        };
        rejectLinks(root);
        fs.rmSync(root, { recursive: true });
    });
    const source = {
        NODE_ENV: 'development', TAMAR_AUTH_MODE: 'local-personal-number',
        MONGODB_DATABASE: 'tamar_management', LOCALAPPDATA: root,
        LOCAL_AUTH_HOST: '127.0.0.1', LOCAL_AUTH_PORT: '45103',
        LOCAL_AUTH_ISSUER: 'http://127.0.0.1:45103/',
        LOCAL_AUTH_AUDIENCE: 'api://tamar-preflight-test',
        LOCAL_AUTH_CLIENT_ORIGIN: 'http://127.0.0.1:45104', LOCAL_AUTH_TOKEN_TTL_SECONDS: '120'
    };
    assert.equal(Object.hasOwn(source, 'MONGODB_URI'), false);
    assert.ok(mongoose.connections.every(connection => connection.readyState === 0));
    provider = await createLocalIdentityProvider({ source });
    const retainedSession = provider.sessions.create('990000005');
    const sessionBytes = fs.readFileSync(provider.sessions.filePath);
    await new Promise((resolve, reject) => {
        provider.server.once('error', reject);
        provider.server.listen(0, '127.0.0.1', resolve);
    });
    const address = provider.server.address();
    assert.equal(address.address, '127.0.0.1');
    assert.ok(address.port > 0 && ![4000, 4100, 5173, 27017].includes(address.port));
    const cases = [
        { name: 'allowed origin receives exact preflight headers and no credential', origin: source.LOCAL_AUTH_CLIENT_ORIGIN, status: 204 },
        { name: 'foreign origin is denied without CORS permission or credential', origin: 'http://127.0.0.1:45105', status: 403 },
        { name: 'missing origin is denied without CORS permission or credential', origin: null, status: 403 }
    ];
    for (const scenario of cases) {
        await t.test(scenario.name, async () => {
            const headers = { 'Content-Type': 'application/json', Connection: 'close' };
            if (scenario.origin !== null) headers.Origin = scenario.origin;
            const response = await fetch(`http://127.0.0.1:${address.port}/session/login`, {
                method: 'OPTIONS', headers, body: JSON.stringify({ personalNumber: '991000006' }),
                signal: AbortSignal.timeout(3000)
            });
            assert.equal(response.status, scenario.status);
            assert.equal(response.headers.get('set-cookie'), null);
            const body = await response.text();
            if (scenario.status === 204) {
                assert.equal(body, '');
                assert.equal(response.headers.get('access-control-allow-origin'), source.LOCAL_AUTH_CLIENT_ORIGIN);
                assert.equal(response.headers.get('vary'), 'Origin');
                assert.equal(response.headers.get('access-control-allow-methods'), 'POST, GET, OPTIONS');
                assert.equal(response.headers.get('access-control-allow-headers'), 'content-type');
            } else {
                assert.deepEqual(JSON.parse(body), { error: 'ORIGIN_NOT_ALLOWED' });
                for (const name of ['access-control-allow-origin', 'access-control-allow-methods', 'access-control-allow-headers']) {
                    assert.equal(response.headers.get(name), null);
                }
                assert.equal(response.headers.get('cache-control'), 'no-store');
            }
            assert.deepEqual(fs.readFileSync(provider.sessions.filePath), sessionBytes);
            assert.equal(provider.sessions.get(retainedSession).personalNumber, '990000005');
            assert.deepEqual(fs.readdirSync(path.dirname(provider.sessions.filePath)), ['local-auth-sessions-v1.json']);
            assert.ok(mongoose.connections.every(connection => connection.readyState === 0));
        });
    }
});
