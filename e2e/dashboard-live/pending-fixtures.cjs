// Synthetic DTOs only. These are never loaded by the application bundle or DB.
const roomId = 'aaaaaaaaaaaaaaaaaaaaaaaa', sourceId = 'bbbbbbbbbbbbbbbbbbbbbbbb';
const rooms = [{ id: roomId, name: 'תמיכה טכנית — סביבת בדיקה' }, { id: sourceId, name: 'תשתיות ותקשורת' }];
const stamp = minutes => new Date(Date.now() - minutes * 60000).toISOString();
function transfer(n = 1) {
    return { roomId, itemType: 'TRANSFER', boardType: 'EXTERNAL_RECEIVED',
        transfer: { id: 'transfer-' + n, status: 'PENDING_ACCEPTANCE', sourceRoomId: sourceId, destinationRoomId: roomId, initiatedAt: stamp(85 + n) },
        ticket: { id: 'ticket-' + n, ticketNumber: 'TAMAR-QA-' + String(n).padStart(4, '0'), currentRoomId: sourceId,
            subject: n === 1 ? 'חיבור הרשת מתנתק' : 'בקשת העברה לבדיקת ציוד ' + n,
            description: 'בקשת בדיקה סינתטית: חיבור הרשת בעמדת השירות מתנתק לסירוגין. נדרשת בדיקת תשתית בחדר היעד.',
            status: 'OPEN', priority: 'HIGH', createdAt: '2020-01-01T08:00:00Z',
            fieldValues: { customerName: 'דנה לוי — בדיקה', phone: '0500000000', customerEmail: 'qa@example.invalid' } } };
}
function intake(n = 1) {
    return { roomId, itemType: 'INTAKE', boardType: 'INTAKE', intake: { id: 'intake-' + n, externalRequestId: 'ITZI-QA-' + String(n).padStart(4, '0'),
        roomId, status: 'PENDING', receivedAt: stamp(25 + n), effectivePriority: 'LOW',
        rawPayload: { subject: n === 1 ? 'גישה לתיקייה משותפת' : 'בקשת הרשאה לבדיקת מערכת ' + n,
            description: 'בקשת בדיקה סינתטית שהתקבלה מ־IT‑Zi: חסרה הרשאת קריאה לתיקייה המשותפת. הבקשה טרם אושרה וטרם נוצרה פנייה.',
            requester: { displayName: 'אורי כהן — בדיקה', phone: '0520000000' } } } };
}
const ticket = (n, status = 'open') => ({ id: 'OPEN-QA-' + n, ticketId: 'open-' + n, currentRoomId: roomId, status, priorityKey: n === 1 ? 'HIGH' : 'MEDIUM',
    subject: n === 1 ? 'מדפסת המחלקה אינה מגיבה' : 'בדיקת הרשאות לתוכנה', description: 'פנייה רגילה סינתטית לבדיקת מצב הפניות הפתוחות.',
    createdAt: stamp(45 + n), closedAt: status === 'closed' ? stamp(10) : null, assignee: n === 1 ? 'נציג בדיקה' : 'לא משויך',
    exportValues: { phone: '0500000000', customerName: 'פונה בדיקה', description: 'פנייה רגילה סינתטית לבדיקת מצב הפניות הפתוחות.' }, sla: { status: 'within', remainingMs: 3600000 } });
function dashboard(mode, tickets = [ticket(1), ticket(2), ticket(3, 'closed')], selectedRoom = roomId) {
    return { ...(mode ? { liveDashboardMode: mode } : {}), metrics: { total: tickets.length, open: tickets.filter(t => t.status === 'open').length, closed: tickets.filter(t => t.status === 'closed').length },
        trend: [{ label: 'נתוני בדיקה', sortKey: '2026-11', total: tickets.length, items: tickets }], categoryTrend: [], priorityData: [], workload: [], attention: [], inquiries: tickets,
        exportSchema: { version: 1, rooms: [{ id: selectedRoom, room: rooms[0].name, environment: 'סביבת בדיקה', subEnvironment: 'נתונים סינתטיים', fields: ['phone', 'customerName', 'description'].map(id => ({ id })) }] } };
}
module.exports = { roomId, sourceId, rooms, transfer, intake, ticket, dashboard };
