import test from 'node:test';
import assert from 'node:assert/strict';
import { validateUserCreation } from '../services/userCreationValidation.js';
import { isPersonalNumberSearch, normalizePersonalNumberSearch } from '../../../utils/personalNumberSearch.js';

const identity = { personalNumberPattern: '^[A-Za-z0-9]{1,10}$' };
const draft = personalNumber => ({ personalNumber, displayName: 'שם תצוגה ארוך מעשרה תווים',
    email: 'long.display.name@example.invalid', role: 'ROOM_USER', scope: { scopeId: 'synthetic-room' } });

test('creation preserves each supported identifier and does not limit display names or emails to ten', () => {
    for (const value of ['A', '1', '1234567', '0012345', 'A1b2', 'AB12CD34', 'A1b2C3d4E5', 'a1b2']) {
        const input = draft(value);
        assert.deepEqual(validateUserCreation(input, identity), {});
        assert.equal(input.personalNumber, value);
        assert.equal(isPersonalNumberSearch(value), true);
        assert.equal(normalizePersonalNumberSearch(value, { mixed: true }), /\d/.test(value) ? value.toLowerCase() : value);
    }
});

test('creation rejects empty and non-string values without casting the draft', () => {
    for (const value of ['', '   ', 12345, null, {}, ['id']]) {
        const input = draft(value);
        assert.ok(validateUserCreation(input, identity).personalNumber, String(value));
        assert.equal(input.personalNumber, value);
    }
});

test('mixed searches preserve Hebrew names, emails, pure alphabetic names and overlong input', () => {
    for (const value of ['שלום עולם', 'שםארוךמאודמאוד', 'Sam', 'Display.Name@example.invalid', 'A1 notes']) {
        assert.equal(normalizePersonalNumberSearch(value, { mixed: true }), value);
    }
    assert.equal(normalizePersonalNumberSearch('AB12CD34', { mixed: true }), 'ab12cd34');
    assert.equal(normalizePersonalNumberSearch('A12345678901', { mixed: true }), 'a12345678901');
});
