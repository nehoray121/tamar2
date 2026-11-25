// Ticket lifecycle and individual transfer state are deliberately separate.
// These are display values, never writable system fields or permissions.
export const ticketWorkflowLabels = Object.freeze({
    pending: 'מחכה לאישור',
    processing: 'מחכה לטיפול בחדר הנוכחי',
    done: 'הפנייה נסגרה',
    reopened: 'הפנייה נפתחה מחדש',
    cancelled: 'ההעברה בוטלה'
});

export const getTicketWorkflowBadges = (ticket) => {
    const state = String(ticket?.status || ticket?.ticket?.status || '').toUpperCase();
    const externalState = ticket?.externalState || ticket?.transfer?.externalState;
    const transferState = ({ PENDING: 'pending', PROCESSING: 'processing',
        DONE: 'done', CANCELLED: 'cancelled' })[externalState]
        || ticket?.submissionStatus;
    // The canonical ticket takes precedence over an old transfer projection.
    if (state === 'CLOSED') {
        return transferState === 'cancelled' ? ['done', 'cancelled'] : ['done'];
    }
    const badges = [];
    const reopenedAt = ticket?.reopenedAt || ticket?.ticket?.reopenedAt;
    if (state === 'OPEN' && reopenedAt && Number.isFinite(new Date(reopenedAt).getTime())) {
        badges.push('reopened');
    }
    if (['pending', 'processing', 'cancelled'].includes(transferState)) badges.push(transferState);
    // A stale DONE transfer cannot make a reopened canonical ticket look closed.
    if (!state && transferState === 'done') badges.push('done');
    return badges;
};

export const getTicketWorkflowLabel = (ticket) => {
    const badges = getTicketWorkflowBadges(ticket);
    return badges.length ? badges.map((key) => ticketWorkflowLabels[key]).join(' · ') : 'פתוחה';
};
