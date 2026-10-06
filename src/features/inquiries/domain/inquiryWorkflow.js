// Async work may finish after a room change, a new draft, or unmount.
// Tokens identify the draft that initiated it, never the currently visible room.
export function createInquiryWorkflowGuard() {
    let key;
    let revision = 0;
    return {
        enter(nextKey) {
            if (key !== nextKey) { key = nextKey; revision += 1; }
        },
        capture: () => ({ key, revision }),
        invalidate() { revision += 1; },
        isCurrent: (scope) => Boolean(scope && scope.key === key && scope.revision === revision)
    };
}

export const customerHistoryItem = (ticket, priorityLabels) => ({
    id: String(ticket.id),
    ticketNumber: ticket.ticketNumber || String(ticket.id),
    status: ticket.status === 'CLOSED' ? 'סגורה' : 'פתוחה',
    priority: priorityLabels[ticket.priority] || 'בינונית',
    description: ticket.description || ticket.subject || 'ללא תיאור'
});

export const historyLoadError = (error) => {
    const status = error?.status || error?.statusCode;
    if (status === 403) return 'אין הרשאה לצפות בפנייה זו.';
    if (status === 404) return 'הפנייה אינה זמינה או נמחקה.';
    return error?.message || 'לא ניתן לטעון את הפניות. נסו שוב.';
};
