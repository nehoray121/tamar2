'use strict';

const assert = require('node:assert/strict');
const { before, after, test } = require('node:test');
const { randomUUID } = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');
const { io: socketClient } = require('socket.io-client');
const { connectTestDatabase, dropAndDisconnectTestDatabase } = require('./helpers/testDatabase.js');
const fixtures = require('../../e2e/itzi/fixture.cjs');
const authFixture = require('./helpers/authFixture.js');
const { loadEnvironment } = require('../src/config/env.js');
const createServiceContainer = require('../src/infrastructure/bootstrap/createServiceContainer.js');
const createApp = require('../src/app.js');
const { initializeSocket, closeSocket } = require('../src/infrastructure/socket/initializeSocket.js');

const origin = 'https://tamar-proof.fixture.invalid';
const claimsIssuer = 'https://sharepoint.fixture.invalid';
const audience = 'api://tamar-proof-fixture';
const mediaType = 'tamar-sharepoint+jwt';
const exchangePath = '/api/auth/sharepoint/exchange';
let signingKeys, SignJWT, runtime, server, io, data, ordinary, admin;

const issue = (options = {}) => {
    const actor = options.actor || ordinary;
    const iat = Math.floor(Date.now() / 1000) + (options.issuedOffset || 0);
    const claims = { personal_number: actor.personalNumber, name: actor.user.displayName };
    const token = new SignJWT(claims)
        .setProtectedHeader({ alg: 'RS256', kid: options.kid || 'synthetic-key', typ: options.typ || mediaType })
        .setSubject(actor.user.externalIdentity.subject).setIssuer(claimsIssuer).setAudience(options.audience || audience)
        .setIssuedAt(iat).setExpirationTime(iat + 60);
    if (!options.omitId) token.setJti(options.id || randomUUID());
    return token.sign(options.key || signingKeys.primary.privateKey);
};

const exchange = (proof, number = ordinary.personalNumber, browserOrigin = origin, cookie) =>
    fixtures.request(runtime, exchangePath, {
        method: 'POST', body: { personalNumber: number, proof }, headers: { Origin: browserOrigin, ...(cookie ? { Cookie: cookie } : {}) }
    });
const read = (pathname, cookie) => fixtures.request(runtime, pathname, { headers: cookie ? { Cookie: cookie } : {} });
const status = (response, expected, code) => {
    assert.equal(response.status, expected, JSON.stringify(response.body?.error));
    if (code) assert.equal(response.body.error.code, code);
};
const connect = (cookie, browserOrigin = origin, transport = 'websocket') => new Promise(resolve => {
    const socket = socketClient(runtime.baseUrl, {
        transports: [transport], reconnection: false, timeout: 2500,
        extraHeaders: { Origin: browserOrigin, ...(cookie ? { Cookie: cookie } : {}) }
    });
    socket.once('connect', () => resolve({ socket }));
    socket.once('connect_error', error => resolve({ socket, error }));
});

before(async () => {
    await connectTestDatabase();
    await authFixture.initializeAuthKeys();
    signingKeys = authFixture.getAuthKeys();
    ({ SignJWT } = await import('jose'));
    const keyPath = path.join(process.env.TAMAR_ITZI_TEST_OUTPUT, 'sharepoint-test-public.pem');
    const { exportSPKI } = await import('jose');
    await fs.writeFile(keyPath, await exportSPKI(signingKeys.primary.publicKey));
    const source = {
        NODE_ENV: 'test', AUTH_MODE: 'sharepoint', SHAREPOINT_IDENTITY_SOURCE: 'proof',
        CLIENT_ORIGINS: origin, PORT: '4000', LOG_LEVEL: 'error',
        MONGODB_URI: process.env.TEST_MONGODB_URI, MONGODB_DATABASE: 'tamar_management',
        IDENTITY_SIGNING_KEY: authFixture.HMAC_KEY,
        SHAREPOINT_SESSION_ORIGIN: origin, SHAREPOINT_PROOF_FORMAT: 'jwt',
        SHAREPOINT_PROOF_ALGORITHM: 'RS256', SHAREPOINT_PROOF_TOKEN_TYPE: mediaType,
        SHAREPOINT_PROOF_PUBLIC_KEY_PATH: keyPath, SHAREPOINT_PROOF_KEY_ID: 'synthetic-key',
        SHAREPOINT_PROOF_ISSUER: claimsIssuer, SHAREPOINT_PROOF_AUDIENCE: audience,
        SHAREPOINT_PROOF_PROVIDER_KEY: 'test-sso', SHAREPOINT_PROOF_PERSONAL_NUMBER_CLAIM: 'personal_number'
    };
    assert.throws(() => loadEnvironment({ source: { ...source, SHAREPOINT_PROOF_FORMAT: 'unknown' }, loadDotenv: false }),
        /Unsupported SHAREPOINT_PROOF_FORMAT/);
    const config = loadEnvironment({ source, loadDotenv: false });
    const logger = { info() {}, warn() {}, error() {}, debug() {} };
    const services = createServiceContainer({ config, logger });
    server = createApp({ config, services, logger }).listen(0, '127.0.0.1');
    await new Promise(resolve => server.once('listening', resolve));
    runtime = { config, services, logger, baseUrl: 'http://127.0.0.1:' + server.address().port, fixtureActorNumbers: new Map() };
    // Seed the existing roles. Their bindings represent the synthetic SharePoint issuer.
    data = await fixtures.createFixture({ ...runtime, config: { ...config, auth: { ...config.auth, providerKey: 'test-sso' } } },
        { legacyActorTokens: false, roomFields: 'none' });
    ordinary = { ...data.users.ordinary, personalNumber: '0012345' };
    admin = data.users.super;
    await require('../src/modules/users/models/User.js').updateOne({ _id: ordinary.user._id }, { $set: { personalNumber: ordinary.personalNumber } });
    io = initializeSocket({ httpServer: server, config, logger, services });
});

after(async () => {
    if (io) await closeSocket(io);
    else if (server?.listening) await new Promise(resolve => server.close(resolve));
    await dropAndDisconnectTestDatabase();
});

test('only a valid targeted and current proof for the exact number reaches account lookup', async () => {
    status(await exchange(await issue({ key: signingKeys.alternate.privateKey })), 401, 'INVALID_ACCESS_TOKEN');
    status(await exchange(await issue({ kid: 'other' })), 401, 'SHAREPOINT_PROOF_INVALID');
    status(await exchange(await issue({ audience: 'api://another-service' })), 401, 'INVALID_ACCESS_TOKEN');
    status(await exchange(await issue({ issuedOffset: -200 })), 401, 'INVALID_ACCESS_TOKEN');
    status(await exchange(await issue({ omitId: true })), 401, 'SHAREPOINT_PROOF_INVALID');
    status(await exchange(await issue(), '12345'), 403, 'IDENTITY_PERSONAL_NUMBER_MISMATCH');
    status(await exchange(await issue(), 12345), 401, 'PERSONAL_NUMBER_INVALID');
    status(await exchange(await issue(), ordinary.personalNumber, 'https://other.fixture.invalid'), 403);
    status(await read('/api/auth/me'), 401, 'SHAREPOINT_SESSION_REQUIRED');
});

test('one-time proof issues a reusable secure REST and Socket.IO session and enforces scope and logout', async () => {
    const proof = await issue();
    const attempts = await Promise.all([exchange(proof), exchange(proof)]);
    const result = attempts.find(response => response.status === 200);
    assert.ok(result, JSON.stringify(attempts.map(response => response.body)));
    status(attempts.find(response => response !== result), 401, 'SHAREPOINT_PROOF_REPLAYED');
    assert.equal(result.data.user.id, ordinary.id);
    assert.equal(result.data.authenticationMode, 'sharepoint_session');
    const cookieHeader = result.headers.get('set-cookie');
    assert.match(cookieHeader, /^__Host-tamar-sharepoint=/u);
    for (const flag of [/; HttpOnly/iu, /; Secure/iu, /; SameSite=Strict/iu, /; Path=\//iu]) assert.match(cookieHeader, flag);
    const cookie = cookieHeader.split(';')[0];
    const refreshed = await fixtures.request(runtime, '/api/auth/me', {
        method: 'POST', body: { personalNumber: ordinary.personalNumber }, headers: { Origin: origin, Cookie: cookie }
    });
    status(refreshed, 200);
    assert.equal(refreshed.data.user.id, ordinary.id);
    assert.equal(refreshed.data.capabilities.manageSystem, false);
    const room = fixtures.id(data.rooms[0]);
    status(await read('/api/tickets?roomId=' + room, cookie), 200);
    status(await fixtures.request(runtime, '/api/auth/logout', { method: 'POST', headers: { Cookie: cookie } }), 403, 'SHAREPOINT_ORIGIN_DENIED');
    const accepted = await connect(cookie);
    try {
        assert.equal(accepted.error, undefined);
        const connection = io.sockets.sockets.get(accepted.socket.id);
        assert.equal(connection.data.userId, ordinary.id);
        assert.equal(connection.rooms.has('room:' + room), true);
        assert.equal(connection.rooms.has('room:' + fixtures.id(data.rooms[1])), false);
        const rejected = await connect(cookie, 'https://other.fixture.invalid');
        assert.ok(rejected.error);
        rejected.socket.close();
        const polling = await connect(cookie, origin, 'polling');
        try {
            assert.equal(polling.error, undefined);
            assert.equal(io.sockets.sockets.get(polling.socket.id).data.userId, ordinary.id);
        } finally {
            polling.socket.close();
        }
        const logout = await fixtures.request(runtime, '/api/auth/logout', { method: 'POST', headers: { Origin: origin, Cookie: cookie } });
        status(logout, 200);
        assert.match(logout.headers.get('set-cookie'), /^__Host-tamar-sharepoint=;/u);
        status(await read('/api/auth/me', cookie), 401, 'ACCOUNT_SESSION_REVOKED');
        assert.equal(io.sockets.sockets.has(connection.id), false);
    } finally {
        accepted.socket.close();
    }
});

test('administrator and unprovisioned identities keep existing authorization decisions', async () => {
    const elevated = await exchange(await issue({ actor: admin }), admin.personalNumber);
    status(elevated, 200);
    assert.equal(elevated.data.capabilities.manageSystem, true);
    const number = '0009876';
    const actor = { personalNumber: number, user: { displayName: 'Synthetic unknown user', externalIdentity: { subject: 'unknown' } } };
    const unknown = await exchange(await issue({ actor }), number);
    status(unknown, 200);
    assert.equal(unknown.data.reason, 'USER_NOT_PROVISIONED');
    assert.equal(await runtime.services.userRepository.findByPersonalNumber(number), null);
    const cookie = unknown.headers.get('set-cookie').split(';')[0];
    const room = fixtures.id(data.rooms[0]);
    const pending = await fixtures.request(runtime, '/api/access-requests', {
        method: 'POST', headers: { Origin: origin, Cookie: cookie }, body: {
            requestType: 'INITIAL_ACCESS', requestedRole: 'ROOM_USER', requestedScopeType: 'ROOM',
            requestedScopeId: room, roomId: room, systemId: fixtures.id(data.system),
            environmentId: fixtures.id(data.environment), subEnvironmentId: fixtures.id(data.subEnvironment),
            reason: 'Synthetic SharePoint access request'
        }
    });
    status(pending, 201);
    assert.equal((await read('/api/auth/me', cookie)).data.status, 'ACCESS_REQUEST_PENDING');
});
