import { createDefaultSections, isCanonicalIncidentDescriptionField, legacyInquiryFields, widthOptions } from '../../settings/constants/settingsDefaults.js';
import { isRetiredSystemField } from '../../settings/utils/retiredSystemFields.js';
import { inquiryDetailFields, inquiryDetailLayout } from './inquiryDetailLayout.js';

// The five form controls already have their own definitions. These entries
// describe the additional values from the public ticket and transfer DTOs.
const metadata = [
    { id: 'ticketNumber', name: 'מספר פנייה' },
    { id: 'subject', name: 'נושא' },
    { id: 'status', name: 'סטטוס' },
    { id: 'createdBy', name: 'נפתחה על ידי', type: 'user' },
    { id: 'openDate', name: 'מועד הפתיחה', type: 'datetime' },
    { id: 'updatedAt', name: 'עדכון אחרון', type: 'datetime' },
    { id: 'closedBy', name: 'נסגרה על ידי', type: 'user', when: 'closed' },
    { id: 'closingDate', name: 'מועד הסגירה', type: 'datetime', when: 'closed' },
    { id: 'closureSummary', name: 'סיכום הסגירה', type: 'longtext', width: 'רוחב מלא', when: 'closed' },
    { id: 'reopenedBy', name: 'נפתחה מחדש על ידי', type: 'user', when: 'reopened' },
    { id: 'reopenedAt', name: 'מועד פתיחה מחדש', type: 'datetime', when: 'reopened' },
    { id: 'currentRoomId', name: 'חדר מטפל' },
    { id: 'originalRoomId', name: 'חדר פותח' },
    { id: 'environmentId', name: 'סביבה' },
    { id: 'subEnvironmentId', name: 'תת-סביבה' },
    { id: 'systemId', name: 'מערכת' },
    { id: 'activeAssignees', name: 'משתמשים משויכים' },
    { id: 'initiatedBy', name: 'נשלחה על ידי', type: 'user', when: 'transfer' },
    { id: 'sourceRoomId', name: 'מחדר', when: 'transfer' },
    { id: 'destinationRoomId', name: 'לחדר', when: 'transfer' },
    { id: 'acceptedBy', name: 'התקבלה על ידי', type: 'user', when: 'accepted' },
    { id: 'transferStatus', name: 'מצב הקבלה', when: 'pending' }
].map(field => ({
    type: 'text', width: 'חצי רוחב', group: 'system', isDefault: true, readOnly: true, ...field
}));

const protectedIds = new Set(['priority', 'customerId', 'customerName', 'phone', 'description', 'treatment']);
const treatment = legacyInquiryFields.find(field => field.id === 'treatment');

// Older settings can carry renderer metadata or references to retired fields.
// Serialize the presentation contract without reordering valid entries.
export function normalizeInquiryDetailPresentation(sections, fields) {
    const definitions = new Map(fields.map(field => [field.id, field]));
    const sectionIds = new Set();
    const fieldIds = new Set();
    return sections.flatMap((section, index) => {
        if (!section || typeof section !== 'object' || Array.isArray(section)) return [];
        const id = typeof section.id === 'string' && section.id ? section.id : `section-${index + 1}`;
        if (sectionIds.has(id)) return [];
        sectionIds.add(id);
        const refs = Array.isArray(section.fields) ? section.fields : [];
        return [{ id, title: typeof section.title === 'string' ? section.title : `מקטע ${index + 1}`, fields: refs.flatMap(item => {
            if (typeof item?.id !== 'string' || !item.id || isRetiredSystemField(item) || fieldIds.has(item.id)) return [];
            fieldIds.add(item.id);
            const field = definitions.get(item.id);
            const managed = field?.ownerIntegration === 'ITZI';
            const width = item.id === 'description' || isCanonicalIncidentDescriptionField(field) ? 'רוחב מלא'
                : widthOptions.includes(item.width) ? item.width
                    : widthOptions.includes(field?.width) ? field.width : 'חצי רוחב';
            return [{ id: item.id, width, visible: protectedIds.has(item.id) || managed || item.visible !== false,
                ...(!managed && typeof item.label === 'string' ? { label: item.label.slice(0, 120) } : {}) }];
        }) }];
    });
}

export function inquiryDetailReadLayout(settings = {}) {
    const legacy = inquiryDetailLayout(settings);
    const definitions = new Map(inquiryDetailFields(settings)
        .filter(field => !isRetiredSystemField(field)).map(field => [field.id, field]));
    definitions.set(treatment.id, {
        ...treatment, ...definitions.get(treatment.id), type: 'longtext', isDefault: true, active: true, visible: true, showInDetails: true
    });
    for (const field of metadata) {
        const existing = definitions.get(field.id);
        // A room can already own a custom field with this identifier.
        if (existing && (existing.ownerIntegration || existing.group !== 'system')) continue;
        definitions.set(field.id, { ...field, name: existing?.name || field.name });
    }
    const byId = new Map([...definitions].map(([id, field]) => [
        id, { ...field, visibilityLocked: protectedIds.has(id) }
    ]));
    const fields = [...byId.values()].filter(field => field.active !== false && field.visible !== false);
    const seen = new Set();
    const sectionIds = new Set();
    const source = Array.isArray(settings.inquiryDetailSections) ? settings.inquiryDetailSections : legacy.sections;
    const sections = [];

    const addSection = (section, index = sections.length, merge = false) => {
        if (!section || typeof section !== 'object') return;
        const id = typeof section.id === 'string' && section.id ? section.id : `section-${index + 1}`;
        if (sectionIds.has(id) && !merge) return;
        const refs = [];
        for (const item of Array.isArray(section.fields) ? section.fields : []) {
            const field = byId.get(item?.id);
            if (!field || seen.has(field.id)) continue;
            seen.add(field.id);
            const label = typeof item.label === 'string' ? item.label.slice(0, 120) : undefined;
            refs.push({
                id: field.id,
                visible: Boolean(field.visibilityLocked || field.ownerIntegration === 'ITZI' || item.visible !== false),
                width: isCanonicalIncidentDescriptionField(field) ? 'רוחב מלא'
                    : widthOptions.includes(item.width) ? item.width
                        : widthOptions.includes(field.width) ? field.width : 'חצי רוחב',
                ...(label !== undefined && field.ownerIntegration !== 'ITZI' ? { label } : {})
            });
        }
        if (sectionIds.has(id)) {
            sections.find(item => item.id === id).fields.push(...refs);
        } else if (refs.length || !merge) {
            sectionIds.add(id);
            sections.push({ id, title: typeof section.title === 'string' ? section.title : `מקטע ${index + 1}`, fields: refs });
        }
    };

    source.forEach((section, index) => addSection(section, index));
    // A managed field can be provisioned after a detail layout has been saved.
    for (const section of legacy.sections) {
        addSection({ ...section, fields: section.fields.filter(item => byId.get(item.id)?.ownerIntegration === 'ITZI') }, undefined, true);
    }
    for (const section of createDefaultSections(fields.filter(field => field.isDefault && !seen.has(field.id)))) {
        addSection({ ...section, id: `fixed-${section.id}` }, undefined, true);
    }
    return { fields, sections };
}

export function applyDetailLabels(fields, sections) {
    const labels = new Map(sections.flatMap(section => section.fields.map(item => [item.id, item.label?.trim()])));
    return fields.map(field => labels.get(field.id) ? { ...field, name: labels.get(field.id) } : field);
}
