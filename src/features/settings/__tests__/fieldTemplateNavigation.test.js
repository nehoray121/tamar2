import test from 'node:test';
import assert from 'node:assert/strict';
import { createDefaultSettings, createDefaultSections, legacyInquiryFields } from '../constants/settingsDefaults.js';
import { createDraftSession, hasFieldDraftChanges, prepareFieldDraftSave, mergeFieldDraft } from '../services/fieldEditorDraft.js';
const fixture = () => ({ ...createDefaultSettings(), fields: structuredClone(legacyInquiryFields), sections: createDefaultSections(legacyInquiryFields) });

test('existing and initialized template sessions are clean; business edits and reversions are detected', () => {
    const settings = fixture();
    const existing = createDraftSession(settings, settings.fields.find(field => field.id === 'city'));
    assert.equal(existing.mode, 'edit'); assert.equal(hasFieldDraftChanges(existing), false);
    const draft = createDraftSession(settings, { id: 'draft-local', type: 'select', name: 'שדה חדש', options: ['א', 'ב'], dependencyMap: {} }, true);
    assert.equal(draft.mode, 'create'); assert.equal(draft.templateType, 'select');
    assert.equal(hasFieldDraftChanges(draft), false);
    draft.value.fields.at(-1).options.push('ג'); assert.equal(hasFieldDraftChanges(draft), true);
    draft.value.fields.at(-1).options.pop(); assert.equal(hasFieldDraftChanges(draft), false);
    draft.value.fields.at(-1).required = true; assert.equal(hasFieldDraftChanges(draft), true);
    assert.equal(settings.fields.some(field => field.id === 'draft-local'), false);
    assert.equal(draft.base.fields.some(field => field.id === 'draft-local'), false);
});

test('an untouched create session still produces one new canonical field only on explicit save', () => {
    const settings = fixture();
    const session = createDraftSession(settings, { id: 'draft-local', name: 'שדה חדש', type: 'text', options: [], dependencyMap: {} }, true);
    const prepared = prepareFieldDraftSave(session, 'field-text-canonical');
    const saved = mergeFieldDraft(prepared.base, prepared.value, settings, prepared.id);
    assert.equal(saved.fields.length, settings.fields.length + 1);
    assert.equal(saved.fields.at(-1).id, 'field-text-canonical');
    assert.equal(saved.sections.at(-1).fields.at(-1).id, 'field-text-canonical');
    assert.equal(JSON.stringify(saved).includes('draft-local'), false);
    assert.equal(session.value.fields.at(-1).id, 'draft-local');
    const acknowledged = createDraftSession(saved, saved.fields.at(-1));
    assert.equal(acknowledged.mode, 'edit'); assert.equal(hasFieldDraftChanges(acknowledged), false);
    assert.deepEqual(mergeFieldDraft(acknowledged.base, acknowledged.value, saved, acknowledged.id), saved);
});

test('fresh template sessions carry no prior option edits, parent maps or UI state', () => {
    const settings = fixture();
    const selected = createDraftSession(settings, { id: 'draft-select', type: 'select', name: 'בחירה', options: ['A', 'B'], parentId: 'city', dependencyMap: { 'תל אביב': ['A'] } }, true);
    selected.value.fields.at(-1).options.push('C');
    const next = createDraftSession(settings, { id: 'draft-text', type: 'text', name: 'שדה חדש', options: [], dependencyMap: {} }, true);
    assert.deepEqual(next.value.fields.at(-1).options, []);
    assert.equal(next.value.fields.at(-1).parentId, undefined);
    assert.deepEqual(next.value.fields.at(-1).dependencyMap, {});
    assert.equal(next.value.fields.some(field => field.id === 'draft-select'), false);
    assert.equal(hasFieldDraftChanges(next), false);
});
