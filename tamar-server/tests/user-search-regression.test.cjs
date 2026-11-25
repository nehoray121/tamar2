const test = require('node:test');
const assert = require('node:assert/strict');
const UserManagementService = require('../src/modules/users/services/UserManagementService.js');
const PersonalNumberService = require('../src/shared/auth/PersonalNumberService.js');
const User = require('../src/modules/users/models/User.js');
const Membership = require('../src/modules/memberships/models/OrganizationMembership.js');
const UserDeletionService = require('../src/modules/users/services/UserDeletionService.js');
const { normalizePersonalNumberSearch } = require('../src/modules/users/services/personalNumberSearch.js');

const chain = (value) => {
    const query = { exec: async () => value };
    for (const method of ['select', 'sort', 'skip', 'limit', 'lean']) query[method] = () => query;
    return query;
};

const cases = [
    ['numeric', '990000001', '990000001'],
    ['leading zeros', '001234567', '001234567'],
    ['short exact value', '0001', '0001'],
    ['Hebrew name', 'שם משתמש', 'שם משתמש'],
    ['literal metacharacters', '.*', '.*'],
    ['Unicode numeric input', ' ９９００００００１ ', '990000001'],
    ['uppercase prefix', 'S001234', 's001234'],
    ['single letter', 'A', 'A'],
    ['single digit', '1', '1'],
    ['mixed case anywhere', 'A1b2', 'a1b2'],
    ['mixed letter groups', 'AB12CD34', 'ab12cd34'],
    ['ten characters', 'A1b2C3d4E5', 'a1b2c3d4e5'],
    ['long general name', 'A long general display name', 'A long general display name'],
    ['email', 'Person.Name@Example.invalid', 'Person.Name@Example.invalid'],
    ['Hebrew leading key', 'ד001234', 's001234']
];
for (const [label, search, canonicalSearch] of cases) {
    test(`managed search preserves scope and exact canonical matching: ${label}`, async (t) => {
        const protection = new PersonalNumberService({ signingKey: 'synthetic-unit-key', pattern: /^[0-9]{9}$/ });
        const service = new UserManagementService({ personalNumberService: protection });
        const visible = ['visible-user-only'];
        const visibility = { roomId: 'authorized-room', isActive: true };
        service.actorAccess = async () => ({ isActive: true });
        service.membershipVisibility = () => visibility;
        service.visibleMembershipQuery = () => visibility;
        service.contextForMemberships = async () => ({});
        let findQuery, countQuery;
        t.mock.method(Membership, 'distinct', (field, query) => {
            assert.equal(field, 'userId'); assert.deepEqual(query, visibility); return chain(visible);
        });
        t.mock.method(Membership, 'find', () => chain([]));
        t.mock.method(User, 'find', (query) => { findQuery = query; return chain([]); });
        t.mock.method(User, 'countDocuments', (query) => { countQuery = query; return chain(0); });
        await service.list('actor', { search, status: 'ACTIVE', page: 2, limit: 10 });
        assert.deepEqual(findQuery._id, { $in: visible });
        assert.equal(findQuery.isActive, true);
        assert.deepEqual(countQuery, findQuery);
        assert.ok(findQuery.$or.some(clause => clause.personalNumber === search));
        const canonicalClause = findQuery.$or.find((clause) => clause.personalNumber instanceof RegExp);
        assert.ok(canonicalClause.personalNumber instanceof RegExp);
        assert.equal(canonicalClause.personalNumber.test(canonicalSearch), true);
        assert.equal(canonicalClause.personalNumber.test(canonicalSearch.toUpperCase()), true);
        assert.equal(canonicalClause.personalNumber.test(canonicalSearch + 'extra'), false);
        if (canonicalSearch === '.*') assert.equal(canonicalClause.personalNumber.test('unrelated'), false);
        assert.equal(findQuery.$or.length, 4);
        assert.equal(findQuery.$or[0].displayName.test(search), true);
        if (search === '.*') assert.equal(findQuery.$or[0].displayName.test('unrelated'), false);
    });
}

test('search does not invoke identity validation or legacy protection', async (t) => {
    const service = new UserManagementService({ personalNumberService: {
        normalize() { throw new Error('search must not validate identity format'); },
        protect() { throw new Error('search must not use legacy protection'); }
    } });
    service.actorAccess = async () => ({ isActive: true });
    service.membershipVisibility = () => ({});
    service.visibleMembershipQuery = () => ({});
    service.contextForMemberships = async () => ({});
    t.mock.method(Membership, 'distinct', () => chain([]));
    t.mock.method(Membership, 'find', () => chain([]));
    t.mock.method(User, 'find', () => chain([]));
    t.mock.method(User, 'countDocuments', () => chain(0));
    await service.list('actor', { search: 'S001234' });
});

test('server search corrections match the frontend mixed search without altering names', async () => {
    const frontend = await import('../../tamar-front/src/utils/personalNumberSearch.js');
    for (const value of ['A', '1', 'A1b2', 'AB12CD34', 'A1b2C3d4E5', 'ד001234', 'S001234', 's001234', '001234', 'ד', 'שלום', 'Sam', 'Test@Example.invalid', 'S!123']) {
        assert.equal(normalizePersonalNumberSearch(value), frontend.normalizePersonalNumberSearch(value, { mixed: true }));
    }
    assert.equal(normalizePersonalNumberSearch('Q001234'), 'q001234');
});

test('authorized management DTO explicitly includes canonical number with computed mask', () => {
    const service = new UserManagementService({ personalNumberService: new PersonalNumberService({
        signingKey: 'synthetic-unit-key', pattern: /^(?:\d{7}|\d{9})$/u
    }) });
    const user = { _id: 'canonical-user-id', displayName: 'Synthetic User', personalNumber: '001234567', isActive: true };
    const dto = service.userDto(user, [], {});
    assert.equal(dto.id, user._id);
    assert.equal(dto.personalNumber, user.personalNumber);
    assert.equal(dto.personalNumberMasked, '***4567');
    assert.equal(service.userDto({ ...user, personalNumber: undefined }, [], {}).personalNumber, null);
});

test('deletion joins requests by canonical user ID or complete external binding', () => {
    const service = new UserDeletionService({});
    assert.deepEqual(service.requestQuery({ _id: 'canonical-user-id' }), { $or: [{ requesterUserId: 'canonical-user-id' }] });
    assert.deepEqual(service.requestQuery({ _id: 'canonical-user-id', externalIdentity: { provider: 'synthetic', subject: 'bound-subject' } }), {
        $or: [{ requesterUserId: 'canonical-user-id' }, {
            'requesterIdentitySnapshot.provider': 'synthetic', 'requesterIdentitySnapshot.subject': 'bound-subject'
        }]
    });
    assert.deepEqual(service.requestQuery({ _id: 'canonical-user-id', externalIdentity: { provider: 'synthetic' } }), {
        $or: [{ requesterUserId: 'canonical-user-id' }]
    });
});
