const assert = require('node:assert/strict');
const { createHmac, randomBytes, randomUUID } = require('node:crypto');
const { mkdtemp, writeFile, rm } = require('node:fs/promises');
const { createServer, request: proxyRequest } = require('node:http');
const { once } = require('node:events');
const { tmpdir } = require('node:os');
const path = require('node:path');
const { before, after, test } = require('node:test');
const { connectTestDatabase, clearTestCollections, dropAndDisconnectTestDatabase } = require('./helpers/testDatabase.js');
const { createTestConfig, createAuthConfig } = require('./helpers/authFixture.js');
const createServiceContainer = require('../src/infrastructure/bootstrap/createServiceContainer.js');
const createApp = require('../src/app.js');
const { initializeSocket, closeSocket } = require('../src/infrastructure/socket/initializeSocket.js');
const { loadEnvironment } = require('../src/config/env.js');
const { requireIisPipe } = require('../src/shared/auth/windowsTransport.js');
const { createIisLoginListener } = require('../src/shared/auth/iisWindowsLogin.js');
const { WindowsIdentityService } = require('../src/shared/auth/WindowsIdentityService.js');

const logger = { info() {}, warn() {}, error() {}, debug() {} };
const key = randomBytes(32);
const origin = 'https://sharepoint.example.test';
const route = '/api/auth/me';
const actor = (index) => {
    const sid = 'S-1-5-21-100-200-300-' + (1000 + index);
    return {
        sid, directorySid: sid, account: 'LAB\\' + String(index).padStart(7, '0'), username: String(index).padStart(7, '0'),
        personalNumber: String(index).padStart(7, '0'), displayName: 'Test ' + index,
        firstName: 'Test', lastName: String(index), authenticationType: 'Kerberos', nativeAuth: 'Negotiate'
    };
};
const actors = Array.from({ length: 8 }, (_, index) => actor(index + 1));
const extraNumbers = ['1234567', 'S1234567', 'AB123456', '00123456', '123ABC45', 'aB123456', '12345678', 'ABCDEF'];
const proofFor = (url, method, identity) => {
    const payload = Buffer.from(JSON.stringify({
        ...identity, version: 2, time: Date.now(), nonce: randomBytes(16).toString('hex')
    })).toString('base64');
    const signature = createHmac('sha256', key).update(`TAMAR-WINDOWS-2\n${method}\n${url}\n${payload}`).digest('hex');
    return payload + '.' + signature;
};
let server, io, base, directory, config, services, room, users;
let sessionClock = Date.now();
const windowsHeaders = identity => identity ? {
    'X-Iisnode-Logon_User': identity.account, 'X-Iisnode-Auth_Type': identity.nativeAuth
} : {};
const cookieOf = response => response.headers.get('set-cookie')?.split(';', 1)[0];

before(async () => {
    await connectTestDatabase();
    await clearTestCollections();
    directory = await mkdtemp(path.join(tmpdir(), 'tamar-wia-test-'));
    const keyPath = path.join(directory, 'bridge.key');
    await writeFile(keyPath, key.toString('base64'));
    config = createTestConfig(createAuthConfig({
        mode: 'windows', windows: { domain: 'LAB', keyPath, replayDirectory: directory, trustBoundaryVerified: true, tokenTtlSeconds: 60, sessionMaxSeconds: 600 }
    }));
    config.clientOrigins = [origin];
    services = createServiceContainer({ config, logger });
    services.auth.windowsSessionService = require('../src/shared/auth/WindowsSessionService.js')({
        config: config.auth.windows, signingKey: config.auth.identitySigningKey,
        identityService: services.auth.windowsIdentityService, now: () => sessionClock
    });
    const manager = services.organization.managementService;
    const system = await manager.createSystem({ key: 'wia-system', name: 'WIA System' });
    const environment = await manager.createEnvironment({ systemId: system._id, key: 'wia-env', name: 'WIA Environment' });
    const sub = await manager.createSubEnvironment({
        systemId: system._id, environmentId: environment._id, key: 'wia-sub', name: 'WIA Sub Environment'
    });
    room = await manager.createRoom({
        systemId: system._id, environmentId: environment._id, subEnvironmentId: sub._id, key: 'wia-room', name: 'WIA Room'
    });
    users = [];
    for (const [index, role] of ['ROOM_USER', 'ROOM_MANAGER', 'ENVIRONMENT_ADMIN', 'SUPER_ADMIN', 'SYSTEM_ADMIN', '', ''].entries()) {
        const user = await services.userRepository.create({
            personalNumber: actors[index].personalNumber, displayName: actors[index].displayName, isActive: index !== 6,
            externalIdentity: { provider: 'previous-provider', subject: 'fixture-' + index }
        });
        users.push(user);
        if (!role) continue;
        const targets = {
            ROOM_USER: ['ROOM', room._id], ROOM_MANAGER: ['ROOM', room._id],
            SYSTEM_ADMIN: ['SUB_ENVIRONMENT', sub._id], ENVIRONMENT_ADMIN: ['ENVIRONMENT', environment._id],
            SUPER_ADMIN: ['SYSTEM', system._id]
        };
        const [scopeType, scopeId] = targets[role];
        await services.membershipRepository.create({
            userId: user._id, role, scopeType, scopeId, systemId: system._id, assignedBy: user._id, isActive: true,
            ...(scopeType !== 'SYSTEM' ? { environmentId: environment._id } : {}),
            ...(['ROOM', 'SUB_ENVIRONMENT'].includes(scopeType) ? { subEnvironmentId: sub._id } : {}),
            ...(scopeType === 'ROOM' ? { roomId: room._id } : {})
        });
    }
    for (const personalNumber of extraNumbers) {
        const user = await services.userRepository.create({
            personalNumber, displayName: 'Test number ' + personalNumber, isActive: true
        });
        await services.membershipRepository.create({
            userId: user._id, role: 'ROOM_USER', scopeType: 'ROOM', scopeId: room._id,
            systemId: system._id, environmentId: environment._id, subEnvironmentId: sub._id,
            roomId: room._id, assignedBy: users[1]._id, isActive: true
        });
    }
    server = createServer(createApp({ config, services, logger }));
    io = initializeSocket({ httpServer: server, services, config, logger });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    base = 'http://127.0.0.1:' + server.address().port;
});
after(async () => {
    await closeSocket(io);
    if (directory) await rm(directory, { recursive: true, force: true });
    await dropAndDisconnectTestDatabase();
});

const request = async (url, { method = 'GET', identity, headers = {}, body, proof, cookie, requestOrigin = origin, csrf = true } = {}) => {
    const signed = proof || (identity && proofFor(url, method, identity));
    return fetch(base + url, { method, headers: {
        Origin: requestOrigin, ...(csrf && method === 'POST' ? { 'X-Tamar-Request': '1' } : {}),
        ...windowsHeaders(identity), ...(cookie ? { Cookie: cookie } : {}),
        ...(signed ? { 'X-Tamar-Windows-Proof': signed } : {}),
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...headers
    }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
};

test('Windows HTTP uses real Mongo users and scope rules, retaining previous bindings', async () => {
    for (const [index, role] of ['ROOM_USER', 'ROOM_MANAGER', 'ENVIRONMENT_ADMIN', 'SUPER_ADMIN', 'SYSTEM_ADMIN'].entries()) {
        const result = await request(route, { method: 'POST', identity: actors[index] });
        assert.equal(result.status, 200);
        assert.equal(result.headers.get('cache-control'), 'no-store');
        const { data } = await result.json();
        assert.equal(data.authenticationMode, 'windows');
        assert.equal(data.status, 'AUTHORIZED');
        assert.equal(data.user.id, String(users[index]._id));
        assert.equal(data.memberships[0].role, role);
    }
    const login = await request(route, { method: 'POST', identity: actors[0] });
    const profile = await request('/api/me', { identity: actors[0], cookie: cookieOf(login) });
    assert.deepEqual(await profile.json(), {
        username: '0000001', personalNumber: '0000001', displayName: 'Test 1', firstName: '', lastName: ''
    });
    const saved = await services.userRepository.findById(users[0]._id, { includeIdentityProtection: true });
    assert.equal(saved.externalIdentity.provider, 'previous-provider');
    for (const [index, reason] of [[5, 'NO_ACTIVE_MEMBERSHIPS'], [7, 'USER_NOT_PROVISIONED']]) {
        const result = await request(route, { method: 'POST', identity: actors[index] });
        assert.equal((await result.json()).data.reason, reason);
    }
    assert.equal((await request(route, { method: 'POST', identity: actors[6] })).status, 403);
    assert.equal(await services.userRepository.findByPersonalNumber(actors[7].personalNumber), null);
});

test('browser values and promoted headers cannot authenticate or elevate another actor', async () => {
    const impostor = { personalNumber: actors[3].personalNumber, sid: actors[3].sid, username: actors[3].username, role: 'SUPER_ADMIN' };
    const headers = {
        'X-Iisnode-Logon_User': actors[3].account, 'X-Iisnode-Auth_User': actors[3].account,
        'X-Iisnode-Auth_Type': 'Negotiate', 'X-Tamar-Personal-Number': actors[3].personalNumber
    };
    const unsigned = await request(route, { method: 'POST', body: impostor, headers });
    assert.equal(unsigned.status, 401);
    assert.equal((await request(route, { method: 'POST', identity: actors[0], body: impostor, headers })).status, 401);
    const result = await request(route, { method: 'POST', identity: actors[0], body: impostor });
    assert.equal((await result.json()).data.user.id, String(users[0]._id));
    for (const account of ['OTHER\\0000001', 'LAB\\', 'LAB\\tester-1', 'LAB\\ 0000001']) {
        assert.equal((await request(route, { method: 'POST', identity: { ...actors[0], account } })).status, 401);
    }
    assert.equal((await request(route, { method: 'POST', identity: actors[0],
        headers: { 'X-Iisnode-Auth_User': actors[3].account } })).status, 401);
    assert.equal((await request(route, { method: 'POST', identity: actors[0],
        headers: { 'X-Iisnode-Logon_User': '', 'X-Iisnode-Auth_User': actors[0].account } })).status, 200);
    const { singleHeader } = require('../src/shared/auth/windowsIdentityReader.js');
    assert.throws(() => singleHeader({ headers: { 'x-iisnode-auth_user': actors[0].account },
        rawHeaders: ['X-Iisnode-Auth_User', actors[0].account, 'x-iisnode-auth_user', actors[0].account] }, 'x-iisnode-auth_user'),
    { code: 'WINDOWS_AUTHENTICATION_REQUIRED' });
});

test('Windows cookie and auth/me preserve letters, case and leading zeros', async () => {
    for (const [index, number] of extraNumbers.entries()) {
        const identity = { ...actor(20 + index), account: 'LAB\\' + number };
        const withoutCookie = await request(route, { identity });
        assert.equal(withoutCookie.status, 401);
        assert.equal(withoutCookie.headers.get('www-authenticate'), null);
        assert.equal((await withoutCookie.json()).error.code, 'WINDOWS_SESSION_REQUIRED');
        const login = await request(route, { method: 'POST', identity });
        assert.equal(login.status, 200);
        const cookie = cookieOf(login);
        assert.ok(cookie);
        assert.equal((await login.json()).data.user.personalNumber, number);
        const current = await request(route, { identity, cookie });
        assert.equal(current.status, 200);
        assert.equal((await current.json()).data.user.personalNumber, number);
    }
});

test('organizational iisnode pipe exchanges a verified identity for a JWT and supports renew, auth/me and logout',
    { skip: process.platform !== 'win32' }, async t => {
        const key = randomBytes(32).toString('hex');
        const pipe = '\\\\.\\pipe\\' + randomUUID();
        const verifiedConfig = {
            ...config,
            auth: {
                ...config.auth, mode: 'verified_personal_number', windows: undefined, tokenMaxLength: 4096,
                personalNumberSession: { signingKey: randomBytes(32).toString('base64'), ttlSeconds: 60, maxSeconds: 600 }
            },
            itzi: { enabled: false }
        };
        const verifiedServices = createServiceContainer({ config: verifiedConfig, logger });
        const server = createServer(createApp({ config: verifiedConfig, services: verifiedServices, logger }));
        createIisLoginListener({ pipe, iisnodeVersion: 'fixture', domain: 'LAB', key }).attachTo(server);
        server.listen(pipe);
        await once(server, 'listening');
        t.after(() => new Promise(resolve => server.close(resolve)));

        function call(path, { method = 'GET', number, token, body, trusted = true, overrides = {}, agent = false } = {}) {
            return new Promise((resolve, reject) => {
                const headers = { Origin: origin };
                if (number) Object.assign(headers, {
                    'X-Iisnode-Auth_User': 'LAB\\' + number, 'X-Iisnode-Logon_User': 'LAB\\' + number,
                    'X-Iisnode-Auth_Type': 'Negotiate', 'X-Tamar-IIS-Identity-Key': trusted ? key : '0'.repeat(64)
                });
                if (token) headers['X-Tamar-Access-Token'] = token;
                if (body) Object.assign(headers, { 'Content-Type': 'text/plain', 'Content-Length': Buffer.byteLength(body) });
                for (const [name, value] of Object.entries(overrides)) {
                    if (value === null) delete headers[name];
                    else headers[name] = value;
                }
                const request = proxyRequest({ socketPath: pipe, path, method, headers, agent }, response => {
                    let text = '';
                    response.on('data', data => { text += data; });
                    response.on('end', () => resolve({ status: response.statusCode, headers: response.headers, body: JSON.parse(text) }));
                });
                request.on('error', reject);
                request.end(body);
            });
        }

        await t.test('separate simultaneous users and sequential identities on a pooled pipe', async () => {
            const agent = new (require('node:http').Agent)({ keepAlive: true, maxSockets: 2 });
            const users = ['00123456', 'ABCDEF'];
            try {
                const sessions = await Promise.all(users.map(async (number, i) => {
                    const login = await call(route, { method: 'POST', agent, number,
                        overrides: { 'X-Iisnode-Auth_Type': i ? 'NTLM' : 'Kerberos' } });
                    assert.equal(login.status, 200);
                    const { actorId, user, accessToken } = login.body.data;
                    assert.equal(user.personalNumber, number);
                    assert.equal(actorId, user.id);
                    return { actorId, number, token: accessToken };
                }));
                assert.notEqual(sessions[0].actorId, sessions[1].actorId);
                for (let round = 0; round < 4; round++) {
                    await Promise.all(sessions.map(async session => {
                        const me = await call(route, { agent, token: session.token });
                        assert.equal(me.body.data.user.id, session.actorId);
                        assert.equal(me.body.data.user.personalNumber, session.number);
                        const renewed = await call('/api/auth/renew', { agent, method: 'POST', body: session.token, number: session.number });
                        assert.equal(renewed.status, 200);
                        assert.equal(renewed.body.data.actorId, session.actorId);
                        assert.equal(renewed.body.data.user.personalNumber, session.number);
                        session.token = renewed.body.data.accessToken;
                    }));
                    sessions.reverse();
                }
                assert.equal((await call('/api/auth/logout', { method: 'POST', token: sessions[0].token })).status, 200);
                assert.equal((await call(route, { token: sessions[0].token })).status, 401);
                assert.equal((await call(route, { token: sessions[1].token })).body.data.user.personalNumber, sessions[1].number);
            } finally { agent.destroy(); }
        });
        await t.test('missing, ambiguous or conflicting promoted identity and untrusted proof fail closed', async () => {
            for (const overrides of [
                { 'X-Iisnode-Auth_User': null }, { 'X-Iisnode-Logon_User': null }, { 'X-Iisnode-Auth_Type': null },
                { 'X-Iisnode-Auth_Type': 'Basic' }, { 'X-Iisnode-Logon_User': 'LAB\\00123456' },
                { 'X-Iisnode-Logon_User': 'LAB\\aB123456' }, { 'X-Iisnode-Auth_User': ['LAB\\AB123456', 'LAB\\AB123456'] },
                { 'X-Tamar-IIS-Identity-Key': null, 'X-Tamar-Personal-Number': 'AB123456' },
                { 'X-Tamar-IIS-Identity-Key': [key, key] }
            ]) {
                const result = await call(route, { method: 'POST', number: 'AB123456', overrides });
                assert.equal(result.status, 401);
                assert.equal(result.body.data?.accessToken, undefined);
            }
        });
        const supplied = await call(route, { method: 'POST', number: extraNumbers[0], body: extraNumbers[1] });
        assert.equal(supplied.status, 400);
        assert.equal(supplied.body.error.code, 'LOGIN_BODY_NOT_ACCEPTED');
        for (const number of extraNumbers) {
            const login = await call(route, { method: 'POST', number });
            assert.equal(login.status, 200);
            assert.equal(login.body.data.authenticationMode, 'verified_personal_number');
            assert.equal(login.body.data.user.personalNumber, number);
            const token = login.body.data.accessToken;
            assert.match(token, /^[\w-]+\.[\w-]+\.[\w-]+$/);
            const current = await call(route, { token });
            assert.equal(current.status, 200);
            assert.equal(current.body.data.user.personalNumber, number);
            const changed = await call('/api/auth/renew', {
                method: 'POST', body: token, number: number === extraNumbers[0] ? extraNumbers[1] : extraNumbers[0]
            });
            assert.equal(changed.status, 403);
            assert.equal(changed.body.error.code, 'ORGANIZATIONAL_IDENTITY_CHANGED');
            assert.equal((await call('/api/auth/renew', { method: 'POST', body: token, number })).status, 200);
            assert.equal((await call('/api/auth/logout', { method: 'POST', token })).status, 200);
            assert.equal((await call(route, { token })).body.error.code, 'ACCOUNT_SESSION_REVOKED');
        }
        for (const denied of [await call(route), await call(route, { token: 'bad' }),
            await call(route, { method: 'POST', number: extraNumbers[1], trusted: false })]) {
            assert.equal(denied.status, 401);
            assert.equal(denied.headers['www-authenticate'], undefined);
        }
        assert.equal((await call(route, { method: 'POST', number: 'UNPROVISIONED' })).status, 403);
    });

test('Tamar auth/me remains available while IT-Zi waits on its directory',
    { skip: process.platform !== 'win32', timeout: 10000 }, async t => {
        const key = randomBytes(32).toString('hex');
        const pipe = '\\\\.\\pipe\\' + randomUUID();
        let enterDirectory;
        const entered = new Promise(done => { enterDirectory = done; });
        let finishDirectory;
        const directoryLookup = new Promise(done => { finishDirectory = done; });
        const login = await request(route, { method: 'POST', identity: actors[0] });
        const cookie = cookieOf(login);
        const native = require('../src/modules/itzi/http/iisNativeConnection.js').createIisNativeGate(
            { config: { enabled: true } }, {
                env: { NODE_ENV: 'production', AUTH_MODE: 'verified_personal_number', IISNODE_VERSION: 'fixture',
                    TAMAR_WINDOWS_AUTH_DOMAIN: 'LAB', TAMAR_IIS_IDENTITY_KEY: key },
                readProfile: () => ({ clientId: 'a'.repeat(24), domain: 'LAB', host: 'test.invalid', stage: 'pilot',
                    accounts: new Map([['S1234567', { scopes: ['intake:write'] }]]) }),
                resolveAccount: async () => {
                    enterDirectory();
                    await directoryLookup;
                    throw new (require('../src/shared/errors/AppError.js'))({
                        statusCode: 503, code: 'ITZI_IIS_DIRECTORY_UNAVAILABLE', message: 'Directory unavailable'
                    });
                }
            }
        );
        const listener = require('../src/shared/auth/getVerifiedWindowsPersonalNumber.js');
        const pendingServer = createServer((req, res) => {
            req.originalUrl = req.url;
            native(req, res, error => {
                res.statusCode = error.statusCode;
                res.end(error.code);
            });
        });
        listener.createIisWindowsIdentityListener({ pipe, iisnodeVersion: 'fixture', domain: 'LAB', key }).attachTo(pendingServer);
        pendingServer.listen(pipe);
        await once(pendingServer, 'listening');
        t.after(() => new Promise(resolve => pendingServer.close(resolve)));
        const outcome = new Promise((resolve, reject) => {
            const req = proxyRequest({ socketPath: pipe, method: 'POST', agent: false, path: '/api/integrations/itzi/v2/intake-requests',
                headers: { Host: 'test.invalid', 'X-Tamar-IIS-Identity-Key': key, 'X-Iisnode-Auth_Type': 'Negotiate',
                    'X-Iisnode-Auth_User': 'LAB\\S1234567', 'X-Iisnode-Logon_User': 'LAB\\S1234567' } }, res => {
                res.resume();
                res.on('end', () => resolve(res.statusCode));
            });
            req.on('error', reject);
            req.end();
        });
        try {
            const first = await Promise.race([entered.then(() => 'directory'), outcome]);
            assert.equal(first, 'directory');
            assert.equal((await request(route, { identity: actors[0], cookie })).status, 200);
        } finally {
            finishDirectory();
        }
        assert.equal(await outcome, 503);
    });

test('proof replay, unverified boundary and removed diagnostics', async () => {
    const proof = proofFor(route, 'POST', actors[0]);
    assert.equal((await request(route, { method: 'POST', identity: actors[0], proof })).status, 200);
    const restarted = new WindowsIdentityService({
        config: config.auth.windows, personalNumberService: services.auth.personalNumberService, logger
    });
    await assert.rejects(restarted.fromHttp({ method: 'POST', url: route, headers: {
        'x-tamar-windows-proof': proof, 'x-iisnode-logon_user': actors[0].account, 'x-iisnode-auth_type': 'Negotiate'
    } }), { code: 'WINDOWS_PROOF_REPLAY' });
    assert.equal((await request('/api/windows-sso-check', { identity: actors[0] })).status, 404);
    const gated = require('../src/shared/auth/WindowsSessionService.js')({
        config: { ...config.auth.windows, trustBoundaryVerified: false }, signingKey: config.auth.identitySigningKey,
        identityService: { fromHttp() { assert.fail('Proof must not be read while disabled'); } }
    });
    await assert.rejects(gated.exchange({}, {}, () => assert.fail('Must not load data')), { code: 'WINDOWS_TRUST_BOUNDARY_UNVERIFIED' });
    assert.equal((await request('/api/auth/windows-boundary', { identity: actors[0] })).status, 404);

});

test('Windows cookie is signed and bound to the principal; 100 requests, renewal and revocation', async () => {
    const loggedIn = await request(route, { method: 'POST', identity: actors[1] });
    const cookie = cookieOf(loggedIn);
    assert.match(loggedIn.headers.get('set-cookie'), /^__Host-tamar-windows=.*HttpOnly; Secure; SameSite=Strict/i);
    assert.equal((await loggedIn.json()).data.user.personalNumber, '0000002');
    assert.equal((await request(route, { identity: actors[0], cookie })).status, 401);
    assert.equal((await request(route, { identity: actors[1], cookie: cookie + 'A' })).status, 401);
    const { SignJWT, decodeJwt } = await import('jose');
    const claims = decodeJwt(cookie.slice(cookie.indexOf('=') + 1));
    const key = createHmac('sha256', config.auth.identitySigningKey).update('tamar-windows:LAB\ntamar-windows-browser').digest();
    const foreign = await new SignJWT({ ...claims, aud: 'other-audience' })
        .setProtectedHeader({ alg: 'HS256', typ: 'tamar-windows-session+jwt' }).sign(key);
    assert.equal((await request(route, { identity: actors[1], cookie: '__Host-tamar-windows=' + foreign })).status, 401);
    const { Socket } = require('node:net');
    const connect = Socket.prototype.connect;
    let ldapConnections = 0;
    Socket.prototype.connect = function (...args) {
        const destination = Array.isArray(args[0]) ? args[0][0] : args[0];
        if ([389, 636, 3268, 3269].includes(Number(destination?.port ?? destination))) {
            ldapConnections++;
            throw new Error('LDAP unavailable in the isolated Windows regression');
        }
        return connect.apply(this, args);
    };
    try {
        const endpoints = [route, '/api/access-request-options', '/api/dashboard?roomId=' + room._id];
        await Promise.all(Array.from({ length: 10 }, async (_, worker) => {
            for (let i = 0; i < 10; i++) {
                const url = endpoints[(i + worker) % endpoints.length];
                assert.equal((await request(url, { identity: actors[1], cookie })).status, 200, url);
            }
        }));
    } finally { Socket.prototype.connect = connect; }
    assert.equal(ldapConnections, 0);
    console.log(JSON.stringify({ routineRequests: 100, ldapConnections }));

    const warm = await Promise.all(Array.from({ length: 6 }, () => request(route, { method: 'POST', identity: actors[1], cookie })));
    assert.ok(warm.every(result => result.status === 200 && !result.headers.has('set-cookie')));
    sessionClock += 61000;
    assert.equal((await request(route, { identity: actors[1], cookie })).status, 401);
    const renewed = cookieOf(await request(route, { method: 'POST', identity: actors[1], cookie }));
    assert.equal(decodeJwt(renewed.slice(renewed.indexOf('=') + 1)).jti, claims.jti);
    assert.equal((await request(route, { identity: actors[1], cookie: renewed })).status, 200);
    assert.equal((await request('/api/auth/logout', { method: 'POST', identity: actors[1], cookie: renewed })).status, 200);
    assert.equal((await request(route, { identity: actors[1], cookie: renewed })).status, 401);
    assert.equal((await request(route, { method: 'POST', identity: actors[1], cookie })).status, 401);
    assert.equal((await request(route, { method: 'POST', identity: actors[1] })).status, 200);
    sessionClock += 600000;
    const absolute = await request(route, { method: 'POST', identity: actors[1], cookie: renewed });
    assert.equal((await absolute.json()).error.code, 'WINDOWS_SESSION_EXPIRED');
});

test('CSRF protection and the IIS preflight boundary fail closed', async () => {
    assert.equal((await request(route, { method: 'POST', identity: actors[0], csrf: false })).status, 403);
    assert.equal((await request(route, { method: 'POST', identity: actors[0], requestOrigin: 'https://other.example.test' })).status, 403);
    const options = await request(route, { method: 'OPTIONS', headers: { 'Access-Control-Request-Method': 'POST' } });
    assert.equal(options.status, 403);
    assert.equal(options.headers.get('access-control-allow-origin'), null);
    assert.throws(() => requireIisPipe('4000', 'win32'), /requires the local named pipe/);
    assert.equal(requireIisPipe('\\\\.\\pipe\\{local-tamar}', 'win32'), '\\\\.\\pipe\\{local-tamar}');
    const env = {
        NODE_ENV: 'production', AUTH_MODE: 'windows', PORT: '4000', CLIENT_ORIGINS: origin, MONGODB_URI: 'mongodb://localhost',
        MONGODB_DATABASE: 'tamar_management', LOG_LEVEL: 'error', IDENTITY_SIGNING_KEY: 'an-independent-identity-room-test-key',
        AD_DOMAIN: 'LAB', WINDOWS_AUTH_KEY_PATH: config.auth.windows.keyPath, WINDOWS_AUTH_REPLAY_DIRECTORY: directory
    };
    assert.equal(loadEnvironment({ source: env, loadDotenv: false }).auth.mode, 'windows');
    for (const mode of ['personal_number', 'access_token', 'sharepoint', 'sharepoint_personal_number']) {
        assert.throws(() => loadEnvironment({ source: { ...env, AUTH_MODE: mode }, loadDotenv: false }), /requires AUTH_MODE=windows/);
    }
    assert.equal(loadEnvironment({ source: env, loadDotenv: false }).auth.windows.trustBoundaryVerified, false);
});

test('Engine.IO requires the original signed actor on each poll, rejoins, and updates permissions', async () => {
    const root = '/socket.io/?EIO=4&transport=polling';
    async function connect(identity) {
        const cookie = cookieOf(await request(route, { method: 'POST', identity }));
        const initial = await request(root, { identity, cookie });
        assert.equal(initial.status, 200);
        const { sid } = JSON.parse((await initial.text()).slice(1));
        const poll = root + '&sid=' + sid;
        const nonIdentityData = '40' + JSON.stringify({ personalNumber: actors[3].personalNumber });
        const post = await fetch(base + poll, { method: 'POST', headers: {
            Origin: origin, 'X-Tamar-Request': '1', 'X-Tamar-Windows-Proof': proofFor(poll, 'POST', identity),
            ...windowsHeaders(identity), Cookie: cookie,
            'Content-Type': 'text/plain'
        }, body: nonIdentityData });
        assert.equal(post.status, 200);
        const active = await request(poll, { identity, cookie });
        assert.equal(active.status, 200);
        const acknowledged = await active.text();
        assert.match(acknowledged, /^40/);
        const clientId = JSON.parse(acknowledged.slice(2)).sid;
        return { socket: io.sockets.sockets.get(clientId), poll, cookie };
    }
    const first = await connect(actors[0]);
    assert.equal(first.socket.data.userId, String(users[0]._id));
    assert.ok(first.socket.rooms.has('room:' + room._id));
    assert.equal((await request(first.poll, { identity: actors[3], cookie: first.cookie })).status, 401);
    assert.equal((await request(first.poll)).status, 401);
    first.socket.disconnect(true);
    const second = await connect(actors[0]);
    assert.notEqual(second.socket.id, first.socket.id);
    const [membership] = await services.membershipRepository.findActiveByUserId(users[0]._id);
    await services.membershipRepository.revoke(membership._id, { revokedBy: users[3]._id, revocationReason: 'Synthetic test' });
    await io.refreshUserAccess(users[0]._id);
    assert.equal(second.socket.rooms.has('room:' + room._id), false);
    assert.equal((await request('/api/auth/logout', { method: 'POST', identity: actors[0], cookie: second.cookie })).status, 200);
    assert.equal(second.socket.connected, false);

});

test('Edge PROD uses separate Windows JWT sessions for a dotted domain over the pipe',
    { skip: process.platform !== 'win32', timeout: 90000 }, async t => {
        const { chromium, expect } = require('../../node_modules/@playwright/test');
        const { pathToFileURL } = require('node:url');
        const root = path.resolve(__dirname, '../../tamar-front');
        const { createServer: createVite } = await import(pathToFileURL(path.join(root, 'node_modules/vite/dist/node/index.js')));
        const { default: react } = await import(pathToFileURL(path.join(root, 'node_modules/@vitejs/plugin-react/dist/index.js')));
        const pipe = '\\\\.\\pipe\\' + randomUUID();
        const key = randomBytes(32).toString('hex');
        const loginDomain = 'LAB.example.test';
        const accounts = new Map(['12345678', '00123456', 'AB123456', 'ABCDEF'].map(value => [randomUUID(), value]));
        const staging = await mkdtemp(path.join(tmpdir(), 'tamar-jwt-vite-'));
        const requests = [];
        let vite, browser, sockets;
        const edge = createServer((req, res) => {
            if (!/^\/(?:api|socket\.io)\//.test(req.url)) return vite.middlewares(req, res);
            // The lab proxy associates each isolated browser context with a synthetic IIS account.
            const number = accounts.get(req.headers['x-lab-context']);
            if (!number) { res.writeHead(401); res.end(); return; }
            const headers = { ...req.headers, 'x-iisnode-logon_user': loginDomain + '\\' + number,
                'x-tamar-iis-identity-key': key };
            // Some IIS deployments supply just LOGON_USER. Others also forward
            // an unmapped AUTH_USER that is formatted differently.
            if (/^[A-Za-z]/.test(number)) headers['x-iisnode-auth_user'] = 'LAB\\' + number;
            delete headers['x-lab-context'];
            const upstream = proxyRequest({ socketPath: pipe, path: req.url, method: req.method, headers, agent: false }, response => {
                requests.push({ path: req.url.split('?')[0], status: response.statusCode, method: req.method,
                    jwt: Boolean(headers['x-tamar-access-token']), asserted: Boolean(headers['x-tamar-personal-number'] || headers['x-tamar-personal-number-encoded']) });
                res.writeHead(response.statusCode, response.headers);
                response.pipe(res);
            });
            upstream.on('error', () => { if (!res.headersSent) res.writeHead(502); res.end(); });
            req.pipe(upstream);
        }).listen(0, '127.0.0.1');
        t.after(async () => {
            await browser?.close();
            await vite?.close();
            edge.closeAllConnections();
            await new Promise(resolve => edge.close(resolve));
            await closeSocket(sockets);
            await rm(staging, { recursive: true, force: true });
        });
        await once(edge, 'listening');
        const served = 'http://127.0.0.1:' + edge.address().port;
        const fixture = { ...config, clientOrigins: [served], itzi: { enabled: false },
            auth: { ...config.auth, mode: 'verified_personal_number', windows: undefined, tokenMaxLength: 4096,
                personalNumberSession: { signingKey: randomBytes(32).toString('base64'), ttlSeconds: 60, maxSeconds: 600 } } };
        const services = createServiceContainer({ config: fixture, logger });
        const httpServer = createServer(createApp({ config: fixture, services, logger }));
        const extracted = [];
        const extractOnly = async req => {
            const parts = req.headers['x-iisnode-logon_user'].split('\\');
            const number = parts.length === 2 ? parts[1] || null : null;
            extracted.push(number);
            return number;
        };
        createIisLoginListener({ pipe, iisnodeVersion: 'fixture', domain: 'LAB', loginDomain, key }, extractOnly).attachTo(httpServer);
        sockets = initializeSocket({ httpServer, services, config: fixture, logger });
        httpServer.listen(pipe);
        await once(httpServer, 'listening');
        const loginError = async headers => new Promise((resolve, reject) => {
            const req = proxyRequest({ socketPath: pipe, path: route, method: 'POST', agent: false, headers: {
                Origin: served, 'X-Iisnode-Logon_User': loginDomain + '\\00123456',
                'X-Tamar-IIS-Identity-Key': key, ...headers
            } }, res => {
                let body = '';
                res.setEncoding('utf8');
                res.on('data', chunk => { body += chunk; });
                res.on('end', () => resolve([res.statusCode, JSON.parse(body).error?.code, res.headers['www-authenticate']]));
            });
            req.on('error', reject);
            req.end();
        });
        const logon = loginDomain + '\\00123456';
        for (const [headers, status, code] of [
            [{ 'X-Iisnode-Logon_User': 'other.example.test\\00123456' }, 403, 'ORGANIZATIONAL_IIS_DOMAIN_DENIED'],
            [{ 'X-Iisnode-Logon_User': [logon, logon] }, 401, 'ORGANIZATIONAL_IIS_LOGON_USER_INVALID'],
            [{ 'X-Iisnode-Logon_User': '' }, 401, 'ORGANIZATIONAL_IIS_LOGON_USER_INVALID'],
            [{ 'X-Iisnode-Auth_Type': 'Basic' }, 401, 'ORGANIZATIONAL_IIS_AUTH_TYPE_INVALID'],
            [{ 'X-Tamar-IIS-Identity-Key': '0'.repeat(64) }, 401, 'ORGANIZATIONAL_IIS_PROOF_INVALID'],
            [{ 'X-Tamar-IIS-Identity-Key': [key, key] }, 401, 'ORGANIZATIONAL_IIS_PROOF_INVALID']
        ]) {
            assert.deepEqual(await loginError(headers), [status, code, undefined]);
        }
        assert.deepEqual(extracted, []);
        vite = await createVite({ root, configFile: false, envFile: false, cacheDir: staging,
            plugins: [react()], server: { middlewareMode: true, hmr: false, ws: false, watch: null },
            define: { 'import.meta.env.VITE_TAMAR_LOGIN_MODE': '"PROD"', 'import.meta.env.VITE_API_BASE_URL': JSON.stringify(served) } });
        browser = await chromium.launch({ headless: true, channel: 'msedge' });
        await Promise.all([...accounts].map(async ([contextId, number]) => {
            const page = await browser.newPage({ extraHTTPHeaders: { 'x-lab-context': contextId } });
            await page.goto(served + '/#/dashboard', { waitUntil: 'domcontentloaded' });
            await expect.poll(() => page.evaluate(async () =>
                (await import('/src/store/session.store.js')).useSessionStore.getState().authorizationStatus),
            { timeout: 45000 }).toBe('AUTHORIZED');
            assert.ok(requests.some(r => r.path === route && r.method === 'POST' && r.status === 200 && !r.jwt));
            assert.ok(requests.some(r => r.path === '/api/access-request-options' && r.status === 200 && r.jwt));
            await expect.poll(() => sockets.sockets.sockets.size, { timeout: 15000 }).toBeGreaterThan(0);
            const status = await page.evaluate(async () => {
                const { useSessionStore } = await import('/src/store/session.store.js');
                const client = await import('/src/features/tickets/boards/api/authenticatedHttpClient.js');
                await useSessionStore.getState().initializeRuntimeContext({ force: true, preserveAuthenticatedView: true });
                const sessionNumber = useSessionStore.getState().currentUser.personalNumber;
                const jwt = client.getWindowsSessionToken();
                const me = await client.authenticatedHttpClient('/api/auth/me');
                const persisted = [localStorage, sessionStorage, useSessionStore.getState()].some(item => JSON.stringify(item).includes(jwt));
                const result = await useSessionStore.getState().logoutOrganizationalSession();
                return { sessionNumber, number: me.data.user.personalNumber, persisted, ended: result.serverSessionEnded, cleared: client.getWindowsSessionToken() === null };
            });
            assert.deepEqual(status, { number, sessionNumber: number, persisted: false, ended: true, cleared: true });
        }));
        assert.ok(requests.some(r => r.path === '/api/auth/renew' && r.status === 200 && !r.jwt));
        assert.ok(requests.some(r => r.path === '/api/auth/logout' && r.status === 200 && r.jwt));
        assert.ok(requests.every(r => !r.asserted));
        for (const number of accounts.values()) assert.ok(extracted.filter(value => value === number).length >= 2);
    });

test('Edge PROD runtime restores the cookie across tabs and reload without duplicate issuance', async () => {
    const { chromium, expect } = require('../../node_modules/@playwright/test');
    const { pathToFileURL } = require('node:url');
    const frontend = path.resolve(__dirname, '../../tamar-front');
    const { createServer: createVite } = await import(pathToFileURL(path.join(frontend, 'node_modules/vite/dist/node/index.js')));
    const { default: react } = await import(pathToFileURL(path.join(frontend, 'node_modules/@vitejs/plugin-react/dist/index.js')));
    let vite, browser, staging, selected = actors[2], issued = 0, servedOrigin;
    const edge = createServer((incoming, outgoing) => {
        if (!/^\/(?:api|socket\.io)(?:\/|$)/.test(incoming.url)) return vite.middlewares(incoming, outgoing);
        const headers = { ...incoming.headers, ...windowsHeaders(selected),
            'X-Tamar-Windows-Proof': proofFor(incoming.url, incoming.method, selected) };
        const upstream = proxyRequest(base + incoming.url, { method: incoming.method, headers }, response => {
            const cookies = response.headers['set-cookie'] || [];
            if (cookies.some(header => header.startsWith('__Host-tamar-windows=') && !header.startsWith('__Host-tamar-windows=;'))) issued++;
            if (incoming.url === '/api/auth/me') console.log(JSON.stringify({
                edgeAuth: incoming.method, status: response.statusCode,
                cookieNames: cookies.map(header => header.split('=', 1)[0]), issued
            }));
            outgoing.writeHead(response.statusCode, response.headers);
            response.pipe(outgoing);
        });
        upstream.on('error', () => { if (!outgoing.headersSent) outgoing.writeHead(502); outgoing.end(); });
        incoming.pipe(upstream);
    }).listen(0, '127.0.0.1');
    await once(edge, 'listening');
    try {
        servedOrigin = 'http://127.0.0.1:' + edge.address().port;
        config.clientOrigins.push(servedOrigin);
        staging = await mkdtemp(path.join(tmpdir(), 'tamar-windows-vite-'));
        vite = await createVite({ root: frontend, configFile: false, envFile: false, cacheDir: staging,
            // Vite's middleware otherwise binds its own development socket on
            // 24678 even with HMR off. The test edge serves Tamar's /socket.io.
            plugins: [react()], server: { middlewareMode: true, hmr: false, ws: false, watch: null },
            define: { 'import.meta.env.VITE_TAMAR_LOGIN_MODE': '"PROD"', 'import.meta.env.VITE_API_BASE_URL': JSON.stringify(servedOrigin) } });
        browser = await chromium.launch({ headless: true, channel: 'msedge' });
        const context = await browser.newContext();
        const pages = await Promise.all([context.newPage(), context.newPage()]);
        const store = page => page.evaluate(async () => {
            const { useSessionStore } = await import('/src/store/session.store.js');
            const s = useSessionStore.getState();
            return { userId: s.currentUser?.id, status: s.authorizationStatus };
        });
        function ready(page, user) {
            return expect.poll(() => store(page), { timeout: 45000 })
                .toEqual({ userId: String(user._id), status: 'AUTHORIZED' });
        }
        await Promise.all(pages.map(page => page.goto(servedOrigin + '/#/dashboard', { waitUntil: 'domcontentloaded' })));
        await Promise.all(pages.map(page => ready(page, users[2])));
        assert.equal(issued, 1);
        const cookies = await context.cookies();
        assert.ok(cookies.some(cookie => cookie.name === '__Host-tamar-windows' && cookie.httpOnly && cookie.secure));
        await pages[0].reload({ waitUntil: 'domcontentloaded' });
        await ready(pages[0], users[2]);
        assert.equal(issued, 1);
        const logout = await pages[0].evaluate(async () => {
            const { useSessionStore } = await import('/src/store/session.store.js');
            return useSessionStore.getState().logoutOrganizationalSession();
        });
        assert.equal(logout.serverSessionEnded, true);
        await expect.poll(async () => (await store(pages[1])).userId).toBeUndefined();
        assert.equal((await store(pages[0])).userId, undefined);
        selected = actors[3];
        const other = await browser.newPage();
        await other.goto(servedOrigin + '/#/dashboard', { waitUntil: 'domcontentloaded' });
        await ready(other, users[3]);
        assert.equal(issued, 2);
    } finally {
        await browser?.close();
        await vite?.close();
        edge.closeAllConnections();
        await new Promise(resolve => edge.close(resolve));
        if (servedOrigin) config.clientOrigins.splice(config.clientOrigins.indexOf(servedOrigin), 1);
    }
});
