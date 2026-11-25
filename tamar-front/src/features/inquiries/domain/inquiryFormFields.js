import { defaultIncidentDescriptionSettings, isCanonicalIncidentDescriptionField } from '../../settings/constants/settingsDefaults.js';
import { isRetiredSystemField } from '../../settings/utils/retiredSystemFields.js';
import { firstTypedFieldError } from './typedFieldValues.js';
import { availableFieldOptions } from './fieldDependencies.js';
import { isDependencyUnavailable } from './dependentRequiredness.js';

const handledSettingsFieldIds = new Set([
    'priority', 'customerId', 'customerEmail', 'treatment', 'description', 'phone', 'status',
    'openDate', 'closingDate'
]);

export const isNewInquiryVisibleField = (field) => (
    field?.active !== false &&
    field?.visible !== false &&
    field?.showInNewInquiry !== false &&
    !handledSettingsFieldIds.has(field.id) &&
    !['personalId', 'customerName', 'closureSummary', 'treatmentMode'].includes(field.id) &&
    !isCanonicalIncidentDescriptionField(field) &&
    !isRetiredSystemField(field)
);

const getCanonicalIncidentDescriptionField = (settingsFields) => settingsFields.find((field) => isCanonicalIncidentDescriptionField(field) || field.id === 'description');

export const normalizeIncidentDescriptionSettings = (generalSettings, settingsFields) => {
    const canonicalField = getCanonicalIncidentDescriptionField(settingsFields);

    return {
        ...defaultIncidentDescriptionSettings,
        ...(canonicalField ? {
            label: canonicalField.name || defaultIncidentDescriptionSettings.label,
            placeholder: canonicalField.placeholder || defaultIncidentDescriptionSettings.placeholder,
            required: canonicalField.required ?? defaultIncidentDescriptionSettings.required
        } : {}),
        ...(generalSettings?.incidentDescription || {}),
        label: String(generalSettings?.incidentDescription?.label || canonicalField?.name || defaultIncidentDescriptionSettings.label).trim() || defaultIncidentDescriptionSettings.label,
        placeholder: String(generalSettings?.incidentDescription?.placeholder || canonicalField?.placeholder || defaultIncidentDescriptionSettings.placeholder).trim() || defaultIncidentDescriptionSettings.placeholder,
        helpText: String(generalSettings?.incidentDescription?.helpText || '').trim(),
        required: generalSettings?.incidentDescription?.required ?? canonicalField?.required ?? defaultIncidentDescriptionSettings.required
    };
};

export function firstCreationFieldError(fields, values) {
    const typedError = firstTypedFieldError(fields, values);
    if (typedError) return typedError;
    for (const field of fields) {
        if (isDependencyUnavailable(field, values)) continue;
        const value = values[field.id];
        if (!value || (Array.isArray(value) && !value.length)) continue;
        if (field.type === 'date' && (!/^\d{4}-\d{2}-\d{2}$/.test(value) || !Number.isFinite(Date.parse(value))
            || new Date(value).toISOString().slice(0, 10) !== value
            || (field.minDate && value < field.minDate) || (field.maxDate && value > field.maxDate))) {
            return `${field.name}: יש להזין תאריך תקין בטווח המותר.`;
        }
        if (['text', 'longtext', 'phone'].includes(field.type)
            && ((field.minLength !== '' && field.minLength != null && value.length < Number(field.minLength))
                || (field.maxLength !== '' && field.maxLength != null && value.length > Number(field.maxLength)))) {
            return `${field.name}: ערך הטקסט אינו תואם לאורך המותר.`;
        }
        const options = availableFieldOptions(field, values);
        if ((field.type === 'select' && !options.includes(value))
            || (field.type === 'multiselect' && (!Array.isArray(value) || value.some(item => !options.includes(item))))) {
            return `${field.name}: יש לבחור אפשרויות זמינות בלבד.`;
        }
    }
    return '';
}
