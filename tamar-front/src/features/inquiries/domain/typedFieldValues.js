import { checkboxRows, hasCheckboxNotesValue, selectedCheckboxLabels } from './checkboxNotes.js';
export const isTimeValue = value => typeof value === 'string' && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value);
export function typedFieldError(field, value, previous) {
    if (field.type === 'time') {
        if (value === '' || value === undefined) return field.required ? `יש למלא ${field.name}` : '';
        return isTimeValue(value) ? '' : `${field.name}: יש להזין שעה בדקות, HH:mm`;
    }
    if (field.type === 'checkboxes') {
        if (hasCheckboxNotesValue(value)) {
            const rows = checkboxRows(field, value);
            if (field.required && !selectedCheckboxLabels(value).length) return `יש לבחור לפחות אפשרות אחת ב${field.name}`;
            const missing = field.checkboxNotes?.enabled && field.checkboxNotes.required && rows.find(row => !row.historical && row.checked && !row.note);
            return missing ? `${field.name}: יש לבחור הערה עבור ${missing.label}` : '';
        }
        if (!Array.isArray(value)) return `${field.name}: יש לבחור אפשרויות מתוך הקבוצה`;
        if (field.required && !value.length) return `יש לבחור לפחות אפשרות אחת ב${field.name}`;
        const allowed = new Set([...(field.options || []), ...(Array.isArray(previous) ? previous : [])]);
        if (value.some(v => typeof v !== 'string' || !allowed.has(v))) return `${field.name}: נבחרה אפשרות שאינה זמינה`;
        if (field.checkboxNotes?.enabled && field.checkboxNotes.required && value.length) return `${field.name}: יש לבחור הערה לכל אפשרות שסומנה`;
    }
    return '';
}
export const orderCheckboxValues = (options, values) => [...new Set([...(options || []).filter(v => values.includes(v)), ...values.filter(v => !(options || []).includes(v))])];
export function firstTypedFieldError(fields, values, previous) {
    for (const field of fields || []) {
        if (field.active === false || field.visible === false || field.readOnly) continue;
        if (previous && (!Object.hasOwn(values, field.id) || JSON.stringify(values[field.id]) === JSON.stringify(previous[field.id]))) continue;
        const error = typedFieldError(field, values[field.id] ?? (field.type === 'checkboxes' ? [] : ''), previous?.[field.id]);
        if (error) return error;
    }
    return '';
}
