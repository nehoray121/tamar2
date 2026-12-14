import { formatCheckboxNotes, hasCheckboxNotesValue } from '../../features/inquiries/domain/checkboxNotes.js';
import { priorityLabels } from '../../features/tickets/domain/ticketListAdapter.js';
import { applyDetailLabels, inquiryDetailReadLayout } from '../../features/inquiries/layout/inquiryDetailReadLayout.js';
import { ticketDetailLayout } from '../../features/inquiries/domain/historicalFields.js';

// Read-only presentation; does not mutate source values or configuration.
const icons = Object.freeze({
    priority: 'target', handler: 'users', customerId: 'search', treatment: 'check',
    description: 'list', location: 'location', phone: 'phone', status: 'activity',
    openDate: 'calendar', closingDate: 'calendar', network: 'globe'
});
const typeIcons = Object.freeze({ time: 'clock', checkboxes: 'list', date: 'calendar', datetime: 'calendar', phone: 'phone', user: 'user', link: 'link', longtext: 'list' });

const timestamp = new Intl.DateTimeFormat('he-IL', { timeZone: 'Asia/Jerusalem', dateStyle: 'short', timeStyle: 'medium' });
const formatTimestamp = value => {
    const date = value ? new Date(value) : null;
    return date && Number.isFinite(date.getTime()) ? timestamp.format(date) : '';
};
const actorName = actor => actor?.displayName || 'פרטי המבצע לא נשמרו';
const closureRole = {
    EXTERNAL_PROFESSIONAL: 'איש מקצוע (Operations)',
    EXTERNAL_REQUESTER: 'מבקש הפנייה (IT-Zi)'
};
const scopeName = (id, entities) => entities?.find(entity => (entity.backendId || entity.id) === id)?.name;

export function inquiryReadPresentation(settings, ticket, { values, transfer, hierarchy = {}, displayId, fieldValues }) {
    const { closure, reopenedAt } = ticket;
    const variants = {
        closed: ticket.status === 'CLOSED' && Boolean(closure),
        reopened: Boolean(reopenedAt),
        transfer: Boolean(transfer),
        accepted: transfer?.status === 'ACCEPTED',
        pending: transfer?.status === 'PENDING_ACCEPTANCE'
    };
    const closer = actorName(closure?.actor);
    const role = closureRole[closure?.actor?.kind];
    const roomName = id => id && (scopeName(id, hierarchy.rooms)
        || (id === transfer?.sourceRoomId && transfer?.sourceRoomName)
        || (id === transfer?.destinationRoomId && transfer?.destinationRoomName) || id);
    const metadataValues = {
        ticketNumber: ticket.ticketNumber || displayId,
        subject: ticket.subject,
        status: ticket.status === 'CLOSED' ? 'סגורה' : reopenedAt ? 'נפתחה מחדש' : 'פתוחה',
        createdBy: actorName(ticket.creator),
        openDate: ticket.createdAt,
        updatedAt: ticket.updatedAt,
        closedBy: role && role !== closer ? `${closer} · ${role}` : closer,
        closingDate: closure?.closedAt || 'לא זמין',
        closureSummary: closure?.summary || 'לא הוזן סיכום',
        reopenedBy: actorName(ticket.reopenedBy),
        reopenedAt,
        originalRoomId: roomName(ticket.originalRoomId),
        currentRoomId: roomName(ticket.currentRoomId),
        environmentId: scopeName(ticket.environmentId, hierarchy.environments) || ticket.environmentId,
        subEnvironmentId: scopeName(ticket.subEnvironmentId, hierarchy.subEnvironments) || ticket.subEnvironmentId,
        systemId: scopeName(ticket.systemId, hierarchy.systems) || ticket.systemId,
        activeAssignees: (ticket.activeAssignees || []).map(person => person.displayName).filter(Boolean),
        initiatedBy: actorName(transfer?.initiatedBy),
        sourceRoomId: transfer?.sourceRoomName || transfer?.sourceRoomId,
        destinationRoomId: transfer?.destinationRoomName || transfer?.destinationRoomId,
        acceptedBy: actorName(transfer?.acceptedBy),
        transferStatus: 'ממתינה לקליטה'
    };
    const layout = ticketDetailLayout(inquiryDetailReadLayout(settings), settings, {
        fieldValues, fieldValidationPolicy: ticket.fieldValidationPolicy, priority: ticket.priority, respectHidden: true
    });
    const available = new Set(layout.fields.filter(field => !field.when || variants[field.when]).map(field => field.id));
    return {
        fields: applyDetailLabels(layout.fields, layout.sections),
        sections: layout.sections.map(section => ({ ...section, fields: section.fields.filter(item => available.has(item.id)) })),
        values: {
            ...values,
            ...Object.fromEntries(layout.fields.filter(field => field.isDefault && field.readOnly && Object.hasOwn(metadataValues, field.id))
                .map(field => [field.id, metadataValues[field.id]]))
        }
    };
}

export const detailDisplayValue = (field, value) => {
    if (hasCheckboxNotesValue(value)) return formatCheckboxNotes(value).join(', ') || '—';
    if (Array.isArray(value)) return value.map((item) => String(item)).join(', ') || '—';
    if (value === null || value === undefined || value === '') {
        return field.type === 'link' && field.linkConfig?.label ? field.linkConfig.label : '—';
    }
    const text = String(value);
    if (field.id === 'priority') return priorityLabels[text] || text;
    if (field.type === 'datetime') return formatTimestamp(value) || text;
    // Display the calendar date without UTC/local time-zone conversion.
    if (field.type === 'date' && /^\d{4}-\d{2}-\d{2}$/.test(text)) {
        const [year, month, day] = text.split('-');
        return `${day}/${month}/${year}`;
    }
    return text;
};

export const detailFieldIcon = (field) => icons[field.id] || typeIcons[field.type] || 'filePlus';
