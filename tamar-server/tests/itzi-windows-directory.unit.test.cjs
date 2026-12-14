'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { validateDirectory } = require('../src/modules/itzi/windowsDirectory.js');
const { buildDirectory } = require('../scripts/itzi-windows-directory.js');

const account = { sid: 'S-1-5-21-111-222-333-1001', personalNumber: '000123', enabled: true, technicianCode: 'QA01', catalog: true };
const user = { userId: '000000000000000000000001', personalNumber: '000123', isActive: true };
const directory = (accounts, users = [user]) => buildDirectory({ version: 1, accounts }, { version: 1, users });

test('approved AD rows join active Tamar records by exact canonical number without inventing grants or records', () => {
    const result = directory([account, { sid: 'S-1-5-21-111-222-333-1002', personalNumber: '000124', enabled: false }]);
    assert.deepEqual(validateDirectory(result), [{ sid: account.sid, userId: user.userId, personalNumber: '000123', technicianCode: 'QA01', catalog: true }]);
    assert.throws(() => directory([account], [{ ...user, personalNumber: '123' }]), /no matching active/);
    assert.throws(() => directory([account], [{ ...user, isActive: false }]), /no matching active/);
    assert.throws(() => directory([account], []), /no matching active/);
    assert.throws(() => directory([{ ...account, sid: 'S-1-5-21-111-222-333-01001' }]), /conflicting AD/);
    assert.throws(() => directory([{ ...account, sid: 'S-1-5-21-111-222-333-4294967296' }]), /conflicting AD/);
});

test('directory creation and validation reject duplicate SIDs, IDs, numbers and case-insensitive codes', () => {
    assert.throws(() => directory([account, { ...account, personalNumber: '999' }]), /conflicting AD/);
    assert.throws(() => directory([account, { ...account, sid: 'S-1-5-21-111-222-333-1002' }]), /conflicting AD/);
    assert.throws(() => directory([account], [user, { ...user, personalNumber: '999' }]), /conflicting Tamar/);
    const row = directory([account]).accounts[0];
    const other = { sid: 'S-1-5-21-111-222-333-1002', userId: '000000000000000000000002', personalNumber: '000124' };
    for (const [change, message] of [[{ sid: row.sid }, /duplicate SID/], [{ userId: row.userId }, /duplicate Tamar/],
        [{ personalNumber: row.personalNumber }, /duplicate personal/], [{ technicianCode: 'qa01' }, /duplicate technician/]]) {
        assert.throws(() => validateDirectory({ version: 1, accounts: [row, { ...other, ...change }] }), message);
    }
});

test('directory preserves alphanumeric technician identifiers and matches their exact spelling', () => {
    for (const personalNumber of ['00123456', 'A0012345', 'AB123456', '123ABC45']) {
        const result = directory([{ ...account, personalNumber }], [{ ...user, personalNumber }]);
        assert.equal(validateDirectory(result)[0].personalNumber, personalNumber);
    }
    assert.throws(() => directory([{ ...account, personalNumber: 'A0012345' }], [{ ...user, personalNumber: 'a0012345' }]), /no matching active/);
});
