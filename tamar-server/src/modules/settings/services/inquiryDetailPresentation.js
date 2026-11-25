const AppError = require('../../../shared/errors/AppError.js');
const { assertManagedFieldUpdate } = require('../../itzi/managedFields.js');
const { isRetiredSystemField } = require('./retiredSystemFields.js');

const requiredCards = new Set(['priority', 'customerId', 'customerName', 'phone', 'description', 'treatment']);
const widths = new Set(['רוחב מלא', 'חצי רוחב', 'שליש רוחב']);
const onlyKeys = (record, keys) => record && typeof record === 'object' && !Array.isArray(record)
    && Object.keys(record).every(key => keys.includes(key));
const fail = () => { throw new AppError({
    statusCode: 400, code: 'INVALID_INQUIRY_DETAIL_LAYOUT', message: 'Invalid inquiry detail presentation'
}); };

function validateInquiryDetailSections(settings) {
    const sections = settings.inquiryDetailSections;
    if (sections === undefined) return;
    if (!Array.isArray(sections)) fail();
    const definitions = new Map((settings.fields || []).map(field => [field.id, field]));
    const sectionIds = new Set();
    const fieldIds = new Set();
    for (const section of sections) {
        if (!onlyKeys(section, ['id', 'title', 'fields']) || typeof section.id !== 'string' || !section.id
            || typeof section.title !== 'string' || !Array.isArray(section.fields) || sectionIds.has(section.id)) fail();
        sectionIds.add(section.id);
        for (const item of section.fields) {
            if (!onlyKeys(item, ['id', 'width', 'visible', 'label']) || typeof item.id !== 'string' || !item.id
                || isRetiredSystemField(item) || fieldIds.has(item.id) || !widths.has(item.width)
                || typeof item.visible !== 'boolean' || (item.label !== undefined && (typeof item.label !== 'string' || item.label.length > 120))) fail();
            fieldIds.add(item.id);
            const field = definitions.get(item.id);
            if ((requiredCards.has(item.id) && !item.visible)
                || (field?.ownerIntegration === 'ITZI' && (!item.visible || item.label !== undefined))
                || ((item.id === 'description' || field?.key === 'incidentDescription' || field?.role === 'incident-description')
                    && item.width !== 'רוחב מלא')) fail();
        }
    }
}

function assertInquiryDetailUpdate(previous, next, protection) {
    if (!next.inquiryDetailSections) return;
    // Reuse IT-Zi's layout permissions for this surface. A field provisioned
    // after a saved layout uses its legacy location until it is first placed.
    const project = settings => {
        const layout = settings.inquiryDetailSections ?? settings.sections ?? [];
        const placed = new Set(layout.flatMap(section => (section.fields || []).map(item => item.id)));
        const managed = new Set((settings.fields || []).filter(field => field.ownerIntegration === 'ITZI').map(field => field.id));
        const sections = new Map(layout.map(section => [section.id, { ...section, fields: [...section.fields] }]));
        for (const section of settings.sections || []) {
            const missing = section.fields.filter(item => managed.has(item.id) && !placed.has(item.id));
            if (!missing.length) continue;
            if (sections.has(section.id)) sections.get(section.id).fields.push(...missing);
            else sections.set(section.id, { ...section, fields: missing });
        }
        return { ...settings, sections: [...sections.values()] };
    };
    assertManagedFieldUpdate(project(previous || {}), project(next), protection);
}

module.exports = { validateInquiryDetailSections, assertInquiryDetailUpdate };
