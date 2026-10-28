const test = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');
const path = require('node:path');

const roomId = '6f200000000000000000001f';
const systemId = '6f2000000000000000000001';
const room = { _id: roomId, systemId, environmentId: '6f200000000000000000000b', subEnvironmentId: '6f2000000000000000000015' };
const users = Array.from({ length: 12 }, (_, i) => ({ _id: `6f21000000000000000000${String(i).padStart(2, '0')}`, displayName: `Candidate ${i}` }));
function loadWorkload(inputUsers = users) {
    const observed = { sessions: [], aggregates: 0 };
    const query = value => ({
        session(session) { observed.sessions.push(session); return this; },
        select() { return this; },
        lean() { return Promise.resolve(value); }
    });
    const stubs = {
        '../organization/models/Room.js': {},
        '../users/models/User.js': { find: () => query(inputUsers) },
        '../memberships/models/OrganizationMembership.js': { find: () => query(inputUsers.map(user => ({ userId: user._id }))) },
        '../tickets/models/Ticket.js': { aggregate: pipeline => {
            observed.aggregates += 1;
            assert.equal(String(pipeline[0].$match.currentRoomId), roomId);
            return { session(session) { observed.sessions.push(session); return Promise.resolve([{ _id: users[5]._id, total: 2, urgent: 1, slaBreached: 1 }]); } };
        } }
    };
    const file = path.resolve(__dirname, '../src/modules/analytics/RoomWorkloadService.js');
    const original = Module._load;
    delete require.cache[file];
    Module._load = function (request, parent, isMain) {
        if (parent?.filename === file && Object.hasOwn(stubs, request)) return stubs[request];
        return original.call(this, request, parent, isMain);
    };
    try { return { ...require(file), observed }; }
    finally { Module._load = original; delete require.cache[file]; }
}
const nextTurn = () => new Promise(resolve => setImmediate(resolve));
function accessFor(index) {
    return {
        isActive: index !== 3,
        global: index === 0,
        roomIds: index === 4 ? ['other-room'] : [roomId],
        managedRoomIds: index === 1 ? [roomId] : index === 7 ? ['other-room'] : [],
        memberships: index === 2 ? [{ role: 'SUPER_ADMIN', systemId }] : index === 6 ? [{ role: 'SUPER_ADMIN', systemId: 'other-system' }] : []
    };
}

test('read-only workload bounds full authorization resolution at four and preserves order/exclusions/totals', async () => {
    const { roomWorkload, observed } = loadWorkload();
    let active = 0, peak = 0;
    const seen = [];
    const resolver = { async resolveEffectiveAccess(id, options) {
        seen.push({ id, options }); active += 1; peak = Math.max(peak, active);
        await nextTurn();
        const index = users.findIndex(user => user._id === id);
        if (index % 2 === 0) await nextTurn();
        active -= 1;
        return accessFor(index);
    } };
    const result = await roomWorkload(room, resolver);
    assert.equal(peak, 4);
    assert.equal(active, 0);
    assert.equal(seen.length, users.length);
    assert.ok(seen.every(call => call.options.session === undefined));
    assert.deepEqual(result.map(row => row.userId), users.slice(5).map(user => user._id));
    assert.deepEqual(result[0], { userId: users[5]._id, name: 'Candidate 5', total: 2, urgent: 1, slaBreached: 1 });
    assert.deepEqual(result[1], { userId: users[6]._id, name: 'Candidate 6', total: 0, urgent: 0, slaBreached: 0 });
    assert.equal(observed.aggregates, 1);
});

test('transaction workload stays serial and passes the exact session to every authorization/read', async () => {
    const { roomWorkload, observed } = loadWorkload();
    const session = { syntheticSession: true };
    let active = 0, peak = 0;
    const resolver = { async resolveEffectiveAccess(id, options) {
        assert.equal(options.session, session);
        active += 1; peak = Math.max(peak, active); await nextTurn(); active -= 1;
        return accessFor(users.findIndex(user => user._id === id));
    } };
    const result = await roomWorkload(room, resolver, { session });
    assert.equal(peak, 1);
    assert.equal(active, 0);
    assert.ok(observed.sessions.every(value => value === session));
    assert.deepEqual(result.map(row => row.userId), users.slice(5).map(user => user._id));
});

test('authorization rejection stops scheduling, drains started reads, and never aggregates partial workload', async () => {
    const { roomWorkload, observed } = loadWorkload();
    const error = new Error('Exact authorization read failure');
    let active = 0;
    const started = [];
    const resolver = { async resolveEffectiveAccess(id) {
        started.push(id); active += 1;
        try { await nextTurn(); if (id === users[0]._id) throw error; await nextTurn(); return accessFor(5); }
        finally { active -= 1; }
    } };
    await assert.rejects(roomWorkload(room, resolver), failure => failure === error);
    assert.equal(active, 0);
    assert.equal(started.length, 4);
    assert.equal(observed.aggregates, 0);
});

test('empty room has no authorization reads and retains the empty workload result', async () => {
    const { roomWorkload, observed } = loadWorkload([]);
    const result = await roomWorkload(room, { resolveEffectiveAccess() { assert.fail('No candidates should be resolved'); } });
    assert.deepEqual(result, []);
    assert.equal(observed.aggregates, 1);
});
