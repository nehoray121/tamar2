const { createDefaultSections } = require('./defaultRoomSettings.js');

// Only the actual SystemFieldsCard controls are protected. Room-specific
// fields need an existing definition; stale layout references cannot add them.
// Contract tests compare this with the independently deployed form renderer.
const defaultDetailIds = ['priority', 'customerId', 'customerName', 'phone', 'description'];
const defaults = new Set(defaultDetailIds);
const widths = new Set(['רוחב מלא', 'חצי רוחב', 'שליש רוחב']);

function ensureInquiryDetailLayout(settings) {
    const configured = Array.isArray(settings.fields) ? settings.fields : [];
    const fields = new Map(configured.filter(field => field?.id && field.id !== 'customerEmail').map(field => [field.id, field]));
    const nativeFields = defaultDetailIds.map(id => ({
        id, group: 'system', width: 'חצי רוחב', ...fields.get(id),
        active: true, visible: true, showInDetails: true,
        ...(id === 'description' ? { role: 'incident-description', width: 'רוחב מלא' } : {})
    }));
    for (const field of nativeFields) fields.set(field.id, field);
    const seen = new Set();
    const source = Array.isArray(settings.sections) ? settings.sections : createDefaultSections(configured.filter(field => !defaults.has(field.id) && field.id !== 'customerEmail'));
    const sections = source.filter(section => section && typeof section === 'object').map((section, index) => ({
        ...section,
        id: String(section.id || `section-${index + 1}`),
        title: typeof section.title === 'string' ? section.title : `מקטע ${index + 1}`,
        fields: (Array.isArray(section.fields) ? section.fields : []).filter(item => {
            if (!fields.has(item?.id) || seen.has(item.id)) return false;
            seen.add(item.id);
            return true;
        }).map(item => ({
            ...item,
            visible: defaults.has(item.id) || item.visible !== false,
            width: item.id === 'description' ? 'רוחב מלא' : widths.has(item.width) ? item.width
                : widths.has(fields.get(item.id).width) ? fields.get(item.id).width : 'חצי רוחב'
        }))
    }));
    const additions = [];
    for (const group of createDefaultSections(nativeFields.filter(field => !seen.has(field.id)))) {
        const id = `fixed-${group.id}`;
        const existing = sections.find(section => section.id === id);
        if (existing) existing.fields.push(...group.fields);
        else additions.push({ ...group, id });
    }
    return { ...settings, sections: [...additions, ...sections] };
}

module.exports = { defaultDetailIds, ensureInquiryDetailLayout };
