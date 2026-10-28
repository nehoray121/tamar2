import { isDependencyUnavailable, reconcileDependentDraft } from '../../inquiries/domain/dependentRequiredness.js';
import { firstTypedFieldError } from '../../inquiries/domain/typedFieldValues.js';
import { availableFieldOptions } from '../../inquiries/domain/fieldDependencies.js';
import { isRetiredSystemField } from '../../settings/utils/retiredSystemFields.js';

export const INTAKE_STATUS_LABELS = Object.freeze({ PENDING: 'ממתינה לבדיקה', APPROVED: 'אושרה', REJECTED: 'נדחתה' });
// Existing room dependency maps use the form's Hebrew priority option labels.
// Canonical Ticket priority remains LOW and never enters fieldValues.
export const intakeDependencyValues = values => ({ ...values, priority: 'נמוכה-3' });
const fixedFields = [
    { id: 'customerId', name: 'מספר אישי', type: 'text', required: true },
    { id: 'customerName', name: 'שם לקוח', type: 'text', required: true },
    { id: 'phone', name: 'טלפון', type: 'phone', required: true },
    { id: 'priority', name: 'דחיפות אפקטיבית', type: 'select', required: true, options: ['LOW'] },
    { id: 'description', name: 'תיאור', type: 'longtext', required: true, width: 'רוחב מלא' }
];
const reserved = new Set([...fixedFields.map(field => field.id), 'status', 'openDate', 'closingDate', 'handler']);
export const intakeReviewFields = (definitions = []) => [
    ...fixedFields.map(field => ({ ...definitions.find(item => item.id === field.id), ...field })),
    ...definitions.filter(field => !reserved.has(field.id) && !isRetiredSystemField(field)
        && field.active !== false && field.visible !== false
        && (field.showInNewInquiry !== false || field.ownerIntegration === 'ITZI'))
];

export const sourceFieldValues = (intake = {}) => {
    const source = intake.rawPayload || {};
    const values = {
        customerId: source.requester?.claimedPersonalNumber || '',
        customerName: source.requester?.displayName || '',
        phone: source.requester?.phone || ''
    };
    const sourceValues = {
        'itzi.device.hostname': source.device?.hostname || '',
        'itzi.device.os': source.device?.os || '',
        'itzi.device.appVersion': source.device?.appVersion || '',
        // This defined summary contains every diagnostic code and result. The complete
        // source summaries are retained and displayed separately without truncation.
        'itzi.diagnostics.summary': (source.diagnostics || []).map(item => `${item.code}: ${item.result}`).join('\n')
    };
    for (const field of intake.fields || []) {
        if (Object.hasOwn(sourceValues, field.protectedSourceKey)) values[field.id] = sourceValues[field.protectedSourceKey];
    }
    return values;
};

export const createIntakeDraft = (intake) => ({
    subject: intake.reviewDraft?.subject ?? intake.rawPayload?.subject ?? '',
    description: intake.reviewDraft?.description ?? intake.rawPayload?.description ?? '',
    fieldValues: { ...sourceFieldValues(intake), ...(intake.reviewDraft?.fieldValues || {}) }
});

export const updateIntakeDraft = (draft, fields, id, value) => {
    if (id === 'priority') return draft;
    if (id === 'description') return { ...draft, description: value };
    const fieldValues = reconcileDependentDraft(fields, intakeDependencyValues({ ...draft.fieldValues, [id]: value }));
    delete fieldValues.priority;
    return { ...draft, fieldValues };
};

export const intakeDraftError = (draft, fields) => {
    for (const id of ['customerId', 'customerName', 'phone']) {
        if (typeof draft.fieldValues?.[id] !== 'string' || !draft.fieldValues[id].trim()) {
            return `יש למלא ${fixedFields.find(field => field.id === id).name}`;
        }
    }
    if (typeof draft.description !== 'string' || !draft.description.trim()) return 'יש למלא תיאור';
    const values = intakeDependencyValues({ ...draft.fieldValues, description: draft.description });
    const applicable = fields.filter(field => field.id !== 'priority' && !isDependencyUnavailable(field, values));
    for (const field of applicable) {
        const value = values[field.id];
        if (field.required && (value === undefined || value === null || value === '' || (Array.isArray(value) && !value.length))) return `יש למלא ${field.name}`;
        if (value && ['select', 'multiselect'].includes(field.type)) {
            const options = availableFieldOptions(field, values);
            if ((Array.isArray(value) ? value : [value]).some(item => !options.includes(item))) return `${field.name}: נבחרה אפשרות שאינה זמינה`;
        }
    }
    return firstTypedFieldError(applicable, values);
};

export const intakeRowFields = (tableFields = [], fields = []) => {
    const allowed = tableFields.filter(id => !['closingDate', 'treatment', 'handler'].includes(id));
    const definitions = new Map(fields.map(field => [field.id, field]));
    // Decide fallback before adapting date/status semantics. Injecting a visible
    // date definition here would suppress InquiryListRow's normal three columns.
    const hasConfiguredColumns = allowed.some(id => {
        const field = definitions.get(id);
        return field && !isRetiredSystemField(field) && field.active !== false
            && field.visible !== false && field.showInRow !== false;
    });
    const adaptedFields = fields.map(field => field.id === 'openDate'
        ? { ...field, name: 'זמן קבלה', type: 'text' }
        : field.id === 'status' ? { ...field, name: 'מצב בקשה', type: 'text' } : field);
    if (hasConfiguredColumns) return { tableFields: allowed, fields: adaptedFields };

    // Match the existing shared row fallback, with receipt time as Intake's date.
    const fallback = [
        { id: 'priority', name: 'דחיפות' },
        { id: 'phone', name: 'טלפון' },
        { id: 'openDate', name: 'זמן קבלה', type: 'text' }
    ];
    const fallbackIds = fallback.map(field => field.id);
    return { tableFields: fallbackIds, fields: [
        ...adaptedFields.filter(field => !fallbackIds.includes(field.id)),
        ...fallback.map(field => ({ ...field, active: true, visible: true, showInRow: true }))
    ] };
};
