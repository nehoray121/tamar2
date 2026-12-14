import { createIntakeDraft } from '../../itzi/domain/intakePresentation.js';

export const LIVE_MODES = Object.freeze({ OPEN_ONLY: 'OPEN_ONLY', PENDING_APPROVALS: 'PENDING_APPROVALS' });
export function liveMode(value = LIVE_MODES.OPEN_ONLY) {
    if (!Object.values(LIVE_MODES).includes(value)) throw new Error('מצב התצוגה הרצה שהתקבל מהשרת אינו תקין.');
    return value;
}
const text = value => typeof value === 'string' || typeof value === 'number' ? String(value) : '';
const timestamp = value => value && Number.isFinite(new Date(value).getTime()) ? new Date(value).getTime() : null;
const priority = value => ['CRITICAL', 'HIGH', 'MEDIUM', 'LOW'].includes(value) ? value : null;
const displayNumber = value => text(value) || 'לא נשמר';
const waiting = (request, source, roomId, since) => ({
    key: `${source}:${request.id}`, requestId: text(request.id), source, room: roomId,
    status: 'ממתינה לקליטה', isOpen: false, isPending: true,
    since: timestamp(since), created: timestamp(since), closed: null,
    // Ticket SLA and lack of an assignee are not approval-queue SLA rules.
    breached: false, breachMinutes: null, tech: null
});

export function adaptPendingApprovals({ roomId, transfers = [], intakes = [], rooms = [] }) {
    const names = new Map(rooms.map(room => [String(room.backendId || room.id), room.name]));
    const incoming = transfers.flatMap(item => {
        const request = item.transfer, ticket = item.ticket;
        if (!request?.id || !ticket || request.status !== 'PENDING_ACCEPTANCE'
            || String(request.destinationRoomId) !== roomId
            || (item.roomId && String(item.roomId) !== roomId)) return [];
        const fields = ticket.fieldValues || {};
        return [{ ...waiting(request, 'TRANSFER', roomId, request.initiatedAt),
            id: displayNumber(ticket.ticketNumber), idLabel: 'מספר פנייה',
            ticketId: text(ticket.id), subject: text(ticket.subject), desc: text(ticket.description),
            sourceLabel: 'מחדר אחר', type: 'מחדר אחר',
            actionLabel: 'נשלחה על ידי', actorName: text(request.initiatedBy?.displayName),
            sourceRoom: text(request.sourceRoomName || names.get(String(request.sourceRoomId)) || (String(item.sourceRoom?.id) === String(request.sourceRoomId) ? item.sourceRoom?.name : '')), sourceRoomId: text(request.sourceRoomId),
            reporter: text(fields.customerName), phone: text(fields.phone), email: text(fields.customerEmail),
            urgency: priority(ticket.priority)
        }];
    });
    const intake = intakes.flatMap(item => {
        const request = item.intake;
        if (!request?.id || request.status !== 'PENDING'
            || String(item.roomId || request.roomId) !== roomId
            || (request.roomId && String(request.roomId) !== roomId)) return [];
        const draft = createIntakeDraft(request);
        return [{ ...waiting(request, 'ITZI', roomId, request.receivedAt),
            id: displayNumber(request.externalRequestId), idLabel: 'מספר בקשה', ticketId: null,
            subject: text(draft.subject), desc: text(draft.description), sourceLabel: 'IT‑Zi', type: 'IT‑Zi',
            actionLabel: 'מגיש הבקשה', actorName: text(request.submittedByName),
            sourceRoom: '', reporter: text(draft.fieldValues.customerName),
            phone: text(draft.fieldValues.phone), email: text(draft.fieldValues.customerEmail),
            urgency: priority(request.effectivePriority)
        }];
    });
    return [...new Map([...incoming, ...intake].map(item => [item.key, item])).values()]
        .sort((a, b) => (a.since ?? Infinity) - (b.since ?? Infinity) || a.key.localeCompare(b.key));
}
