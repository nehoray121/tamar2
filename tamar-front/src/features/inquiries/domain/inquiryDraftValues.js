import { hasCheckboxNotesValue } from './checkboxNotes.js';
// Restore only controls that exist in the current form.
export const restoreInquiryDraftValues = (defaults, saved = {}) => Object.fromEntries(
    Object.entries(defaults).map(([id, value]) => [
        id,
        saved && Object.hasOwn(saved, id) ? saved[id] : value
    ])
);

export function acceptsInquiryFieldValue(field, value) {
    if (field.type === 'link') return false;
    if (field.type === 'checkboxes' && hasCheckboxNotesValue(value)) {
        const notes = field.checkboxNotes;
        return notes?.enabled === true && value.checkboxChoices.every(row => Array.isArray(row) && row.length === 4
            && notes.options.some(option => option.id === row[0]) && (!row[2] || notes.values.includes(row[2])));
    }
    if (['multiselect', 'checkboxes'].includes(field.type)) {
        return Array.isArray(value) && value.every(item => field.options?.includes(item));
    }
    if (typeof value !== 'string') return false;
    return field.type !== 'select' || value === '' || field.options?.includes(value);
}

export function inquiryFieldDefault(field) {
    if (acceptsInquiryFieldValue(field, field.defaultValue)) return field.defaultValue;
    return ['checkboxes', 'multiselect'].includes(field.type) ? [] : '';
}

export function fieldsForDestination(defaults, definitions, payload, roomId) {
    // Legacy drafts only stored one set of fields and its room context.
    const local = payload.rooms?.[roomId] ?? (payload.context?.roomId === roomId ? payload.fields : undefined);
    const restored = restoreInquiryDraftValues(defaults, payload.fields);
    for (const field of definitions) {
        const value = local?.[field.id];
        restored[field.id] = acceptsInquiryFieldValue(field, value) ? value : defaults[field.id];
    }
    if (payload.priorityEdited === false) restored.priority = defaults.priority;
    return restored;
}
