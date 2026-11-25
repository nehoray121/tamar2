import { test } from 'node:test';
import assert from 'node:assert/strict';
import { adaptLiveBoard, boardPopulation, attentionItems } from '../../tamar-front/src/features/dashboard/live/liveBoardModel.js';
import { adaptPendingApprovals, liveMode } from '../../tamar-front/src/features/dashboard/live/pendingApprovals.js';

const room = { id: 'target', name: 'יעד' };
const transfer = (overrides = {}) => ({ roomId: 'target', transfer: { id: 'same-id', status: 'PENDING_ACCEPTANCE', sourceRoomId: 'source', destinationRoomId: 'target', initiatedAt: '2026-11-01T09:00:00Z', ...overrides },
    ticket: { id: 'ticket-1', ticketNumber: 'TAMAR-101', currentRoomId: 'source', createdAt: '2020-01-01', subject: 'תקלה ברשת', description: 'בדיקת חיבור', priority: 'HIGH', sla: { status: 'breached' }, fieldValues: { customerName: 'נועה', phone: '0500000001' } } });
const intake = (overrides = {}) => ({ roomId: 'target', intake: { id: 'same-id', roomId: 'target', status: 'PENDING', externalRequestId: 'ITZI-101', receivedAt: '2026-11-01T10:00:00Z', effectivePriority: 'LOW',
    rawPayload: { subject: 'מדפסת', description: 'הדפסה לא יוצאת', requester: { displayName: 'דנה', phone: '0500000002' } }, reviewDraft: { subject: 'מדפסת קומת כניסה' }, ...overrides } });
const adapt = (transfers = [], intakes = []) => adaptPendingApprovals({ roomId: room.id, transfers, intakes, rooms: [{ id: 'source', name: 'חדר המקור' }] });

test('target approval queue includes a transfer while the ticket still belongs to its source', () => {
    const [item] = adapt([transfer()]);
    assert.equal(item.ticketId, 'ticket-1'); assert.equal(item.id, 'TAMAR-101');
    assert.equal(item.sourceRoom, 'חדר המקור'); assert.equal(item.sourceLabel, 'מחדר אחר');
    assert.equal(item.since, Date.parse('2026-11-01T09:00:00Z'));
    assert.equal(item.reporter, 'נועה'); assert.equal(item.phone, '0500000001');
    assert.equal(item.breached, false);
});
test('outgoing, accepted, cancelled and other-room requests are excluded by request status and destination', () => {
    assert.equal(adapt([transfer({ destinationRoomId: 'other' }), transfer({ status: 'ACCEPTED' }), transfer({ status: 'CANCELLED' })]).length, 0);
    assert.equal(adapt([], [intake({ roomId: 'other' }), intake({ status: 'APPROVED' }), intake({ status: 'REJECTED' })]).length, 0);
});
test('both sources deduplicate by source and request identity, not ticket identity or display number', () => {
    const items = adapt([transfer(), transfer()], [intake(), intake()]);
    assert.deepEqual(items.map(item => item.key), ['TRANSFER:same-id', 'ITZI:same-id']);
    assert.equal(items[1].ticketId, null); assert.equal(items[1].idLabel, 'מספר בקשה');
    assert.equal(items[1].subject, 'מדפסת קומת כניסה'); assert.equal(items[1].desc, 'הדפסה לא יוצאת');
    assert.equal(items[1].reporter, 'דנה'); assert.equal(items[1].phone, '0500000002');
});
test('blank reviewed values, missing IDs/dates/priorities and unapproved IT-Zi identity are not invented', () => {
    const [item] = adapt([], [intake({ externalRequestId: '', receivedAt: null, effectivePriority: undefined, reviewDraft: { subject: '', fieldValues: { customerName: '', phone: '' } } })]);
    assert.equal(item.id, 'same-id'); assert.equal(item.created, null); assert.equal(item.urgency, null);
    assert.equal(item.subject, ''); assert.equal(item.reporter, ''); assert.equal(item.phone, '');
    assert.equal(adapt([], [intake({ id: '' })]).length, 0);
});
test('open/closed/today metrics remain ticket metrics when both approval queues are populated', () => {
    const payload = { liveDashboardMode: 'PENDING_APPROVALS', trend: [{ items: [{ id: 'TAMAR-201', ticketId: 't2', currentRoomId: 'target', status: 'open', createdAt: '2026-11-01T07:00:00Z' }] }] };
    const snapshot = adaptLiveBoard(payload, room, [intake()], [transfer()]);
    const population = boardPopulation(snapshot, Date.parse('2026-11-01T12:00:00Z'));
    assert.equal(snapshot.mode, 'PENDING_APPROVALS'); assert.equal(population.open.length, 1);
    assert.equal(population.opened, 1); assert.equal(population.closed, 0); assert.equal(population.pending.length, 2);
    const attention = attentionItems([], population.pending);
    assert.equal(attention.length, 2);
    assert.ok(attention.every(item => item.rank === 1 && !item.reasons.some(([label]) => label.includes('SLA'))));
});
test('the default is open-only and an unsupported server mode fails closed', () => {
    assert.equal(liveMode(), 'OPEN_ONLY'); assert.throws(() => liveMode('ALL'));
});
