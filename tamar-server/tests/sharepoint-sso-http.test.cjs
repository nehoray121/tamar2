'use strict';
// Real loopback HTTP, remote JWKS and Socket.IO; synthetic provider and in-memory
// repositories only. This suite never connects to MongoDB or SharePoint.
const assert = require('node:assert/strict');
const { before, beforeEach, after, test } = require('node:test');
const { createServer } = require('node:http');
const { once } = require('node:events');
const express = require('express');
const { io: socketClient } = require('socket.io-client');
const AccessTokenVerifier = require('../src/shared/auth/AccessTokenVerifier.js');
const IdentityClaimsMapper = require('../src/shared/auth/IdentityClaimsMapper.js');
const AuthenticatedIdentityService = require('../src/shared/auth/AuthenticatedIdentityService.js');
const { authenticationError } = require('../src/shared/auth/authenticationErrors.js');
const createAuthenticateAccessToken = require('../src/shared/middleware/authenticateAccessToken.js');
const createAuthRoutes = require('../src/api/routes/auth.routes.js');
const { initializeSocket, closeSocket } = require('../src/infrastructure/socket/initializeSocket.js');
const fixture = require('./helpers/authFixture.js');

const logger = { info() {}, warn() {}, error() {} };
const browserOrigin = 'https://tamar-browser.example.test';
const userId = '000000000000000000000101';
const secondUserId = '000000000000000000000102';
let users, revoked, authorization, lookups, SignJWT, jwksServer, httpServer, io, url, authConfig, services, jwksRequests = 0;
const closeHttp = server => new Promise(resolve => {
    if (!server?.listening) return resolve();
    server.close(resolve); server.closeAllConnections();
});
const issue = ({ subject = 'subject-one', personalNumber = '0012345', issuer = fixture.ISSUER,
    audience = fixture.AUDIENCE, expiresAt = Math.floor(Date.now() / 1000) + 60,
    key, extraClaims = {}, omitMapping = false, typ = 'at+jwt' } = {}) => new SignJWT({
        name: 'Synthetic organizational user', scp: 'tamar.access', ...extraClaims,
        ...(!omitMapping ? { personal_number: personalNumber } : {})
    }).setProtectedHeader({ alg: 'RS256', kid: 'primary-test-key', typ }).setSubject(subject)
    .setIssuer(issuer).setAudience(audience).setIssuedAt().setExpirationTime(expiresAt)
    .sign(key || fixture.getAuthKeys().primary.privateKey);
const http = async (token, headers = {}) => {
    const response = await fetch(`${url}/api/auth/me`, { headers: {
        ...headers, ...(token ? { Authorization: `Bearer ${token}` } : {})
    }, signal: AbortSignal.timeout(5000) });
    return { response, body: await response.json() };
};
const establish = async (token, body) => {
    const response = await fetch(`${url}/api/auth/me`, {
        method: 'POST', headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: JSON.stringify(body), signal: AbortSignal.timeout(5000)
    });
    return { response, body: await response.json() };
};
const connect = options => new Promise(resolve => {
    const socket = socketClient(url, { transports: ['websocket'], reconnection: false, timeout: 2000,
        extraHeaders: { Origin: browserOrigin }, ...options });
    socket.once('connect', () => resolve({ socket }));
    socket.once('connect_error', error => resolve({ socket, error }));
});

beforeEach(() => {
    users = [
        { _id: userId, personalNumber: '0012345', displayName: 'First existing Tamar user', isActive: true,
            externalIdentity: { provider: 'test-sso', subject: 'subject-one' } },
        { _id: secondUserId, personalNumber: '0012346', displayName: 'Second existing Tamar user', isActive: true,
            externalIdentity: { provider: 'test-sso', subject: 'subject-two' } }
    ];
    revoked = new Set(); authorization = new Set([userId, secondUserId]); lookups = 0;
});
before(async () => {
    await fixture.initializeAuthKeys();
    ({ SignJWT } = await import('jose'));
    jwksServer = createServer((request, response) => {
        jwksRequests++;
        response.writeHead(200, { 'Content-Type': 'application/json' });
        response.end(JSON.stringify(fixture.getAuthKeys().jwks));
    });
    await new Promise(resolve => jwksServer.listen(0, '127.0.0.1', resolve));
    authConfig = fixture.createAuthConfig({ tokenType: 'at+jwt', scopeClaim: 'scp', requiredScopes: ['tamar.access'],
        jwksUri: `http://127.0.0.1:${jwksServer.address().port}/jwks` });
    const userRepository = {
        assertIdentitySessionCurrent: async auth => {
            if (revoked.has(auth.subject)) throw authenticationError('ACCOUNT_SESSION_REVOKED', null, 'fixture_revocation');
        },
        findByPersonalNumber: async number => { lookups++; return users.find(user => user.personalNumber === number); },
        findByExternalIdentity: async (provider, subject) => users.find(user => user.externalIdentity.provider === provider && user.externalIdentity.subject === subject),
        bindExternalIdentity: async () => assert.fail('These prebound fixtures must never create or rebind users')
    };
    const scopeResolver = { resolveEffectiveAccess: async id => {
        const isActive = users.find(user => user._id === id)?.isActive === true;
        const active = isActive && authorization.has(id);
        const room = id === userId ? 'room-one' : 'room-two';
        return { isActive, global: false, systemIds: active ? ['system-one'] : [], environmentIds: [], subEnvironmentIds: [],
            roomIds: active ? [room] : [], managedRoomIds: [], memberships: active ? [{ _id: `membership-${id}`,
                role: 'ROOM_USER', scopeType: 'ROOM', scopeId: room, roomId: room, systemId: 'system-one' }] : [] };
    } };
    const personalNumberService = fixture.createPersonalNumberService(authConfig);
    const auth = {
        personalNumberService,
        accessTokenVerifier: new AccessTokenVerifier({ authConfig }),
        claimsMapper: new IdentityClaimsMapper({ authConfig, personalNumberService }),
        authenticatedIdentityService: new AuthenticatedIdentityService({ userRepository, scopeResolver, personalNumberService,
            accessRequestRepository: { findCurrentPendingForIdentity: async () => null } })
    };
    services = { auth, scopeResolver };
    const app = express();
    app.use(express.json());
    app.use('/api/auth', createAuthRoutes({ authenticateAccessToken: createAuthenticateAccessToken({ ...auth, logger }),
        authenticatedIdentityService: auth.authenticatedIdentityService }));
    app.use((error, request, response, next) => response.status(error.statusCode || 500).json({ code: error.code || 'ERROR' }));
    httpServer = createServer(app);
    io = initializeSocket({ httpServer, config: { auth: authConfig, clientOrigins: [browserOrigin] }, logger, services });
    await new Promise(resolve => httpServer.listen(0, '127.0.0.1', resolve));
    url = `http://127.0.0.1:${httpServer.address().port}`;
});
after(async () => { await closeSocket(io); await closeHttp(httpServer); await closeHttp(jwksServer); });

test('SSO HTTP uses remote JWKS and authoritative existing Tamar identity without profile or role trust', async () => {
    const result = await http(await issue({ extraClaims: { IsSiteAdmin: true, roles: ['SUPER_ADMIN'] } }));
    assert.equal(result.response.status, 200); assert.equal(result.response.headers.get('cache-control'), 'no-store');
    assert.equal(result.body.data.status, 'AUTHORIZED'); assert.equal(result.body.data.user.id, userId);
    assert.equal(result.body.data.user.displayName, 'First existing Tamar user');
    assert.equal(result.body.data.capabilities.globalAdministration, false);
    assert.equal(result.body.data.memberships[0].role, 'ROOM_USER'); assert.ok(jwksRequests > 0);
});
test('SharePoint USER_ID assertion preserves leading zeroes and display-name changes cannot select another account', async () => {
    const token = await issue();
    for (const displayName of ['First name', 'Second user name']) {
        const result = await establish(token, { personalNumber: '0012345', displayName, UserName: '0012346', email: '0012346' });
        assert.equal(result.response.status, 200);
        assert.equal(result.body.data.status, 'AUTHORIZED');
        assert.equal(result.body.data.user.id, userId);
        assert.equal(result.body.data.user.personalNumberMasked, '***2345');
    }
});
test('SharePoint profile alone cannot establish an API session', async () => {
    const result = await establish(null, { personalNumber: '0012345', USER_ID: '0012345', UserName: '0012345' });
    assert.equal(result.response.status, 401); assert.equal(lookups, 0);
});
for (const [label, body] of [
    ['missing', {}], ['name-only', { UserName: '0012345' }], ['empty', { personalNumber: '' }],
    ['numeric', { personalNumber: 12345 }], ['array', { personalNumber: ['0012345'] }]
]) {
    test(`SharePoint assertion rejects ${label} before user lookup or binding`, async () => {
        const result = await establish(await issue(), body);
        assert.equal(result.response.status, 401); assert.equal(result.body.code, 'PERSONAL_NUMBER_INVALID');
        assert.equal(lookups, 0);
    });
}
test('replacing the personal number in the request cannot select the other account or drop leading zeroes', async () => {
    for (const personalNumber of ['0012346', '12345', ' 0012345 ', '0012345\n', '00123456789', '00123-45', '００１２３４５']) {
        const result = await establish(await issue(), { personalNumber });
        assert.equal(result.response.status, 403); assert.equal(result.body.code, 'IDENTITY_PERSONAL_NUMBER_MISMATCH');
        assert.equal(lookups, 0);
    }
});
test('signed mixed personal numbers retain exact case; changing assertion case is rejected', async () => {
    users[0].personalNumber = 'A1b2';
    const token = await issue({ personalNumber: 'A1b2' });
    assert.equal((await establish(token, { personalNumber: 'A1b2' })).body.data.user.id, userId);
    assert.equal((await establish(token, { personalNumber: 'a1b2' })).body.code, 'IDENTITY_PERSONAL_NUMBER_MISMATCH');
});
test('SharePoint assertion still enforces the signed subject-to-Tamar binding', async () => {
    const result = await establish(await issue({ subject: 'subject-two' }), { personalNumber: '0012345' });
    assert.equal(result.response.status, 403); assert.equal(result.body.code, 'IDENTITY_BINDING_CONFLICT');
});
test('SSO HTTP rejects profile headers and SharePoint cookies without a Bearer proof', async () => {
    const result = await http(null, { 'X-Remote-User': 'subject-one', 'X-Personal-Number': '0012345',
        'X-SharePoint-LoginName': '0012345', Cookie: 'FedAuth=synthetic-cookie; rtFa=synthetic-cookie' });
    assert.equal(result.response.status, 401); assert.equal(lookups, 0);
});
for (const [label, options] of [
    ['wrong issuer', { issuer: 'https://wrong-issuer.example.test/' }],
    ['SharePoint audience', { audience: 'https://sharepoint.example.test' }],
    ['expired token', { expiresAt: 1 }],
    ['ID token type', { typ: 'JWT' }],
    ['missing mapping', { omitMapping: true }],
    ['missing API scope', { extraClaims: { scp: undefined } }]
]) {
    test(`SSO HTTP rejects ${label} before any user lookup`, async () => {
        const result = await http(await issue(options));
        assert.equal(result.response.status, 401); assert.equal(lookups, 0);
    });
}
test('SSO HTTP rejects an invalid token signature before any user lookup', async () => {
    const result = await http(await issue({ key: fixture.getAuthKeys().alternate.privateKey }));
    assert.equal(result.response.status, 401); assert.equal(lookups, 0);
});
test('SSO HTTP rejects disabled existing accounts', async () => {
    users[0].isActive = false;
    const result = await http(await issue());
    assert.equal(result.response.status, 403); assert.equal(result.body.code, 'USER_DISABLED');
});
test('SSO HTTP does not create an unprovisioned user or grant provider administrator privileges', async () => {
    const result = await http(await issue({ personalNumber: '0012399', subject: 'unprovisioned', extraClaims: { IsSiteAdmin: true } }));
    assert.equal(result.response.status, 200); assert.equal(result.body.data.reason, 'USER_NOT_PROVISIONED');
    assert.equal(users.length, 2); assert.equal(result.body.data.capabilities, undefined);
});
test('SSO HTTP identity switching requires matching provider subject and personal number', async () => {
    assert.equal((await http(await issue())).body.data.user.id, userId);
    assert.equal((await http(await issue({ subject: 'subject-two', personalNumber: '0012346' }))).body.data.user.id, secondUserId);
    const mismatch = await http(await issue({ subject: 'subject-two', personalNumber: '0012345' }));
    assert.equal(mismatch.response.status, 403); assert.equal(mismatch.body.code, 'IDENTITY_BINDING_CONFLICT');
});
test('SSO HTTP refresh verifies a newly issued token and honors current repository revocation', async () => {
    assert.equal((await http(await issue({ expiresAt: 1 }))).response.status, 401);
    const fresh = await issue();
    assert.equal((await http(fresh)).response.status, 200);
    revoked.add('subject-one');
    const result = await http(fresh);
    assert.equal(result.response.status, 401); assert.equal(result.body.code, 'ACCOUNT_SESSION_REVOKED');
});
test('SSO HTTP reloads authoritative membership after permission revocation', async () => {
    const token = await issue();
    assert.equal((await http(token)).body.data.status, 'AUTHORIZED');
    authorization.delete(userId);
    const result = await http(token);
    assert.equal(result.body.data.status, 'ACCESS_REQUIRED'); assert.equal(result.body.data.reason, 'NO_ACTIVE_MEMBERSHIPS');
});
test('SSO socket handshake uses the same JWT contract and rejects profile-only or wrong-audience credentials', async () => {
    for (const auth of [{ profile: { LoginName: '0012345', IsSiteAdmin: true } },
        { accessToken: await issue({ audience: 'https://sharepoint.example.test' }) }]) {
        const result = await connect({ auth });
        try { assert.ok(result.error); assert.equal(result.socket.connected, false); } finally { result.socket.close(); }
    }
    const result = await connect({ auth: { accessToken: await issue() } });
    try {
        assert.equal(result.error, undefined);
        const rooms = io.sockets.sockets.get(result.socket.id).rooms;
        assert.equal(rooms.has('room:room-one'), true); assert.equal(rooms.has('room:room-two'), false);
    } finally { result.socket.close(); }
});
test('SSO socket permission revocation removes subscriptions and disabling disconnects the socket', async () => {
    const result = await connect({ auth: { accessToken: await issue() } });
    try {
        assert.equal(result.error, undefined);
        const serverSocket = io.sockets.sockets.get(result.socket.id);
        authorization.delete(userId); await io.refreshUserAccess(userId);
        assert.equal(serverSocket.rooms.has('room:room-one'), false);
        const disconnected = once(result.socket, 'disconnect', { signal: AbortSignal.timeout(5000) });
        users[0].isActive = false; await io.refreshUserAccess(userId); await disconnected;
        assert.equal(result.socket.connected, false);
    } finally { result.socket.close(); }
});
test('SSO socket reconnect accepts refreshed proof for the newly selected identity', async () => {
    const result = await connect({ auth: { accessToken: await issue() } });
    try {
        assert.equal(result.error, undefined);
        result.socket.disconnect();
        result.socket.auth = { accessToken: await issue({ subject: 'subject-two', personalNumber: '0012346' }) };
        const reconnected = once(result.socket, 'connect', { signal: AbortSignal.timeout(5000) });
        result.socket.connect(); await reconnected;
        const serverSocket = io.sockets.sockets.get(result.socket.id);
        assert.equal(serverSocket.data.userId, secondUserId);
        assert.equal(serverSocket.rooms.has('room:room-two'), true); assert.equal(serverSocket.rooms.has('room:room-one'), false);
    } finally { result.socket.close(); }
});
test('SSO socket token expiration requests renewal and disconnects expired credentials', async () => {
    const result = await connect({ auth: { accessToken: await issue({ expiresAt: Math.floor(Date.now() / 1000) + 2 }) } });
    try {
        assert.equal(result.error, undefined);
        const expired = once(result.socket, 'auth:token-expired', { signal: AbortSignal.timeout(5000) });
        const disconnected = once(result.socket, 'disconnect', { signal: AbortSignal.timeout(5000) });
        await expired; await disconnected; assert.equal(result.socket.connected, false);
    } finally { result.socket.close(); }
});
