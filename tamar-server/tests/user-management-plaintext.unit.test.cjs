const test = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const UserManagementService = require('../src/modules/users/services/UserManagementService.js');
const UserLifecycleLock = require('../src/modules/users/models/UserLifecycleLock.js');
const PersonalNumberService = require('../src/shared/auth/PersonalNumberService.js');

const personalNumbers = () => new PersonalNumberService({
    signingKey: 'synthetic-management-unit-key', pattern: /^(?:\d{7}|\d{9})$/u
});
const input = () => ({ personalNumber: '001234567', displayName: 'Synthetic managed user',
    role: 'ROOM_USER', scope: { scopeType: 'ROOM', scopeId: 'synthetic-room' } });

function fixture(t, overrides = {}) {
    const calls = [];
    const session = {
        withTransaction: async (work) => { calls.push('transaction'); await work(); },
        endSession: async () => calls.push('end')
    };
    t.mock.method(mongoose, 'startSession', async () => session);
    t.mock.method(UserLifecycleLock, 'updateOne', () => ({ exec: async () => calls.push('bootstrap') }));
    t.mock.method(UserLifecycleLock, 'findOneAndUpdate', (_query, _updates, options) => ({ exec: async () => {
        assert.equal(options.session, session); calls.push('lock');
    } }));
    let created;
    const service = new UserManagementService({
        personalNumberService: personalNumbers(),
        hierarchyIntegrityService: { resolveScope: async (_scope, options) => {
            assert.equal(options.session, session); calls.push('validate-scope');
        } },
        userRepository: {
            findByPersonalNumber: async (value, options) => {
                assert.equal(value, input().personalNumber); assert.equal(typeof value, 'string');
                assert.equal(options.session, session); calls.push('lookup');
                return overrides.existing || null;
            },
            create: async (value, options) => {
                assert.equal(options.session, session);
                calls.push('create'); created = { ...value, _id: 'canonical-id' };
                if (overrides.createError) throw overrides.createError;
                return created;
            }
        },
        membershipService: { assignRole: async (value, options) => {
            assert.equal(value.targetUserId, 'canonical-id'); assert.equal(options.session, session);
            calls.push('membership'); if (overrides.membershipError) throw overrides.membershipError;
        } },
        realtimePublisher: { userPermissionsUpdated: () => calls.push('publish') }
    });
    service.actorAccess = async (_actor, options = {}) => {
        if (options.session) assert.equal(options.session, session);
        calls.push('authorize');
    };
    service.get = async (_actor, id, options) => {
        assert.equal(id, 'canonical-id'); assert.equal(options.session, session);
        calls.push('read'); return { id, personalNumber: created.personalNumber, memberships: [] };
    };
    return { service, calls, getCreated: () => created };
}

test('management creation stores one canonical String and assigns membership in the same transaction', async (t) => {
    const { service, calls, getCreated } = fixture(t);
    const draft = input();
    const result = await service.create('actor-id', draft);
    assert.equal(result.id, 'canonical-id');
    assert.equal(result.personalNumber, draft.personalNumber);
    assert.deepEqual(getCreated(), {
        _id: 'canonical-id', personalNumber: draft.personalNumber,
        displayName: draft.displayName, email: undefined, isActive: true
    });
    assert.equal(draft.personalNumber, '001234567');
    assert.deepEqual(calls, ['authorize', 'bootstrap', 'transaction', 'lock', 'authorize', 'validate-scope', 'lookup', 'create', 'membership', 'read', 'end', 'publish']);
});

test('existing canonical number returns duplicate conflict before creating a membership', async (t) => {
    const { service, calls } = fixture(t, { existing: { _id: 'existing-canonical-id' } });
    await assert.rejects(service.create('actor-id', input()), (error) => error.code === 'USER_ALREADY_EXISTS' && error.statusCode === 409);
    assert.equal(calls.includes('create'), false);
    assert.equal(calls.includes('membership'), false);
    assert.equal(calls.includes('publish'), false);
});

test('database uniqueness conflict is mapped without exposing the submitted identifier', async (t) => {
    const { service } = fixture(t, { createError: Object.assign(new Error('private database detail'), { code: 11000 }) });
    await assert.rejects(service.create('actor-id', input()), (error) => {
        assert.equal(error.code, 'USER_ALREADY_EXISTS');
        assert.equal(error.statusCode, 409);
        assert.equal(error.message.includes(input().personalNumber), false);
        assert.equal(error.message.includes('private database detail'), false);
        return true;
    });
});

test('membership denial remains a permission error and publishes no successful creation', async (t) => {
    const denial = Object.assign(new Error('Synthetic membership denial'), { code: 'ROLE_ASSIGNMENT_FORBIDDEN', statusCode: 403 });
    const { service, calls } = fixture(t, { membershipError: denial });
    await assert.rejects(service.create('actor-id', input()), (error) => error === denial);
    assert.equal(calls.includes('read'), false);
    assert.equal(calls.includes('publish'), false);
    assert.equal(calls.at(-1), 'end');
});

test('management invalid target values stay field-specific and never become authentication failures', async () => {
    const service = new UserManagementService({ personalNumberService: personalNumbers() });
    service.actorAccess = async () => ({});
    const invalid = ['', 1234567, null, '001234', 'S001234', 'ד001234', ' 0012345', '0012345\n', '００１２３４５'];
    for (const value of invalid) {
        const draft = { ...input(), personalNumber: value };
        await assert.rejects(service.create('actor-id', draft), (error) => {
            assert.equal(error.code, 'USER_PERSONAL_NUMBER_INVALID');
            assert.equal(error.statusCode, 422);
            assert.ok(error.fieldErrors.personalNumber);
            return true;
        });
        assert.equal(draft.personalNumber, value);
    }
});

test('unexpected identity-validator failures propagate instead of becoming a field error', async () => {
    const problem = new Error('Synthetic validator failure');
    const service = new UserManagementService({ personalNumberService: {
        pattern: /^(?:\d{7}|\d{9})$/u, normalize() { throw problem; }
    } });
    service.actorAccess = async () => ({});
    await assert.rejects(service.create('actor-id', input()), (error) => error === problem);
});
