const assert = require('node:assert/strict');
const { test, before, beforeEach, after } = require('node:test');
const db = require('./helpers/testDatabase.js');
const api = require('../../e2e/itzi/fixture.cjs');
const User = require('../src/modules/users/models/User.js');
const Membership = require('../src/modules/memberships/models/OrganizationMembership.js');

const { id } = api;
const byNumberPath = '/api/users/room-memberships';
const personalNumber = '0000415678';
let runtime;

const roomScope = (graph, room, subEnvironment = graph.subEnvironment) => ({
    scopeType: 'ROOM', scopeId: id(room), roomId: id(room), systemId: id(graph.system),
    environmentId: id(graph.environment), subEnvironmentId: id(subEnvironment)
});
const closeServer = () => new Promise(resolve => runtime.server.close(resolve));
const request = (actor, path, method = 'GET', body) => api.request(runtime, path, {
    personalNumber: actor.personalNumber, method, body
});
const grant = (actor, scope, role = 'ROOM_USER', number = personalNumber) => (
    request(actor, byNumberPath, 'POST', { personalNumber: number, role, scope })
);
const expectStatus = (result, status, code) => {
    assert.equal(result.status, status, JSON.stringify(result.body));
    if (code) assert.equal(result.body.error.code, code);
    return result.data;
};
const create = (actor, scope) => request(actor, '/api/users', 'POST', {
    personalNumber, displayName: 'Existing account', role: 'ROOM_USER', scope
});

before(async () => {
    await db.connectTestDatabase();
    runtime = await api.application({ authMode: 'personal_number' });
});
beforeEach(db.clearTestCollections);
after(async () => {
    if (runtime?.server.listening) await closeServer();
    await db.dropAndDisconnectTestDatabase();
});

test('each administrator can add a known account to a room they manage without seeing unrelated assignments', async () => {
    const f = await api.createFixture(runtime, { roomFields: 'none' });
    const [source, destination] = f.rooms.map(room => roomScope(f, room));
    const initial = expectStatus(await create(f.users.manager, source), 201);
    const hidden = expectStatus(await request(f.users.destinationManager, `/api/users?search=${personalNumber}`), 200);
    assert.deepEqual(hidden.items, []);
    expectStatus(await create(f.users.destinationManager, destination), 409, 'USER_ALREADY_EXISTS');

    const added = expectStatus(await grant(f.users.destinationManager, destination), 200);
    assert.equal(added.id, initial.id);
    assert.equal(added.displayName, initial.displayName);
    assert.deepEqual(added.memberships.map(m => m.roomId), [destination.roomId]);
    expectStatus(await grant(f.users.destinationManager, destination), 409, 'DUPLICATE_ACTIVE_MEMBERSHIP');
    expectStatus(await grant(f.users.manager, destination), 403, 'ROLE_ASSIGNMENT_FORBIDDEN');
    expectStatus(await grant(f.users.manager, source, 'ROOM_MANAGER'), 403, 'ROLE_ASSIGNMENT_FORBIDDEN');
    expectStatus(await grant(f.users.ordinary, source), 403, 'ROLE_ASSIGNMENT_FORBIDDEN');

    const org = runtime.services.organization.managementService;
    const newRoom = (subEnvironment, key) => org.createRoom({
        systemId: f.system._id, environmentId: f.environment._id, subEnvironmentId: subEnvironment._id, key, name: key
    });
    const localRoom = roomScope(f, await newRoom(f.subEnvironment, 'same-sub-room'));
    const otherSub = await org.createSubEnvironment({ systemId: f.system._id, environmentId: f.environment._id,
        key: 'other-sub', name: 'Other sub' });
    const otherSubRoom = roomScope(f, await newRoom(otherSub, 'other-sub-room'), otherSub);
    const otherEnvRoom = roomScope(f.graphs[1], f.graphs[1].rooms[0]);
    expectStatus(await grant(f.users.subAdmin, localRoom, 'ROOM_MANAGER'), 200);
    expectStatus(await grant(f.users.subAdmin, otherSubRoom), 403, 'ROLE_ASSIGNMENT_FORBIDDEN');
    expectStatus(await grant(f.users.environmentAdmin, otherSubRoom, 'ROOM_MANAGER'), 200);
    expectStatus(await grant(f.users.environmentAdmin, otherEnvRoom), 400, 'INVALID_SCOPE_HIERARCHY');
    expectStatus(await grant(f.users.super, otherEnvRoom), 200);

    const allRooms = [source, destination, localRoom, otherSubRoom, otherEnvRoom].map(scope => scope.roomId).sort();
    const session = expectStatus(await request({ personalNumber }, '/api/auth/me', 'POST', { personalNumber }), 200);
    assert.equal(session.user.id, initial.id);
    assert.deepEqual([...session.effectiveAccess.roomIds].sort(), allRooms);
    assert.deepEqual([...session.effectiveAccess.managedRoomIds].sort(), [localRoom.roomId, otherSubRoom.roomId].sort());

    for (const roomId of allRooms) {
        const list = expectStatus(await request(f.users.super, `/api/users?roomId=${roomId}&search=${personalNumber}`), 200);
        assert.deepEqual(list.items.map(row => row.id), [initial.id]);
    }
    const removed = expectStatus(await request(f.users.destinationManager,
        `/api/users/${initial.id}/memberships/${added.memberships[0].id}`, 'DELETE', { reason: 'Remove one room' }), 200);
    assert.equal(removed.noLongerVisible, true);
    assert.equal(await User.countDocuments({ personalNumber }), 1);
    const remaining = (await Membership.find({ userId: initial.id, isActive: true }).lean()).map(m => id(m.roomId)).sort();
    assert.deepEqual(remaining, allRooms.filter(roomId => roomId !== destination.roomId));

    await closeServer();
    runtime = await api.application({ authMode: 'personal_number' });
    const afterRestart = expectStatus(await request({ personalNumber }, '/api/auth/me'), 200);
    assert.deepEqual([...afterRestart.effectiveAccess.roomIds].sort(), remaining);
});

test('parallel grants to different rooms keep both rows and a duplicate grant stays a conflict', async () => {
    const f = await api.createFixture(runtime, { roomFields: 'none' });
    const source = roomScope(f, f.rooms[0]);
    const destination = roomScope(f, f.rooms[1]);
    const other = roomScope(f.graphs[1], f.graphs[1].rooms[0]);
    const user = expectStatus(await create(f.users.manager, source), 201);
    const duplicate = await Promise.all([
        grant(f.users.destinationManager, destination), grant(f.users.super, other), grant(f.users.destinationManager, destination)
    ]);
    assert.deepEqual(duplicate.map(result => result.status).sort(), [200, 200, 409]);
    expectStatus(duplicate.find(result => result.status === 409), 409, 'DUPLICATE_ACTIVE_MEMBERSHIP');
    const rows = await Membership.find({ userId: user.id, isActive: true }).lean();
    assert.deepEqual(rows.map(row => id(row.roomId)).sort(), [source.roomId, destination.roomId, other.roomId].sort());
    assert.equal(await User.countDocuments({ personalNumber }), 1);
});

test('adding an existing account matches the exact identifier and never changes the account', async () => {
    const f = await api.createFixture(runtime, { roomFields: 'none' });
    const source = roomScope(f, f.rooms[0]);
    const destination = roomScope(f, f.rooms[1]);
    const initial = expectStatus(await create(f.users.manager, source), 201);
    const account = await User.findById(initial.id).select('+personalNumber').lean();
    expectStatus(await grant(f.users.destinationManager, source, 'ROOM_USER', 'missing'), 403, 'ROLE_ASSIGNMENT_FORBIDDEN');
    expectStatus(await grant(f.users.destinationManager, destination, 'ROOM_USER', ' ' + personalNumber), 404, 'ACTIVE_USER_NOT_FOUND');
    expectStatus(await grant(f.users.destinationManager, destination, 'ROOM_USER', Number(personalNumber)), 422, 'USER_PERSONAL_NUMBER_INVALID');
    const unsupported = await grant(f.users.super, destination, 'SUPER_ADMIN');
    expectStatus(unsupported, 422, 'VALIDATION_ERROR');
    expectStatus(await grant(f.users.destinationManager, destination), 200);
    assert.deepEqual(await User.findById(initial.id).select('+personalNumber').lean(), account);
});

test('adding one room preserves scoped reads, denies stronger grants and keeps organization-wide controls protected', async () => {
    const f = await api.createFixture(runtime, { roomFields: 'none' });
    const source = roomScope(f, f.rooms[0]);
    const destination = roomScope(f, f.rooms[1]);
    const initial = expectStatus(await create(f.users.manager, source), 201);
    expectStatus(await grant(f.users.environmentAdmin, source, 'ROOM_MANAGER'), 200);
    const read = `/api/users/${initial.id}`;
    const manager = f.users.destinationManager;

    expectStatus(await request(manager, read), 404, 'USER_NOT_FOUND');
    expectStatus(await grant(manager, destination, 'ROOM_MANAGER'), 403, 'ROLE_ASSIGNMENT_FORBIDDEN');
    assert.equal(await Membership.countDocuments({ userId: initial.id, roomId: destination.roomId }), 0);

    const result = expectStatus(await grant(manager, destination), 200);
    const stored = await Membership.find({ userId: initial.id, isActive: true }).lean();
    const visible = stored.find(row => id(row.roomId) === destination.roomId);
    assert.deepEqual(stored.map(row => row.role).sort(), ['ROOM_MANAGER', 'ROOM_USER', 'ROOM_USER']);
    assert.equal(result.primaryRole, 'ROOM_USER');
    assert.equal(result.primaryScope.roomId, destination.roomId);
    assert.deepEqual(result.memberships.map(row => row.id), [id(visible)]);
    assert.deepEqual(result.assignments, []);
    assert.deepEqual(result.history.map(row => row.id), [id(visible)]);
    assert.deepEqual(result.permissions, { canEditUserProfile: false, canSetUserActive: false });

    const scopedRead = expectStatus(await request(manager, read), 200);
    assert.deepEqual(scopedRead, result);
    assert.ok(!JSON.stringify(scopedRead).includes(source.roomId));
    const board = scope => `/api/rooms/${scope.roomId}/boards/OPEN/items`;
    expectStatus(await request({ personalNumber }, board(destination)), 200);
    const foreign = roomScope(f.graphs[1], f.graphs[1].rooms[0]);
    assert.ok([403, 404].includes((await request({ personalNumber }, board(foreign))).status));
});
