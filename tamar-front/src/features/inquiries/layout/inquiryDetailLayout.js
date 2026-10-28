import { createDefaultSections } from '../../settings/constants/settingsDefaults.js';
import { inquirySystemControls } from '../domain/inquirySystemControls.js';

// Use the actual inquiry form controls, plus definitions from this room only.
// In particular, a stale layout reference is never a field definition.
export const defaultInquiryDetailFields = Object.values(inquirySystemControls);

const defaultIds = new Set(defaultInquiryDetailFields.map(field => field.id));
export const isDefaultInquiryDetailField = field => defaultIds.has(typeof field === 'string' ? field : field?.id);
const widths = new Set(['רוחב מלא', 'חצי רוחב', 'שליש רוחב']);

export const inquiryDetailFields = (settings = {}) => {
    const configured = (settings.fields || []).filter(field => field?.id && field.id !== 'customerEmail');
    const byId = new Map(configured.map(field => [field.id, field]));
    const defaults = defaultInquiryDetailFields.map(field => {
        const resolved = { group: 'system', scope: 'system', width: 'חצי רוחב', ...field, ...byId.get(field.id) };
        return {
            ...resolved, active: true, visible: true, showInDetails: true, locked: true, isDefault: true,
            ...(field.id === 'description' ? {
                name: settings.general?.incidentDescription?.label || resolved.name,
                required: settings.general?.incidentDescription?.required ?? resolved.required,
                key: 'incidentDescription', role: 'incident-description', width: 'רוחב מלא'
            } : {})
        };
    });
    return [...defaults, ...[...byId.values()].filter(field => !defaultIds.has(field.id)).map(field => ({ ...field, isDefault: false }))];
};

// Idempotent completion: keep every existing group/field in its saved position,
// deduplicate references, then supply only missing native fields. Definitions
// stay out of settings.fields, which also drives New Inquiry and validation.
export const normalizeInquiryDetailSections = (sections, fields) => {
    const byId = new Map(fields.map(field => [field.id, field]));
    const seen = new Set();
    const source = Array.isArray(sections) ? sections : createDefaultSections(fields.filter(field => !field.isDefault));
    const normalized = source.filter(section => section && typeof section === 'object').map((section, index) => ({
        ...section,
        id: String(section.id || `section-${index + 1}`),
        title: typeof section.title === 'string' ? section.title : `מקטע ${index + 1}`,
        fields: (Array.isArray(section.fields) ? section.fields : []).filter(item => {
            if (!byId.has(item?.id) || seen.has(item.id)) return false;
            seen.add(item.id);
            return true;
        }).map(item => ({
            ...item,
            visible: defaultIds.has(item.id) || item.visible !== false,
            width: item.id === 'description' ? 'רוחב מלא' : widths.has(item.width) ? item.width
                : widths.has(byId.get(item.id).width) ? byId.get(item.id).width : 'חצי רוחב'
        }))
    }));
    const missing = fields.filter(field => defaultIds.has(field.id) && !seen.has(field.id));
    const additions = [];
    for (const group of createDefaultSections(missing)) {
        const id = `fixed-${group.id}`;
        const existing = normalized.find(section => section.id === id);
        if (existing) existing.fields.push(...group.fields);
        else additions.push({ ...group, id });
    }
    return [...additions, ...normalized];
};

export const inquiryDetailLayout = (settings = {}) => {
    const allFields = inquiryDetailFields(settings);
    // Room definitions determine visibility. Empty values and a manual origin
    // do not hide configured integration fields or make their values read-only.
    const fields = allFields.filter(field => field.active !== false && field.visible !== false);
    const displayed = new Set(fields.map(field => field.id));
    return {
        fields,
        sections: normalizeInquiryDetailSections(settings.sections, allFields).map(section => ({
            ...section, fields: section.fields.filter(item => displayed.has(item.id))
        }))
    };
};
