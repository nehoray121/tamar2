import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { pruneDependentValues } from '../domain/fieldDependencies.js';
import { typedFieldError, orderCheckboxValues } from '../domain/typedFieldValues.js';
import { createLatestSettingsSaveQueue } from '../../settings/services/settingsSaveQueue.js';
import { normalizeSettings } from '../../settings/services/settingsRepository.js';
import { createDefaultSettings, createDefaultSections, legacyInquiryFields } from '../../settings/constants/settingsDefaults.js';
const require = createRequire(import.meta.url);
const PersonalNumberService = require('../../../../../tamar-server/src/shared/auth/PersonalNumberService.js');

test('empty dependent mappings prune descendants even when definitions are out of order', () => {
    const fields = [
        { id: 'grand', parentId: 'child', type: 'select', dependencyMap: { X: ['Z'] } },
        { id: 'child', parentId: 'parent', type: 'select', dependencyMap: { A: ['X'], B: [] } }
    ];
    const values = { parent: 'B', child: 'X', grand: 'Z', unrelated: 'keep' };
    assert.deepEqual(pruneDependentValues(fields, values, 'parent'), { parent: 'B', child: '', grand: '', unrelated: 'keep' });
    assert.equal(values.child, 'X');
});
test('dependent multiselect retains valid identities and order without changing parent key semantics', () => {
    const fields = [{ id: 'child', parentId: 'parent', type: 'multiselect', dependencyMap: { 'A,B': ['Y', 'X'], A: ['X'] } }];
    assert.deepEqual(pruneDependentValues(fields, { parent: ['A', 'B'], child: ['X', 'Y', 'Z'] }, 'parent').child, ['X', 'Y']);
    assert.deepEqual(pruneDependentValues(fields, { parent: ['A'], child: ['Y', 'X'] }, 'parent').child, ['X']);
    assert.deepEqual(pruneDependentValues(fields, { parent: [], child: ['X'] }, 'parent').child, []);
});
test('unrelated historical answers and false/zero are not pruned', () => {
    const values = { name: '', unrelated: 'retired option', count: 0, enabled: false };
    assert.deepEqual(pruneDependentValues([{ id: 'unrelated', type: 'select', options: [] }], values, 'name'), values);
});
test('optional text clearing survives serialization while absent values still initialize defaults', () => {
    const value = { ...createDefaultSettings(), fields: structuredClone(legacyInquiryFields), sections: createDefaultSections(legacyInquiryFields) };
    value.fields.find(field => field.id === 'neighborhood').placeholder = '';
    value.sections[0].title = '';
    value.general.incidentDescriptionTemplates[0].title = '';
    value.general.userAssignmentEnabled = false;
    const saved = normalizeSettings(JSON.parse(JSON.stringify(value)));
    assert.equal(saved.fields.find(field => field.id === 'neighborhood').placeholder, '');
    assert.equal(saved.sections.find(section => section.id === value.sections[0].id).title, '');
    assert.equal(saved.general.incidentDescriptionTemplates[0].title, '');
    assert.equal(saved.general.userAssignmentEnabled, false);
    delete value.sections[0].title;
    assert.notEqual(normalizeSettings(value).sections.find(section => section.id === value.sections[0].id).title, '');
});
test('time and checkbox contracts preserve historical values and reject invalid values', () => {
    const time = { type: 'time', name: 'שעה', required: true };
    for (const valid of ['00:00', '23:59']) assert.equal(typedFieldError(time, valid), '');
    for (const invalid of ['', '24:00', '1:00', '12:00:30']) assert.notEqual(typedFieldError(time, invalid), '');
    const boxes = { type: 'checkboxes', name: 'קבוצה', required: true, options: ['A', 'B'] };
    assert.notEqual(typedFieldError(boxes, []), '');
    assert.equal(typedFieldError(boxes, ['old'], ['old']), '');
    assert.notEqual(typedFieldError(boxes, ['invented']), '');
    assert.deepEqual(orderCheckboxValues(['A', 'B'], ['B', 'A', 'old', 'A']), ['A', 'B', 'old']);
});
test('retained autosave drafts keep the original precondition across conflicts', async () => {
    const versions = []; let fail = true;
    const queue = createLatestSettingsSaveQueue({ initialVersion: 7, preserveDraftOnError: true,
        save: async (_, version) => { versions.push(version); if (fail) throw Error('conflict'); return { settings: {}, version: 8 }; },
        reload: async () => ({ settings: { title: 'remote' }, version: 8 }) });
    queue.enqueue({ title: 'local' }, 1); await queue.whenIdle();
    queue.enqueue({ title: 'local edited' }, 2); await queue.whenIdle();
    assert.deepEqual(versions, [7, 7]);
    fail = false; queue.enqueue({}, 3); await queue.whenIdle();
    queue.enqueue({}, 4); await queue.whenIdle();
    assert.deepEqual(versions, [7, 7, 7, 8]);
});
test('canonical identity remains case-sensitive, preserves leading zeros, and uses its configured format', () => {
    const identity = new PersonalNumberService({ signingKey: 'synthetic-unit-test-only', pattern: /^[\p{L}\p{N}._/-]{1,128}$/u });
    assert.notEqual(identity.normalize('S001234'), identity.normalize('s001234'));
    assert.equal(identity.normalize('001234'), '001234');
    assert.notEqual(identity.normalize('001234'), identity.normalize('1234'));
    assert.equal(identity.normalize('Q001234'), 'Q001234');
    assert.throws(() => identity.normalize('a'.repeat(129)));
    assert.throws(() => identity.normalize('12\u000034'));
    const numeric = new PersonalNumberService({ signingKey: 'synthetic-unit-test-only', pattern: /^(?:\d{7}|\d{9})$/u });
    assert.throws(() => numeric.normalize('s001234'));
    assert.equal(numeric.normalize('0012345'), '0012345');
});
