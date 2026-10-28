import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizePersonalNumberSearch as normalize } from '../../../utils/personalNumberSearch.js';

// Independent physical-key rows from Microsoft KBDHEB (0000040D).
const rows = [['קראטוןםפ', 'ertyuiop'], ['שדגכעיחלךף', 'asdfghjkl;'], ['זסבהנמצתץ', 'zxcvbnm,.']];
for (const [hebrew, english] of rows) for (let i = 0; i < hebrew.length; i++) {
    const expected = /[a-z]/.test(english[i]) ? english[i] : hebrew[i];
    test(`physical key U+${hebrew.charCodeAt(i).toString(16).toUpperCase()}`, () => {
        const result = normalize(`${hebrew[i]}001234`);
        assert.equal(result, `${expected}001234`); assert.equal(normalize(result), result);
    });
}
test('ASCII case, numeric identifiers, leading zeros, empty and invalid text remain lossless', () => {
    for (const [raw, expected] of [['ד001234', 's001234'], ['S001234', 's001234'], ['001234', '001234'], ['', ''],
        ['ABC009', 'abc009'], [' S00!1', ' s00!1'], ['1ד23', '1ד23'], ['ת001', 'ת001'], ['ף001', 'ף001'], ['ץ001', 'ץ001'],
        ['😀001', '😀001'], ['ד-00/12', 's-00/12'], ['אֶ001', 'tֶ001'], ['\nS0', '\ns0']]) {
        assert.equal(normalize(raw), expected); assert.equal(normalize(expected), expected); assert.equal(expected.length, raw.length);
    }
    assert.throws(() => normalize(123), TypeError);
});

test('mixed searches defer ambiguous prefixes and never transform names, email, or general text', () => {
    for (const value of ['ד', 'S', 'דניאל', 'שלום עולם', 'Sam', 'Test@Example.invalid', 'S!123', 'A9 notes']) assert.equal(normalize(value, { mixed: true }), value);
    for (const value of ['ד001234', 'S001234', 's001234']) assert.equal(normalize(value, { mixed: true }), 's001234');
    assert.equal(normalize('001234', { mixed: true }), '001234');
});
