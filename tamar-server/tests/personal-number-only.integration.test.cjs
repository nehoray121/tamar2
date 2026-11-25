'use strict';
// Owned MongoDB + HTTP + Socket.IO. No Tamar access-token issuer or JWKS is configured.
const { before, after, test } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { once } = require('node:events');
const { io: socketClient } = require('socket.io-client');
const { connectTestDatabase, dropAndDisconnectTestDatabase } = require('./helpers/testDatabase.js');
const { loadEnvironment } = require('../src/config/env.js');
const createServices = require('../src/infrastructure/bootstrap/createServiceContainer.js');
const createApp = require('../src/app.js');
const { initializeSocket, closeSocket } = require('../src/infrastructure/socket/initializeSocket.js');
let config, services, server, io, origin, system, environment, subEnvironment, rooms, admin, first, second;
const id = value => String(value?._id || value);
const logger = { info() {}, warn() {}, error() {}, debug() {} };
const request = async (number, pathname, { method = 'GET', body, headers = {} } = {}) => {
    const response = await fetch(origin + pathname, { method, signal: AbortSignal.timeout(10000),
        headers: { ...(number !== undefined ? { 'X-Tamar-Personal-Number': number } : {}),
            ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...headers },
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
    const text = await response.text(); let payload; try { payload = JSON.parse(text); } catch { payload = text; }
    return { status: response.status, body: payload, data: payload?.data, headers: response.headers };
};
const me = (number, body = { personalNumber: number }) => request(number, '/api/auth/me', { method: 'POST', body });
const scope = room => ({ scopeType: 'ROOM', scopeId: id(room), systemId: id(system), environmentId: id(environment), subEnvironmentId: id(subEnvironment), roomId: id(room) });
const createUser = async (number, { role = 'ROOM_USER', room = rooms?.[0], active = true, binding = true, targetSystem = system } = {}) => {
    const user = await services.userRepository.create({ personalNumber: number, displayName: 'בדיקה ' + number, isActive: active,
        ...(binding ? { externalIdentity: { provider: 'legacy-provider', subject: 'unchanged-subject-' + number } } : {}) });
    if (role) await services.membershipRepository.create({ userId: user._id, assignedBy: user._id, isActive: true, role,
        ...(role === 'SUPER_ADMIN' ? { scopeType: 'SYSTEM', scopeId: targetSystem._id, systemId: targetSystem._id } : scope(room)) });
    return user;
};
const connect = auth => new Promise(resolve => {
    const socket = socketClient(origin, { transports: ['websocket'], auth, reconnection: false, timeout: 3000,
        extraHeaders: { Origin: 'http://localhost:5173' } });
    socket.once('connect', () => resolve({ socket })); socket.once('connect_error', error => resolve({ socket, error }));
});
before(async () => {
    await connectTestDatabase();
    config = loadEnvironment({ loadDotenv: false, source: { NODE_ENV: 'test', PORT: '4000', AUTH_MODE: 'personal_number',
        CLIENT_ORIGINS: 'http://localhost:5173', MONGODB_URI: process.env.TEST_MONGODB_URI,
        MONGODB_DATABASE: 'tamar_management', LOG_LEVEL: 'error', IDENTITY_SIGNING_KEY: 'isolated-number-only-privacy-key-at-least-32' } });
    assert.equal(config.auth.mode, 'personal_number'); assert.equal(config.auth.issuer, undefined);
    services = createServices({ config, logger });
    assert.equal(services.auth.accessTokenVerifier, null); assert.equal(services.auth.claimsMapper, null);
    server = http.createServer(createApp({ config, logger, services }));
    io = initializeSocket({ httpServer: server, config, logger, services }); services.realtimePublisher.setIo(io);
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve)); origin = 'http://127.0.0.1:' + server.address().port;
    const m = services.organization.managementService;
    system = await m.createSystem({ key: 'NUMBERONLY', name: 'מספר אישי בלבד' });
    environment = await m.createEnvironment({ systemId: system._id, key: 'number-env', name: 'סביבת בדיקה' });
    subEnvironment = await m.createSubEnvironment({ systemId: system._id, environmentId: environment._id, key: 'number-sub', name: 'תת סביבת בדיקה' });
    rooms = [];
    for (const index of [0, 1]) rooms.push(await m.createRoom({ systemId: system._id, environmentId: environment._id,
        subEnvironmentId: subEnvironment._id, key: 'number-room-' + index, name: 'חדר ' + index }));
    admin = await createUser('Admin001', { role: 'SUPER_ADMIN' });
    first = await createUser('0012345'); second = await createUser('A1b2', { room: rooms[1] });
});
after(async () => {
    await closeSocket(io); if (server?.listening) await new Promise(resolve => server.close(resolve));
    await dropAndDisconnectTestDatabase();
});
test('number-only HTTP reaches current DB account without tokens, preserves zeros, case and legacy provider binding', async () => {
    const originalBinding = { ...first.externalIdentity.toObject() };
    for (const name of ['original display', 'different display']) {
        const result = await me('0012345', { personalNumber: '0012345', UserName: 'A1b2', displayName: name });
        assert.equal(result.status, 200); assert.equal(result.data.status, 'AUTHORIZED');
        assert.equal(result.data.identityAssurance, 'client-asserted'); assert.equal(result.data.user.id, id(first));
        assert.equal(result.data.user.personalNumberMasked, '***2345'); assert.equal(result.headers.get('set-cookie'), null);
    }
    const stored = await services.userRepository.findById(first._id, { includeIdentityProtection: true });
    assert.deepEqual(stored.externalIdentity.toObject(), originalBinding);
    assert.equal((await me('A1b2')).data.user.id, id(second));
    assert.equal((await me('a1b2')).data.status, 'ACCESS_REQUIRED');
});
test('intentional limitation: changing both header and body selects the other account; mismatch only checks consistency', async () => {
    const mismatch = await me('0012345', { personalNumber: 'A1b2' });
    assert.equal(mismatch.status, 403); assert.equal(mismatch.body.error.code, 'PERSONAL_NUMBER_ASSERTION_MISMATCH');
    const selected = await me('A1b2');
    assert.equal(selected.status, 200); assert.equal(selected.data.user.id, id(second));
    assert.deepEqual(selected.data.effectiveAccess.roomIds, [id(rooms[1])]);
});
test('missing or malformed identifiers and duplicate wire headers fail; Bearer alone is not a fallback', async () => {
    assert.equal((await request(undefined, '/api/auth/me')).status, 401);
    assert.equal((await request(undefined, '/api/auth/me', { headers: { Authorization: 'Bearer unused-token' } })).status, 401);
    for (const value of [undefined, '', '   ', 12345]) {
        assert.equal((await me('0012345', value === undefined ? {} : { personalNumber: value })).status, 401);
    }
    for (const value of ['0012345 ', '0012345\n', '12345678901', 'A-1']) assert.equal((await me('0012345', { personalNumber: value })).status, 403);
    assert.equal((await request('', '/api/auth/me')).status, 401);
    for (const value of ['A, B', '12345678901', 'A-1']) {
        const result = await request(value, '/api/auth/me');
        assert.equal(result.status, 200); assert.equal(result.data.status, 'ACCESS_REQUIRED');
    }
    const duplicate = await new Promise((resolve, reject) => {
        const req = http.request(origin + '/api/auth/me', { headers: { 'X-Tamar-Personal-Number': ['0012345', 'A1b2'] } }, res => {
            res.resume(); res.once('end', () => resolve(res.statusCode));
        }); req.once('error', reject); req.end();
    }); assert.equal(duplicate, 401);
});
test('CORS preflight allows the assertion header for configured origin and rejects another origin', async () => {
    for (const assertion of ['x-tamar-personal-number', 'x-tamar-personal-number-encoded']) {
        for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) {
            const headers = { Origin: 'http://localhost:5173', 'Access-Control-Request-Method': method,
                'Access-Control-Request-Headers': `content-type,${assertion},if-match` };
            const good = await request(undefined, '/api/auth/me', { method: 'OPTIONS', headers });
            assert.equal(good.status, 204);
            assert.ok(good.headers.get('access-control-allow-headers').split(',').includes(assertion));
            assert.ok(good.headers.get('access-control-allow-methods').split(',').includes(method));
            assert.equal((await request(undefined, '/api/auth/me', { method: 'OPTIONS', headers: { ...headers, Origin: 'https://other.invalid' } })).status, 403);
        }
    }
});
test('unknown, no-membership, pending, disabled and administrator without environments keep distinct DB access states', async () => {
    assert.equal((await me('Unknown1')).data.reason, 'USER_NOT_PROVISIONED');
    const needs = await createUser('Needs001', { role: null });
    assert.equal((await me(needs.personalNumber)).data.reason, 'NO_ACTIVE_MEMBERSHIPS');
    const requestBody = { requestType: 'INITIAL_ACCESS', requestedRole: 'ROOM_USER', requestedScopeType: 'ROOM',
        requestedScopeId: id(rooms[0]), systemId: id(system), environmentId: id(environment),
        subEnvironmentId: id(subEnvironment), roomId: id(rooms[0]), reason: 'בדיקת בקשה' };
    assert.equal((await request(needs.personalNumber, '/api/access-requests', { method: 'POST', body: requestBody })).status, 201);
    assert.equal((await me(needs.personalNumber)).data.status, 'ACCESS_REQUEST_PENDING');
    const disabled = await createUser('Disabled1', { active: false });
    assert.equal((await me(disabled.personalNumber)).body.error.code, 'USER_DISABLED');
    const emptySystem = await services.organization.managementService.createSystem({ key: 'NUMBEREMPTY', name: 'מערכת ללא סביבה' });
    const empty = await createUser('EmptyAdmin', { role: 'SUPER_ADMIN', targetSystem: emptySystem });
    const state = (await me(empty.personalNumber)).data;
    assert.equal(state.status, 'AUTHORIZED'); assert.equal(state.capabilities.organizationHierarchy.canCreateEnvironment, true);
    assert.deepEqual(state.effectiveAccess.environmentIds, []);
});
test('actor header stays independent of created target number; create search and login preserve the same account', async () => {
    const target = 'Ab12CD3456'; const body = { personalNumber: target, displayName: 'יצירה לחיפוש', role: 'ROOM_USER', scope: scope(rooms[0]) };
    assert.equal((await request(first.personalNumber, '/api/users', { method: 'POST', body })).status, 403);
    const created = await request(admin.personalNumber, '/api/users', { method: 'POST', body });
    assert.equal(created.status, 201, JSON.stringify(created.body));
    assert.equal((await me(target)).data.user.id, created.data.id);
    assert.equal((await me(admin.personalNumber)).data.user.id, id(admin));
    const found = await request(admin.personalNumber, '/api/users?search=' + target.toLowerCase());
    assert.equal(found.status, 200); assert.equal(found.data.items.some(row => row.id === created.data.id), true);
    const stored = await services.userRepository.findById(created.data.id, { includeIdentityProtection: true });
    assert.equal(stored.personalNumber, target); assert.equal(stored.externalIdentity?.subject, undefined);
});
test('access approval preserves an existing external binding and provisions unknown asserted numbers without creating one', async () => {
    for (const number of ['Needs001', 'New00001']) {
        let pending = (await request(number, '/api/access-requests/me')).data.find(row => row.status === 'PENDING');
        if (!pending) pending = (await request(number, '/api/access-requests', { method: 'POST', body: {
            requestType: 'INITIAL_ACCESS', requestedRole: 'ROOM_USER', requestedScopeType: 'ROOM', requestedScopeId: id(rooms[0]),
            systemId: id(system), environmentId: id(environment), subEnvironmentId: id(subEnvironment), roomId: id(rooms[0])
        } })).data;
        assert.equal(pending.identityAssurance, 'client-asserted');
        const approved = await request(admin.personalNumber, '/api/access-requests/' + pending.id + '/approve', { method: 'POST', body: {
            approvedRole: 'ROOM_USER', approvedScopeType: 'ROOM', approvedScopeId: id(rooms[0]), systemId: id(system),
            environmentId: id(environment), subEnvironmentId: id(subEnvironment), roomId: id(rooms[0])
        } });
        assert.equal(approved.status, 200, JSON.stringify(approved.body));
        assert.equal((await me(number)).data.status, 'AUTHORIZED');
        const user = await services.userRepository.findByPersonalNumber(number, { includeIdentityProtection: true });
        assert.equal(user.externalIdentity?.subject, number === 'Needs001' ? 'unchanged-subject-Needs001' : undefined);
    }
});
test('pending requests saved in signed mode remain visible without identity rebinding and notify the number-only requester', async () => {
    const body = { requestType: 'INITIAL_ACCESS', requestedRole: 'ROOM_USER', requestedScopeType: 'ROOM',
        requestedScopeId: id(rooms[0]), systemId: id(system), environmentId: id(environment),
        subEnvironmentId: id(subEnvironment), roomId: id(rooms[0]) };
    for (const [number, provisioned, action] of [['OldWait01', false, 'reject'], ['OldWait02', true, 'cancel']]) {
        const user = provisioned ? await createUser(number, { role: null }) : null;
        const snapshot = { provider: 'legacy-provider', subject: 'unchanged-subject-' + number,
            personalNumber: number, displayName: 'Historical signed requester' };
        const saved = await services.accessRequestService.createAccessRequest({ ...body,
            requesterUserId: user?._id, requesterIdentitySnapshot: snapshot });
        assert.equal((await me(number)).data.status, 'ACCESS_REQUEST_PENDING');
        assert.equal((await request(number, '/api/access-requests/me')).data.some(row => row.id === id(saved)), true);
        assert.equal((await request(number, '/api/access-requests', { method: 'POST', body })).body.error.code, 'ACCESS_REQUEST_DUPLICATE');
        const stored = await services.accessRequestRepository.findById(saved._id, { includeIdentityProtection: true });
        assert.equal(stored.requesterIdentitySnapshot.provider, snapshot.provider);
        assert.equal(stored.requesterIdentitySnapshot.subject, snapshot.subject);
        assert.equal(stored.requesterIdentitySnapshot.identityAssurance, undefined);
        // Signed mode does not gain a personal-number fallback to another provider.
        assert.equal(await services.accessRequestRepository.findCurrentPendingForIdentity({
            provider: 'unrelated-provider', subject: 'unrelated-subject', personalNumber: number }), null);
        assert.equal((await request('Another001', '/api/access-requests/' + id(saved) + '/cancel', { method: 'POST', body: {} })).status, 403);
        const { socket, error } = await connect({ personalNumber: number }); assert.equal(error, undefined);
        try {
            const updated = once(socket, 'access-request:updated', { signal: AbortSignal.timeout(5000) });
            assert.equal((await request(action === 'cancel' ? number : admin.personalNumber,
                '/api/access-requests/' + id(saved) + '/' + action, { method: 'POST', body: {} })).status, 200);
            assert.equal((await updated)[0].id, id(saved));
            assert.equal((await me(number)).data.status, 'ACCESS_REQUIRED');
        } finally { socket.close(); }
        if (user) assert.equal((await services.userRepository.findById(user._id, { includeIdentityProtection: true })).externalIdentity.subject, snapshot.subject);
        else assert.equal(await services.userRepository.findByPersonalNumber(number), null);
    }
});
test('logout is client-only acknowledgement; same number continues to work and no server session is created', async () => {
    const result = await request(first.personalNumber, '/api/auth/logout', { method: 'POST' });
    assert.deepEqual(result.data, { loggedOut: true, serverSessionEnded: false, identityAssurance: 'client-asserted' });
    assert.equal(result.headers.get('set-cookie'), null);
    assert.equal((await me(first.personalNumber)).data.status, 'AUTHORIZED');
});
test('Socket number-only identification respects rooms and membership removal; accessToken alone is rejected', async () => {
    const invalid = await connect({ accessToken: 'unused' }); assert.ok(invalid.error); invalid.socket.close();
    const actor = await createUser('Revoke001');
    const { socket, error } = await connect({ personalNumber: actor.personalNumber }); assert.equal(error, undefined);
    try {
        const serverSocket = io.sockets.sockets.get(socket.id);
        assert.equal(serverSocket.rooms.has('room:' + id(rooms[0])), true);
        assert.equal(serverSocket.rooms.has('room:' + id(rooms[1])), false);
        const memberships = await services.membershipRepository.findActiveByUserId(actor._id);
        for (const membership of memberships) assert.equal((await request(admin.personalNumber,
            `/api/users/${id(actor)}/memberships/${id(membership)}`, { method: 'DELETE' })).status, 200);
        assert.equal(serverSocket.rooms.has('room:' + id(rooms[0])), false);
        assert.equal((await me(actor.personalNumber)).data.status, 'ACCESS_REQUIRED');
        assert.equal((await request(actor.personalNumber, '/api/tickets?roomId=' + id(rooms[0]))).status, 403);
    } finally { socket.close(); }
});
test('disabling an active account disconnects its socket and rejects subsequent API reads/writes', async () => {
    const actor = await createUser('Disable002'); const { socket } = await connect({ personalNumber: actor.personalNumber });
    try {
        const disconnected = once(socket, 'disconnect', { signal: AbortSignal.timeout(5000) });
        const before = await request(admin.personalNumber, '/api/users/' + id(actor));
        assert.equal((await request(admin.personalNumber, '/api/users/' + id(actor), { method: 'PATCH',
            headers: { 'If-Match': before.headers.get('etag') }, body: { isActive: false } })).status, 200);
        await disconnected;
        assert.equal((await me(actor.personalNumber)).body.error.code, 'USER_DISABLED');
        assert.equal((await request(actor.personalNumber, '/api/tickets/number-reservations', { method: 'POST', body: { roomId: id(rooms[0]) } })).status, 403);
    } finally { socket.close(); }
});
test('account deletion removes access; recreating its number remains independent of old signed-identity revocations', async () => {
    const actor = await createUser('Delete001');
    const preview = await request(admin.personalNumber, '/api/users/' + id(actor) + '/deletion-preview');
    assert.equal(preview.status, 200);
    assert.equal((await request(admin.personalNumber, '/api/users/' + id(actor), { method: 'DELETE',
        body: { confirmationToken: preview.data.confirmationToken } })).status, 200);
    assert.equal((await me(actor.personalNumber)).data.reason, 'USER_NOT_PROVISIONED');
    const replacement = await createUser('Delete001', { binding: false });
    assert.equal((await me(replacement.personalNumber)).data.user.id, id(replacement));
    assert.equal(replacement.externalIdentity?.subject, undefined);
});
