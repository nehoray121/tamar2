import test from 'node:test';
import assert from 'node:assert/strict';
import { createDefaultSettings, createDefaultSections, legacyInquiryFields } from '../constants/settingsDefaults.js';
import { cloneDraft, editOption, eligibleParents, mergeFieldDraft, saveFieldDraft, validateFieldDraft } from '../services/fieldEditorDraft.js';
import { availableFieldOptions, prunePreviewValues } from '../../inquiries/domain/fieldDependencies.js';
import { registerSettingsNavigationGuard, runSettingsGuardedTransition } from '../services/settingsNavigationGuard.js';
import { normalizeSettings } from '../services/settingsRepository.js';

const fixture = () => normalizeSettings({ ...createDefaultSettings(), fields: structuredClone(legacyInquiryFields), sections: createDefaultSections(legacyInquiryFields) });
const change = (settings, id, patch) => ({ ...settings, fields: settings.fields.map((field) => field.id === id ? { ...field, ...patch } : field) });
test('draft option renames preserve incoming/outgoing references, empty mappings and string schema', () => {
    const base = fixture();
    base.fields.find((field) => field.id === 'neighborhood').dependencyMap['תל אביב'] = [];
    const fields = editOption(base.fields, 'city', { kind: 'rename', value: 'תל אביב', next: 'מרכז' });
    const child = fields.find((field) => field.id === 'neighborhood');
    assert.deepEqual(child.dependencyMap['מרכז'], []);
    assert.equal(Object.hasOwn(child.dependencyMap, 'תל אביב'), false);
    assert.ok(fields.find((field) => field.id === 'city').options.every((option) => typeof option === 'string'));
    assert.ok(base.fields.find((field) => field.id === 'city').options.includes('תל אביב'));
    const renamed = editOption(fields, 'neighborhood', { kind: 'rename', value: 'הדר', next: 'הדר חדש' });
    assert.deepEqual(renamed.find((field) => field.id === 'neighborhood').dependencyMap['חיפה'], ['הדר חדש']);
});
test('option deletion and moves preserve other mappings and metadata without deduplication loss', () => {
    const base = fixture();
    const deleted = editOption(base.fields, 'neighborhood', { kind: 'delete', value: 'יפו' });
    assert.deepEqual(deleted.find((field) => field.id === 'neighborhood').dependencyMap['תל אביב'], ['פלורנטין', 'רמת אביב', 'נווה צדק']);
    const reordered = editOption(deleted, 'neighborhood', { kind: 'move', value: 'הדר', target: 0 });
    assert.equal(reordered.find((field) => field.id === 'neighborhood').options[0], 'הדר');
    assert.deepEqual(reordered.find((field) => field.id === 'neighborhood').dependencyMap, deleted.find((field) => field.id === 'neighborhood').dependencyMap);
    assert.throws(() => editOption(base.fields, 'city', { kind: 'rename', value: 'תל אביב', next: 'חיפה' }));
    assert.throws(() => editOption(base.fields, 'city', { kind: 'add', next: ' ' }));
});
test('fresh property merge retains unrelated field properties, fields, settings, order and metadata', () => {
    const base = fixture(); const draft = change(cloneDraft(base), 'city', { name: 'עיר חדשה' });
    const latest = change(cloneDraft(base), 'city', { helpText: 'new server metadata', visible: false });
    latest.general.keep = { fresh: true }; latest.fields.reverse();
    latest.fields.push({ id: 'server-new-field', name: 'new', type: 'text' });
    const result = mergeFieldDraft(base, draft, latest, 'city');
    assert.equal(result.fields.find((field) => field.id === 'city').name, 'עיר חדשה');
    assert.equal(result.fields.find((field) => field.id === 'city').helpText, 'new server metadata');
    assert.equal(result.fields.find((field) => field.id === 'city').visible, false);
    assert.deepEqual(result.general, latest.general);
    assert.deepEqual(result.fields.map((field) => field.id), latest.fields.map((field) => field.id));
});
test('same-property edits, removed fields and parent option changes fail without overwriting server truth', () => {
    const base = fixture(); const draft = change(cloneDraft(base), 'city', { name: 'draft' });
    assert.throws(() => mergeFieldDraft(base, draft, change(base, 'city', { name: 'server' }), 'city'), { code: 'FIELD_DRAFT_CONFLICT' });
    assert.throws(() => mergeFieldDraft(base, draft, { ...base, fields: base.fields.filter((field) => field.id !== 'city') }, 'city'), { code: 'FIELD_DRAFT_CONFLICT' });
    const mapping = change(cloneDraft(base), 'neighborhood', { dependencyMap: { 'תל אביב': [] } });
    assert.throws(() => mergeFieldDraft(base, mapping, change(base, 'city', { options: ['חדשה'] }), 'neighborhood'), { code: 'FIELD_DRAFT_CONFLICT' });
});
test('save reloads latest version, waits for acknowledgement, retains inputs on failure and supports retry', async () => {
    const base = fixture(); const draft = change(cloneDraft(base), 'city', { name: 'draft' });
    const before = cloneDraft(draft); const calls = []; let fail = true;
    const repo = { load: async (room) => { calls.push(['load', room]); return { settings: base, version: 42 }; },
        save: async (room, value, version) => { calls.push(['save', room, version]); if (fail) throw new Error('failure'); return { settings: value, version: 43 }; } };
    await assert.rejects(saveFieldDraft(repo, 'room', base, draft, 'city'), /failure/);
    assert.deepEqual(draft, before); fail = false;
    const result = await saveFieldDraft(repo, 'room', base, draft, 'city');
    assert.equal(result.version, 43); assert.deepEqual(calls, [['load', 'room'], ['save', 'room', 42], ['load', 'room'], ['save', 'room', 42]]);
});
test('parent rename rejects a newly added child that still references the old option', () => {
    const base = fixture();
    const draft = { ...cloneDraft(base), fields: editOption(base.fields, 'city', { kind: 'rename', value: 'תל אביב', next: 'מרכז' }) };
    const latest = cloneDraft(base);
    latest.fields.push({ id: 'concurrent-child', name: 'חדש', type: 'select', options: ['א'], parentId: 'city', dependencyMap: { 'תל אביב': ['א'] } });
    assert.throws(() => mergeFieldDraft(base, draft, latest, 'city'), { code: 'FIELD_DRAFT_CONFLICT' });
    assert.deepEqual(latest.fields.at(-1).dependencyMap, { 'תל אביב': ['א'] });
});
test('new field remains available without changing saved display selections', () => {
    const base = fixture(); const draft = cloneDraft(base);
    draft.fields.push({ id: 'new', type: 'text', name: 'חדש', width: 'חצי רוחב', active: true, visible: true });
    const result = mergeFieldDraft(base, draft, base, 'new');
    assert.deepEqual(result.sections, base.sections);
    assert.deepEqual(result.tableFields, base.tableFields);
    assert.equal(result.fields.at(-1).id, 'new');
    assert.equal(base.fields.some((field) => field.id === 'new'), false);
});

test('creation preserves explicitly empty details and table layouts', () => {
    const base = { ...fixture(), sections: [], tableFields: [] };
    const draft = cloneDraft(base);
    draft.fields.push({ id: 'new', type: 'text', name: 'שדה חדש', active: true, visible: true });
    const saved = mergeFieldDraft(base, draft, base, 'new');
    assert.deepEqual(saved.sections, []);
    assert.deepEqual(saved.tableFields, []);
    assert.equal(saved.fields.at(-1).name, 'שדה חדש');
});
test('canonical description edits update general contract atomically without erasing templates', () => {
    const base = fixture(); const draft = change(cloneDraft(base), 'description', { name: 'תיאור חדש', placeholder: '' });
    const result = mergeFieldDraft(base, draft, base, 'description');
    assert.equal(result.general.incidentDescription.label, 'תיאור חדש');
    assert.equal(result.general.incidentDescription.placeholder, '');
    assert.deepEqual(result.general.incidentDescriptionTemplates, base.general.incidentDescriptionTemplates);
});
test('protected required fields, invalid names, typed definitions, links and cycle checks remain enforced', () => {
    const base = fixture();
    for (const patch of [{ required: false }, { type: 'text' }]) assert.throws(() => validateFieldDraft(base, change(base, 'priority', patch), 'priority'));
    assert.throws(() => validateFieldDraft(base, change(base, 'city', { name: ' ' }), 'city'));
    const cyc = change(base, 'city', { parentId: 'neighborhood' });
    assert.equal(eligibleParents(cyc.fields, cyc.fields.find((field) => field.id === 'neighborhood')).some((field) => field.id === 'city'), false);
    assert.throws(() => validateFieldDraft(base, cyc, 'city'));
    assert.throws(() => validateFieldDraft(base, change(base, 'neighborhood', { type: 'checkboxes' }), 'neighborhood'));
    assert.throws(() => validateFieldDraft(base, change(base, 'location', { type: 'link', linkConfig: { url: 'javascript:alert(1)' } }), 'location'));
});
test('preview uses inquiry-form lookup semantics and clears invalid values along dependency chains', () => {
    const fields = [
        { id: 'p', type: 'multiselect', options: ['A', 'B'] },
        { id: 'c', type: 'multiselect', parentId: 'p', options: ['x', 'y'], dependencyMap: { A: ['x'], B: [], 'A,B': ['y'] } },
        { id: 'g', type: 'select', parentId: 'c', options: ['z'], dependencyMap: { x: ['z'] } }
    ];
    assert.deepEqual(availableFieldOptions(fields[1], { p: ['A', 'B'] }), ['y']);
    assert.deepEqual(availableFieldOptions(fields[1], { p: 'constructor' }), []);
    assert.deepEqual(prunePreviewValues(fields, { p: ['B'], c: ['x'], g: 'z' }), { p: ['B'], c: [], g: '' });
    assert.deepEqual(prunePreviewValues(fields, { p: ['A'], c: ['x'], g: 'z' }), { p: ['A'], c: ['x'], g: 'z' });
});
test('transition guard defers actions until explicit continuation and unregisters cleanly', async () => {
    let executed = 0; let resume;
    const unregister = registerSettingsNavigationGuard((action) => new Promise((resolve) => { resume = () => resolve(action()); }));
    const pending = runSettingsGuardedTransition(() => ++executed);
    assert.equal(executed, 0); resume(); assert.equal(await pending, 1);
    unregister(); assert.equal(runSettingsGuardedTransition(() => ++executed), 2);
});
