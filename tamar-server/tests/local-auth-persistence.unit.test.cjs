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
