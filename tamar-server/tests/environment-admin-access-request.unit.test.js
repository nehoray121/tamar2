'use strict';
// Actual parsers, Mongoose document validators, access services, authorization,
// scope resolver and lifecycle orchestration over in-memory repository doubles.
// Transaction serialization/rollback is modeled here; this is NOT MongoDB,
// authenticated HTTP, socket, or durable persistence acceptance.
const test = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const AccessRequest = require('../src/modules/accessRequests/models/AccessRequest.js');
const Membership = require('../src/modules/memberships/models/OrganizationMembership.js');
const User = require('../src/modules/users/models/User.js');
const Lock = require('../src/modules/users/models/UserLifecycleLock.js');
const AccessRequestService = require('../src/modules/accessRequests/services/AccessRequestService.js');
const ApprovalPolicy = require('../src/modules/accessRequests/services/AccessRequestApprovalPolicy.js');
const HierarchyIntegrityService = require('../src/shared/auth/authorization/HierarchyIntegrityService.js');
const ScopeResolver = require('../src/shared/auth/authorization/ScopeResolver.js');
const AuthorizationService = require('../src/shared/auth/authorization/AuthorizationService.js');
const MembershipService = require('../src/modules/memberships/services/MembershipService.js');
const routes = require('../src/api/routes/accessRequests.routes.js');
const { definitions } = require('../src/infrastructure/database/modelFactory.js');
const { COLLECTIONS, validatorFor } = require('../src/infrastructure/database/topology.js');

const id = n => n.toString(16).padStart(24, '0');
const I = { system: id(1), otherSystem: id(2), environment: id(3), otherEnvironment: id(4), foreignEnvironment: id(5),
    sub: id(6), otherSub: id(7), room: id(8), otherRoom: id(9), reviewer: id(10), requester: id(11), replacement: id(12) };
const clone = value => structuredClone(value);
const environmentScope = (overrides = {}) => ({ scopeType: 'ENVIRONMENT', scopeId: I.environment,
    systemId: I.system, environmentId: I.environment, ...overrides });
const roomScope = (other = false) => ({ scopeType: 'ROOM', scopeId: other ? I.otherRoom : I.room,
    systemId: I.system, environmentId: other ? I.otherEnvironment : I.environment,
    subEnvironmentId: other ? I.otherSub : I.sub, roomId: other ? I.otherRoom : I.room });
const identity = { provider: 'remediation-unit', subject: 'synthetic-requester', personalNumber: '009139991' };
const payload = (overrides = {}) => ({ requesterUserId: I.requester, requesterIdentitySnapshot: { ...identity },
    requestType: 'ADDITIONAL_ACCESS', requestedRole: 'ENVIRONMENT_ADMIN', requestedScopeType: 'ENVIRONMENT',
    requestedScopeId: I.environment, systemId: I.system, environmentId: I.environment, ...overrides });
const errorCode = code => error => error.code === code;
const query = rows => ({ session() { return this; }, select() { return this; }, lean() { return this; }, exec: async () => clone(rows) });

function fixture(t, options = {}) {
    let state = { requests: [], memberships: [], users: [
        { _id: I.reviewer, isActive: true }, { _id: I.requester, isActive: true, personalNumber: identity.personalNumber,
            externalIdentity: { provider: identity.provider, subject: identity.subject } },
        { _id: I.replacement, isActive: true }
    ] };
    const events = [], calls = [];
    let sequence = 100, tail = Promise.resolve();
    const lineages = new Map([
        [I.system, { scopeType: 'SYSTEM', scopeId: I.system, systemId: I.system }],
        [I.otherSystem, { scopeType: 'SYSTEM', scopeId: I.otherSystem, systemId: I.otherSystem }],
        [I.environment, environmentScope()],
        [I.otherEnvironment, environmentScope({ scopeId: I.otherEnvironment, environmentId: I.otherEnvironment })],
        [I.foreignEnvironment, environmentScope({ scopeId: I.foreignEnvironment, environmentId: I.foreignEnvironment, systemId: I.otherSystem })],
        [I.sub, { ...environmentScope(), scopeType: 'SUB_ENVIRONMENT', scopeId: I.sub, subEnvironmentId: I.sub }],
        [I.otherSub, { ...environmentScope({ environmentId: I.otherEnvironment }), scopeType: 'SUB_ENVIRONMENT', scopeId: I.otherSub, subEnvironmentId: I.otherSub }],
        [I.room, roomScope()], [I.otherRoom, roomScope(true)]
    ]);
    const hierarchyRepository = {
        findActiveSystemIds: async () => [I.system, I.otherSystem],
        resolveScopeLineage: async (type, scopeId) => {
            const row = lineages.get(String(scopeId));
            return row?.scopeType === type ? clone(row) : null;
        },
        findActiveRoomIdsByEnvironmentIds: async ids => [...lineages.values()].filter(row => row.scopeType === 'ROOM' && ids.map(String).includes(row.environmentId)).map(row => row.roomId),
        findActiveSubEnvironmentIdsByEnvironmentIds: async ids => [...lineages.values()].filter(row => row.scopeType === 'SUB_ENVIRONMENT' && ids.map(String).includes(row.environmentId)).map(row => row.scopeId),
        findActiveRoomIdsBySubEnvironmentIds: async ids => [...lineages.values()].filter(row => row.scopeType === 'ROOM' && ids.map(String).includes(row.subEnvironmentId)).map(row => row.roomId),
        findActiveRoomIdsBySystemIds: async ids => [...lineages.values()].filter(row => row.scopeType === 'ROOM' && ids.map(String).includes(row.systemId)).map(row => row.roomId)
    };
    const writable = options => {
        assert.equal(options?.session?.inTransaction, true, 'write must participate in lifecycle transaction');
        calls.push('transaction-write');
    };
    t.mock.method(mongoose, 'startSession', async () => {
        const session = { inTransaction: false, endSession: async () => calls.push('end-session') };
        session.withTransaction = async work => {
            const previous = tail;
            let release;
            tail = new Promise(resolve => { release = resolve; });
            await previous;
            const before = clone(state);
            session.inTransaction = true;
            try { await work(); calls.push('commit'); }
            catch (error) { state = before; calls.push('rollback'); throw error; }
            finally { session.inTransaction = false; release(); }
        };
        return session;
    });
    t.mock.method(Lock, 'updateOne', () => query([]));
    t.mock.method(Lock, 'findOneAndUpdate', (_filter, _update, opts) => {
        writable(opts); calls.push('lifecycle-lock'); return query([]);
    });
    t.mock.method(Membership, 'find', filter => query(state.memberships.filter(row => row.isActive
        && row.userId !== String(filter.userId.$ne) && row.role === filter.role
        && row.scopeType === filter.scopeType && row.scopeId === String(filter.scopeId))));
    t.mock.method(User, 'find', filter => query(state.users.filter(row => row.isActive && filter._id.$in.map(String).includes(row._id))));
    const userRepository = {
        findActiveById: async userId => clone(state.users.find(row => row._id === String(userId) && row.isActive) || null),
        findById: async userId => clone(state.users.find(row => row._id === String(userId)) || null),
        findOrCreateFromIdentitySnapshot: async (snapshot, opts) => {
            writable(opts);
            const row = { _id: id(++sequence), isActive: true, personalNumber: snapshot.personalNumber,
                externalIdentity: { provider: snapshot.provider, subject: snapshot.subject } };
            state.users.push(row); return clone(row);
        }
    };
    const membershipRepository = {
        findActiveByUserId: async userId => clone(state.memberships.filter(row => row.userId === String(userId) && row.isActive)),
        findActiveEquivalent: async input => clone(state.memberships.find(row => row.isActive && ['userId', 'role', 'scopeType', 'scopeId'].every(key => row[key] === String(input[key]))) || null),
        findActiveById: async membershipId => clone(state.memberships.find(row => row._id === String(membershipId) && row.isActive) || null),
        create: async (input, opts) => {
            writable(opts);
            const document = new Membership({ ...input, _id: id(++sequence) });
            await document.validate();
            const row = JSON.parse(JSON.stringify(document)); state.memberships.push(row); return clone(row);
        },
        revoke: async (membershipId, update, opts) => {
            writable(opts);
            const row = state.memberships.find(item => item._id === membershipId);
            Object.assign(row, update, { isActive: false, revokedAt: new Date().toISOString() });
            await new Membership(row).validate(); return clone(row);
        }
    };
    const accessRequestRepository = {
        findPendingEquivalent: async input => clone(state.requests.find(row => row.status === 'PENDING'
            && row.requesterIdentitySnapshot.provider === input.provider && row.requesterIdentitySnapshot.subject === input.subject
            && ['requestedRole', 'requestedScopeType', 'requestedScopeId'].every(key => row[key] === input[key])) || null),
        create: async (input, opts) => {
            writable(opts);
            const document = new AccessRequest({ ...input, _id: id(++sequence) }); await document.validate();
            const row = JSON.parse(JSON.stringify(document.toObject())); state.requests.push(row); return clone(row);
        },
        findById: async requestId => clone(state.requests.find(row => row._id === String(requestId)) || null),
        savePendingDecision: async (request, update, opts = {}) => {
            if (update.status.startsWith('APPROVED')) writable(opts);
            if (options.failDecision) throw new Error('injected decision failure');
            const row = state.requests.find(item => item._id === request._id && item.status === 'PENDING');
            if (!row) throw Object.assign(new Error('not pending'), { code: 'ACCESS_REQUEST_NOT_PENDING' });
            Object.assign(row, update); delete row.requesterIdentitySnapshot.personalNumber;
            await new AccessRequest(row).validate(); return clone(row);
        }
    };
    const hierarchyIntegrityService = new HierarchyIntegrityService({ hierarchyRepository });
    const scopeResolver = new ScopeResolver({ userRepository, membershipRepository, hierarchyIntegrityService });
    const approvalPolicy = new ApprovalPolicy({ scopeResolver, hierarchyIntegrityService });
    const authorizationService = new AuthorizationService({ scopeResolver });
    const centralAudit = async (_record, opts) => { writable(opts); if (options.failAudit) throw new Error('injected audit failure'); };
    const realtimePublisher = Object.fromEntries(['requestCreated', 'requestUpdated', 'permissionsUpdated'].map(name => [name, () => events.push(name)]));
    const service = new AccessRequestService({ userRepository, membershipRepository, accessRequestRepository,
        hierarchyIntegrityService, scopeResolver, approvalPolicy, realtimePublisher, centralAudit });
    const membershipService = new MembershipService({ userRepository, membershipRepository, hierarchyIntegrityService, authorizationService, centralAudit });
    const grantReviewer = (role = 'SUPER_ADMIN', scope = { scopeType: 'SYSTEM', scopeId: I.system, systemId: I.system }) => {
        state.memberships.push({ _id: id(++sequence), userId: I.reviewer, role, ...scope, isActive: true });
    };
    const approve = (request, overrides = {}) => service.approveAccessRequest({ requestId: request._id,
        reviewerUserId: I.reviewer, approvedRole: 'ENVIRONMENT_ADMIN', approvedScope: environmentScope(), ...overrides });
    return { service, scopeResolver, membershipService, authorizationService, grantReviewer, approve, events, calls, lineages, state: () => state };
}

async function parse(body, approve = false) {
    let reached = false;
    const noop = (_req, _res, next) => next();
    const router = routes({ authenticateAccessToken: noop, requireActiveUser: noop, requireEffectiveMembership: noop,
        requestThrottle: { assertAllowed() {} }, accessRequestService: {
            createAccessRequest: async input => { reached = true; return { ...input, _id: id(100) }; },
            approveAccessRequest: async input => { reached = true; return { ...payload(), ...input, _id: id(100) }; }
        } });
    const path = approve ? '/:id/approve' : '/';
    const handler = router.stack.find(layer => layer.route?.path === path && layer.route.methods.post).route.stack.at(-1).handle;
    const result = await new Promise(resolve => {
        const res = { status(code) { this.code = code; return this; }, json(value) { resolve({ status: this.code || 200, value }); } };
        handler({ body, params: { id: id(100) }, user: { _id: I.requester }, auth: identity }, res,
            error => resolve({ status: error.statusCode, error }));
    });
    return { ...result, reached };
}
const createBody = () => { const { requesterUserId, requesterIdentitySnapshot, ...body } = payload(); return body; };
const decisionBody = () => ({ approvedRole: 'ENVIRONMENT_ADMIN', approvedScopeType: 'ENVIRONMENT',
    approvedScopeId: I.environment, systemId: I.system, environmentId: I.environment });

test('canonical Environment create/approval parsers accept absent children and serialize absence as null', async () => {
    const created = await parse(createBody()); assert.equal(created.status, 201); assert.equal(created.value.data.subEnvironmentId, null);
    assert.equal((await parse(decisionBody(), true)).status, 200);
});
for (const [label, mutation] of [
    ['missing Environment', body => { delete body.environmentId; }],
    ['child SubEnvironment', body => { body.subEnvironmentId = I.sub; }],
    ['child Room', body => { body.roomId = I.room; }],
    ['mismatched Environment', body => { body.environmentId = I.otherEnvironment; }],
    ['invalid identifier', body => { body.environmentId = 'invalid'; }],
    ['null child', body => { body.subEnvironmentId = null; }],
    ['Room scope for administrator', body => { body.requestedScopeType = body.approvedScopeType = 'ROOM'; delete body[body.requestedRole ? 'approvedScopeType' : 'requestedScopeType']; }],
    ['protected SUPER_ADMIN', body => { body[body.requestedRole ? 'requestedRole' : 'approvedRole'] = 'SUPER_ADMIN'; }],
    ['forged identity', body => { body.requesterUserId = I.reviewer; }]
]) test(`create and decision parsers reject ${label} before service`, async () => {
    for (const approval of [false, true]) { const body = approval ? decisionBody() : createBody(); mutation(body);
        const result = await parse(body, approval); assert.equal(result.status, 400); assert.equal(result.reached, false); }
});

test('Mongoose request contract keeps all four supported roles and rejects missing descendants', async () => {
    for (const [role, scope] of [['ENVIRONMENT_ADMIN', environmentScope()], ['SYSTEM_ADMIN', { ...environmentScope(), scopeType: 'SUB_ENVIRONMENT', scopeId: I.sub, subEnvironmentId: I.sub }], ['ROOM_MANAGER', roomScope()], ['ROOM_USER', roomScope()]]) {
        const document = new AccessRequest({ ...payload(), requestedRole: role, requestedScopeType: scope.scopeType,
            requestedScopeId: scope.scopeId, ...scope });
        await document.validate();
        if (scope.subEnvironmentId) { document.subEnvironmentId = undefined; await assert.rejects(document.validate()); }
    }
});

test('central ownership and current IT-Zi physical topology remain 4/8/16 with no child field requirement', () => {
    assert.equal(definitions.get('AccessRequest').database, 'users'); assert.equal(definitions.get('AccessRequest').collection, 'accessRequests');
    assert.deepEqual(Object.values(COLLECTIONS).map(rows => rows.length), [4, 8, 16]);
    assert.deepEqual(validatorFor('users', 'accessRequests'), { $jsonSchema: { bsonType: 'object' } });
    assert(AccessRequest.schema.indexes().some(([, options]) => options.name === 'uniq_pending_access_request' && options.unique));
});

test('Environment request persists canonical scope through actual document validation and grants no access before approval', async t => {
    const f = fixture(t); const request = await f.service.createAccessRequest(payload());
    assert.equal(request.requestedScopeId, I.environment); assert.equal(request.subEnvironmentId, undefined);
    assert.deepEqual((await f.scopeResolver.resolveEffectiveAccess(I.requester)).roomIds, []);
    assert.equal(f.state().memberships.length, 0); assert.deepEqual(f.events, ['requestCreated']);
});
for (const [label, change, code] of [
    ['nonexistent Environment', { requestedScopeId: id(999), environmentId: id(999) }, 'INVALID_SCOPE_HIERARCHY'],
    ['cross-System Environment', { requestedScopeId: I.foreignEnvironment, environmentId: I.foreignEnvironment }, 'INVALID_SCOPE_HIERARCHY'],
    ['contradictory child', { subEnvironmentId: I.sub }, 'VALIDATION_ERROR'],
    ['missing Environment', { environmentId: undefined }, 'VALIDATION_ERROR'],
    ['wrong scope', { requestedScopeType: 'ROOM' }, 'VALIDATION_ERROR'],
    ['missing verified identity', { requesterIdentitySnapshot: { provider: identity.provider, subject: identity.subject } }, 'IDENTITY_CLAIMS_INVALID']
]) test(`request creation rejects ${label} with no write or event`, async t => {
    const f = fixture(t); await assert.rejects(f.service.createAccessRequest(payload(change)), errorCode(code));
    assert.equal(f.state().requests.length, 0); assert.equal(f.state().memberships.length, 0); assert.deepEqual(f.events, []);
});
test('inactive requester cannot create a request', async t => {
    const f = fixture(t); f.state().users.find(row => row._id === I.requester).isActive = false;
    await assert.rejects(f.service.createAccessRequest(payload()), errorCode('USER_DISABLED')); assert.equal(f.state().requests.length, 0);
});
test('duplicate pending request returns conflict without creating another record', async t => {
    const f = fixture(t); await f.service.createAccessRequest(payload());
    await assert.rejects(f.service.createAccessRequest(payload()), errorCode('ACCESS_REQUEST_DUPLICATE'));
    assert.equal(f.state().requests.length, 1); assert.deepEqual(f.events, ['requestCreated']);
});
test('same-System SUPER_ADMIN approval grants exact Environment; other Environment stays inaccessible', async t => {
    const f = fixture(t); f.grantReviewer(); const request = await f.service.createAccessRequest(payload());
    const result = await f.approve(request); assert.equal(result.status, 'APPROVED');
    const membership = f.state().memberships.find(row => row.userId === I.requester);
    assert.equal(membership.role, 'ENVIRONMENT_ADMIN'); assert.equal(membership.scopeId, I.environment);
    assert.equal(membership.environmentId, I.environment); assert.equal(membership.subEnvironmentId, undefined); assert.equal(membership.roomId, undefined);
    const access = await f.scopeResolver.resolveEffectiveAccess(I.requester);
    assert.deepEqual(access.environmentIds, [I.environment]); assert.deepEqual(access.roomIds, [I.room]); assert.equal(access.global, false);
    assert.equal(await f.authorizationService.canAssignRole(I.requester, 'ROOM_USER', roomScope()), true);
    assert.equal(await f.authorizationService.canAssignRole(I.requester, 'ROOM_USER', roomScope(true)), false);
    assert.deepEqual(f.events, ['requestCreated', 'requestUpdated', 'permissionsUpdated']);
});
for (const [label, role, scope] of [
    ['Environment administrator', 'ENVIRONMENT_ADMIN', environmentScope()],
    ['SubEnvironment administrator', 'SYSTEM_ADMIN', { ...environmentScope(), scopeType: 'SUB_ENVIRONMENT', scopeId: I.sub, subEnvironmentId: I.sub }],
    ['Room manager', 'ROOM_MANAGER', roomScope()], ['Room user', 'ROOM_USER', roomScope()],
    ['foreign-System SUPER_ADMIN', 'SUPER_ADMIN', { scopeType: 'SYSTEM', scopeId: I.otherSystem, systemId: I.otherSystem }]
]) test(`${label} cannot approve or reject protected Environment request`, async t => {
    const f = fixture(t); f.grantReviewer(role, scope); const request = await f.service.createAccessRequest(payload());
    await assert.rejects(f.approve(request), errorCode('ACCESS_REQUEST_REVIEW_FORBIDDEN'));
    await assert.rejects(f.service.rejectAccessRequest({ requestId: request._id, reviewerUserId: I.reviewer }), errorCode('ACCESS_REQUEST_REVIEW_FORBIDDEN'));
    assert.equal(f.state().requests[0].status, 'PENDING'); assert.equal(f.state().memberships.length, 1);
});
test('inactive SUPER_ADMIN reviewer is denied without membership creation', async t => {
    const f = fixture(t); f.grantReviewer(); const request = await f.service.createAccessRequest(payload());
    f.state().users.find(row => row._id === I.reviewer).isActive = false;
    await assert.rejects(f.approve(request), errorCode('ACCESS_REQUEST_REVIEW_FORBIDDEN'));
    assert.equal(f.state().memberships.length, 1);
});
test('approval preserves identity binding and disabled requester protection', async t => {
    const f = fixture(t); f.grantReviewer(); const request = await f.service.createAccessRequest(payload());
    const user = f.state().users.find(row => row._id === I.requester); user.externalIdentity.subject = 'different';
    await assert.rejects(f.approve(request), errorCode('IDENTITY_BINDING_CONFLICT'));
    f.state().users.find(row => row._id === I.requester).isActive = false;
    await assert.rejects(f.approve(request), errorCode('USER_DISABLED')); assert.equal(f.state().memberships.length, 1);
});
for (const [role, scope] of [['SYSTEM_ADMIN', { ...environmentScope(), scopeType: 'SUB_ENVIRONMENT', scopeId: I.sub, subEnvironmentId: I.sub }], ['ROOM_MANAGER', roomScope()], ['ROOM_USER', roomScope()]]) {
    test(`supported downgrade to ${role} remains in requested Environment`, async t => {
        const f = fixture(t); f.grantReviewer(); const request = await f.service.createAccessRequest(payload());
        const result = await f.approve(request, { approvedRole: role, approvedScope: scope });
        assert.equal(result.status, 'APPROVED_WITH_CHANGES');
        const membership = f.state().memberships.find(row => row.userId === I.requester);
        assert.equal(membership.role, role); assert.equal(membership.scopeId, scope.scopeId); assert.equal(membership.environmentId, I.environment);
    });
}
test('approval cannot move Environment, downgrade outside it, escalate to SUPER_ADMIN, or contradict lineage', async t => {
    const f = fixture(t); f.grantReviewer(); const request = await f.service.createAccessRequest(payload());
    for (const override of [
        { approvedScope: environmentScope({ scopeId: I.otherEnvironment, environmentId: I.otherEnvironment }) },
        { approvedRole: 'ROOM_USER', approvedScope: roomScope(true) },
        { approvedRole: 'SUPER_ADMIN', approvedScope: { scopeType: 'SYSTEM', scopeId: I.system, systemId: I.system } },
        { approvedScope: environmentScope({ systemId: I.otherSystem }) }
    ]) await assert.rejects(f.approve(request, override));
    assert.equal(f.state().requests[0].status, 'PENDING'); assert.equal(f.state().memberships.length, 1);
});
test('authorized rejection retains request, creates no membership and forbids later approval', async t => {
    const f = fixture(t); f.grantReviewer(); const request = await f.service.createAccessRequest(payload());
    const result = await f.service.rejectAccessRequest({ requestId: request._id, reviewerUserId: I.reviewer, reviewComment: 'Synthetic rejection' });
    assert.equal(result.status, 'REJECTED'); assert.equal(f.state().memberships.length, 1);
    await assert.rejects(f.approve(request), errorCode('ACCESS_REQUEST_NOT_PENDING'));
    assert.deepEqual(f.events, ['requestCreated', 'requestUpdated']);
});
test('two simultaneous approvals under modeled lifecycle serialization yield one membership and one conflict', async t => {
    const f = fixture(t); f.grantReviewer(); const request = await f.service.createAccessRequest(payload());
    const outcomes = await Promise.allSettled([f.approve(request), f.approve(request)]);
    assert.equal(outcomes.filter(row => row.status === 'fulfilled').length, 1);
    assert.equal(outcomes.find(row => row.status === 'rejected').reason.code, 'ACCESS_REQUEST_NOT_PENDING');
    assert.equal(f.state().memberships.filter(row => row.userId === I.requester).length, 1);
    assert.deepEqual(f.events, ['requestCreated', 'requestUpdated', 'permissionsUpdated']);
});

test('P1 mixed-System reviewer denial leaves the submitted Environment request pending and creates no grant', async t => {
    const f = fixture(t);
    f.grantReviewer('SUPER_ADMIN', { scopeType: 'SYSTEM', scopeId: I.otherSystem, systemId: I.otherSystem });
    f.grantReviewer('ROOM_USER', roomScope());
    const request = await f.service.createAccessRequest(payload());
    await assert.rejects(f.approve(request), errorCode('ACCESS_REQUEST_REVIEW_FORBIDDEN'));
    await assert.rejects(f.service.rejectAccessRequest({ requestId: request._id, reviewerUserId: I.reviewer }), errorCode('ACCESS_REQUEST_REVIEW_FORBIDDEN'));
    assert.equal(f.state().requests[0].status, 'PENDING');
    assert.equal(f.state().memberships.length, 2);
    assert.deepEqual(f.events, ['requestCreated']);
});

test('two distinct explicit global reviewers serialize approval to one exact Environment membership', async t => {
    const f = fixture(t);
    for (const user of f.state().users.filter(row => [I.reviewer, I.replacement].includes(row._id))) {
        user.globalAdminGrant = { version: 1, grantedAt: new Date(), grantedBy: 'synthetic-operator', reason: 'Synthetic concurrent review' };
    }
    const request = await f.service.createAccessRequest(payload());
    const outcomes = await Promise.allSettled([f.approve(request), f.approve(request, { reviewerUserId: I.replacement })]);
    assert.equal(outcomes.filter(row => row.status === 'fulfilled').length, 1);
    assert.equal(outcomes.find(row => row.status === 'rejected').reason.code, 'ACCESS_REQUEST_NOT_PENDING');
    assert.equal(f.state().memberships.length, 1);
    assert.equal(f.state().memberships[0].scopeId, I.environment);
    assert.equal(f.state().memberships[0].roomId, undefined);
});
for (const fail of ['failDecision', 'failAudit']) test(`injected ${fail} rolls back modeled user/membership/decision and emits no approval event`, async t => {
    const f = fixture(t, { [fail]: true }); f.grantReviewer();
    const request = await f.service.createAccessRequest(payload({ requesterUserId: undefined, requestType: 'INITIAL_ACCESS' }));
    const before = clone(f.state()); await assert.rejects(f.approve(request), /injected/);
    assert.deepEqual(f.state(), before); assert(f.calls.includes('rollback')); assert.deepEqual(f.events, ['requestCreated']);
});
test('revocation preserves last-admin guard, requires authorized actor, then immediately removes effective access', async t => {
    const f = fixture(t); f.grantReviewer(); const request = await f.service.createAccessRequest(payload()); await f.approve(request);
    const membership = f.state().memberships.find(row => row.userId === I.requester);
    await assert.rejects(f.membershipService.revokeMembership({ actorUserId: I.reviewer, membershipId: membership._id }), errorCode('USER_DELETE_LAST_ADMIN'));
    f.state().memberships.push({ ...membership, _id: id(999), userId: I.replacement });
    await assert.rejects(f.membershipService.revokeMembership({ actorUserId: I.requester, membershipId: membership._id }), errorCode('MEMBERSHIP_REVOKE_FORBIDDEN'));
    await f.membershipService.revokeMembership({ actorUserId: I.reviewer, membershipId: membership._id, reason: 'Synthetic revoke' });
    const access = await f.scopeResolver.resolveEffectiveAccess(I.requester);
    assert.deepEqual(access.memberships, []); assert.deepEqual(access.roomIds, []); assert.deepEqual(access.environmentIds, []);
    assert.equal(await f.authorizationService.canAssignRole(I.requester, 'ROOM_USER', roomScope()), false);
    assert.equal(f.state().requests[0].status, 'APPROVED');
});
