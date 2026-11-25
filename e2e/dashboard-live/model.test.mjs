import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { adaptLiveBoard, boardPopulation, connectionState, attentionItems, duration } from '../../tamar-front/src/features/dashboard/live/liveBoardModel.js';
const room = { id: 'r1', name: 'חדר' };
test('waiting time uses completed units, including Hebrew singular and dual', () => {
    assert.deepEqual([0, 1, 59.99, 60, 125, 181, 1440, 2880].map(duration),
        ['ממש עכשיו', 'דקה', '59 דקות', 'שעה', 'שעתיים', '3 שעות', 'יום', 'יומיים']);
});
const row = { ticketId: '1', id: 'TAMAR-1', currentRoomId: 'r1', status: 'open', priorityKey: 'CRITICAL', assignee: 'לא משויך', createdAt: '2026-10-28T23:30:00Z', closedAt: null, description: 'hidden', requester: 'creator is not customer', phone: 'legacy fake value', exportValues: { customerName: '<img onerror=alert(1)>', phone: '0501234567' }, sla: { status: 'within', remainingMs: 1000 } };
const payload = { trend: [{ items: [row] }], exportSchema: { rooms: [{ id: 'r1', fields: [{ id: 'customerName' }, { id: 'phone' }] }] } };
test('approved stylesheet remains byte-for-byte identical to the supplied HTML style block', () => {
    const original = fs.readFileSync(new URL('./fixtures/approved-board.html', import.meta.url), 'utf8').match(/<style>([\s\S]*?)<\/style>/)[1];
    assert.equal(fs.readFileSync(new URL('../../tamar-front/src/features/dashboard/live/approvedBoard.css', import.meta.url), 'utf8'), original);
});
test('room scope, deduplication, canonical status, visible fields, assignment and authoritative SLA', () => {
    const data = adaptLiveBoard({ ...payload, trend: [{ items: [row, row, { ...row, ticketId: '2', currentRoomId: 'r2' }] }] }, room);
    assert.equal(data.tickets.length, 1);
    assert.equal(data.tickets[0].status, 'פתוחה');
    assert.equal(data.tickets[0].tech, null);
    assert.equal(data.tickets[0].reporter, '<img onerror=alert(1)>');
    assert.equal(data.tickets[0].phone, '0501234567');
    assert.equal(data.tickets[0].desc, '');
    assert.equal(data.tickets[0].breached, false); // Old/critical is not an SLA rule.
    assert.equal(adaptLiveBoard({ trend: payload.trend }, room).tickets[0].phone, '');
    assert.throws(() => adaptLiveBoard({ inquiries: [row] }, room), /רשימת פניות מלאה/);
});
test('Israeli midnight and missing dates, open/closed canonical states', () => {
    const data = adaptLiveBoard({ ...payload, trend: [{ items: [row, { ...row, ticketId: 'closed', status: 'closed', closedAt: '2026-10-28T22:15:00Z' }, { ...row, ticketId: 'missing', createdAt: null }] }] }, room);
    const counts = boardPopulation(data, Date.parse('2026-10-29T00:00:00Z'));
    assert.equal(counts.opened, 2); assert.equal(counts.closed, 1); assert.equal(counts.open.length, 2);
});
test('intake scope/status and no demo 60-minute escalation', () => {
    const pending = ['PENDING', 'APPROVED'].map((status, i) => ({ roomId: 'r1', intake: { id: String(i), externalRequestId: 'REQ-' + i, status, receivedAt: '2026-01-01', reviewDraft: { subject: 'reviewed' }, rawPayload: { subject: 'original' } } }));
    const result = adaptLiveBoard(payload, room, pending);
    assert.equal(result.pending.length, 1); assert.equal(result.pending[0].subject, 'reviewed');
    const [item] = attentionItems([], result.pending, Date.now());
    assert.equal(item.rank, 1); assert.equal(item.reasons.length, 1);
});
test('connection cannot claim success without both transport and fresh authorized read', () => {
    assert.equal(connectionState({ lastOk: 1000, connected: false, now: 2000 })[0], 'retry');
    assert.equal(connectionState({ lastOk: 1000, connected: true, error: 'failed', now: 2000 })[0], 'retry');
    assert.equal(connectionState({ lastOk: 1000, connected: true, now: 62000 })[0], 'stale');
    assert.equal(connectionState({ lastOk: 1000, connected: true, now: 302000 })[0], 'down');
    assert.equal(connectionState({ lastOk: 1000, connected: true, now: 2000 })[0], 'ok');
});
