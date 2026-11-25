'use strict';
// Real isolated MongoDB, API and Socket.IO; signed synthetic identities only.
const { before, after, test } = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const { io: socketClient } = require('socket.io-client');
const { connectTestDatabase, dropAndDisconnectTestDatabase } = require('./helpers/testDatabase.js');
const { application, createFixture, request, id } = require('../../e2e/itzi/fixture.cjs');
const { signToken } = require('./helpers/authFixture.js');
const { initializeSocket, closeSocket } = require('../src/infrastructure/socket/initializeSocket.js');
let runtime, fixture, io, first, second;
const establish = (token, personalNumber, extra = {}) => request(runtime, '/api/auth/me', {
    token, method: 'POST', body: { ...extra, ...(personalNumber !== undefined ? { personalNumber } : {}) }
});
const create = async (personalNumber, { active = true, member = true, bound = true } = {}) => {
    const subject = 'sp-user-' + personalNumber;
    const user = await runtime.services.userRepository.create({ personalNumber, displayName: 'משתמש בדיקה', isActive: active,
        ...(bound ? { externalIdentity: { provider: runtime.config.auth.providerKey, subject } } : {}) });
    if (member) await runtime.services.membershipRepository.create({ userId: user._id, assignedBy: user._id,
        isActive: true, role: 'ROOM_USER', scopeType: 'ROOM', scopeId: fixture.rooms[0]._id, roomId: fixture.rooms[0]._id,
        subEnvironmentId: fixture.subEnvironment._id, environmentId: fixture.environment._id, systemId: fixture.system._id });
    const token = await signToken({ subject, personalNumber, displayName: user.displayName, expiresIn: '2h' });
    return { user, token, subject, personalNumber };
};
before(async () => {
    await connectTestDatabase(); runtime = await application(); fixture = await createFixture(runtime);
    io = initializeSocket({ httpServer: runtime.server, config: runtime.config, logger: runtime.logger, services: runtime.services });
    runtime.services.realtimePublisher.setIo(io);
    first = await create('0012345'); second = await create('A1b2');
});
after(async () => {
    await closeSocket(io);
    if (runtime?.server.listening) await new Promise(resolve => runtime.server.close(resolve));
    await dropAndDisconnectTestDatabase();
});
test('real API matches SharePoint UserName to verified identity and preserves leading zeros', async () => {
    for (const displayName of ['שם מקורי', 'שם שהוחלף']) {
        const token = await signToken({ subject: first.subject, personalNumber: first.personalNumber, displayName });
        const result = await establish(token, first.personalNumber, { UserName: second.personalNumber, displayName });
        assert.equal(result.status, 200); assert.equal(result.data.status, 'AUTHORIZED');
        assert.equal(result.data.user.id, id(first.user));
        assert.equal(result.data.user.personalNumberMasked, '***2345');
        assert.equal(result.headers.get('cache-control'), 'no-store');
    }
    assert.equal((await establish(second.token, 'A1b2')).data.user.id, id(second.user));
});
test('management creates and edits a long passwordless identifier, which then signs in with its verified identity', async () => {
    const personalNumber = '000001234567890123';
    const roomId = id(fixture.rooms[0]);
    const input = { personalNumber, displayName: 'New SharePoint user', role: 'ROOM_USER', scope: {
        scopeType: 'ROOM', scopeId: roomId, roomId, systemId: id(fixture.system),
        environmentId: id(fixture.environment), subEnvironmentId: id(fixture.subEnvironment)
    } };
    for (const actor of ['super', 'environmentAdmin', 'subAdmin', 'manager', 'ordinary']) {
        const result = await request(runtime, '/api/users', { token: fixture.users[actor].token, method: 'POST',
            body: { ...input, personalNumber: personalNumber + actor } });
        assert.equal(result.status, actor === 'ordinary' ? 403 : 201, actor);
    }
    const admin = fixture.users.super.token;
    const token = await signToken({ subject: 'sp-new-long-user', personalNumber });
    assert.equal((await establish(token, personalNumber)).data.reason, 'USER_NOT_PROVISIONED');
    assert.equal(await runtime.services.userRepository.findByPersonalNumber(personalNumber), null);
    const created = await request(runtime, '/api/users', { token: admin, method: 'POST', body: input });
    assert.equal(created.status, 201);
    assert.equal(created.data.personalNumber, personalNumber);
    assert.equal((await request(runtime, '/api/users', { token: admin, method: 'POST', body: input })).status, 409);
    const edited = await request(runtime, '/api/users/' + created.data.id, { token: admin, method: 'PATCH',
        headers: { 'If-Match': String(created.data.version) }, body: { displayName: 'Edited SharePoint user' } });
    assert.equal(edited.status, 200);
    const access = await establish(token, personalNumber);
    assert.equal(access.data.user.id, created.data.id);
    assert.equal(access.data.user.displayName, 'Edited SharePoint user');
    assert.deepEqual(access.data.effectiveAccess.roomIds, [roomId]);
});
test('missing, empty, non-string and mismatching assertions cannot authenticate another user', async () => {
    for (const personalNumber of [undefined, '', '   ', 12345]) {
        const result = await establish(first.token, personalNumber);
        assert.equal(result.status, 401); assert.equal(result.body.error.code, 'PERSONAL_NUMBER_INVALID');
    }
    for (const [actor, number] of [[first, second.personalNumber], [first, '12345'], [second, 'a1b2'], [first, ' 0012345 '], [first, '0012345\n'], [first, '00123456789'], [first, 'A1 b2'], [first, 'A1-b2']]) {
        const result = await establish(actor.token, number);
        assert.equal(result.status, 403); assert.equal(result.body.error.code, 'IDENTITY_PERSONAL_NUMBER_MISMATCH');
    }
    assert.equal((await establish(undefined, first.personalNumber)).status, 401);
});
test('tampered assertion is rejected before binding a previously unbound account', async () => {
    const actor = await create('B00001', { bound: false });
    assert.equal((await establish(actor.token, first.personalNumber)).status, 403);
    const untouched = await runtime.services.userRepository.findById(id(actor.user), { includeIdentityProtection: true });
    assert.equal(untouched.externalIdentity?.subject, undefined);
    assert.equal((await establish(actor.token, actor.personalNumber)).data.user.id, id(actor.user));
});
test('approved personal number cannot override a conflicting stable provider subject', async () => {
    const token = await signToken({ subject: second.subject, personalNumber: first.personalNumber });
    const result = await establish(token, first.personalNumber);
    assert.equal(result.status, 403); assert.equal(result.body.error.code, 'IDENTITY_BINDING_CONFLICT');
});
test('verified unprovisioned, no-membership, pending and disabled identities retain their access states', async () => {
    const unknown = await signToken({ subject: 'sp-unknown', personalNumber: 'U0001' });
    assert.equal((await establish(unknown, 'U0001')).data.reason, 'USER_NOT_PROVISIONED');
    const needs = await create('P0001', { member: false });
    assert.equal((await establish(needs.token, needs.personalNumber)).data.reason, 'NO_ACTIVE_MEMBERSHIPS');
    const pending = await request(runtime, '/api/access-requests', { token: needs.token, method: 'POST', body: {
        requestType: 'INITIAL_ACCESS', requestedRole: 'ROOM_USER', requestedScopeType: 'ROOM', requestedScopeId: id(fixture.rooms[0]),
        systemId: id(fixture.system), environmentId: id(fixture.environment), subEnvironmentId: id(fixture.subEnvironment),
        roomId: id(fixture.rooms[0]), reason: 'בקשת בדיקה מבודדת' } });
    assert.equal(pending.status, 201);
    assert.equal((await establish(needs.token, needs.personalNumber)).data.status, 'ACCESS_REQUEST_PENDING');
    const disabled = await create('D0001', { active: false });
    const result = await establish(disabled.token, disabled.personalNumber);
    assert.equal(result.status, 403); assert.equal(result.body.error.code, 'USER_DISABLED');
});
test('authorized super admin with no environments retains management capabilities', async () => {
    const actor = await create('S0001', { member: false });
    const system = await runtime.services.organization.managementService.createSystem({ key: 'SP_EMPTY', name: 'מערכת בדיקה ריקה' });
    await runtime.services.membershipRepository.create({ userId: actor.user._id, assignedBy: actor.user._id, isActive: true,
        role: 'SUPER_ADMIN', scopeType: 'SYSTEM', scopeId: system._id, systemId: system._id });
    const result = await establish(actor.token, actor.personalNumber);
    assert.equal(result.data.status, 'AUTHORIZED'); assert.equal(result.data.capabilities.manageSystem, true);
    assert.equal(result.data.capabilities.organizationHierarchy.canCreateEnvironment, true);
    assert.deepEqual(result.data.effectiveAccess.environmentIds, []);
});
test('logout disconnects the matching socket and durably rejects POST login and protected read/write replay', async () => {
    const socket = socketClient(runtime.baseUrl, { transports: ['websocket'], reconnection: false,
        auth: { accessToken: first.token }, extraHeaders: { Origin: 'http://localhost:5173' } });
    try {
        await once(socket, 'connect', { signal: AbortSignal.timeout(5000) });
        const disconnected = once(socket, 'disconnect', { signal: AbortSignal.timeout(5000) });
        assert.equal((await request(runtime, '/api/auth/logout', { token: first.token, method: 'POST' })).status, 200);
        await disconnected;
        assert.equal(socket.connected, false);
        for (const [pathname, method, body] of [
            ['/api/auth/me', 'POST', { personalNumber: first.personalNumber }],
            ['/api/tickets?roomId=' + id(fixture.rooms[0]), 'GET'],
            ['/api/tickets/number-reservations', 'POST', { roomId: id(fixture.rooms[0]) }]
        ]) {
            const result = await request(runtime, pathname, { token: first.token, method, body });
            assert.equal(result.status, 401); assert.equal(result.body.error.code, 'ACCOUNT_SESSION_REVOKED');
        }
        socket.auth = { accessToken: first.token };
        const reconnectError = once(socket, 'connect_error', { signal: AbortSignal.timeout(5000) });
        socket.connect(); await reconnectError; assert.equal(socket.connected, false);
    } finally { socket.close(); }
});
test('membership removal revokes protected reads/writes and organization socket rooms immediately', async () => {
    const socket = socketClient(runtime.baseUrl, { transports: ['websocket'], reconnection: false,
        auth: { accessToken: second.token }, extraHeaders: { Origin: 'http://localhost:5173' } });
    try {
        await once(socket, 'connect', { signal: AbortSignal.timeout(5000) });
        const serverSocket = io.sockets.sockets.get(socket.id);
        assert.equal(serverSocket.rooms.has('room:' + id(fixture.rooms[0])), true);
        const memberships = await runtime.services.membershipRepository.findActiveByUserId(id(second.user));
        for (const membership of memberships) {
            const result = await request(runtime, `/api/users/${id(second.user)}/memberships/${id(membership)}`, { token: fixture.users.super.token, method: 'DELETE' });
            assert.equal(result.status, 200);
        }
        assert.equal((await establish(second.token, second.personalNumber)).data.status, 'ACCESS_REQUIRED');
        assert.equal(serverSocket.rooms.has('room:' + id(fixture.rooms[0])), false);
        for (const [pathname, method, body] of [
            ['/api/tickets?roomId=' + id(fixture.rooms[0]), 'GET'],
            ['/api/tickets/number-reservations', 'POST', { roomId: id(fixture.rooms[0]) }]
        ]) assert.equal((await request(runtime, pathname, { token: second.token, method, body })).status, 403);
    } finally { socket.close(); }
});
