import test from 'node:test';
import assert from 'node:assert/strict';
import { validateUserCreation } from '../src/features/users/services/userCreationValidation.js';
import { toUserManagementApiError } from '../src/features/users/api/userManagementErrors.js';
import { createUsersApi } from '../src/features/users/api/usersApi.js';
import { createAuthenticatedHttpClient } from '../src/features/tickets/boards/api/authenticatedHttpClient.js';

const identity = {
    personalNumberPattern: '^(?:[0-9]{7}|[0-9]{9})$', personalNumberFlags: 'u',
    personalNumberHint: 'יש להזין מספר אישי בן 7 או 9 ספרות.'
};
const draft = { personalNumber: '0012345', displayName: 'משתמש בדיקה', email: '', role: 'ROOM_USER', scope: { scopeId: 'room-a' } };
const adapt = (status, code, fieldErrors) => toUserManagementApiError({
    response: { status, headers: new Headers({ 'x-request-id': 'synthetic-request' }) },
    body: { error: { code, fieldErrors } }
});

test('creation validates the runtime contract and preserves supported identifiers including leading zeros', () => {
    for (const value of ['0012345', '001234567']) {
        const input = { ...draft, personalNumber: value };
        assert.deepEqual(validateUserCreation(input, identity), {});
        assert.equal(input.personalNumber, value);
    }
    assert.equal(validateUserCreation({ ...draft, personalNumber: '0012345678' }, identity).personalNumber, identity.personalNumberHint);
    const differentRuntime = { ...identity, personalNumberPattern: '^[0-9]{8}$' };
    assert.deepEqual(validateUserCreation({ ...draft, personalNumber: '00123456' }, differentRuntime), {});
    assert.ok(validateUserCreation(draft, differentRuntime).personalNumber);
});

test('empty, malformed, numeric and unsupported input is rejected without altering the draft', () => {
    for (const value of ['', '  ', '00123', '0012345678', '001234a', '００１２３４５', 1234567, '0012345\n', ' 0012345']) {
        const input = { ...draft, personalNumber: value };
        assert.ok(validateUserCreation(input, identity).personalNumber, `expected rejection for ${JSON.stringify(value)}`);
        assert.equal(input.personalNumber, value);
    }
    assert.ok(validateUserCreation(draft, {}).personalNumber);
    assert.ok(validateUserCreation(draft, { personalNumberPattern: '[' }).personalNumber);
});

test('optional email, full name and canonical role/scope receive separate field errors', () => {
    assert.deepEqual(validateUserCreation(draft, identity), {});
    assert.deepEqual(validateUserCreation({ ...draft, email: 'synthetic@example.invalid' }, identity), {});
    const errors = validateUserCreation({ ...draft, displayName: '', email: 'bad@', scope: null }, identity);
    assert.ok(errors.displayName);
    assert.ok(errors.email);
    assert.ok(errors.scope);
    assert.equal(errors.personalNumber, undefined);
});

test('invalid target identifier is a creation field error, not a session-expiration error', () => {
    for (const status of [400, 422]) {
        const error = adapt(status, 'USER_PERSONAL_NUMBER_INVALID', { personalNumber: 'Invalid format' });
        assert.equal(error.authentication, false);
        assert.equal(error.authorization, false);
        assert.ok(error.fieldErrors.personalNumber);
        assert.doesNotMatch(error.message, /לוח|ההתחברות|תוקף/);
        assert.equal(error.requestId, 'synthetic-request');
    }
});

test('only recognized authentication failures show session guidance; unknown 401 stays unclassified', () => {
    const invalid = adapt(401, 'INVALID_ACCESS_TOKEN');
    assert.equal(invalid.authentication, true);
    assert.match(invalid.message, /להתחבר מחדש/);
    const unknown = adapt(401, 'SOME_OTHER_REJECTION');
    assert.equal(unknown.authentication, false);
    assert.doesNotMatch(unknown.message, /פג|להתחבר מחדש/);
    assert.equal(adapt(401, 'ACCOUNT_SESSION_REVOKED').authentication, true);
});

test('protected, self, scope and last-administrator denials remain different, accurate 403 errors', () => {
    for (const [code, expected] of [
        ['USER_DELETE_PROTECTED', /מוגן/], ['USER_DELETE_SELF_FORBIDDEN', /שאיתו התחברת/],
        ['USER_DELETE_SCOPE_FORBIDDEN', /לכל התחומים/], ['USER_DELETE_LAST_ADMIN', /האחרון/],
        ['USER_PROFILE_UPDATE_FORBIDDEN', /ניהול שיוכים בלבד/], ['PROTECTED_ROLE_REVOCATION_REQUIRED', /מוגנת/]
    ]) {
        const error = adapt(403, code);
        assert.match(error.message, expected);
        assert.equal(error.authorization, true);
        assert.equal(error.authentication, false);
        assert.doesNotMatch(error.message, /לוח|התחברות.*פג/);
    }
});

test('duplicate, stale and service failures expose recovery without unrelated board messages', () => {
    assert.ok(adapt(409, 'USER_ALREADY_EXISTS').fieldErrors.personalNumber);
    assert.match(adapt(409, 'USER_DELETE_STALE_CONFIRMATION').message, /לאשר מחדש/);
    assert.equal(adapt(409, 'USER_VERSION_CONFLICT').conflict, true);
    assert.equal(adapt(500, 'INTERNAL_ERROR').retryable, true);
    assert.doesNotMatch(adapt(500, 'INTERNAL_ERROR').message, /לוח/);
    assert.doesNotMatch(toUserManagementApiError({ cause: new TypeError('network') }).message, /לוח/);
});

test('user requests preserve payload identity and use user error adapter for every operation', async () => {
    const calls = [];
    const api = createUsersApi(async (...args) => { calls.push(args); return { data: {} }; });
    await api.list({ search: '0012345', status: 'ALL' });
    await api.options();
    await api.get('canonical-id');
    await api.create(draft);
    await api.update('canonical-id', { displayName: 'שם' }, 3);
    await api.deletionPreview('canonical-id');
    await api.delete('canonical-id', 'opaque-confirmation-token');
    await api.addMembership('canonical-id', { role: 'ROOM_USER' });
    await api.removeMembership('canonical-id', 'membership-id');
    assert.equal(calls.length, 9);
    for (const [, options] of calls) assert.equal(options.errorAdapter, toUserManagementApiError);
    assert.equal(calls[3][1].body.personalNumber, '0012345');
    assert.equal(calls[4][1].headers['If-Match'], '"3"');
    assert.equal(calls[5][0], '/api/users/canonical-id/deletion-preview');
    assert.deepEqual(calls[6][1].body, { confirmationToken: 'opaque-confirmation-token' });
    assert.equal(calls[6][1].method, 'DELETE');
});

test('real shared transport invokes the user boundary before notification and preserves HTTP status/code', async () => {
    const notifications = [];
    const originalWindow = globalThis.window;
    globalThis.window = { dispatchEvent: (event) => notifications.push(event.detail) };
    try {
        const client = createAuthenticatedHttpClient({
            tokenProvider: async () => 'test-fixture-token',
            fetchImpl: async () => new Response(JSON.stringify({ success: false, error: { code: 'USER_DELETE_PROTECTED' } }), { status: 403 })
        });
        await assert.rejects(createUsersApi(client).deletionPreview('canonical-id'), (error) => {
            assert.equal(error.code, 'USER_DELETE_PROTECTED');
            assert.equal(error.status, 403);
            assert.match(error.message, /מוגן/);
            return true;
        });
        assert.equal(notifications.length, 1);
        assert.doesNotMatch(notifications[0].message, /לוח/);
        assert.match(notifications[0].message, /מוגן/);
    } finally {
        globalThis.window = originalWindow;
    }
});
