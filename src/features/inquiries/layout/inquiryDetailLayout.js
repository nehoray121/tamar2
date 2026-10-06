import { createDefaultSections } from '../../settings/constants/settingsDefaults.js';

// These are the existing native New Inquiry controls, not room definitions.
// Keep their detail presentation independent of configurable room settings.
const systemFields = [
    { id: 'priority', name: 'דחיפות', type: 'select', options: ['CRITICAL', 'HIGH', 'MEDIUM', 'LOW'], required: true },
    { id: 'customerId', name: 'מספר אישי של הלקוח', type: 'text', required: true },
    { id: 'customerName', name: 'שם הלקוח', type: 'text', required: true },
    { id: 'phone', name: 'טלפון ליצירת קשר', type: 'phone', required: true },
    { id: 'treatment', name: 'אופן טיפול בפנייה', type: 'text' },
    { id: 'location', name: 'מיקום', type: 'text' },
    { id: 'description', name: 'תיאור תקלה', type: 'longtext', role: 'incident-description', key: 'incidentDescription', width: 'רוחב מלא', required: true }
];

export const inquiryDetailLayout = (settings = {}) => {
    const configured = settings.fields ?? [];
    const configuredIds = new Set(configured.map(field => field.id));
    const missingSystemFields = systemFields.filter(field => !configuredIds.has(field.id)).map(field => ({
        active: true, visible: true, showInDetails: true, locked: true,
        group: 'system', scope: 'system', width: 'חצי רוחב', ...field,
        ...(field.id === 'description' ? {
            name: settings.general?.incidentDescription?.label || field.name,
            required: settings.general?.incidentDescription?.required ?? field.required
        } : {})
    }));
    return {
        fields: [...missingSystemFields, ...configured],
        sections: [
            ...createDefaultSections(missingSystemFields).map(section => ({...section, id:`fixed-${section.id}`})),
            ...(settings.sections ?? createDefaultSections(configured))
        ]
    };
};
