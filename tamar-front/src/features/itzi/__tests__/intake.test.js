import test from 'node:test';
import assert from 'node:assert/strict';
import { createIntakeDraft, intakeDraftError, intakeReviewFields, intakeRowFields, updateIntakeDraft } from '../domain/intakePresentation.js';
import { adaptBoardItem, replaceBoardItemState } from '../../tickets/boards/domain/boardItemAdapter.js';
import { createTicketBoardsApi } from '../../tickets/boards/api/ticketBoardsApi.js';
import { createItziApi } from '../api/itziApi.js';
import { loadAllMatchingBoardRows, updateSelectedBoardRows } from '../../tickets/services/bulkTableSelectionService.js';
import { inquiryDetailLayout } from '../../inquiries/layout/inquiryDetailLayout.js';
import { createDefaultSettings, legacyInquiryFields } from '../../settings/constants/settingsDefaults.js';

const fixture = () => ({
    id: 'a'.repeat(24), externalRequestId: '7a3dbad8-d33c-4e08-8fe6-a0e9d66b0768',
    roomId: 'b'.repeat(24), environmentId: 'c'.repeat(24), version: 2, routingVersion: 4,
    status: 'PENDING', routeStatus: 'RESOLVED', effectivePriority: 'LOW', receivedAt: '2026-10-26T08:30:00Z',
    rawPayload: { subject: 'Network support', description: 'A synthetic network fault', priority: 'HIGH',
        requester: { claimedPersonalNumber: '0012345', displayName: 'Test User', phone: '0501234567' },
        device: { hostname: 'TEST-PC' }, diagnostics: [{ code: 'NETWORK', result: 'failed', summary: 'Complete original description' }] },
    fields: [
        { id: 'hostname', name: 'Computer', type: 'text', ownerIntegration: 'ITZI', protectedSourceKey: 'itzi.device.hostname', showInNewInquiry: false },
        { id: 'diagnostics', name: 'Diagnostics', type: 'longtext', ownerIntegration: 'ITZI', protectedSourceKey: 'itzi.diagnostics.summary', showInNewInquiry: false }
    ], capabilities: { canReview: true, canApprove: true, canReject: true }
});
const boardItem = intake => ({ boardType: 'INTAKE', itemType: 'INTAKE', roomId: intake.roomId, intake,
    boardState: { version: 3, isPinned: false, category: null, capabilities: { canChangePin: true, canChangeCategory: true } } });

test('Intake presentation has its own identity and effective LOW while preserving reported HIGH', () => {
    const intake = fixture(); const snapshot = structuredClone(intake);
    const row = adaptBoardItem(boardItem(intake));
    assert.equal(row.itemType, 'INTAKE');
    assert.equal(row.intakeRequestId, intake.id);
    assert.equal(row.displayId, intake.externalRequestId);
    assert.equal(row.priority, 'נמוכה-3');
    assert.equal(row.intake.rawPayload.priority, 'HIGH');
    assert.equal(Object.hasOwn(row, 'ticketId'), false);
    assert.equal(Object.hasOwn(row, 'ticket'), false);
    assert.equal(Object.hasOwn(row, 'sla'), false);
    assert.deepEqual(intake, snapshot);
    assert.throws(() => adaptBoardItem({ ...boardItem(intake), ticket: { id: intake.id } }), /separate Intake identity/);
});

test('Default room rows retain shared priority/phone/date fallback before and after hidden IT-Zi fields are installed', () => {
    const defaults = createDefaultSettings();
    const hiddenFields = [...legacyInquiryFields, ...fixture().fields].map(field => ({ ...field, showInRow: false }));
    for (const settings of [defaults, { ...defaults, fields: hiddenFields },
        { ...defaults, fields: hiddenFields, tableFields: hiddenFields.map(field => field.id) }]) {
        const snapshot = structuredClone(settings);
        const presentation = intakeRowFields(settings.tableFields, settings.fields);
        assert.deepEqual(presentation.tableFields, ['priority', 'phone', 'openDate']);
        for (const id of presentation.tableFields) {
            const field = presentation.fields.find(item => item.id === id);
            assert.equal(field.active, true); assert.equal(field.visible, true); assert.equal(field.showInRow, true);
        }
        assert.equal(presentation.fields.find(field => field.id === 'openDate').name, 'זמן קבלה');
        assert.deepEqual(settings, snapshot);
    }
    const row = adaptBoardItem(boardItem(fixture()));
    assert.equal(row.phone, '0501234567');
    assert.equal(row.priority, 'נמוכה-3');
});

test('Configured Intake columns keep their order and visibility when date/status meanings change', () => {
    const fields = [
        { id: 'custom', name: 'Custom', type: 'text', showInRow: true },
        { id: 'openDate', name: 'Original date', type: 'date', showInRow: false },
        { id: 'status', name: 'Original status', type: 'select', showInRow: true },
        { id: 'phone', name: 'Phone', type: 'phone', visible: false }
    ];
    const presentation = intakeRowFields(['custom', 'openDate', 'status', 'phone', 'closingDate'], fields);
    assert.deepEqual(presentation.tableFields, ['custom', 'openDate', 'status', 'phone']);
    assert.equal(presentation.fields.find(field => field.id === 'openDate').showInRow, false);
    assert.equal(presentation.fields.find(field => field.id === 'openDate').name, 'זמן קבלה');
    assert.equal(presentation.fields.find(field => field.id === 'status').name, 'מצב בקשה');
    assert.equal(presentation.fields.find(field => field.id === 'phone').visible, false);
    assert(!presentation.fields.some(field => field.id === 'priority'), 'configured columns do not gain fallback columns');
});

test('Review defaults preserve leading zeroes and use sourceKey mapping, never display name guesses', () => {
    const intake = fixture(); const draft = createIntakeDraft(intake);
    assert.equal(draft.fieldValues.customerId, '0012345');
    assert.equal(draft.fieldValues.phone, '0501234567');
    assert.equal(draft.fieldValues.hostname, 'TEST-PC');
    assert.equal(draft.fieldValues.diagnostics, 'NETWORK: failed');
    assert.equal(intake.rawPayload.diagnostics[0].summary, 'Complete original description');
    intake.fields = [{ ...intake.fields[0], id: 'destination-hostname' }, { id: 'ordinary', name: 'Computer', type: 'text' }];
    const moved = createIntakeDraft(intake);
    assert.equal(moved.fieldValues['destination-hostname'], 'TEST-PC');
    assert.equal(Object.hasOwn(moved.fieldValues, 'ordinary'), false);
});

test('Reviewer overrides are separate from immutable source and never override LOW', () => {
    const intake = fixture();
    intake.reviewDraft = { description: 'Reviewed description', fieldValues: { customerName: 'Corrected name', phone: '+972500000001' } };
    const draft = createIntakeDraft(intake);
    assert.equal(draft.fieldValues.customerName, 'Corrected name');
    assert.equal(draft.description, 'Reviewed description');
    assert.equal(intake.rawPayload.requester.displayName, 'Test User');
    assert.equal(updateIntakeDraft(draft, intakeReviewFields(intake.fields), 'priority', 'HIGH'), draft);
});

test('Review includes protected source fields and excludes hidden ordinary/manual-only fields', () => {
    const fields = intakeReviewFields([...fixture().fields,
        { id: 'hidden', type: 'text', showInNewInquiry: false }, { id: 'inactive', type: 'text', active: false },
        { id: 'parent', type: 'select', name: 'Parent', options: ['yes', 'no'], required: true },
        { id: 'child', type: 'select', name: 'Child', options: ['detail'], parentId: 'parent', dependencyMap: { yes: ['detail'], no: [] }, required: true }
    ]);
    assert(fields.some(field => field.id === 'hostname'));
    assert(!fields.some(field => ['hidden', 'inactive'].includes(field.id)));
    const draft = createIntakeDraft(fixture()); draft.fieldValues.parent = 'no';
    assert.equal(intakeDraftError(draft, fields), '');
    draft.fieldValues.parent = 'yes';
    assert.match(intakeDraftError(draft, fields), /Child/);
    draft.fieldValues.child = 'detail';
    assert.equal(intakeDraftError(draft, fields), '');
    const next = updateIntakeDraft(draft, fields, 'parent', 'no');
    assert.equal(next.fieldValues.child, '');
    assert.equal(draft.fieldValues.child, 'detail');
});

test('Approval preflight requires strings for three customer details, description and valid dynamic choices', () => {
    const fields = intakeReviewFields(fixture().fields);
    for (const id of ['customerId', 'customerName', 'phone']) {
        const draft = createIntakeDraft(fixture()); draft.fieldValues[id] = 123;
        assert.notEqual(intakeDraftError(draft, fields), '');
    }
    const draft = createIntakeDraft(fixture()); draft.description = ' ';
    assert.notEqual(intakeDraftError(draft, fields), '');
    const selects = [...fields, { id: 'choice', name: 'Choice', type: 'select', options: ['allowed'] }];
    draft.description = 'Valid'; draft.fieldValues.choice = 'foreign';
    assert.match(intakeDraftError(draft, selects), /Choice/);
});

test('Priority-dependent required fields use the existing LOW form label without persisting priority in fieldValues', () => {
    const fields = intakeReviewFields([...fixture().fields, { id: 'low-detail', name: 'LOW detail', type: 'select', required: true,
        options: ['routine'], parentId: 'priority', dependencyMap: { 'נמוכה-3': ['routine'], 'גבוהה-1': [] } }]);
    const draft = createIntakeDraft(fixture());
    assert.match(intakeDraftError(draft, fields), /LOW detail/);
    const next = updateIntakeDraft(draft, fields, 'low-detail', 'routine');
    assert.equal(next.fieldValues['low-detail'], 'routine');
    assert(!Object.hasOwn(next.fieldValues, 'priority'));
    assert.equal(intakeDraftError(next, fields), '');
});

test('Manual ticket detail includes configured managed IT-Zi fields even before source values exist', () => {
    const settings = { fields: fixture().fields, sections: [{ id: 'managed', title: 'IT-Zi', fields: fixture().fields.map(field => ({ id: field.id })) }] };
    assert(inquiryDetailLayout(settings, { fieldValues: { customerId: '123' } }).fields.some(field => field.ownerIntegration === 'ITZI'));
    assert(inquiryDetailLayout(settings, { fieldValues: { hostname: '' } }).fields.some(field => field.ownerIntegration === 'ITZI'));
    assert(inquiryDetailLayout(settings).fields.some(field => field.ownerIntegration === 'ITZI'), 'settings editor preview still sees all definitions');
});

test('Intake board API uses isolated routes and excludes Ticket/SLA filters', async () => {
    const calls = []; const api = createTicketBoardsApi(async (path, options) => { calls.push({ path, options }); return { data: {} }; });
    await api.getBoardItems({ roomId: 'room', boardType: 'INTAKE', query: { status: 'APPROVED', page: 2, search: 'TEST-PC', sortBy: 'receivedAt', slaStatus: 'overdue', createdBy: 'foreign' } });
    const url = new URL(calls[0].path, 'https://local.invalid');
    assert.equal(url.pathname, '/api/itzi/rooms/room/items');
    assert.equal(url.searchParams.get('status'), 'APPROVED');
    assert.equal(url.searchParams.get('page'), '2');
    assert(!url.searchParams.has('slaStatus')); assert(!url.searchParams.has('createdBy'));
    await api.updateBoardItemState({ roomId: 'room', boardType: 'INTAKE', itemId: 'intake', input: { isPinned: true }, ifMatch: '"3"' });
    assert.equal(calls[1].path, '/api/itzi/rooms/room/items/intake/state');
    assert.equal(calls[1].options.headers['If-Match'], '"3"');
});

test('Config/review APIs preserve the explicit null destination and versioned draft contract', async () => {
    const calls = []; const api = createItziApi(async (path, options) => { calls.push({ path, options }); return { data: {} }; });
    await api.saveConfig({ environmentId: 'env', input: { subEnvironmentId: null, roomId: null, expectedVersion: 3 } });
    assert.equal(calls[0].path, '/api/itzi/environments/env/config');
    assert.equal(calls[0].options.body.roomId, null);
    await api.approve({ id: 'intake', input: { expectedVersion: 2, routingVersion: 4, reviewDraft: createIntakeDraft(fixture()) } });
    assert.equal(calls[1].options.body.expectedVersion, 2);
    assert.equal(calls[1].options.body.routingVersion, 4);
    assert(!Object.hasOwn(calls[1].options.body, 'priority'));
    assert(!Object.hasOwn(calls[1].options.body, 'roomId'));
});

test('Select all traverses every filtered server page and uses Intake identities', async () => {
    const requests = []; const query = { search: 'network', status: 'PENDING', categoryId: 'cat', page: 9, limit: 1 };
    const rows = await loadAllMatchingBoardRows({ roomId: 'room', boardType: 'INTAKE', query, api: {
        async getBoardItems(request) {
            requests.push(request);
            return { data: { items: [boardItem({ ...fixture(), id: String(request.query.page).repeat(24) })], pagination: { totalPages: 2, totalItems: 2 } } };
        }
    } });
    assert.deepEqual(requests.map(request => request.query.page), [1, 2]);
    assert(requests.every(request => request.query.search === 'network' && request.query.status === 'PENDING' && request.query.categoryId === 'cat'));
    assert.equal(rows.length, 2); assert(rows.every(row => row.itemType === 'INTAKE' && !row.ticketId));
    assert.equal(query.page, 9);
});

test('Bulk board actions report partial conflicts and keep category state independent of Intake version', async () => {
    const first = adaptBoardItem(boardItem(fixture())); const second = { ...first, boardItemId: 'other' };
    const outcome = await updateSelectedBoardRows({ roomId: first.roomId, boardType: 'INTAKE', rows: [first, second], inputForRow: () => ({ isPinned: true }), api: {
        async updateBoardItemState(request) {
            assert.equal(request.ifMatch, '"3"');
            if (request.itemId === 'other') throw Object.assign(new Error('stale'), { status: 409 });
            return { data: { version: 4, isPinned: true, category: null } };
        }
    } });
    assert.equal(outcome.succeeded, 1); assert.equal(outcome.conflicts, 1); assert.deepEqual(outcome.failedIds, ['other']);
    const changed = replaceBoardItemState(first, { version: 4, isPinned: true, category: null });
    assert.equal(changed.version, 2); assert.equal(changed.boardStateVersion, 4); assert.equal(changed.intakeRequestId, first.intakeRequestId);
});
