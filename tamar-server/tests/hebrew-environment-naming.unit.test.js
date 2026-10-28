const { test } = require('node:test');
const assert = require('node:assert/strict');
const { environmentDatabaseName: name, sanitizeEnvironmentName: safe, isEnvironmentDatabaseName: valid, allocateEnvironmentDatabaseNames: allocate } = require('../src/infrastructure/database/environmentDatabaseName.js');
const id = '6ac514426aa993ff96ce042e';

test('Hebrew naming has the exact local contract and neutral fallback', () => {
    assert.equal(name(id, 'ראשית'), 'tamar_env_ראשית_6ac51442');
    for (const input of ['סביבה ראשית', 'סביבה "ראשית"', 'סביבה ״ראשית״', 'סביבה / ראשית']) assert.equal(safe(input), 'סביבה_ראשית');
    assert.equal(safe('  ראשית   מרכזית  '), 'ראשית_מרכזית');
    assert.equal(safe('א\t\nב'), 'א_ב');
    assert.equal(safe('North 123'), 'north_123');
    assert.equal(safe('"\'״׳“”‘’/\\.$*<>:|?()[]{}!@#%^&=+😀\u0000'), 'סביבה');
    assert.equal(safe('___א____ב___'), 'א_ב');
    assert.equal(safe('ＡＢＣ'), 'abc');
    assert.equal(name(id, 'é'), name(id, 'e\u0301'));
});

test('UTF-8 truncation preserves prefix, complete Unicode characters and both ID suffixes', () => {
    for (const input of ['שם עברי ארוך '.repeat(100), '𐐀'.repeat(100), 'a'.repeat(200)]) {
        for (const suffixLength of [8, 12, 16, 24]) {
            const result = name(id, input, { suffixLength });
            assert.ok(Buffer.byteLength(result, 'utf8') <= 63);
            assert.ok(result.startsWith('tamar_env_'));
            assert.ok(result.endsWith('_' + id.slice(0, suffixLength)));
            assert.equal(Buffer.from(result).toString('utf8'), result);
            assert.ok(valid(result, id));
        }
    }
});

test('same-second ObjectIds and normalization/truncation collisions receive unique immutable reservations', () => {
    const rows = [id, '6ac514426aa993ff96ce042f', '012345676aa993ff96ce042e'].map(_id => ({_id,name:'צפון'}));
    const result = allocate(rows);
    assert.equal(new Set(result.values()).size, 3);
    assert.equal(result.get(rows[1]._id), 'tamar_env_צפון_' + rows[1]._id.slice(0, 12));
    assert.deepEqual(allocate([...rows].reverse()), result);
    assert.throws(() => allocate([rows[0], rows[0]]), /Duplicate/);
});

test('route validation does not depend on mutable display names and rejects foreign or legacy routes', () => {
    const persisted = name(id, 'ראשית');
    assert.ok(valid(persisted, id));
    assert.notEqual(name(id, 'מרכזית'), persisted);
    for (const route of ['tamar_env_' + id, 'tamar_users', 'admin', name('abcdef126aa993ff96ce042e', 'ראשית'), 'tamar_env_a.b_6ac51442', 'tamar_env_'+'א'.repeat(40)+'_6ac51442']) assert.equal(valid(route,id),false);
    assert.throws(() => name('invalid', 'ראשית'), {code:'INVALID_ENVIRONMENT_ID'});
});
