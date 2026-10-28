const assert = require('node:assert/strict');
const { test } = require('node:test');
const SocketAuthorization = require('../src/infrastructure/socket/SocketAuthorization.js');
const deferred = () => { let resolve, reject; const promise = new Promise((r, j) => { resolve = r; reject = j; }); return { promise, resolve, reject }; };
const tick = () => new Promise((r) => setImmediate(r));
const active = (rooms) => ({ isActive: true, rooms });
const make = (resolveEffectiveAccess) => {
    const socket = { data: { userId: 'u' }, rooms: new Set(['id', 'identity:verified', 'user:u', 'room:a', 'room:b']), connected: true,
        leave(room) { this.rooms.delete(room); }, join(rooms) { rooms.forEach((room) => this.rooms.add(room)); }, disconnect() { this.connected = false; this.rooms.clear(); } };
    const io = { sockets: { sockets: new Map([['id', socket]]) } };
    return { socket, auth: new SocketAuthorization({ io, scopeResolver: { resolveEffectiveAccess }, organizationRoomsForAccess: (access) => access.rooms }) };
};
test('F01 channels are fenced before the lookup awaits; identity and valid rooms survive refresh', async () => {
    const read = deferred(); const { socket, auth } = make(() => read.promise);
    const result = auth.refreshUserAccess('u');
    assert.equal(socket.rooms.has('room:b'), false);
    assert.equal(socket.rooms.has('identity:verified'), true);
    read.resolve(active(['room:a'])); await result;
    assert.equal(socket.rooms.has('room:a'), true);
    assert.equal(socket.rooms.has('room:b'), false);
});
test('F01 a failed authorization lookup disconnects affected sessions instead of retaining stale channels', async () => {
    const { socket, auth } = make(async () => { throw Error('lookup unavailable'); });
    await assert.rejects(auth.refreshUserAccess('u'), /lookup unavailable/);
    assert.equal(socket.connected, false);
});
test('F01 overlapping refreshes cannot restore a superseded permission snapshot', async () => {
    const first = deferred(); let calls = 0;
    const { socket, auth } = make(() => ++calls === 1 ? first.promise : Promise.resolve(active(['room:a'])));
    const one = auth.refreshUserAccess('u'); await tick();
    const two = auth.refreshUserAccess('u'); first.resolve(active(['room:a', 'room:b']));
    await Promise.all([one, two]);
    assert.equal(socket.rooms.has('room:b'), false);
    assert.equal(socket.rooms.has('room:a'), true);
});
test('F01 a handshake begun before revocation does not join its old authorization snapshot', async () => {
    const first = deferred(); let calls = 0;
    const { socket, auth } = make(() => ++calls === 1 ? first.promise : Promise.resolve(active([])));
    const joining = auth.joinCurrentAccess(socket, 'u'); await tick();
    await auth.refreshUserAccess('u'); first.resolve(active(['room:b'])); await joining;
    assert.equal(socket.rooms.has('room:b'), false);
});
