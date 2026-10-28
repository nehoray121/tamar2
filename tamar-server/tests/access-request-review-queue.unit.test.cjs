'use strict';
// Real resolver, hierarchy validation, review policy, service, repository and
// Mongoose document validation. Model I/O and transaction rollback are synthetic;
// this suite is not physical MongoDB, HTTP, Socket.IO or browser acceptance.
const test = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const AccessRequest = require('../src/modules/accessRequests/models/AccessRequest.js');
const Membership = require('../src/modules/memberships/models/OrganizationMembership.js');
const Lock = require('../src/modules/users/models/UserLifecycleLock.js');
const Repository = require('../src/modules/accessRequests/repositories/AccessRequestRepository.js');
const Service = require('../src/modules/accessRequests/services/AccessRequestService.js');
const Policy = require('../src/modules/accessRequests/services/AccessRequestApprovalPolicy.js');
const ScopeResolver = require('../src/shared/auth/authorization/ScopeResolver.js');
const Integrity = require('../src/shared/auth/authorization/HierarchyIntegrityService.js');
const Publisher = require('../src/modules/accessRequests/services/AccessFlowRealtimePublisher.js');
const id = n => n.toString(16).padStart(24, '0');
const actor = id(900), requester = id(901), secondActor = id(902);
const identity = { provider: 'acceptance-synthetic', subject: 'queue-requester', personalNumber: '009991100' };
const globalGrant = () => ({ version: 1, grantedAt: new Date('2026-10-12T10:40:00Z'), grantedBy: 'synthetic', reason: 'unit fixture' });
const clone = value => structuredClone(value);
const normal = value => value == null ? null : value instanceof Date ? value.getTime() : String(value);
function matches(row, filter) {
    return Object.entries(filter).every(([key, value]) => {
        if (key === '$and') return value.every(part => matches(row, part));
        if (key === '$or') return value.some(part => matches(row, part));
        const actual = key.split('.').reduce((obj, field) => obj?.[field], row);
        if (value && typeof value === 'object' && !(value instanceof Date) && !(value instanceof mongoose.Types.ObjectId)) {
            if ('$in' in value) return value.$in.some(item => normal(item) === normal(actual));
            if ('$gt' in value) return normal(actual) > normal(value.$gt);
            throw new Error(`Unhandled synthetic query operator ${JSON.stringify(value)}`);
        }
        return normal(actual) === normal(value);
    });
}

function fixture(t) {
    let sequence = 100000, tail = Promise.resolve();
    let state = { requests: [], memberships: [], users: [
        { _id: actor, isActive: true }, { _id: secondActor, isActive: true },
        { _id: requester, isActive: true, personalNumber: identity.personalNumber,
            externalIdentity: { provider: identity.provider, subject: identity.subject } }
    ] };
    const nodes = [], io = [], queries = [], writes = [];
    const scopeTypes = { SUPER_ADMIN: 'SYSTEM', ENVIRONMENT_ADMIN: 'ENVIRONMENT', SYSTEM_ADMIN: 'SUB_ENVIRONMENT', ROOM_MANAGER: 'ROOM', ROOM_USER: 'ROOM' };
    for (const sys of [1, 2]) {
        nodes.push({ scopeType: 'SYSTEM', scopeId: id(sys), systemId: id(sys) });
        for (const env of sys === 1 ? [0, 1] : [0]) {
            const environmentId = id(sys * 100 + env * 10);
            nodes.push({ scopeType: 'ENVIRONMENT', scopeId: environmentId, systemId: id(sys), environmentId });
            for (const sub of [0, 1]) {
                const subEnvironmentId = id(sys * 1000 + env * 100 + sub * 10);
                const parent = { systemId: id(sys), environmentId, subEnvironmentId };
                nodes.push({ ...parent, scopeType: 'SUB_ENVIRONMENT', scopeId: subEnvironmentId });
                for (const room of [0, 1]) {
                    const roomId = id(sys * 10000 + env * 1000 + sub * 100 + room);
                    nodes.push({ ...parent, scopeType: 'ROOM', scopeId: roomId, roomId });
                }
            }
        }
    }
    const roleScope = (role, sys = 1, env = 0, sub = 0, room = 0) => {
        const type = scopeTypes[role];
        const value = type === 'SYSTEM' ? sys : type === 'ENVIRONMENT' ? sys * 100 + env * 10
            : type === 'SUB_ENVIRONMENT' ? sys * 1000 + env * 100 + sub * 10 : sys * 10000 + env * 1000 + sub * 100 + room;
        return clone(nodes.find(row => row.scopeType === type && row.scopeId === id(value)));
    };
    const member = (role, sys = 1, env = 0, sub = 0, room = 0, userId = actor) => ({
        _id: id(++sequence), userId, role, isActive: true, ...roleScope(role, sys, env, sub, room)
    });
    const request = (role = 'ROOM_USER', sys = 1, env = 0, sub = 0, room = 0, overrides = {}) => {
        const scope = roleScope(role, sys, env, sub, room);
        return { _id: id(++sequence), requesterUserId: requester, requesterIdentitySnapshot: { ...identity },
            requestType: 'ADDITIONAL_ACCESS', requestedRole: role, requestedScopeType: scope.scopeType,
            requestedScopeId: scope.scopeId, systemId: scope.systemId, environmentId: scope.environmentId,
            subEnvironmentId: scope.subEnvironmentId, roomId: scope.roomId,
            status: 'PENDING', createdAt: new Date('2026-10-12T10:40:00Z'), ...overrides };
    };
    const descendants = (type, key, ids) => nodes.filter(row => !row.inactive && row.scopeType === type && (!key || ids.map(String).includes(row[key]))).map(row => row.scopeId);
    const hierarchyIntegrityService = new Integrity({ hierarchyRepository: {
        resolveScopeLineage: async (type, value) => {
            if (state.hierarchyFailure) throw state.hierarchyFailure;
            return clone(nodes.find(row => !row.inactive && row.scopeType === type && row.scopeId === String(value)) || null);
        },
        findActiveSystemIds: async () => descendants('SYSTEM'),
        findActiveEnvironmentIdsBySystemIds: async ids => descendants('ENVIRONMENT', 'systemId', ids),
        findActiveSubEnvironmentIdsByEnvironmentIds: async ids => descendants('SUB_ENVIRONMENT', 'environmentId', ids),
        findActiveRoomIdsBySystemIds: async ids => descendants('ROOM', 'systemId', ids),
        findActiveRoomIdsByEnvironmentIds: async ids => descendants('ROOM', 'environmentId', ids),
        findActiveRoomIdsBySubEnvironmentIds: async ids => descendants('ROOM', 'subEnvironmentId', ids)
    } });
    const userRepository = {
        findActiveById: async userId => clone(state.users.find(user => user._id === String(userId) && user.isActive) || null),
        findById: async userId => clone(state.users.find(user => user._id === String(userId)) || null)
    };
    const membershipRepository = {
        findActiveByUserId: async userId => clone(state.memberships.filter(row => row.userId === String(userId))),
        findActiveEquivalent: async input => clone(state.memberships.find(row => row.isActive && matches(row, input)) || null),
        create: async (input, options) => {
            assert.equal(options.session.active, true);
            if (state.failMembership) throw new Error('injected membership failure');
            if (state.memberships.some(row => row.isActive && ['userId', 'role', 'scopeType', 'scopeId'].every(key => String(row[key]) === String(input[key])))) {
                throw Object.assign(new Error('duplicate membership'), { statusCode: 409, code: 'ACTIVE_MEMBERSHIP_ALREADY_EXISTS' });
            }
            const doc = new Membership({ ...input, _id: id(++sequence) }); await doc.validate();
            const value = JSON.parse(JSON.stringify(doc)); state.memberships.push(value); writes.push('membership'); return clone(value);
        }
    };
    const chain = (filter, one = false) => {
        let sort, skip = 0, limit = Infinity, select;
        return {
            session() { return this; }, lean() { return this; },
            select(value) { select = value; return this; },
            sort(value) { sort = value; return this; }, skip(value) { skip = value; return this; }, limit(value) { limit = value; return this; },
            async exec() {
                queries.push({ kind: 'find', filter, select, limit, skip });
                let rows = state.requests.filter(row => matches(row, filter));
                if (sort) rows = [...rows].sort((left, right) => {
                    for (const [key, direction] of Object.entries(sort)) {
                        if (normal(left[key]) !== normal(right[key])) return (normal(left[key]) > normal(right[key]) ? 1 : -1) * direction;
                    }
                    return 0;
                });
                rows = rows.slice(skip, skip + limit);
                if (select && !select.startsWith('+')) rows = rows.map(row => Object.fromEntries(select.split(' ').map(key => [key, row[key]])));
                return clone(one ? rows[0] || null : rows);
            }
        };
    };
    t.mock.method(AccessRequest, 'find', filter => chain(filter));
    t.mock.method(AccessRequest, 'findOne', filter => chain(filter, true));
    t.mock.method(AccessRequest, 'findById', value => chain({ _id: value }, true));
    t.mock.method(AccessRequest, 'countDocuments', filter => ({ exec: async () => state.requests.filter(row => matches(row, filter)).length }));
    t.mock.method(AccessRequest, 'aggregate', pipeline => ({
        allowDiskUse(value) { assert.equal(value, true); return this; },
        cursor(options) {
            assert.equal(options.batchSize, 100);
            queries.push({ kind: 'aggregate', pipeline, options });
            const groups = new Map();
            for (const row of state.requests.filter(row => matches(row, pipeline[0].$match))) {
                const scope = Object.fromEntries(Object.entries(pipeline[1].$group._id).map(([key, expression]) => {
                    assert.deepEqual(expression, { $ifNull: [`$${key}`, null] });
                    return [key, row[key] ?? null];
                }));
                const key = JSON.stringify(scope);
                if (!groups.has(key)) groups.set(key, { _id: scope, count: 0 });
                groups.get(key).count++;
            }
            return { async *[Symbol.asyncIterator]() { yield* groups.values(); }, async close() { queries.push({ kind: 'cursor-closed' }); } };
        }
    }));
    t.mock.method(AccessRequest, 'create', async ([input], options) => {
        assert.equal(options.session.active, true);
        const doc = new AccessRequest({ ...input, _id: id(++sequence), createdAt: new Date('2026-10-12T10:40:00Z') });
        await doc.validate(); const value = JSON.parse(JSON.stringify(doc)); value.createdAt = new Date(value.createdAt);
        state.requests.push(value); writes.push('request'); return [clone(value)];
    });
    t.mock.method(AccessRequest, 'findOneAndUpdate', (filter, update, options) => ({ exec: async () => {
        if (state.failDecision) throw new Error('injected decision failure');
        const row = state.requests.find(value => matches(value, filter)); if (!row) return null;
        if (update.$set.status.startsWith('APPROVED')) assert.equal(options.session.active, true);
        Object.assign(row, update.$set); delete row.requesterIdentitySnapshot.personalNumber;
        await new AccessRequest(row).validate(); writes.push('decision'); return clone(row);
    } }));
    t.mock.method(Lock, 'updateOne', () => ({ exec: async () => ({}) }));
    t.mock.method(Lock, 'findOneAndUpdate', () => ({ exec: async () => ({}) }));
    t.mock.method(mongoose, 'startSession', async () => ({
        active: false, async endSession() {},
        async withTransaction(work) {
            const previous = tail; let release; tail = new Promise(resolve => { release = resolve; }); await previous;
            const before = clone(state); this.active = true;
            try { await work(); writes.push('commit'); }
            catch (error) { state = before; writes.push('rollback'); throw error; }
            finally { this.active = false; release(); }
        }
    }));
    const scopeResolver = new ScopeResolver({ userRepository, membershipRepository, hierarchyIntegrityService });
    const approvalPolicy = new Policy({ scopeResolver, hierarchyIntegrityService });
    const repository = new Repository();
    const publisher = new Publisher({ personalNumberService: { identityRoom: () => 'identity:synthetic' } });
    publisher.setIo({ to(rooms) { return { emit(name, payload) { io.push({ rooms, name, payload, status: state.requests.find(row => row._id === payload.id)?.status, lastWrite: writes.at(-1) }); } }; }, async refreshUserAccess() {} });
    const service = new Service({ userRepository, membershipRepository, accessRequestRepository: repository, hierarchyIntegrityService, scopeResolver, approvalPolicy, realtimePublisher: publisher });
    const approve = (row, userId = actor) => service.approveAccessRequest({ requestId: row._id, reviewerUserId: userId,
        approvedRole: row.requestedRole, approvedScope: { scopeType: row.requestedScopeType, scopeId: row.requestedScopeId,
            systemId: row.systemId, environmentId: row.environmentId, subEnvironmentId: row.subEnvironmentId, roomId: row.roomId } });
    return { state: () => state, member, request, roleScope, nodes, service, repository, approvalPolicy, scopeResolver, approve, io, queries, writes, publisher };
}

const matrix = [
    ['global A', 'GLOBAL', [], ['ROOM_MANAGER', 1], true],
    ['global B', 'GLOBAL', [], ['ENVIRONMENT_ADMIN', 2], true],
    ['SUPER_ADMIN A own', null, [['SUPER_ADMIN', 1]], ['ENVIRONMENT_ADMIN', 1], true],
    ['SUPER_ADMIN A foreign', null, [['SUPER_ADMIN', 1]], ['ROOM_USER', 2], false],
    ['ENVIRONMENT_ADMIN Room user own', null, [['ENVIRONMENT_ADMIN', 1]], ['ROOM_USER', 1], true],
    ['ENVIRONMENT_ADMIN Room manager descendant sub', null, [['ENVIRONMENT_ADMIN', 1]], ['ROOM_MANAGER', 1, 0, 1], true],
    ['ENVIRONMENT_ADMIN other Environment', null, [['ENVIRONMENT_ADMIN', 1]], ['ROOM_USER', 1, 1], false],
    ['ENVIRONMENT_ADMIN other System', null, [['ENVIRONMENT_ADMIN', 1]], ['ROOM_USER', 2], false],
    ['ENVIRONMENT_ADMIN protected SYSTEM_ADMIN', null, [['ENVIRONMENT_ADMIN', 1]], ['SYSTEM_ADMIN', 1], false],
    ['ENVIRONMENT_ADMIN protected ENVIRONMENT_ADMIN', null, [['ENVIRONMENT_ADMIN', 1]], ['ENVIRONMENT_ADMIN', 1], false],
    ['SYSTEM_ADMIN own user', null, [['SYSTEM_ADMIN', 1]], ['ROOM_USER', 1], true],
    ['SYSTEM_ADMIN own manager', null, [['SYSTEM_ADMIN', 1]], ['ROOM_MANAGER', 1], true],
    ['SYSTEM_ADMIN other sub', null, [['SYSTEM_ADMIN', 1]], ['ROOM_USER', 1, 0, 1], false],
    ['SYSTEM_ADMIN own protected role', null, [['SYSTEM_ADMIN', 1]], ['SYSTEM_ADMIN', 1], false],
    ['ROOM_MANAGER own user', null, [['ROOM_MANAGER', 1]], ['ROOM_USER', 1], true],
    ['ROOM_MANAGER own manager', null, [['ROOM_MANAGER', 1]], ['ROOM_MANAGER', 1], false],
    ['ROOM_MANAGER sibling', null, [['ROOM_MANAGER', 1]], ['ROOM_USER', 1, 0, 0, 1], false],
    ['ROOM_USER administrative review', null, [['ROOM_USER', 1]], ['ROOM_USER', 1], false],
    ['P1 mixed SUPER_ADMIN A + ROOM_USER B', null, [['SUPER_ADMIN', 1], ['ROOM_USER', 2]], ['ENVIRONMENT_ADMIN', 2], false],
    ['mixed independent ENVIRONMENT_ADMIN B', null, [['SUPER_ADMIN', 1], ['ENVIRONMENT_ADMIN', 2]], ['ROOM_MANAGER', 2], true]
];
test('reviewer repository fails closed when canonical scope validation is omitted', async t => {
    const f = fixture(t); f.state().memberships.push(f.member('ENVIRONMENT_ADMIN'));
    const access = await f.scopeResolver.resolveEffectiveAccess(actor);
    await assert.rejects(f.repository.listReviewable(access), /requires a canonical review policy validator/);
    assert.deepEqual(f.queries, []);
});
for (const [label, global, grants, target, allowed] of matrix) test(`queue/action parity: ${label}`, async t => {
    const f = fixture(t); f.state().memberships = grants.map(args => f.member(...args));
    if (global) f.state().users[0].globalAdminGrant = globalGrant();
    const row = f.request(...target); f.state().requests.push(row);
    const result = await f.service.listReviewableRequests(actor, { page: 1, limit: 2 });
    assert.equal(result.total, Number(allowed)); assert.deepEqual(result.items.map(item => item._id), allowed ? [row._id] : []);
    if (allowed) {
        const approved = await f.approve(row); assert.equal(approved.status, 'APPROVED');
        const created = f.state().memberships.find(member => member.userId === requester);
        assert.equal(created.scopeId, row.requestedScopeId); assert.equal(created.systemId, row.systemId);
    } else {
        const before = clone(f.state());
        await assert.rejects(f.approve(row), { code: 'ACCESS_REQUEST_REVIEW_FORBIDDEN' });
        assert.deepEqual(f.state(), before); assert.deepEqual(f.io, []);
    }
});

test('AUTH-ADDITIONAL-02: submit, list, approve, exact membership, refreshed access and pending removal', async t => {
    const f = fixture(t); f.state().memberships.push(f.member('ENVIRONMENT_ADMIN'));
    const input = f.request(); delete input._id; delete input.status; delete input.createdAt;
    const created = await f.service.createAccessRequest(input); assert.equal(created.status, 'PENDING');
    assert.equal((await f.scopeResolver.resolveEffectiveAccess(requester)).roomIds.length, 0);
    assert.equal((await f.service.listReviewableRequests(actor)).items[0]._id, created._id);
    assert.equal((await f.service.listReviewableRequests(secondActor)).total, 0);
    await f.approve(created);
    assert.deepEqual((await f.scopeResolver.resolveEffectiveAccess(requester)).roomIds, [created.roomId]);
    assert.equal((await f.service.listReviewableRequests(actor)).total, 0);
    assert.equal((await f.service.listReviewableRequests(actor, { status: 'APPROVED' })).total, 1);
    const business = f.io.filter(event => event.name.startsWith('access-request:'));
    assert(business.every(event => event.lastWrite === 'commit'));
    assert(business.some(event => event.rooms.includes(`reviewer:environment:${created.environmentId}`)));
});

test('rejection persists no membership, disappears from pending queue and emits only committed decision', async t => {
    const f = fixture(t); f.state().memberships.push(f.member('ENVIRONMENT_ADMIN'));
    const row = f.request(); f.state().requests.push(row);
    const rejected = await f.service.rejectAccessRequest({ requestId: row._id, reviewerUserId: actor });
    assert.equal(rejected.status, 'REJECTED'); assert.equal(f.state().memberships.length, 1);
    assert.equal((await f.service.listReviewableRequests(actor)).total, 0);
    assert.equal((await f.repository.findById(row._id)).status, 'REJECTED');
    assert(f.io.every(event => event.status === 'REJECTED' && event.lastWrite === 'commit'));
});

test('duplicate memberships and all permutations keep grant role bound to exact System', async t => {
    const f = fixture(t); const memberships = [f.member('SUPER_ADMIN', 1), f.member('ENVIRONMENT_ADMIN', 2), f.member('ROOM_USER', 2)];
    const own = f.request('ROOM_USER', 2), protectedB = f.request('ENVIRONMENT_ADMIN', 2), local = f.request('SYSTEM_ADMIN', 1);
    f.state().requests.push(own, protectedB, local);
    for (const order of [[0, 1, 2], [0, 2, 1], [1, 0, 2], [1, 2, 0], [2, 0, 1], [2, 1, 0]]) {
        f.state().memberships = [...order.map(index => memberships[index]), ...memberships];
        assert.deepEqual((await f.service.listReviewableRequests(actor)).items.map(row => row._id), [own._id, local._id]);
        await assert.rejects(f.approve(protectedB), { code: 'ACCESS_REQUEST_REVIEW_FORBIDDEN' });
    }
});

for (const [label, mutate] of [
    ['inactive membership', member => { member.isActive = false; }],
    ['revoked at', member => { member.revokedAt = new Date(); }],
    ['revoked by', member => { member.revokedBy = secondActor; }],
    ['foreign owner', member => { member.userId = secondActor; }],
    ['stale System lineage', member => { member.systemId = id(2); }],
    ['conflicting role/scope', member => { member.role = 'SUPER_ADMIN'; }]
]) test(`current resolver excludes ${label}`, async t => {
    const f = fixture(t), member = f.member('ENVIRONMENT_ADMIN'); mutate(member); f.state().memberships.push(member);
    const row = f.request(); f.state().requests.push(row);
    assert.equal((await f.service.listReviewableRequests(actor)).total, 0);
    await assert.rejects(f.approve(row), { code: 'ACCESS_REQUEST_REVIEW_FORBIDDEN' });
    assert.deepEqual(f.io, []);
});

test('next list/action observes revocation, global removal, preserved local grants and inactive reviewer', async t => {
    const f = fixture(t); const local = f.member('ENVIRONMENT_ADMIN'); f.state().memberships.push(local);
    f.state().users[0].globalAdminGrant = globalGrant();
    const own = f.request(), foreign = f.request('ROOM_USER', 2); f.state().requests.push(own, foreign);
    assert.equal((await f.service.listReviewableRequests(actor)).total, 2);
    delete f.state().users[0].globalAdminGrant;
    assert.deepEqual((await f.service.listReviewableRequests(actor)).items.map(row => row._id), [own._id]);
    await assert.rejects(f.approve(foreign), { code: 'ACCESS_REQUEST_REVIEW_FORBIDDEN' });
    f.state().memberships[0].isActive = false;
    assert.equal((await f.service.listReviewableRequests(actor)).total, 0);
    await assert.rejects(f.approve(own), { code: 'ACCESS_REQUEST_REVIEW_FORBIDDEN' });
    f.state().users[0].isActive = false;
    await assert.rejects(f.service.listReviewableRequests(actor), { statusCode: 403 });
});

test('canonical filtering precedes counts/page selection across >100 candidates with equal timestamps', async t => {
    const f = fixture(t); f.state().memberships.push(f.member('ENVIRONMENT_ADMIN'));
    const stale = [];
    for (let index = 0; index < 205; index++) stale.push(f.request('ROOM_USER', 1, 0, 0, 0, { requestedScopeId: id(50000 + index), roomId: id(50000 + index) }));
    const allowed = Array.from({ length: 7 }, () => f.request());
    f.state().requests.push(...stale, ...allowed, f.request('ROOM_USER', 2));
    for (const page of [1, 2, 3, 4]) {
        f.queries.length = 0;
        const result = await f.service.listReviewableRequests(actor, { page, limit: 3 });
        assert.equal(result.total, 7); assert.deepEqual(result.items.map(row => row._id), allowed.slice((page - 1) * 3, page * 3).map(row => row._id));
        const pageReads = f.queries.filter(query => query.kind === 'find');
        assert(pageReads.every(query => query.limit <= 100 && query.skip === 0));
        assert(pageReads.filter(query => !query.select).every(query => query.limit === 3));
        assert(f.queries.some(query => query.kind === 'cursor-closed'));
        const match = f.queries.find(query => query.kind === 'aggregate').pipeline[0].$match;
        assert(match.$or[0].systemId instanceof mongoose.Types.ObjectId);
        assert(match.$or[0].environmentId instanceof mongoose.Types.ObjectId);
    }
});

test('global queue excludes missing/deleted/inactive/forged targets and forbidden role/scope records', async t => {
    const f = fixture(t); f.state().users[0].globalAdminGrant = globalGrant();
    const good = f.request();
    const inactive = f.request('ROOM_USER', 1, 0, 1); f.nodes.find(node => node.scopeId === inactive.roomId).inactive = true;
    const bad = [inactive, f.request('ROOM_USER', 1, 0, 0, 0, { systemId: id(2) }),
        f.request('ROOM_USER', 1, 0, 0, 0, { requestedScopeId: id(99), roomId: id(99) }),
        f.request('ROOM_USER', 1, 0, 0, 0, { environmentId: null }),
        f.request('ROOM_USER', 1, 0, 0, 0, { requestedRole: 'SYSTEM_ADMIN' }),
        f.request('ROOM_USER', 1, 0, 0, 0, { requestedRole: 'SUPER_ADMIN' })];
    f.state().requests.push(...bad, good);
    const result = await f.service.listReviewableRequests(actor, { page: 1, limit: 1 });
    assert.equal(result.total, 1); assert.deepEqual(result.items.map(row => row._id), [good._id]);
    for (const row of bad) await assert.rejects(f.approve(row));
    assert.equal(f.state().memberships.length, 0); assert.deepEqual(f.io, []);
});

test('hierarchy infrastructure failures close discovery cursor and propagate without reporting empty PASS', async t => {
    const f = fixture(t); f.state().users[0].globalAdminGrant = globalGrant(); f.state().requests.push(f.request());
    f.state().hierarchyFailure = Object.assign(new Error('synthetic network unavailable'), { code: 'NETWORK_FAILURE' });
    await assert.rejects(f.service.listReviewableRequests(actor), { code: 'NETWORK_FAILURE' });
    assert(f.queries.some(query => query.kind === 'cursor-closed'));
});

test('duplicate pending creation returns 409 and emits no second creation event', async t => {
    const f = fixture(t); const input = f.request(); delete input._id;
    await f.service.createAccessRequest(input); const eventCount = f.io.length;
    await assert.rejects(f.service.createAccessRequest(input), { statusCode: 409, code: 'ACCESS_REQUEST_DUPLICATE' });
    assert.equal(f.state().requests.length, 1); assert.equal(f.io.length, eventCount);
});

test('missing, invalid and cross-System target creation fails before writes/events', async t => {
    const f = fixture(t);
    for (const overrides of [{ environmentId: undefined }, { requestedScopeId: 'bad-id' }, { systemId: id(2) }, { requestedRole: 'SYSTEM_ADMIN' }]) {
        await assert.rejects(f.service.createAccessRequest(f.request('ROOM_USER', 1, 0, 0, 0, overrides)), { statusCode: 400 });
    }
    assert.equal(f.state().requests.length, 0); assert.equal(f.state().memberships.length, 0); assert.deepEqual(f.io, []);
});

for (const failure of ['failMembership', 'failDecision']) test(`approval ${failure} rolls back state, emits no success, and retries once`, async t => {
    const f = fixture(t); f.state().memberships.push(f.member('ENVIRONMENT_ADMIN')); const row = f.request(); f.state().requests.push(row);
    f.state()[failure] = true; await assert.rejects(f.approve(row), /injected/);
    assert.equal(f.state().requests[0].status, 'PENDING'); assert.equal(f.state().memberships.length, 1); assert.deepEqual(f.io, []);
    delete f.state()[failure]; assert.equal((await f.approve(row)).status, 'APPROVED');
    assert.equal(f.state().memberships.filter(member => member.userId === requester).length, 1);
    await assert.rejects(f.approve(row), { statusCode: 409, code: 'ACCESS_REQUEST_NOT_PENDING' });
});

test('requester deletion prevents approval without a membership or successful event', async t => {
    const f = fixture(t); f.state().memberships.push(f.member('ENVIRONMENT_ADMIN')); const row = f.request(); f.state().requests.push(row);
    f.state().users = f.state().users.filter(user => user._id !== requester);
    await assert.rejects(f.approve(row), { statusCode: 409, code: 'USER_DISABLED' });
    assert.equal(f.state().requests[0].status, 'PENDING'); assert.equal(f.state().memberships.length, 1); assert.deepEqual(f.io, []);
});

test('two simultaneous eligible approvals produce one modeled commit, one 409, one exact membership', async t => {
    const f = fixture(t); f.state().memberships.push(f.member('ENVIRONMENT_ADMIN'), f.member('ENVIRONMENT_ADMIN', 1, 0, 0, 0, secondActor));
    const row = f.request(); f.state().requests.push(row);
    const results = await Promise.allSettled([f.approve(row), f.approve(row, secondActor)]);
    assert.equal(results.filter(result => result.status === 'fulfilled').length, 1);
    assert.equal(results.find(result => result.status === 'rejected').reason.statusCode, 409);
    assert.equal(f.state().memberships.filter(member => member.userId === requester).length, 1);
    assert.equal(f.io.filter(event => event.name === 'access-request:updated' && event.rooms.includes(`reviewer:environment:${row.environmentId}`)).length, 1);
});

for (const first of ['approve', 'reject']) test(`concurrent ${first}-first approval/rejection yields one committed decision`, async t => {
    const f = fixture(t); f.state().memberships.push(f.member('ENVIRONMENT_ADMIN'), f.member('ENVIRONMENT_ADMIN', 1, 0, 0, 0, secondActor));
    const row = f.request(); f.state().requests.push(row);
    const decisions = {
        approve: () => f.approve(row),
        reject: () => f.service.rejectAccessRequest({ requestId: row._id, reviewerUserId: secondActor })
    };
    const results = await Promise.allSettled([decisions[first](), decisions[first === 'approve' ? 'reject' : 'approve']()]);
    assert.equal(results.filter(result => result.status === 'fulfilled').length, 1);
    assert.equal(results.find(result => result.status === 'rejected').reason.statusCode, 409);
    const final = f.state().requests[0];
    assert.equal(final.status, first === 'approve' ? 'APPROVED' : 'REJECTED');
    assert.equal(f.state().memberships.filter(member => member.userId === requester).length, first === 'approve' ? 1 : 0);
    assert.equal(f.io.filter(event => event.name === 'access-request:updated' && event.rooms.includes(`reviewer:environment:${row.environmentId}`)).length, 1);
});

test('reviewer event channels follow canonical protected-role rules including user-management invalidation', t => {
    const f = fixture(t);
    for (const role of ['ENVIRONMENT_ADMIN', 'SYSTEM_ADMIN']) {
        const row = f.request(role); assert.deepEqual(f.publisher.reviewerRooms(row), [`reviewer:system:${row.systemId}`]);
        assert.deepEqual(f.publisher.userManagementRooms({ memberships: [{ ...row, role }] }), [`reviewer:system:${row.systemId}`]);
    }
    const row = f.request('ROOM_USER');
    assert.deepEqual(f.publisher.reviewerRooms(row), [`reviewer:system:${row.systemId}`, `reviewer:environment:${row.environmentId}`, `reviewer:subEnvironment:${row.subEnvironmentId}`, `reviewer:room:${row.roomId}`]);
    assert(!f.publisher.reviewerRooms(row).includes(`reviewer:system:${id(2)}`));
});
