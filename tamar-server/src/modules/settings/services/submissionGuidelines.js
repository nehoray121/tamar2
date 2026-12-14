const { createHash } = require('node:crypto');
const AppError = require('../../../shared/errors/AppError.js');
const { hasChoices, hasSelection } = require('../../tickets/domain/checkboxNotes.js');

const kinds = new Set(['information', 'acknowledgement', 'automatic']);
const checks = new Set(['exists', 'nonempty']);
const defaultTitle = 'הנחיות לפני שליחת פנייה';
const fixed = [
    ['customerId', 'מספר אישי'], ['customerName', 'שם לקוח'], ['phone', 'טלפון'],
    ['priority', 'דחיפות'], ['description', 'תיאור תקלה'], ['treatment', 'אופן טיפול בפנייה']
];
const internalIds = new Set(['customerEmail', 'personalId', 'status', 'openDate', 'closingDate', 'closureSummary', 'treatmentMode']);
const invalid = message => { throw new AppError({ statusCode: 400, code: 'GUIDELINES_INVALID', message }); };

function formFieldNames(value) {
    const fields = new Map(fixed);
    for (const field of value?.fields || []) {
        if (field.active === false || field.visible === false || field.showInNewInquiry === false || field.type === 'link'
            || internalIds.has(field.id) || field.key === 'incidentDescription' || field.role === 'incident-description') continue;
        fields.set(field.id, field.name || field.id);
    }
    if (value?.general?.incidentDescription?.label) fields.set('description', value.general.incidentDescription.label);
    return fields;
}

function checkedText(value, limit) {
    if (typeof value !== 'string' || value.length > limit || /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/u.test(value)) {
        invalid('טקסט ההנחיה חסר, ארוך מדי או מכיל תו לא חוקי.');
    }
    return value.trim();
}

function saveSubmissionGuidelines(value, previous) {
    const input = value.general?.submissionGuidelines;
    const old = previous?.general?.submissionGuidelines;
    if (input === undefined && !old) return value;
    let saved = old;
    if (input !== undefined) {
        if (!input || typeof input.enabled !== 'boolean' || !Array.isArray(input.items) || input.items.length > 1000) {
            invalid('תצורת ההנחיות אינה תקינה.');
        }
        const ids = new Set();
        const items = input.items.map(item => {
            if (!item || typeof item.id !== 'string' || !/^[a-z0-9_-]{1,64}$/iu.test(item.id) || ids.has(item.id)
                || typeof item.active !== 'boolean' || !kinds.has(item.kind)) invalid('סוג ההנחיה או המזהה שלה אינם תקינים.');
            ids.add(item.id);
            const text = checkedText(item.text, 4000);
            if (!text) invalid('יש להזין טקסט לכל הנחיה.');
            const rule = { id: item.id, active: item.active, kind: item.kind, text };
            if (item.kind === 'automatic') {
                if (typeof item.fieldId !== 'string' || !item.fieldId || item.fieldId.length > 128 || !checks.has(item.check)) {
                    invalid('יש לבחור שדה וסוג בדיקה עבור כל הנחיה אוטומטית.');
                }
                Object.assign(rule, { fieldId: item.fieldId, check: item.check });
            }
            return rule;
        });
        const config = { enabled: input.enabled, title: checkedText(input.title, 140) || defaultTitle,
            description: checkedText(input.description, 4000), items };
        const changed = !old || JSON.stringify(config) !== JSON.stringify({ enabled: old.enabled, title: old.title,
            description: old.description, items: old.items });
        if (changed) {
            const fields = formFieldNames(value);
            if (config.enabled && items.some(item => item.active && item.kind === 'automatic' && !fields.has(item.fieldId))) {
                invalid('לפחות בדיקה אוטומטית אחת מפנה לשדה שאינו זמין בטופס החדר.');
            }
            saved = { ...config, revision: (old?.revision || 0) + 1 };
        }
    }
    return { ...value, general: { ...value.general, submissionGuidelines: saved } };
}

function activeSubmissionGuidelines(roomId, value) {
    const config = value.general?.submissionGuidelines;
    if (!config?.enabled || !config.items?.some(item => item.active)) return null;
    const fields = formFieldNames(value);
    const items = config.items.filter(item => item.active).map(({ active, ...item }) => item.kind === 'automatic'
        ? { ...item, available: fields.has(item.fieldId), fieldLabel: fields.get(item.fieldId) || '' } : item);
    const version = createHash('sha256').update(JSON.stringify([String(roomId), config.revision, config.title, config.description, items])).digest('hex');
    return { version, title: config.title, description: config.description, items };
}

function readGuidelinesVersion(value) {
    if (value === undefined) return undefined;
    if (typeof value !== 'string' || !/^[a-f0-9]{64}$/u.test(value)) invalid('גרסת ההנחיות אינה תקינה.');
    return value;
}

const hasValue = value => hasChoices(value) ? hasSelection(value) : typeof value === 'string' ? Boolean(value.trim())
    : Array.isArray(value) ? value.some(hasValue) : typeof value === 'number' || typeof value === 'boolean';

function recordGuidelinesConsent({ guidelines, suppliedVersion, values, destinationRoomId, now }) {
    if (!guidelines) return undefined;
    if (suppliedVersion !== guidelines.version) {
        throw new AppError({ statusCode: 409, code: 'GUIDELINES_CONFIRMATION_REQUIRED', message: 'יש לקרוא ולאשר את ההנחיות העדכניות של חדר היעד.' });
    }
    const fieldErrors = Object.fromEntries(guidelines.items.filter(item => item.kind === 'automatic').flatMap(item => {
        if (!item.available) return [[item.fieldId, 'שדה הבדיקה אינו זמין בטופס. פנו למנהל חדר היעד.']];
        if (item.check === 'nonempty' && !hasValue(Object.hasOwn(values, item.fieldId) ? values[item.fieldId] : undefined)) {
            return [[item.fieldId, `יש למלא את השדה ${item.fieldLabel}.`]];
        }
        return [];
    }));
    if (Object.keys(fieldErrors).length) {
        throw new AppError({ statusCode: 400, code: 'GUIDELINES_FIELDS_INVALID', message: 'בדיקת השדות של חדר היעד נכשלה.', fieldErrors });
    }
    return { version: guidelines.version, destinationRoomId: String(destinationRoomId), confirmedAt: now.toISOString() };
}

module.exports = { activeSubmissionGuidelines, readGuidelinesVersion, recordGuidelinesConsent, saveSubmissionGuidelines };
