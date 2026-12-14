import { formatCheckboxNotes, hasCheckboxNotesValue } from '../domain/checkboxNotes.js';
import { inquirySystemControls } from '../domain/inquirySystemControls.js';
import { legacyInquiryFields } from '../../settings/constants/settingsDefaults.js';
import { isRetiredSystemField } from '../../settings/utils/retiredSystemFields.js';
import { getTicketWorkflowLabel } from '../../tickets/utils/ticketWorkflowStatus.js';
import { INTAKE_STATUS_LABELS } from '../../itzi/domain/intakePresentation.js';

// Presentation metadata only. These definitions never enter settings.fields or
// the creation validator. IDs below refer to existing Ticket/board DTO values.
export const inquiryNumberColumn = Object.freeze({ id: 'ticketNumber', name: 'מספר פנייה' });
export const inquiryTableSystemFields = [
    ...Object.values(inquirySystemControls),
    ...legacyInquiryFields.filter(field => ['status', 'openDate', 'closingDate'].includes(field.id)),
    { id: 'subject', name: 'נושא', type: 'text', required: true },
    { id: 'createdBy', name: 'פותח פנייה', type: 'text' },
    { id: 'closedBy', name: 'נסגרה על ידי', type: 'text' },
    { id: 'closureSummary', name: 'סיכום טיפול פנימי', type: 'longtext' }
];
const systemIds = new Set(inquiryTableSystemFields.map(field => field.id));
const fieldVisible = field => field.active !== false && field.visible !== false;
export const tableWidthOptions = { auto: 'אוטומטי', compact: 'צר', medium: 'בינוני', wide: 'רחב' };
// Widths are relative, so configured columns share the existing row width.
// A minimum is used only when the screen cannot contain the cells and actions.
export const tableColumnTrack = width => `minmax(0, ${{ compact: .75, medium: 1.25, wide: 2 }[width] || 1}fr)`;
export const tableColumnMinimum = width => ({ compact: 56, medium: 80, wide: 112 }[width] || 72);
export function inquiryCreatorName(value) {
    const words = String(value ?? '').trim().split(/\s+/u).filter(Boolean);
    return { full: words.join(' '), short: words.slice(0, 2).join(' ') + (words.length > 2 ? '...' : '') };
}

export function inquiryTableFields({ fields = [], general } = {}) {
    const configured = new Map(fields.filter(field => field?.id && field.id !== inquiryNumberColumn.id && !isRetiredSystemField(field)).map(field => [field.id, field]));
    return [
        ...inquiryTableSystemFields.map(field => ({ ...field, ...configured.get(field.id), id: field.id,
            type: field.type, required: field.required, isSystem: true, active: true, visible: true, showInRow: true,
            name: (field.id === 'description' && general?.incidentDescription?.label?.trim?.())
                || configured.get(field.id)?.name?.trim?.() || field.name })),
        ...[...configured.values()].filter(field => !systemIds.has(field.id))
    ];
}

export function availableInquiryTableColumns(catalog, selectedIds, canEditManagedFields) {
    const selected = new Set(selectedIds);
    return catalog.filter(field => !selected.has(field.id)
        && fieldVisible(field)
        && (canEditManagedFields || field.ownerIntegration !== 'ITZI'));
}

export function normalizeTableFieldIds(ids, fields) {
    const valid = new Set(fields.map(field => field.id));
    return [...new Set((Array.isArray(ids) ? ids : []).filter(id => id !== inquiryNumberColumn.id && valid.has(id)))];
}

export function normalizeTableColumnSettings(settings) {
    if (!settings || typeof settings !== 'object' || Array.isArray(settings)) return {};
    return Object.fromEntries(Object.entries(settings).filter(([id, value]) => id !== inquiryNumberColumn.id && !['__proto__', 'constructor', 'prototype'].includes(id) && value && typeof value === 'object' && !Array.isArray(value)).map(([id, value]) => [id, {
        ...(typeof value.title === 'string' ? { title: value.title.slice(0, 120) } : {}),
        width: Object.hasOwn(tableWidthOptions, value.width) ? value.width : 'auto',
        visible: value.visible !== false,
        wrap: value.wrap === true
    }]));
}

export function resolveInquiryTableColumns({ fields, general, tableFields, tableColumnSettings } = {}) {
    const catalog = inquiryTableFields({ fields, general });
    const byId = new Map(catalog.map(field => [field.id, field]));
    const settings = normalizeTableColumnSettings(tableColumnSettings);
    return normalizeTableFieldIds(tableFields ?? ['priority', 'phone', 'openDate'], catalog)
        .map(id => byId.get(id))
        .filter(field => fieldVisible(field) && settings[field.id]?.visible !== false)
        .map(field => {
            const config = settings[field.id];
            return { ...field, ...config, name: config?.title?.trim() || field.name };
        });
}

const date = value => value && !Number.isNaN(new Date(value).getTime()) ? new Date(value).toLocaleDateString('he-IL') : '';
export function inquiryTableValue(row, field) {
    const id = typeof field === 'string' ? field : field?.id;
    const ticket = row.ticket || {};
    if (id === 'priority') return row.priority;
    if (id === 'customerId') return row.customerId ?? row.fieldValues?.customerId;
    if (id === 'customerName') return row.fieldValues?.customerName ?? row.customerName;
    if (id === 'phone') return row.phone ?? row.fieldValues?.phone;
    if (id === 'description') return row.description ?? ticket.description;
    if (id === 'subject') return ticket.subject ?? row.name;
    if (id === 'createdBy') return ticket.creator?.displayName;
    if (id === 'closedBy') return ticket.closure?.actor?.displayName;
    if (id === 'closureSummary') return ticket.closure?.summary;
    if (id === 'status') return row.itemType === 'INTAKE' ? INTAKE_STATUS_LABELS[row.status] : getTicketWorkflowLabel(row);
    // Transfers have their own event date. Opening date always belongs to the inquiry.
    if (id === 'openDate') return row.itemType === 'INTAKE' ? row.date : date(ticket.createdAt || row.createdAt) || row.date;
    if (id === 'closingDate') return date(ticket.closure?.closedAt || row.closedAt) || 'טרם נסגר';
    const value = row.fieldValues?.[id];
    return hasCheckboxNotesValue(value) ? formatCheckboxNotes(value) : value ?? '';
}
