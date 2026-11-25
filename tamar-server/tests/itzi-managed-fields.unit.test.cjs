const { test } = require('node:test');
const assert = require('node:assert/strict');
const { pathToFileURL } = require('node:url');
const path = require('node:path');
const { assertManagedFieldUpdate, TEMPLATE, TEMPLATE_VERSION, TEMPLATE_HASH, planManagedFieldVisibility } = require('../src/modules/itzi/managedFields.js');

const fixture = () => ({
    fields: [{ id: 'itzi-host', name: 'מחשב IT‑Zi', type: 'text', typeLabel: 'טקסט קצר',
        group: 'room', scope: 'room', required: false, locked: true,
        active: true, visible: true, showInNewInquiry: false, showInRow: false, showInDetails: true,
        width: 'חצי רוחב', placeholder: '', helpText: '', options: [], dependencyMap: {}, linkConfig: {}, maxLength: 255,
        ownerIntegration: 'ITZI', protectedSourceKey: 'itzi.device.hostname', cannotDelete: true, templateVersion: 1 }],
    tableFields: [], sections: [{ id: 'itzi-source', title: 'IT‑Zi', fields: [{ id: 'itzi-host', visible: true, width: 'חצי רוחב' }] }],
    itziManagedFields: { templateVersion: 1, templateHash: 'immutable', bindings: { 'itzi.device.hostname': 'itzi-host' } }
});

test('B06/B07 every actor is denied deletion, identity/type/metadata mutations and hidden-field bypasses', () => {
    const attacks = [
        next => { next.fields = []; },
        next => { next.fields[0].id = 'replacement'; },
        next => { next.fields[0].type = 'select'; },
        next => { delete next.fields[0].ownerIntegration; },
        next => { delete next.fields[0].protectedSourceKey; },
        next => { next.fields[0].cannotDelete = false; },
        next => { next.fields[0].active = false; },
        next => { next.fields[0].required = true; },
        next => { next.fields[0].showInDetails = false; },
        next => { next.fields[0].maxLength = 1; },
        next => { next.fields[0].parentId = 'unfillable'; },
        next => { next.sections = []; },
        next => { next.sections[0].fields[0].visible = false; },
        next => { delete next.itziManagedFields; },
        next => { next.itziManagedFields.bindings['itzi.device.hostname'] = 'replacement'; },
        next => { next.fields.push({ ...next.fields[0] }); },
        next => { next.fields.push({ ...next.fields[0], id: 'copied-metadata' }); }
    ];
    for (const isSuperAdmin of [false, true]) for (const attack of attacks) {
        const before = fixture(), after = structuredClone(before); attack(after);
        assert.throws(() => assertManagedFieldUpdate(before, after, { isSuperAdmin }), error => error.statusCode === 403);
    }
});

test('B08 ordinary manager changes coexist with unchanged protected definitions', () => {
    const before = fixture(), after = structuredClone(before);
    after.fields.unshift({ id: 'ordinary', name: 'שדה חדר', type: 'text' });
    after.general = { inquiriesPerPage: 20 };
    after.sections.push({ id: 'ordinary', title: 'רגיל', fields: [{ id: 'ordinary', visible: true, width: 'רוחב מלא' }] });
    assert.doesNotThrow(() => assertManagedFieldUpdate(before, after));
    after.fields[1].name = 'edited by room manager';
    assert.throws(() => assertManagedFieldUpdate(before, after), { code: 'ITZI_FIELD_UPDATE_FORBIDDEN' });
});

test('B09 scoped super may change display properties while preserving source semantics', () => {
    const before = fixture(), after = structuredClone(before);
    Object.assign(after.fields[0], { name: 'שם חדש', placeholder: 'מידע מהמקור', width: 'רוחב מלא', showInRow: true });
    after.sections[0].fields[0].width = 'רוחב מלא';
    after.tableFields.push('itzi-host');
    assert.doesNotThrow(() => assertManagedFieldUpdate(before, after, { isSuperAdmin: true }));
    assert.throws(() => assertManagedFieldUpdate(before, after), { code: 'ITZI_FIELD_UPDATE_FORBIDDEN' });
});

test('table column overrides honor existing managed-field display permissions', () => {
    const before = fixture();
    for (const config of [{ title: 'כותרת' }, { visible: false }, { width: 'wide' }, { wrap: true }]) {
        const after = { ...structuredClone(before), tableColumnSettings: { 'itzi-host': config } };
        assert.throws(() => assertManagedFieldUpdate(before, after), { code: 'ITZI_FIELD_UPDATE_FORBIDDEN' });
        assert.doesNotThrow(() => assertManagedFieldUpdate(before, after, { isSuperAdmin: true }));
    }
    const normalizedDefault = { ...structuredClone(before), tableColumnSettings: { 'itzi-host': { width: 'auto', visible: true, wrap: false } } };
    assert.doesNotThrow(() => assertManagedFieldUpdate(before, normalizedDefault));
});

test('B07 ordinary fields cannot acquire forged integration ownership, even for super', () => {
    const before = { fields: [] };
    assert.throws(() => assertManagedFieldUpdate(before, fixture(), { isSuperAdmin: true }), { code: 'ITZI_FIELD_BINDING_PROTECTED' });
    assert.throws(() => assertManagedFieldUpdate(before, { fields: fixture().fields }, { isSuperAdmin: true }), { code: 'ITZI_FIELD_METADATA_PROTECTED' });
});

test('B07/B09 changing protected order through a layout cannot bypass field permissions', () => {
    const before = fixture();
    before.fields.push({ ...before.fields[0], id: 'itzi-os', protectedSourceKey: 'itzi.device.os' });
    before.sections[0].fields.push({ ...before.sections[0].fields[0], id: 'itzi-os' });
    before.tableFields = ['itzi-host', 'itzi-os'];
    for (const mutate of [next => next.sections[0].fields.reverse(), next => next.tableFields.reverse()]) {
        const after = structuredClone(before); mutate(after);
        assert.throws(() => assertManagedFieldUpdate(before, after), { code: 'ITZI_FIELD_UPDATE_FORBIDDEN' });
        assert.doesNotThrow(() => assertManagedFieldUpdate(before, after, { isSuperAdmin: true }));
    }
});

test('B08 real frontend normalization preserves protected metadata for round-trip ordinary saves', async () => {
    const file = path.resolve(__dirname, '../../tamar-front/src/features/settings/services/settingsRepository.js');
    const { normalizeSettings } = await import(pathToFileURL(file).href);
    const before = fixture();
    const normalized = normalizeSettings(before);
    assert.doesNotThrow(() => assertManagedFieldUpdate(before, normalized));
    assert.deepEqual(normalized.itziManagedFields, before.itziManagedFields);
    assert.equal(TEMPLATE_VERSION, 1);
    assert.deepEqual(TEMPLATE.map(field => field.type), ['text', 'text', 'text', 'longtext']);
});

const visibilityFixture = () => {
    const settings = fixture(), prototype = settings.fields[0];
    settings.fields = [
        { id: 'ordinary-hidden', name: 'Ordinary field remains hidden', type: 'text', showInNewInquiry: false },
        ...TEMPLATE.map((template, index) => ({ ...prototype, id: `stable-${index}`, name: `Custom display label ${index}`, type: template.type,
            protectedSourceKey: template.sourceKey, maxLength: template.maxLength, placeholder: `Custom placeholder ${index}`, width: 'שליש רוחב' })).reverse()
    ];
    settings.itziManagedFields = { templateVersion: TEMPLATE_VERSION, templateHash: TEMPLATE_HASH, bindings: Object.fromEntries(TEMPLATE.map((template, index) => [template.sourceKey, `stable-${index}`])) };
    settings.sections = [{ id: 'custom-layout', title: 'Custom section retained', fields: settings.fields.map(field => ({ id: field.id, visible: true, width: 'שליש רוחב' })) }];
    settings.tableFields = ['ordinary-hidden', 'stable-2'];
    settings.general = { inquiriesPerPage: 40, notificationSound: false };
    return settings;
};

test('manual display upgrade changes only four existing visibility flags and preserves names, order, bindings, optionality and unrelated settings', () => {
    const before = visibilityFixture(), original = structuredClone(before), plan = planManagedFieldVisibility(before);
    assert.equal(plan.changed, true); assert.equal(plan.changes.length, 4);
    assert.deepEqual(before, original, 'planning never mutates the room settings');
    const upgraded = structuredClone(before);
    for (const [key, value] of Object.entries(plan.updates)) {
        assert.match(key, /^value\.fields\.[1-4]\.showInNewInquiry$/);
        upgraded.fields[Number(key.split('.')[2])].showInNewInquiry = value;
    }
    assert.deepEqual(upgraded, { ...original, fields: original.fields.map(field => field.ownerIntegration === 'ITZI' ? { ...field, showInNewInquiry: true } : field) });
    assert.ok(upgraded.fields.filter(field => field.ownerIntegration === 'ITZI').every(field => field.required === false && field.locked === true && field.showInDetails === true));
    assert.equal(planManagedFieldVisibility(upgraded).changed, false);
    assert.deepEqual(planManagedFieldVisibility(upgraded).updates, {});
    assert.doesNotThrow(() => assertManagedFieldUpdate(before, upgraded, { isSuperAdmin: true }));
    const removed = structuredClone(upgraded); removed.fields.pop();
    assert.throws(() => assertManagedFieldUpdate(upgraded, removed, { isSuperAdmin: true }), { code: 'ITZI_FIELD_DELETE_FORBIDDEN' });
});

test('manual display upgrade refuses inconsistent protected definitions instead of rebinding or resetting them', () => {
    for (const mutate of [
        settings => { settings.itziManagedFields.bindings['itzi.device.hostname'] = 'wrong-id'; },
        settings => { settings.fields.pop(); },
        settings => { settings.fields.push({ ...settings.fields[1] }); },
        settings => { settings.fields[1].required = true; },
        settings => { settings.fields[1].type = 'select'; },
        settings => { settings.itziManagedFields.templateHash = 'unknown-template'; }
    ]) {
        const settings = visibilityFixture(); mutate(settings); const original = structuredClone(settings);
        assert.throws(() => planManagedFieldVisibility(settings), { code: 'ITZI_FIELD_MAPPING_CONFLICT' });
        assert.deepEqual(settings, original);
    }
});

test('manual display upgrade CLI defaults to dry-run and requires explicit single scope and CAS before apply', () => {
    const { parseArguments } = require('../scripts/upgrade-itzi-field-visibility.js');
    const args = ['--actor-id', 'a'.repeat(24), '--environment-id', 'b'.repeat(24), '--room-id', 'c'.repeat(24)];
    assert.deepEqual(parseArguments(args).input, { dryRun: true });
    assert.throws(() => parseArguments([]));
    assert.throws(() => parseArguments([...args, '--apply']));
    assert.throws(() => parseArguments([...args, '--apply', '--confirm-itzi-field-visibility']));
    assert.throws(() => parseArguments([...args, '--expected-version', '0']));
    assert.throws(() => parseArguments([...args, '--room-id', 'd'.repeat(24)]));
    assert.deepEqual(parseArguments([...args, '--apply', '--confirm-itzi-field-visibility', '--expected-version', '12']).input, { dryRun: false, expectedVersion: 12 });
});
