import test from 'node:test';
import assert from 'node:assert/strict';
import { validateUserCreation } from '../services/userCreationValidation.js';
import { isUserIdentifier, userIdentifierHeaders } from '../../../utils/userIdentifier.js';
import { normalizeSharePointProfile } from '../../auth/sharepoint/sharePointProfile.js';

test('account creation and profile identity accept opaque strings without length, alphabet or Unicode normalization limits', () => {
    for (const personalNumber of ['0'.repeat(512), 'משתמש/חדש + % 001', ' שם עם רווחים ', 'Ａ００1', 'A-1', 'A_1']) {
        const draft = { personalNumber, displayName: 'Test', role: 'ROOM_USER', scope: { scopeId: 'room' } };
        assert.deepEqual(validateUserCreation(draft, { personalNumberPattern: '^[0-9]{9}$' }), {});
        assert.equal(draft.personalNumber, personalNumber);
        assert.equal(normalizeSharePointProfile({ personalNumber }).personalNumber, personalNumber);
        const headers = userIdentifierHeaders(personalNumber);
        assert.equal(headers['X-Tamar-Personal-Number'] ?? decodeURIComponent(headers['X-Tamar-Personal-Number-Encoded']), personalNumber);
    }
});

test('empty, whitespace-only and non-string values do not become account identifiers', () => {
    for (const personalNumber of ['', '  ', undefined, null, 123, {}, ['id']]) {
        assert.equal(isUserIdentifier(personalNumber), false);
        assert.ok(validateUserCreation({ personalNumber, displayName: 'Test', role: 'ROOM_USER', scope: {} }).personalNumber);
    }
});
