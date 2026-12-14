// Tamar historical field compatibility v1
import { availableFieldOptions } from './fieldDependencies.js';
import { hasCheckboxNotesValue } from './checkboxNotes.js';

const priorityValue = value => ({ CRITICAL: 'גבוהה-1', HIGH: 'גבוהה-1', MEDIUM: 'בינונית-2', LOW: 'נמוכה-3' }[value] || value);
const empty = value => value == null || value === '' || (Array.isArray(value) && !value.length);
export function ticketFieldRequired(field, policy, values = {}, priority) {
    if (['customerId', 'customerName', 'phone', 'priority', 'description'].includes(field.id)) return field.required;
    const rule = policy?.version === 1 && policy.required?.find(item => item.id === field.id);
    if (!rule) return false;
    const parent = rule.parentId === 'priority' ? priorityValue(priority) : values[rule.parentId];
    return !rule.parentId || rule.parentValues?.includes(String(parent ?? ''));
}

export function historicalValueLabel(field, value, values = {}) {
    if (hasCheckboxNotesValue(value)) return '';
    if (empty(value)) return '';
    let historical = field.historical;
    if (['select', 'multiselect', 'checkboxes'].includes(field.type) && field.id !== 'priority') {
        const options = availableFieldOptions(field, values);
        historical ||= (Array.isArray(value) ? value : [value]).some(item => !options.includes(item));
    }
    if (field.type === 'time') historical ||= typeof value !== 'string' || !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value);
    if (field.type === 'date') historical ||= typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)
        || !Number.isFinite(Date.parse(value)) || new Date(value).toISOString().slice(0, 10) !== value;
    if (['text', 'longtext', 'phone'].includes(field.type)) historical ||= typeof value !== 'string';
    return historical ? `ערך היסטורי: ${typeof value === 'object' ? JSON.stringify(value) : String(value)}` : '';
}

export function ticketDetailLayout(layout, settings, { fieldValues = {}, fieldValidationPolicy, priority, respectHidden = false } = {}) {
    const fields = layout.fields.map(field => ({ ...field,
        required: ticketFieldRequired(field, fieldValidationPolicy, fieldValues, priority) }));
    const byId = new Map(fields.map(field => [field.id, field]));
    const configured = new Map((settings.fields || []).filter(Boolean).map(field => [field.id, field]));
    for (const id of Object.keys(fieldValues)) {
        // Preserve the existing retired-email boundary; it is not an editable field.
        if (byId.has(id) || ['customerEmail', 'handler'].includes(id)) continue;
        const old = configured.get(id);
        const field = { id, name: old?.name || id, type: hasCheckboxNotesValue(fieldValues[id]) ? 'checkboxes' : 'text', historical: true, readOnly: true, required: false };
        fields.push(field); byId.set(id, field);
    }
    const sections = layout.sections.map(section => ({ ...section, fields: [...section.fields] }));
    const shown = new Set(sections.flatMap(section => section.fields.filter(item => respectHidden || item.visible !== false).map(item => item.id)));
    const missing = fields.filter(field => !shown.has(field.id) && (field.historical || field.showInDetails !== false));
    if (missing.length) sections.push({ id: 'ticket-preserved-fields', title: 'שדות נוספים בפנייה',
        fields: missing.map(field => ({ id: field.id, visible: true, width: 'חצי רוחב' })) });
    return { fields, sections };
}
