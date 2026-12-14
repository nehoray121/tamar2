// Adapter for the authorized dashboard/export contract. Demo SLA/assignment rules
// deliberately do not belong here; the server owns status, assignment and SLA.
import { adaptPendingApprovals, liveMode } from './pendingApprovals.js';
export const TZ = 'Asia/Jerusalem';
export const MINUTE = 60000;
export const PRIORITY_RANK = { CRITICAL: 4, HIGH: 3, MEDIUM: 2, LOW: 1 };
export const PRIORITY_LABEL = { LOW: 'נמוכה', MEDIUM: 'בינונית', HIGH: 'גבוהה', CRITICAL: 'קריטית' };
export const PRIORITY_COLOR = { CRITICAL: 'var(--err)', HIGH: 'var(--warn)', MEDIUM: 'var(--ac)', LOW: 'var(--tx2)' };
export const STATUS_COLOR = { 'פתוחה': 'var(--ac)', 'חדשה': 'var(--ac)', 'בטיפול': 'var(--ok)', 'ממתינה למשתמש': 'var(--warn)', 'ממתינה לספק': 'var(--tx2)', 'ממתינה לקליטה': 'var(--warn)' };
const text = value => typeof value === 'string' || typeof value === 'number' ? String(value) : '';
const timestamp = value => value && Number.isFinite(new Date(value).getTime()) ? new Date(value).getTime() : null;
const israelDay = new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' });
export const dayInIsrael = value => israelDay.format(value);
export function duration(minutes) {
    if (minutes < 1) return 'ממש עכשיו';
    if (minutes < 60) {
        const count = Math.floor(minutes);
        return count === 1 ? 'דקה' : count + ' דקות';
    }
    if (minutes < 1440) {
        const hours = Math.floor(minutes / 60);
        return hours === 1 ? 'שעה' : hours === 2 ? 'שעתיים' : hours + ' שעות';
    }
    const days = Math.floor(minutes / 1440);
    return days === 1 ? 'יום' : days === 2 ? 'יומיים' : days + ' ימים';
}
export const timeInIsrael = value => new Date(value).toLocaleTimeString('he-IL', { timeZone: TZ, hour12: false });

export function adaptLiveBoard(payload, room, pending = [], transfers = [], rooms = []) {
    const roomId = String(room.backendId || room.id);
    const schema = payload.exportSchema?.rooms?.find(item => String(item.id) === roomId);
    const fields = new Set((schema?.fields || []).map(field => field.id));
    // trend is complete; inquiries is an intentionally limited legacy response.
    if (!Array.isArray(payload.trend)) throw new Error('לא התקבלה רשימת פניות מלאה מהשרת.');
    const rows = [...new Map(payload.trend.flatMap(group => group.items || []).map(item => [item.ticketId || item.id, item])).values()];
    return {
        mode: liveMode(payload.liveDashboardMode),
        room: { id: roomId, name: room.name, path: ['מערכת תמר', schema?.environment, schema?.subEnvironment].filter(Boolean).join(' · ') },
        tickets: rows.filter(row => String(row.currentRoomId) === roomId).map(row => ({
            key: String(row.ticketId || row.id), id: text(row.id), room: roomId,
            subject: text(row.subject), desc: fields.has('description') ? text(row.exportValues?.description ?? row.description) : '',
            actionLabel: 'נפתחה על ידי', actorName: text(row.requester),
            reporter: fields.has('customerName') ? text(row.exportValues?.customerName) : '',
            phone: fields.has('phone') ? text(row.exportValues?.phone) : '',
            tech: row.assignee && row.assignee !== 'לא משויך' ? text(row.assignee) : null,
            // OPEN does not imply a made-up "new" or "in progress" workflow state.
            status: row.status === 'open' ? 'פתוחה' : row.status === 'closed' ? 'סגורה' : text(row.status),
            isOpen: row.status === 'open', urgency: row.priorityKey,
            created: timestamp(row.createdAt), closed: timestamp(row.closedAt),
            nearDeadline: row.sla?.status === 'near',
            dueWithinAttentionWindow: row.sla?.dueWithinAttentionWindow === true,
            breached: row.sla?.status === 'breached',
            breachMinutes: row.sla?.status === 'breached' && Number.isFinite(row.sla.remainingMs) ? Math.max(0, -row.sla.remainingMs / MINUTE) : null
        })),
        pending: adaptPendingApprovals({ roomId, transfers, intakes: pending, rooms })
    };
}

export function boardPopulation(snapshot, now) {
    const tickets = snapshot?.tickets || [], today = dayInIsrael(now);
    return {
        open: tickets.filter(ticket => ticket.isOpen).sort((a, b) => (PRIORITY_RANK[b.urgency] || 0) - (PRIORITY_RANK[a.urgency] || 0) || (a.created || 0) - (b.created || 0) || a.id.localeCompare(b.id)),
        pending: snapshot?.pending || [],
        opened: tickets.filter(ticket => ticket.created !== null && dayInIsrael(ticket.created) === today).length,
        closed: tickets.filter(ticket => !ticket.isOpen && ticket.closed !== null && dayInIsrael(ticket.closed) === today).length
    };
}

export function attentionItems(open, pending, now) {
    const rows = [];
    for (const ticket of open) {
        const reasons = []; let rank = 0;
        if (ticket.urgency === 'CRITICAL') { reasons.push(['קריטית', 'var(--err)']); rank = 5; }
        if (ticket.breached) { reasons.push([ticket.breachMinutes === null ? 'חריגת SLA' : 'חריגה של ' + duration(ticket.breachMinutes), 'var(--err)']); rank = Math.max(rank, 4); }
        if (ticket.dueWithinAttentionWindow) { reasons.push(['עד שעתיים לסיום SLA', 'var(--warn)']); rank = Math.max(rank, 3); }
        if (!ticket.tech) { reasons.push(['ללא מטפל', 'var(--warn)']); rank = Math.max(rank, 2); }
        if (reasons.length) rows.push({ key: ticket.key, id: ticket.id, subject: ticket.subject, reasons, rank, since: ticket.created });
    }
    for (const request of pending) {
        // Age is descriptive only; do not apply the demo's arbitrary 60m SLA.
        rows.push({ key: 'pending:' + request.key, id: request.id, source: request.source, sourceRoom: request.sourceRoom, idLabel: request.idLabel, subject: request.type + ' · ' + request.subject, pendingSubject: request.subject,
            reasons: request.reasons || [['ממתינה לקליטה', 'var(--warn)']], rank: request.rank || 1, since: request.since, waitingSince: request.since });
    }
    return rows.sort((a, b) => b.rank - a.rank || a.since - b.since);
}

export function connectionState({ lastOk, connected, apiDown, error, now }) {
    if (apiDown) return ['down', 'השרת אינו זמין'];
    if (!lastOk) return error ? ['down', 'הנתונים אינם זמינים'] : ['retry', 'מתחבר…'];
    const age = now - lastOk;
    if (age >= 300000) return ['down', 'הנתונים אינם זמינים'];
    if (age >= 60000) return ['stale', 'הנתונים אינם עדכניים'];
    if (error) return ['retry', 'עדכון הנתונים נכשל'];
    return connected ? ['ok', 'עדכונים חיים מחוברים'] : ['retry', 'רענון תקופתי'];
}
