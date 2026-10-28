'use strict';
// Real rejection service, canonical policy/resolver and lifecycle transaction
// primitive. Model I/O/transaction scheduling are controlled doubles; no MongoDB.
const test = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const Lock = require('../src/modules/users/models/UserLifecycleLock.js');
const Service = require('../src/modules/accessRequests/services/AccessRequestService.js');
const Policy = require('../src/modules/accessRequests/services/AccessRequestApprovalPolicy.js');
const Integrity = require('../src/shared/auth/authorization/HierarchyIntegrityService.js');
const ScopeResolver = require('../src/shared/auth/authorization/ScopeResolver.js');
const { withUserLifecycleTransaction } = require('../src/modules/users/services/UserLifecycleService.js');
const id = n => n.toString(16).padStart(24, '0');
const reviewer = id(1), requester = id(2), system = id(3), environment = id(4), sub = id(5), room = id(6);
const defer = () => { let resolve; const promise = new Promise(done => { resolve = done; }); return { promise, resolve }; };
function fixture(t) {
    const roomScope = { scopeType: 'ROOM', scopeId: room, systemId: system, environmentId: environment, subEnvironmentId: sub, roomId: room };
    let state = { active: true, request: { _id: id(7), requestedRole: 'ROOM_USER', requestedScopeType: 'ROOM', requestedScopeId: room,
        systemId: system, environmentId: environment, subEnvironmentId: sub, roomId: room, status: 'PENDING',
        requesterUserId: requester, requesterIdentitySnapshot: { provider: 'synthetic', subject: 'requester' } } };
    let held = false;
    const waiting = [], queued = defer(), trace = [], events = [], sessions = [];
    t.mock.method(Lock, 'updateOne', () => ({ exec: async () => ({}) }));
    t.mock.method(Lock, 'findOneAndUpdate', (_filter, _changes, options) => ({ exec: async () => {
        assert(options.session.active); trace.push('lifecycle-lock'); return {};
    } }));
    t.mock.method(mongoose, 'startSession', async () => ({
        active: false,
        async withTransaction(work) {
            if (held) { queued.resolve(); await new Promise(resolve => waiting.push(resolve)); }
            held = true; this.active = true; const before = structuredClone(state);
            try { await work(); trace.push('commit'); }
            catch (error) { state = before; trace.push('rollback'); throw error; }
            finally { this.active = false; if (waiting.length) waiting.shift()(); else held = false; }
        },
        async endSession() { trace.push('end-session'); }
    }));
    const hierarchyIntegrityService = new Integrity({ hierarchyRepository: {
        resolveScopeLineage: async (type, value) => type === 'ROOM' && String(value) === room ? roomScope : null,
        findActiveRoomIdsBySystemIds: async () => []
    } });
    const scopeResolver = new ScopeResolver({
        userRepository: { findActiveById: async () => ({ _id: reviewer, isActive: true }) },
        membershipRepository: { findActiveByUserId: async (_userId, options) => {
            sessions.push(options.session);
            return state.active ? [{ userId: reviewer, role: 'ROOM_MANAGER', isActive: true, ...roomScope }] : [];
        } }, hierarchyIntegrityService
    });
    const approvalPolicy = new Policy({ scopeResolver, hierarchyIntegrityService });
    const accessRequestRepository = {
        findById: async (_requestId, options) => { sessions.push(options.session); return structuredClone(state.request); },
        savePendingDecision: async (_request, updates, options = {}) => {
            sessions.push(options.session);
            if (state.failDecision) throw new Error('injected decision write failure');
            if (state.request.status !== 'PENDING') throw Object.assign(new Error('reviewed'), { code: 'ACCESS_REQUEST_NOT_PENDING', statusCode: 409 });
            trace.push('rejection-write'); Object.assign(state.request, updates); return structuredClone(state.request);
        }
    };
    const service = new Service({ approvalPolicy, scopeResolver, accessRequestRepository,
        realtimePublisher: { requestUpdated(value) { events.push({ value, trace: [...trace], held }); } } });
    const reject = () => service.rejectAccessRequest({ requestId: state.request._id, reviewerUserId: reviewer, reviewComment: 'synthetic' });
    const revoke = async work => withUserLifecycleTransaction(async () => {
        await work?.(); state.active = false; trace.push('revocation-write');
    });
    return { service, reject, revoke, queued, trace, events, sessions, approvalPolicy, state: () => state };
}

test('rejection started after revocation owns lifecycle fence waits and denies with no write/event', { timeout: 2000 }, async t => {
    const f = fixture(t), acquired = defer(), release = defer();
    const revocation = f.revoke(async () => { acquired.resolve(); await release.promise; });
    await acquired.promise;
    const rejection = f.reject().then(value => ({ value }), error => ({ error }));
    const observed = await Promise.race([rejection.then(() => 'rejection-finished'), f.queued.promise.then(() => 'rejection-queued')]);
    release.resolve(); await revocation; const result = await rejection;
    t.diagnostic(JSON.stringify({ observed, trace: f.trace, result, membershipActive: f.state().active, requestStatus: f.state().request.status }));
    assert.equal(result.error?.code, 'ACCESS_REQUEST_REVIEW_FORBIDDEN');
    assert.equal(f.state().request.status, 'PENDING'); assert.deepEqual(f.events, []);
});

test('revocation cannot commit between rejection authorization and decision persistence', { timeout: 2000 }, async t => {
    const f = fixture(t), authorized = defer(), release = defer();
    const original = f.approvalPolicy.assertCanReview.bind(f.approvalPolicy);
    f.approvalPolicy.assertCanReview = async (...args) => { const result = await original(...args); authorized.resolve(); await release.promise; return result; };
    const rejection = f.reject(); await authorized.promise;
    const revocation = f.revoke();
    const observed = await Promise.race([revocation.then(() => 'revocation-finished'), f.queued.promise.then(() => 'revocation-queued')]);
    release.resolve(); await rejection; await revocation;
    t.diagnostic(JSON.stringify({ observed, trace: f.trace, membershipActive: f.state().active, requestStatus: f.state().request.status }));
    assert(f.trace.indexOf('rejection-write') < f.trace.indexOf('revocation-write'), 'a revocation must not commit before a decision authorized by the old membership');
    assert.equal(f.events.length, 1); assert(f.events[0].trace.includes('commit'));
});

test('rejection uses one transaction/session and emits only after commit', async t => {
    const f = fixture(t); const result = await f.reject(); assert.equal(result.status, 'REJECTED');
    assert(f.sessions.every(session => session && session === f.sessions[0]));
    assert.equal(f.events.length, 1); assert.equal(f.events[0].held, false); assert(f.events[0].trace.includes('commit'));
});

test('rejection persistence failure leaves pending status and emits no success', async t => {
    const f = fixture(t); f.state().failDecision = true;
    await assert.rejects(f.reject(), /injected decision write failure/);
    assert.equal(f.state().request.status, 'PENDING'); assert.deepEqual(f.events, []);
});

test('rejection fails closed with existing 503 contract if lifecycle transactions are unavailable', async t => {
    const f = fixture(t);
    t.mock.method(mongoose, 'startSession', async () => ({ async withTransaction() {
        throw Object.assign(new Error('Transaction numbers are only allowed on a replica set'), { code: 20 });
    }, async endSession() {} }));
    await assert.rejects(f.reject(), { statusCode: 503, code: 'USER_TRANSACTION_UNAVAILABLE' });
    assert.equal(f.state().request.status, 'PENDING'); assert.deepEqual(f.events, []);
});
