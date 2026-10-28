export const targetKey = (target) => target ? `${target.type}:${target.id}` : '';
export const operationsTarget = (item) => {
    if (!item) return null;
    const type = item.itemType === 'INTAKE' || item.intakeRequestId ? 'intake' : 'inquiry';
    const id = type === 'intake' ? item.intakeRequestId || item.id : item.ticketId || item.ticket?.id || item.id;
    return id ? { type, id: String(id) } : null;
};
export const uniqueTargets = (targets) => [...new Map(targets.filter(Boolean).map(target => [targetKey(target), target])).values()];
export const activityPresentation = (summary, connected) => {
    if (!summary || !summary.linked) return { visible: false };
    const available = summary.available === true;
    const current = available && connected;
    const total = available ? summary.totalUniqueProfessionals : null;
    return {
        visible: true,
        count: current ? summary.activeCount : '—',
        live: current && summary.activeCount > 0,
        total,
        label: !available ? 'פעילות Operations אינה זמינה — טרם נאסף מידע' : !connected
            ? `פעילות Operations אינה עדכנית · ${total} אנשי מקצוע צפו בסך הכול`
            : `Operations · ${summary.activeCount} פעילים כעת · ${total} אנשי מקצוע צפו בסך הכול`
    };
};
export const reportLabel = (report) => report.kind === 'ISSUE_REPORT' ? 'פירוט התקלה המלא'
    : report.isCurrentTreatmentCycle === false ? 'פירוט הטיפול המלא — מחזור טיפול קודם' : 'פירוט הטיפול המלא';
