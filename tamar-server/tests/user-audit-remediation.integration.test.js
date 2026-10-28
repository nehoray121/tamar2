const assert = require('node:assert/strict');
const { before, beforeEach, after, test } = require('node:test');
const { connectTestDatabase, clearTestCollections, dropAndDisconnectTestDatabase } = require('./helpers/testDatabase.js');
const { createP1Fixture } = require('./helpers/p1Fixture.js');
const { signToken } = require('./helpers/authFixture.js');
const User = require('../src/modules/users/models/User.js');
const Membership = require('../src/modules/memberships/models/OrganizationMembership.js');
const AccessRequest = require('../src/modules/accessRequests/models/AccessRequest.js');
const System = require('../src/modules/organization/models/System.js');
const { ROLE_SCOPE_TYPES } = require('../src/shared/auth/policy/constants.js');

before(connectTestDatabase);
beforeEach(clearTestCollections);
after(dropAndDisconnectTestDatabase);

const createBody = (f, role, number = '009821001') => ({
    personalNumber: number, displayName: 'בדיקת תיקון משתמש', role, scope: f.scope(role)
});
const counts = async () => ({ users: await User.countDocuments(), memberships: await Membership.countDocuments() });
const assertDenial = async (f, actor, body, status, code) => {
    const before = await counts();
    const response = await f.api(actor, '/api/users', 'POST', body);
    assert.equal(response.status, status, JSON.stringify(response.body));
    assert.equal(response.body.error.code, code);
    assert.deepEqual(await counts(), before, 'Rejected creation leaves no account or membership');
    assert.equal(await User.countDocuments({ personalNumber: body.personalNumber }), 0);
};

test('AUTH-F01: every incompatible role/scope rejects before account creation; valid combinations remain exact', async (t) => {
    const f = await createP1Fixture();
    try {
        const create = t.mock.method(f.services.userRepository, 'create');
        const roles = Object.keys(ROLE_SCOPE_TYPES);
        const representativeRoles = ['ROOM_USER', 'SUPER_ADMIN', 'ENVIRONMENT_ADMIN', 'SYSTEM_ADMIN'];
        for (const role of roles) for (const scopeRole of representativeRoles) {
            if (ROLE_SCOPE_TYPES[role] === ROLE_SCOPE_TYPES[scopeRole]) continue;
            await assertDenial(f, f.admin, { ...createBody(f, role), scope: f.scope(scopeRole) }, 400, 'VALIDATION_ERROR');
        }
        assert.equal(create.mock.callCount(), 0, 'Validation runs before invoking account creation');
        for (const [index, role] of roles.entries()) {
            const response = await f.api(f.admin, '/api/users', 'POST', createBody(f, role, `00982101${index}`));
            assert.equal(response.status, 201, JSON.stringify(response.body));
            assert.equal(response.body.data.memberships.length, 1);
            assert.equal(response.body.data.primaryRole, role);
            assert.equal(response.body.data.primaryScope.scopeType, ROLE_SCOPE_TYPES[role]);
            assert.equal(response.body.data.primaryScope.scopeId, f.scope(role).scopeId);
        }
    } finally { await f.close(); }
});

test('AUTH-F01: mismatched identity, extraneous hierarchy, nonexistent scopes and cross-System targets make no writes', async (t) => {
    const f = await createP1Fixture();
    try {
        const other = await System.create({ key: 'remediation-other', name: 'מערכת אחרת' });
        const create = t.mock.method(f.services.userRepository, 'create');
        const valid = createBody(f, 'SUPER_ADMIN');
        await assertDenial(f, f.admin, { ...valid, scope: { ...valid.scope, scopeId: String(other._id) } }, 400, 'VALIDATION_ERROR');
        await assertDenial(f, f.admin, { ...valid, scope: { ...valid.scope, roomId: String(f.rooms[0]._id) } }, 400, 'VALIDATION_ERROR');
        const wrongHierarchy = { ...createBody(f, 'ROOM_USER'), scope: { ...f.scope('ROOM_USER'), systemId: String(other._id) } };
        await assertDenial(f, f.admin, wrongHierarchy, 400, 'INVALID_SCOPE_HIERARCHY');
        const missingId = '000000000000000000008211';
        await assertDenial(f, f.admin, { ...valid, scope: { scopeType: 'SYSTEM', scopeId: missingId, systemId: missingId } }, 400, 'INVALID_SCOPE_HIERARCHY');
        assert.equal(create.mock.callCount(), 0, 'Entire requested hierarchy is checked before creating the user');
        await assertDenial(f, f.admin, { ...valid, scope: { scopeType: 'SYSTEM', scopeId: String(other._id), systemId: String(other._id) } }, 403, 'SUPER_ADMIN_ASSIGNMENT_FORBIDDEN');
    } finally { await f.close(); }
});

test('AUTH-F01: limited managers retain allowed room assignment and cannot create administrators or outside-room users', async () => {
    const f = await createP1Fixture();
    try {
        assert.equal((await f.grant('ROOM_MANAGER', f.rooms[0])).status, 200);
        await assertDenial(f, f.target, createBody(f, 'SUPER_ADMIN'), 403, 'SUPER_ADMIN_ASSIGNMENT_FORBIDDEN');
        await assertDenial(f, f.target, createBody(f, 'ROOM_MANAGER'), 403, 'ROLE_ASSIGNMENT_FORBIDDEN');
        await assertDenial(f, f.target, createBody(f, 'ROOM_USER'), 403, 'ROLE_ASSIGNMENT_FORBIDDEN');
        const allowed = { ...createBody(f, 'ROOM_USER'), scope: f.scope('ROOM_USER', f.rooms[0]) };
        assert.equal((await f.api(f.target, '/api/users', 'POST', allowed)).status, 201);
    } finally { await f.close(); }
});

test('AUTH-F01: protected membership endpoint validates submitted scope rather than replacing it', async () => {
    const f = await createP1Fixture();
    try {
        const before = await counts();
        const denied = await f.api(f.admin, `/api/users/${f.target.id}/memberships`, 'POST', { role: 'SUPER_ADMIN', scope: f.scope('ROOM_USER') });
        assert.equal(denied.status, 400, JSON.stringify(denied.body));
        assert.equal(denied.body.error.code, 'VALIDATION_ERROR');
        assert.deepEqual(await counts(), before);
        const allowed = await f.grant('SUPER_ADMIN');
        assert.equal(allowed.status, 200, JSON.stringify(allowed.body));
        assert.equal(allowed.body.data.primaryScope.scopeType, 'SYSTEM');
    } finally { await f.close(); }
});

test('UL-F01: clear, replace, omit, whitespace, invalid/null, conflict and retry preserve committed email/version', async () => {
    const f = await createP1Fixture();
    try {
        const created = await f.api(f.admin, '/api/users', 'POST', { ...createBody(f, 'ROOM_USER'), email: 'before@example.invalid' });
        assert.equal(created.status, 201);
        const id = created.body.data.id;
        let version = created.body.data.version;
        const fresh = async () => {
            const api = await f.api(f.admin, `/api/users/${id}`);
            assert.equal(api.status, 200);
            return { api: api.body.data, db: await User.findById(id).lean() };
        };
        const patch = async (body, expected = version) => f.api(f.admin, `/api/users/${id}`, 'PATCH', body, expected);
        for (const [body, stored, returned] of [
            [{ email: '' }, '', null],
            [{ email: ' REPLACED@EXAMPLE.INVALID ' }, 'replaced@example.invalid', 'replaced@example.invalid'],
            [{ displayName: 'שם בלבד' }, 'replaced@example.invalid', 'replaced@example.invalid'],
            [{ email: '   ' }, '', null]
        ]) {
            const response = await patch(body);
            assert.equal(response.status, 200, JSON.stringify(response.body));
            assert.equal(response.body.data.version, version + 1);
            version += 1;
            const state = await fresh();
            assert.equal(response.body.data.email, returned);
            assert.equal(state.api.email, returned);
            assert.equal(state.db.email, stored);
            assert.equal(state.db.__v, version);
        }
        for (const email of ['invalid-email', null]) {
            const before = await fresh();
            const denied = await patch({ email });
            assert.equal(denied.status, 400);
            assert.equal(denied.body.error.code, 'VALIDATION_ERROR');
            assert.deepEqual(await fresh(), before);
        }
        const before = await fresh();
        const conflict = await patch({ email: 'retry@example.invalid' }, version - 1);
        assert.equal(conflict.status, 409);
        assert.equal(conflict.body.error.code, 'USER_VERSION_CONFLICT');
        assert.deepEqual(await fresh(), before);
        const retry = await patch({ email: 'retry@example.invalid' });
        assert.equal(retry.status, 200);
        assert.equal((await fresh()).db.email, 'retry@example.invalid');
    } finally { await f.close(); }
});

test('ACCESS-F01: HTTP duplicate contract keeps exactly one unchanged pending request and no account', async () => {
    const f = await createP1Fixture();
    try {
        const actor = { token: await signToken({ subject: 'remediation-access', personalNumber: '009821099' }) };
        const scope = f.scope('ROOM_USER');
        const body = { requestType: 'INITIAL_ACCESS', requestedRole: 'ROOM_USER', requestedScopeType: scope.scopeType,
            requestedScopeId: scope.scopeId, systemId: scope.systemId, environmentId: scope.environmentId,
            subEnvironmentId: scope.subEnvironmentId, roomId: scope.roomId, reason: 'בדיקת בקשה ממתינה' };
        const initial = await f.api(actor, '/api/access-requests', 'POST', body);
        assert.equal(initial.status, 201, JSON.stringify(initial.body));
        const before = await AccessRequest.find({}).lean();
        const duplicate = await f.api(actor, '/api/access-requests', 'POST', body);
        assert.equal(duplicate.status, 409);
        assert.equal(duplicate.body.error.code, 'ACCESS_REQUEST_DUPLICATE');
        assert.equal(before.length, 1);
        assert.equal(before[0].status, 'PENDING');
        assert.deepEqual(await AccessRequest.find({}).lean(), before);
        assert.equal(await User.countDocuments({ personalNumber: '009821099' }), 0);
    } finally { await f.close(); }
});

test('UL-F02: authorized search and primary-role/status filters precede page boundaries across 376 users', async () => {
    const f = await createP1Fixture();
    try {
        const users = await User.insertMany(Array.from({ length: 376 }, (_, index) => ({
            personalNumber: `0082${String(index).padStart(5, '0')}`,
            displayName: `תמר דוגמה ${String(index).padStart(3, '0')}`, isActive: index !== 374
        })));
        await Membership.insertMany(users.map((user) => ({
            userId: user._id, role: 'ROOM_USER', ...f.scope('ROOM_USER'), assignedBy: f.admin.id
        })));
        await Membership.create({ userId: users[375]._id, role: 'ROOM_MANAGER', ...f.scope('ROOM_MANAGER'), assignedBy: f.admin.id });
        const other = await System.create({ key: 'search-other', name: 'מערכת חיפוש אחרת' });
        const hidden = await User.create({ personalNumber: '008299999', displayName: users[375].displayName, isActive: true });
        for (const user of [users[373], hidden]) await Membership.create({
            userId: user._id, role: 'SUPER_ADMIN', scopeType: 'SYSTEM', scopeId: other._id, systemId: other._id, assignedBy: f.admin.id
        });
        const list = async (query) => {
            const response = await f.api(f.admin, `/api/users?${new URLSearchParams(query)}`);
            assert.equal(response.status, 200, JSON.stringify(response.body));
            return response.body.data;
        };
        const first = await list({ limit: 100 });
        assert.equal(first.items.some((user) => user.id === String(users[375]._id)), false);
        const search = 'תמר דוגמה';
        const late = await list({ search: users[375].displayName, limit: 5 });
        assert.deepEqual(late.items.map((user) => user.id), [String(users[375]._id)]);
        assert.equal(late.pagination.totalItems, 1);
        const last = await list({ search, page: 76, limit: 5 });
        assert.equal(last.pagination.totalItems, 376);
        assert.equal(last.pagination.totalPages, 76);
        assert.equal(last.pagination.hasNext, false);
        assert.deepEqual(last.items.map((user) => user.id), [String(users[375]._id)]);
        const anyRole = await list({ search, role: 'ROOM_USER', limit: 5 });
        assert.equal(anyRole.pagination.totalItems, 376);
        const primary = await list({ search, primaryRole: 'ROOM_USER', limit: 5 });
        assert.equal(primary.pagination.totalItems, 375);
        assert.equal(primary.items.every((user) => user.primaryRole === 'ROOM_USER'), true);
        const primaryManager = await list({ search, primaryRole: 'ROOM_MANAGER', role: 'ROOM_USER', limit: 5 });
        assert.deepEqual(primaryManager.items.map((user) => user.id), [String(users[375]._id)]);
        const hiddenHigher = await list({ search: users[373].displayName, primaryRole: 'ROOM_USER' });
        assert.equal(hiddenHigher.pagination.totalItems, 1);
        assert.equal(hiddenHigher.items[0].memberships.length, 1);
        const inactive = await list({ search, primaryRole: 'ROOM_USER', status: 'INACTIVE' });
        assert.deepEqual(inactive.items.map((user) => user.id), [String(users[374]._id)]);
        assert.equal((await list({ search: 'אין משתמש תואם' })).pagination.totalItems, 0);
        assert.equal((await list({ search: '', limit: 5 })).pagination.totalItems, 377);
        const personal = await list({ search: ` ${users[375].personalNumber} ` });
        assert.deepEqual(personal.items.map((user) => user.id), [String(users[375]._id)]);
        const invalid = await f.api(f.admin, '/api/users?primaryRole=INVALID');
        assert.equal(invalid.status, 400);
        assert.equal(invalid.body.error.code, 'VALIDATION_ERROR');
    } finally { await f.close(); }
});
