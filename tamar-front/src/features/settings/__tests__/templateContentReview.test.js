import test from 'node:test';
import assert from 'node:assert/strict';
import { settingsRepository, normalizeSettings } from '../services/settingsRepository.js';
import { settingsApi } from '../api/settingsApi.js';
import { createDefaultSettings, defaultIncidentDescriptionTemplates } from '../constants/settingsDefaults.js';

const first = { id: 'first', title: 'ראשונה', content: 'תוכן', enabled: true };
const second = { id: 'second', title: 'שנייה', content: 'עוד תוכן', enabled: true };
for (const [name, templates] of [
    ['cleared content with a second template', [{ ...first, content: '' }, second]],
    ['sole cleared template', [{ ...first, content: '' }]],
    ['explicitly deleted final template', []],
    ['whitespace retained verbatim', [{ ...first, content: ' \r\n\t ' }]],
    ['valid replacement', [{ ...first, content: 'תוכן חלופי' }]],
    ['optional title stays empty with valid content', [{ ...first, title: '' }]],
    ['two independent empty templates keep both identities', [{ ...first, content: '' }, { ...second, content: '' }]],
    ['equal nonempty contents keep distinct records', [first, { ...second, content: first.content }]]
]) test(`repository transport boundary preserves ${name}`, async t => {
    const draft = createDefaultSettings(); draft.general.incidentDescriptionTemplates = structuredClone(templates);
    let sent;
    t.mock.method(settingsApi, 'saveRoomSettings', async (roomId, value, version) => {
        assert.equal(roomId, 'review-room'); assert.equal(version, 7); sent = structuredClone(value);
        return { data: { value: structuredClone(value), version: 8 } };
    });
    t.mock.method(settingsApi, 'getRoomSettings', async () => ({ data: { value: structuredClone(sent), version: 8 } }));
    const result = await settingsRepository.save('review-room', draft, 7);
    assert.deepEqual(sent.general.incidentDescriptionTemplates, templates);
    assert.deepEqual(result.settings.general.incidentDescriptionTemplates, templates);
    assert.deepEqual((await settingsRepository.load('review-room')).settings.general.incidentDescriptionTemplates, templates);
    assert.deepEqual(draft.general.incidentDescriptionTemplates, templates);
});

test('truly missing templates initialize legacy defaults without sharing mutable objects', () => {
    const a = normalizeSettings({}); const b = normalizeSettings({ general: {} });
    assert.deepEqual(a.general.incidentDescriptionTemplates, defaultIncidentDescriptionTemplates);
    a.general.incidentDescriptionTemplates[0].content = '';
    assert.notEqual(b.general.incidentDescriptionTemplates[0].content, '');
});
test('explicit empty current collection wins over populated legacy locations', () => {
    const settings = normalizeSettings({ general: { incidentDescriptionTemplates: [], incidentDescription: { templates: [first] } }, templates: [second] });
    assert.deepEqual(settings.general.incidentDescriptionTemplates, []);
});
test('missing current collection still reads existing legacy templates and stable string IDs', () => {
    const legacy = { general: { incidentDescription: { templates: ['טקסט ישן'] } } };
    const a = normalizeSettings(legacy); const b = normalizeSettings(a);
    assert.equal(a.general.incidentDescriptionTemplates[0].content, 'טקסט ישן');
    assert.equal(a.general.incidentDescriptionTemplates[0].id, b.general.incidentDescriptionTemplates[0].id);
    assert.deepEqual(normalizeSettings({ templates: [] }).general.incidentDescriptionTemplates, []);
});
