import assert from 'node:assert/strict';
import { test } from 'node:test';
import { inquiryDetailLayout } from '../layout/inquiryDetailLayout.js';
import { inquiryDetailReadLayout } from '../layout/inquiryDetailReadLayout.js';
import { normalizeSettings } from '../../settings/services/settingsRepository.js';
import { inquiryReadPresentation } from '../../../pages/TicketListPage/inquiryDetailPresentation.js';

const field = id => ({ id, type: 'text', name: id, group: 'room', scope: 'room' });
const ref = (id, overrides = {}) => ({ id, visible: true, width: 'חצי רוחב', ...overrides });
const ids = layout => layout.sections.flatMap(section => section.fields.map(item => item.id));
const displayed = layout => layout.sections.flatMap(section => section.fields.filter(item => item.visible).map(item => item.id));
const systemIds = [
    'priority', 'customerId', 'customerName', 'phone', 'description', 'treatment', 'ticketNumber', 'subject', 'status',
    'createdBy', 'openDate', 'updatedAt', 'closedBy', 'closingDate', 'closureSummary', 'reopenedBy', 'reopenedAt',
    'currentRoomId', 'originalRoomId', 'environmentId', 'subEnvironmentId', 'systemId', 'activeAssignees', 'initiatedBy',
    'sourceRoomId', 'destinationRoomId', 'acceptedBy', 'transferStatus'
];

test('the room catalog completes all system fields and retains the legacy order and custom definition', () => {
    const settings = normalizeSettings({
        fields: [field('caseNotes'), { ...field('status'), group: 'system' }],
        sections: [{ id: 'room', title: 'Room', fields: [ref('status'), ref('caseNotes'), ref('status'), ref('customerEmail')] }]
    });
    const legacy = inquiryDetailLayout(settings);
    const detail = inquiryDetailReadLayout(settings);
    assert.deepEqual(detail.fields.filter(item => item.isDefault).map(item => item.id).sort(), [...systemIds].sort());
    assert.equal(new Set(ids(detail)).size, ids(detail).length);
    assert.deepEqual(ids(detail).filter(id => ids(legacy).includes(id)), ids(legacy));
    assert.equal(detail.fields.find(item => item.id === 'caseNotes').isDefault, false);
    assert.equal(ids(detail).includes('customerEmail'), false);
    assert.equal(ids(inquiryDetailReadLayout({})).includes('caseNotes'), false);
});

test('a room-owned field with a matching metadata ID keeps its value and edit contract', () => {
    const settings = { fields: [field('subject')], sections: [{ id: 'room', title: '', fields: [ref('subject')] }] };
    const ticket = { subject: 'Canonical subject', fieldValues: { subject: 'Historic room subject' } };
    const detail = inquiryReadPresentation(settings, ticket, { values: ticket.fieldValues, fieldValues: ticket.fieldValues });
    assert.equal(detail.values.subject, 'Historic room subject');
    assert.equal(detail.fields.find(item => item.id === 'subject').isDefault, false);
    assert.equal(ids(detail).filter(id => id === 'subject').length, 1);
});

test('saved detail order, labels and visibility survive settings normalization without changing shared settings', () => {
    const stored = normalizeSettings({
        fields: [field('caseNotes')],
        tableFields: ['caseNotes', 'phone'],
        sections: [{ id: 'shared', title: 'Shared', fields: [ref('caseNotes'), ref('phone')] }]
    });
    const saved = normalizeSettings(JSON.parse(JSON.stringify({
        ...stored,
        inquiryDetailSections: [{ id: 'read', title: 'Read', fields: [
            ref('subject', { label: 'Case title', width: 'שליש רוחב' }),
            ref('phone', { visible: false }), ref('caseNotes', { visible: false }),
            ref('description', { visible: false, width: 'שליש רוחב' })
        ] }]
    })));
    const values = { phone: '0501234567', caseNotes: 'Saved custom value', oldField: 'Historical value' };
    const view = inquiryReadPresentation(saved, { subject: 'Stored subject' }, { values, fieldValues: values });
    assert.deepEqual(view.sections[0].fields.map(item => item.id), ['subject', 'phone', 'caseNotes', 'description']);
    assert.equal(view.fields.find(item => item.id === 'subject').name, 'Case title');
    assert.equal(view.sections[0].fields[0].width, 'שליש רוחב');
    assert.equal(view.sections[0].fields[3].width, 'רוחב מלא');
    assert.ok(displayed(view).includes('phone'));
    assert.equal(displayed(view).includes('caseNotes'), false);
    assert.ok(displayed(view).includes('oldField'));
    assert.ok(displayed(view).includes('description'));
    assert.deepEqual(view.values, { ...view.values, ...values });
    for (const key of ['fields', 'sections', 'tableFields', 'tableColumnSettings', 'general']) assert.deepEqual(saved[key], stored[key]);
    assert.deepEqual(inquiryDetailLayout(saved), inquiryDetailLayout(stored));
});

test('only the six protected detail fields are restored when a legacy layout hides them', () => {
    const protectedIds = ['priority', 'customerId', 'customerName', 'phone', 'description', 'treatment'];
    const settings = {
        fields: [{ ...field('treatment'), active: false, visible: false }, { ...field('custom'), visibilityLocked: true }],
        inquiryDetailSections: [{ id: 'saved', title: 'Saved', fields: [...systemIds, 'custom'].map(id => ref(id, { visible: false })) }]
    };
    const raw = structuredClone(settings);
    const layout = inquiryDetailReadLayout(settings);
    assert.deepEqual(layout.fields.filter(item => item.visibilityLocked).map(item => item.id).sort(), [...protectedIds].sort());
    assert.deepEqual(displayed(layout).sort(), [...protectedIds].sort());
    assert.deepEqual(displayed(inquiryDetailReadLayout({ ...settings, inquiryDetailSections: [] })).filter(id => protectedIds.includes(id)).sort(), [...protectedIds].sort());
    assert.deepEqual(normalizeSettings(settings).inquiryDetailSections[0].fields.filter(item => item.visible).map(item => item.id), protectedIds);
    const view = inquiryReadPresentation(settings, { status: 'CLOSED', closure: {} }, {
        values: { treatment: 'Completed' }, fieldValues: { treatment: 'Completed' }
    });
    assert.deepEqual(displayed(view).sort(), [...protectedIds].sort());
    assert.equal(view.values.treatment, 'Completed');
    assert.deepEqual(settings, raw);
});

test('the detail view reads authorized DTO values and shows conditional lifecycle and transfer data', () => {
    const ticket = {
        ticketNumber: 'QA-14', subject: 'Saved title', status: 'CLOSED', creator: { displayName: 'Original opener' },
        createdAt: '2026-01-02T08:00:00.000Z', currentRoomId: 'remote', originalRoomId: 'origin', environmentId: 'env',
        closure: { actor: { kind: 'EXTERNAL_REQUESTER', displayName: 'Original closer', privateKey: 'unlisted' },
            closedAt: '2026-01-02T09:00:00.000Z', summary: 'Original summary' },
        activeAssignees: [{ displayName: 'Assignee', id: 'unlisted' }]
    };
    const opts = {
        values: {}, fieldValues: {}, hierarchy: { rooms: [{ id: 'origin', name: 'Origin room' }], environments: [{ id: 'env', name: 'Environment' }] },
        transfer: { status: 'ACCEPTED', sourceRoomId: 'origin', destinationRoomId: 'remote', destinationRoomName: 'Remote room',
            initiatedBy: { displayName: 'Sender' }, acceptedBy: { displayName: 'Receiver' } }
    };
    const closed = inquiryReadPresentation({}, ticket, opts);
    assert.equal(closed.values.createdBy, 'Original opener');
    assert.match(closed.values.closedBy, /Original closer.*IT-Zi/u);
    assert.equal(closed.values.closingDate, ticket.closure.closedAt);
    assert.equal(closed.values.currentRoomId, 'Remote room');
    assert.equal(closed.values.originalRoomId, 'Origin room');
    assert.equal(closed.values.environmentId, 'Environment');
    assert.deepEqual(closed.values.activeAssignees, ['Assignee']);
    assert.equal(closed.values.acceptedBy, 'Receiver');
    assert.equal(JSON.stringify(closed.values).includes('unlisted'), false);
    const open = inquiryReadPresentation({}, { ...ticket, status: 'OPEN', reopenedAt: ticket.createdAt }, { ...opts, transfer: null });
    assert.ok(displayed(open).includes('reopenedAt'));
    for (const id of ['closedBy', 'closingDate', 'closureSummary', 'initiatedBy', 'acceptedBy']) {
        assert.equal(displayed(open).includes(id), false);
    }
});
