const assert = require('node:assert/strict');
const { before, beforeEach, after, test } = require('node:test');
const { io: connect } = require('socket.io-client');
const db = require('./helpers/testDatabase.js');
const api = require('../../e2e/itzi/fixture.cjs');
const User = require('../src/modules/users/models/User.js');
const Membership = require('../src/modules/memberships/models/OrganizationMembership.js');
const { initializeSocket, closeSocket } = require('../src/infrastructure/socket/initializeSocket.js');
let runtime, io, sequence = 0;
const id = api.id;
const scope = (g, role = 'ROOM_USER') => ({
    scopeType: role === 'SYSTEM_ADMIN' ? 'SUB_ENVIRONMENT' : 'ROOM',
    scopeId: id(role === 'SYSTEM_ADMIN' ? g.subEnvironment : g.rooms[0]),
    systemId: id(g.system), environmentId: id(g.environment), subEnvironmentId: id(g.subEnvironment),
    ...(role === 'SYSTEM_ADMIN' ? {} : { roomId: id(g.rooms[0]) })
});
const ok = (r, status = 200) => { assert.equal(r.status, status, JSON.stringify(r.body)); return r.data; };
const call = (f, url, method = 'GET', body, actor = 'super', version) => api.request(runtime, url, {
    personalNumber: f.users[actor].personalNumber, method, body,
    headers: version === undefined ? {} : { 'If-Match': String(version) }
});
async function actor(f, name, grants) {
    const user = await runtime.services.userRepository.create({ personalNumber: '00951' + String(++sequence).padStart(5, '0'), displayName: name, isActive: true });
    for (const [g, role] of grants) await runtime.services.membershipRepository.create({ userId: user._id, role, ...scope(g, role), isActive: true, assignedBy: f.users.super.id });
    return f.users[name] = { id: id(user), personalNumber: user.personalNumber };
}
async function target(f, number = '0095123456') {
    return ok(await call(f, '/api/users', 'POST', { personalNumber: number, displayName: 'Scope regression target', role: 'ROOM_USER', scope: scope(f) }), 201);
}
before(async () => {
    await db.connectTestDatabase(); runtime = await api.application({ authMode: 'personal_number' });
    io = initializeSocket({ httpServer: runtime.server, config: runtime.config, logger: runtime.logger, services: runtime.services });
    runtime.services.realtimePublisher.setIo(io);
});
beforeEach(db.clearTestCollections);
after(async () => { await closeSocket(io); if (runtime.server.listening) await new Promise(r => runtime.server.close(r)); await db.dropAndDisconnectTestDatabase(); });

test('mixed Room Manager and unrelated elevated grant cannot rename or deactivate; target DTO denies profile controls', async () => {
    const f = await api.createFixture(runtime, { foreign: true, roomFields: 'none' });
    await actor(f, 'mixed', [[f, 'ROOM_MANAGER'], [f.graphs[1], 'SYSTEM_ADMIN']]);
    const user = await target(f), before = await User.findById(user.id).lean();
    const detail = ok(await call(f, '/api/users/' + user.id, 'GET', undefined, 'mixed'));
    assert.equal(detail.permissions.canEditUserProfile, false);
    assert.equal(detail.permissions.canSetUserActive, false);
    for (const updates of [{ displayName: 'Forbidden' }, { isActive: false }]) {
        const result = await call(f, '/api/users/' + user.id, 'PATCH', updates, 'mixed', user.version);
        assert.equal(result.status, 403); assert.equal(result.body.error.code, 'USER_PROFILE_UPDATE_FORBIDDEN');
        assert.deepEqual(await User.findById(user.id).lean(), before);
    }
});

test('same-scope elevated grants can rename/deactivate/reactivate while every target membership needs profile coverage', async () => {
    const f = await api.createFixture(runtime, { foreign: true, roomFields: 'none' }), user = await target(f);
    let current = ok(await call(f, '/api/users/' + user.id, 'GET', undefined, 'environmentAdmin'));
    assert.equal(current.permissions.canEditUserProfile, true);
    current = ok(await call(f, '/api/users/' + user.id, 'PATCH', { displayName: 'Allowed' }, 'environmentAdmin', current.version));
    current = ok(await call(f, '/api/users/' + user.id, 'PATCH', { isActive: false }, 'subAdmin', current.version));
    assert.equal(current.isActive, false);
    current = ok(await call(f, '/api/users/' + user.id, 'PATCH', { isActive: true }, 'subAdmin', current.version));
    await runtime.services.membershipRepository.create({ userId: user.id, role: 'ROOM_USER', ...scope(f.graphs[1]), isActive: true, assignedBy: f.users.super.id });
    const before = await User.findById(user.id).lean();
    assert.equal((await call(f, '/api/users/' + user.id, 'PATCH', { displayName: 'Outside scope' }, 'environmentAdmin', current.version)).status, 403);
    assert.deepEqual(await User.findById(user.id).lean(), before);
    current = ok(await call(f, '/api/users/' + user.id, 'PATCH', { displayName: 'System-wide allowed' }, 'super', current.version));
    assert.equal(current.displayName, 'System-wide allowed');
});

test('opaque identifiers survive create, exact search, HTTP identification and Socket handshake without coercion or truncation', async () => {
    const f = await api.createFixture(runtime, { roomFields: 'none' });
    for (const number of ['12345678901', 'A'.repeat(512), 'משתמש/חדש + % 001', ' מזהה עם רווחים ', 'Ａ００1', 'a1', 'A1']) {
        const user = await target(f, number);
        assert.equal(user.personalNumber, number);
        assert.equal((await User.findById(user.id).select('+personalNumber').lean()).personalNumber, number);
        const list = ok(await call(f, '/api/users?search=' + encodeURIComponent(number)));
        assert.ok(list.items.some(row => row.id === user.id && row.personalNumber === number));
        const identified = await api.request(runtime, '/api/auth/me', { method: 'POST', body: { personalNumber: number }, headers: { 'X-Tamar-Personal-Number-Encoded': encodeURIComponent(number) } });
        ok(identified);
        const socket = connect(runtime.baseUrl, { auth: { personalNumber: number }, transports: ['websocket'], reconnection: false, timeout: 5000 });
        try {
            await new Promise((resolve, reject) => { socket.once('connect', resolve); socket.once('connect_error', reject); });
            assert.equal(io.sockets.sockets.get(socket.id).data.userId, user.id);
        } finally { socket.close(); }
    }
});

test('empty and non-string identifiers fail without writes; exact duplicate identifiers still conflict', async () => {
    const f = await api.createFixture(runtime, { roomFields: 'none' }), count = await User.countDocuments();
    for (const personalNumber of ['', '   ', null, 1234, {}, ['user']]) {
        const r = await call(f, '/api/users', 'POST', { personalNumber, displayName: 'Invalid', role: 'ROOM_USER', scope: scope(f) });
        assert.equal(r.status, 422); assert.equal(await User.countDocuments(), count);
    }
    const number = 'מזהה/חופשי'; await target(f, number);
    const r = await call(f, '/api/users', 'POST', { personalNumber: number, displayName: 'Duplicate', role: 'ROOM_USER', scope: scope(f) });
    assert.equal(r.status, 409); assert.equal(await User.countDocuments({ personalNumber: number }), 1);
});

test('encoded HTTP identity rejects malformed or ambiguous credentials and preserves exact body agreement', async () => {
    const f = await api.createFixture(runtime, { roomFields: 'none' }); await target(f, 'שם + %');
    for (const headers of [
        { 'X-Tamar-Personal-Number-Encoded': '%' },
        { 'X-Tamar-Personal-Number-Encoded': encodeURIComponent('שם + %'), 'X-Tamar-Personal-Number': f.users.super.personalNumber }
    ]) assert.equal((await api.request(runtime, '/api/auth/me', { method: 'POST', body: { personalNumber: 'שם + %' }, headers })).status, 401);
    assert.equal((await api.request(runtime, '/api/auth/me', { method: 'POST', body: { personalNumber: 'different' }, headers: { 'X-Tamar-Personal-Number-Encoded': encodeURIComponent('שם + %') } })).status, 403);
});
