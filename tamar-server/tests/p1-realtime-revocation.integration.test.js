const assert = require('node:assert/strict');
const { test, beforeEach, afterEach } = require('node:test');
const { connectTestDatabase, clearTestCollections, dropAndDisconnectTestDatabase } = require('./helpers/testDatabase.js');
const { createP1Fixture } = require('./helpers/p1Fixture.js');
let f;
beforeEach(async () => { await connectTestDatabase(); await clearTestCollections(); f = await createP1Fixture(); });
afterEach(async () => { await f?.close(); await dropAndDisconnectTestDatabase(); });
const dataEvents = (client, id) => client.events.filter((e) => /^(ticket:|board:|dashboard:)/.test(e.event) && (!id || e.ticketId === id));
// Revocation scenarios need another administrator of the exact same role/scope.
// A SUPER_ADMIN is intentionally not a substitute for the last-admin guard.
const preserveAdministrator = async (role, room = f.rooms[1]) => {
    if (role === 'ROOM_USER') return;
    const replacement = await f.services.userRepository.create({
        personalNumber: require('./helpers/syntheticPersonalNumber.js')(), displayName: 'Synthetic replacement administrator', isActive: true
    });
    assert.equal((await f.grant(role, room, { id: String(replacement._id) })).status, 200);
};

for (const role of ['ROOM_USER', 'ROOM_MANAGER', 'SYSTEM_ADMIN', 'ENVIRONMENT_ADMIN']) {
    test(`F01 ${role} revocation stops data on every existing socket and reconnect`, async () => {
        await preserveAdministrator(role);
        const assigned = await f.grant(role);
        assert.equal(assigned.status, 200);
        const member = assigned.body.data.memberships.find((m) => m.role === role);
        const clients = [await f.connect(), await f.connect()];
        assert.ok(clients.every((c) => !c.error));
        const before = await f.emit();
        assert.ok(clients.every((c) => dataEvents(c, before).length > 0));
        assert.equal((await f.revoke(member)).status, 200);
        assert.equal((await f.api(f.target, `/api/tickets?roomId=${f.rooms[1]._id}`)).status, 403);
        const after = await f.emit();
        assert.ok(clients.every((c) => dataEvents(c, after).length === 0));
        const reconnected = await f.connect();
        assert.equal(reconnected.error, null); // identity-only session remains valid
        const next = await f.emit();
        assert.equal(dataEvents(reconnected, next).length, 0);
        assert.equal((await f.grant(role)).status, 200);
        const restored = await f.emit();
        assert.ok([...clients, reconnected].every((c) => dataEvents(c, restored).length > 0));
    });
}

test('F01 Room Manager loses B while A subscriptions and user channels remain valid', async () => {
    await preserveAdministrator('ROOM_MANAGER', f.rooms[1]);
    await f.grant('ROOM_MANAGER', f.rooms[0]);
    const assigned = await f.grant('ROOM_MANAGER', f.rooms[1]);
    const member = assigned.body.data.memberships.find((m) => m.roomId === String(f.rooms[1]._id));
    const client = await f.connect();
    await f.revoke(member);
    assert.equal(client.socket.connected, true);
    assert.equal((await f.api(f.target, `/api/tickets?roomId=${f.rooms[0]._id}`)).status, 200);
    // Ticket list intersects the requested filter with authorized scopes and
    // can return an empty 200 when another valid membership remains.
    assert.equal((await f.api(f.target, `/api/settings/rooms/${f.rooms[1]._id}`)).status, 403);
    assert.equal((await f.api(f.target, `/api/tickets?roomId=${f.rooms[1]._id}`)).body.data.items.length, 0);
    assert.equal(dataEvents(client, await f.emit(f.rooms[1])).length, 0);
    assert.ok(dataEvents(client, await f.emit(f.rooms[0])).length > 0);
    assert.ok(f.io.sockets.sockets.get(client.socket.id).rooms.has(`user:${f.target.id}`));
});

test('F01 revoking the last exact-scope administrator remains forbidden and preserves access', async () => {
    const assigned = await f.grant('ROOM_MANAGER');
    const member = assigned.body.data.memberships.find(m => m.role === 'ROOM_MANAGER');
    const result = await f.revoke(member);
    assert.equal(result.status, 403);
    assert.equal((await f.api(f.target, `/api/settings/rooms/${f.rooms[1]._id}`)).status, 200);
});

for (const parent of ['SYSTEM_ADMIN', 'ENVIRONMENT_ADMIN', 'SUPER_ADMIN']) {
    test(`F01 ${parent} still authorizes B when a redundant Room membership is revoked`, async () => {
        await f.grant(parent);
        const assigned = await f.grant('ROOM_USER');
        const member = assigned.body.data.memberships.find((m) => m.role === 'ROOM_USER');
        const client = await f.connect();
        await f.revoke(member);
        assert.equal(client.socket.connected, true);
        assert.equal((await f.api(f.target, `/api/tickets?roomId=${f.rooms[1]._id}`)).status, 200);
        assert.ok(dataEvents(client, await f.emit()).length > 0);
    });
}

test('F01 inactive user is disconnected on all sockets and cannot reconnect', async () => {
    await f.grant('ROOM_USER');
    const clients = [await f.connect(), await f.connect()];
    const profile = await f.api(f.admin, `/api/users/${f.target.id}`);
    const response = await f.api(f.admin, `/api/users/${f.target.id}`, 'PATCH', { isActive: false }, profile.body.data.version);
    assert.equal(response.status, 200);
    await f.wait(50);
    assert.ok(clients.every((c) => !c.socket.connected));
    assert.equal((await f.api(f.target, `/api/tickets?roomId=${f.rooms[1]._id}`)).status, 403);
    assert.ok((await f.connect()).error);
    const after = await f.emit();
    assert.ok(clients.every((c) => dataEvents(c, after).length === 0));
});
