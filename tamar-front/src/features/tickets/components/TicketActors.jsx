import React from 'react';

export const missingActor = 'פרטי המבצע לא נשמרו';
const actorName = actor => actor?.displayName || missingActor;

export function TicketActors({ ticket, transfer, boardType, detail = false }) {
    const items = [];
    if (detail || !transfer) {
        if (detail || ticket.status !== 'CLOSED') items.push(['נפתחה על ידי', actorName(ticket.creator)]);
        if (detail && ticket.createdAt) items.push(['מועד הפתיחה', new Date(ticket.createdAt).toLocaleString('he-IL')]);
        if (!detail && ticket.status === 'CLOSED') items.push(['נסגרה על ידי', actorName(ticket.closure?.actor)]);
        if (ticket.reopenedAt) items.push(['נפתחה מחדש על ידי', actorName(ticket.reopenedBy)]);
    }
    if (transfer) {
        items.push(['נשלחה על ידי', actorName(transfer.initiatedBy)],
            ['מחדר', transfer.sourceRoomName || transfer.sourceRoomId], ['לחדר', transfer.destinationRoomName || transfer.destinationRoomId]);
        if (transfer.status === 'ACCEPTED' && (detail || boardType === 'EXTERNAL_RECEIVED')) {
            items.push(['התקבלה על ידי', actorName(transfer.acceptedBy)]);
        } else if (transfer.status === 'PENDING_ACCEPTANCE') items.push(['מצב הקבלה', 'ממתינה לקליטה']);
    }
    return <dl data-testid="ticket-action-actors" className="col-span-full flex flex-wrap gap-x-4 gap-y-1 text-xs inquiry-secondary-text">
        {items.map(([label, value]) => <div key={label}><dt className="inline font-bold">{label}: </dt><dd className="inline">{value}</dd></div>)}
    </dl>;
}
