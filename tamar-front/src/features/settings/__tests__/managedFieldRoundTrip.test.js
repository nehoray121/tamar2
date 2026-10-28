import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { normalizeSettings } from '../services/settingsRepository.js';
import { managedFieldFixture } from '../../itzi/__tests__/managedFieldFixtures.js';
const require = createRequire(import.meta.url);
const { assertManagedFieldUpdate } = require('../../../../../tamar-server/src/modules/itzi/managedFields.js');

function storedSettings() {
    const fields = managedFieldFixture();
    return { fields, tableFields: [], sections: [{ id: 'itzi-source', title: 'נתוני IT-Zi', fields: fields.map(field => ({ id: field.id, visible: true, width: field.width })) }],
        itziManagedFields: { templateVersion: 1, bindings: Object.fromEntries(fields.map(field => [field.protectedSourceKey, field.id])) } };
}
test('managed Mongo DTO omission of empty maps survives repeated load/save normalization exactly', () => {
    const stored = storedSettings(), first = normalizeSettings(stored), second = normalizeSettings(first);
    assert.deepEqual(first.fields, stored.fields); assert.deepEqual(second.fields, stored.fields);
    assert.notEqual(first.fields[0], stored.fields[0]);
    for (const field of first.fields) { assert.equal(Object.hasOwn(field, 'dependencyMap'), false); assert.equal(Object.hasOwn(field, 'linkConfig'), false); }
});
test('manager can add an ordinary field or edit general settings without changing managed definitions or bindings', () => {
    const stored = storedSettings(), draft = normalizeSettings(stored);
    draft.fields.push({ id: 'ordinary', name: 'שדה רגיל', type: 'text', required: false, active: true, visible: true });
    draft.general.closeSound = 'off';
    const payload = normalizeSettings(draft);
    assert.doesNotThrow(() => assertManagedFieldUpdate(stored, payload, { isSuperAdmin: false }));
    assert.deepEqual(payload.fields.filter(field => field.ownerIntegration === 'ITZI'), stored.fields);
    const forbidden = structuredClone(payload); forbidden.fields[0].name = 'אסור לשנות';
    assert.throws(() => assertManagedFieldUpdate(stored, forbidden, { isSuperAdmin: false }), { code: 'ITZI_FIELD_UPDATE_FORBIDDEN' });
});
test('explicit managed empty maps stay explicit rather than being removed by normalization', () => {
    const stored = storedSettings(); stored.fields[0].dependencyMap = {}; stored.fields[0].linkConfig = {};
    assert.deepEqual(normalizeSettings(stored).fields, stored.fields);
});
