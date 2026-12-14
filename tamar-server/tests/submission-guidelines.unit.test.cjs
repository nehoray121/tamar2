const test = require('node:test');
const assert = require('node:assert/strict');
const { activeSubmissionGuidelines, recordGuidelinesConsent, saveSubmissionGuidelines } = require('../src/modules/settings/services/submissionGuidelines.js');
const { saveInquiryCreationLayout } = require('../src/modules/settings/services/inquiryCreationLayout.js');

const field = { id: '网络', name: 'רשת', type: 'text' };
const auto = { id: 'rule', kind: 'automatic', active: true, text: 'יש למלא את השדה', fieldId: field.id, check: 'nonempty' };
const information = { id: 'info', kind: 'information', active: true, text: '<בדיקה>' };
const value = items => ({ fields: [field], general: { submissionGuidelines: { enabled: true, title: 'הנחיות', description: '', items } } });

test('a destination version binds the room, ordering and saved revision and exposes only active entries', () => {
    const draft = value([auto, information, { ...information, id: 'paused', active: false }]);
    const stored = saveSubmissionGuidelines(draft);
    const active = activeSubmissionGuidelines('destination', stored);
    assert.deepEqual(active.items.map(item => item.id), ['rule', 'info']);
    assert.notEqual(active.version, activeSubmissionGuidelines('another-room', stored).version);
    assert.equal(active.version, activeSubmissionGuidelines('destination', saveSubmissionGuidelines(draft, stored)).version);
    const reordered = saveSubmissionGuidelines(value([information, auto]), stored);
    assert.notEqual(active.version, activeSubmissionGuidelines('destination', reordered).version);
    const reverted = saveSubmissionGuidelines(draft, reordered);
    assert.notEqual(active.version, activeSubmissionGuidelines('destination', reverted).version);
});

test('a missing or stale consent blocks an external submission and automatic checks evaluate the sent values', () => {
    const guidelines = activeSubmissionGuidelines('room', saveSubmissionGuidelines(value([auto])));
    const command = { guidelines, values: { [field.id]: '  ' }, destinationRoomId: 'room', now: new Date('2026-12-08T10:00:00Z') };
    assert.throws(() => recordGuidelinesConsent(command), { code: 'GUIDELINES_CONFIRMATION_REQUIRED' });
    command.suppliedVersion = guidelines.version;
    assert.throws(() => recordGuidelinesConsent(command), { code: 'GUIDELINES_FIELDS_INVALID' });
    command.values[field.id] = '192.0.2.8';
    assert.deepEqual(recordGuidelinesConsent(command), { version: guidelines.version, destinationRoomId: 'room', confirmedAt: '2026-12-08T10:00:00.000Z' });
    assert.equal(recordGuidelinesConsent({ ...command, guidelines: null }), undefined);
});

test('a field removed after activation invalidates the version and cannot silently pass', () => {
    const stored = saveSubmissionGuidelines(value([{ ...auto, check: 'exists' }]));
    const active = activeSubmissionGuidelines('room', stored);
    assert.equal(active.items[0].available, true);
    assert.ok(recordGuidelinesConsent({ guidelines: active, suppliedVersion: active.version, values: {}, destinationRoomId: 'room', now: new Date() }));
    const updated = activeSubmissionGuidelines('room', { ...stored, fields: [] });
    assert.notEqual(updated.version, active.version);
    assert.equal(updated.items[0].available, false);
    assert.throws(() => recordGuidelinesConsent({ guidelines: updated, suppliedVersion: updated.version, values: {}, destinationRoomId: 'room', now: new Date() }),
        { code: 'GUIDELINES_FIELDS_INVALID' });
    assert.throws(() => saveSubmissionGuidelines({ ...value([auto]), fields: [] }), { code: 'GUIDELINES_INVALID' });
});

test('the creation layout normalizes legacy system positions and keeps treatment dimensions fixed', () => {
    const layout = { room: [{ id: field.id, width: 'שליש רוחב' }, { id: 'treatment', width: 'חצי רוחב' }] };
    const current = { fields: [field], inquiryCreationLayout: layout, inquiryDetailSections: [{ id: 'detail' }], tableFields: [field.id] };
    assert.equal(saveInquiryCreationLayout(current), current);
    const legacy = { ...layout, system: [{ id: 'description', width: 'חצי רוחב' }] };
    assert.deepEqual(saveInquiryCreationLayout({ fields: [field] }, { inquiryCreationLayout: legacy }).inquiryCreationLayout, layout);
    assert.deepEqual(saveInquiryCreationLayout({ fields: [] }, current).inquiryCreationLayout.room, [layout.room[1]]);
    assert.equal(saveInquiryCreationLayout({ ...current, inquiryCreationLayout: null }, current).inquiryCreationLayout, null);
    for (const invalid of [legacy, { room: [{ id: 'description', width: 'רוחב מלא' }] },
        { room: [{ id: 'treatment', width: 'שליש רוחב' }] }, { room: [{ ...layout.room[1], visible: false }] }]) {
        assert.throws(() => saveInquiryCreationLayout({ ...current, inquiryCreationLayout: invalid }, current),
            { code: 'INQUIRY_CREATION_LAYOUT_INVALID' });
    }
});
