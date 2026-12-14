const AppError = require('../../../shared/errors/AppError.js');

const widths = new Set(['רוחב מלא', 'חצי רוחב', 'שליש רוחב']);
const system = new Set(['customerId', 'customerName', 'phone', 'priority', 'description']);
const reserved = new Set([...system, 'personalId', 'customerEmail', 'status', 'openDate', 'closingDate', 'treatmentMode', 'closureSummary']);
const treatmentWidth = 'חצי רוחב';
const customFieldId = /^field-[a-z]+-[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i;
const roomIds = value => new Set(['treatment', ...(value.fields || []).filter(field => !reserved.has(field.id)
    && field.role !== 'incident-description' && field.key !== 'incidentDescription').map(field => field.id)]);

function restoreCustomIncidentFields(value) {
    // Older clients could give a generated custom field the fixed control's
    // metadata solely because its display name matched the system label.
    const misclassified = field => field?.ownerIntegration !== 'ITZI' && customFieldId.test(field?.id)
        && (field.key === 'incidentDescription' || field.role === 'incident-description');
    if (!Array.isArray(value.fields) || !value.fields.some(misclassified)) return value;
    const fields = value.fields.map(field => {
        if (!misclassified(field)) return field;
        const restored = { ...field };
        if (restored.key === 'incidentDescription') delete restored.key;
        if (restored.role === 'incident-description') delete restored.role;
        return restored;
    });
    return { ...value, fields };
}

function normalizeInquiryCreationLayout(value) {
    const layout = value.inquiryCreationLayout;
    if (!layout) return value;
    const remaining = roomIds(value);
    const room = (Array.isArray(layout.room) ? layout.room : [])
        .filter(item => item && widths.has(item.width) && remaining.delete(item.id))
        .map(({ id, width }) => ({ id, width: id === 'treatment' ? treatmentWidth : width }));
    return { ...value, inquiryCreationLayout: { room } };
}

function saveInquiryCreationLayout(value, previous) {
    if (!Object.hasOwn(value, 'inquiryCreationLayout')) {
        return previous?.inquiryCreationLayout === undefined ? value
            : normalizeInquiryCreationLayout({ ...value, inquiryCreationLayout: previous.inquiryCreationLayout });
    }
    const layout = value.inquiryCreationLayout;
    if (layout === null) return value;
    if (JSON.stringify(layout) === JSON.stringify(previous?.inquiryCreationLayout)) return normalizeInquiryCreationLayout(value);
    const room = roomIds(value);
    const invalid = () => { throw new AppError({ statusCode: 400, code: 'INQUIRY_CREATION_LAYOUT_INVALID', message: 'תצורת טופס הפתיחה אינה תקינה.' }); };
    if (!layout || Object.keys(layout).length !== 1 || !Array.isArray(layout.room) || layout.room.length > room.size) invalid();
    for (const item of layout.room) {
        if (!item || Object.keys(item).length !== 2 || !room.delete(item.id) || !widths.has(item.width)
            || (item.id === 'treatment' && item.width !== treatmentWidth)) invalid();
    }
    return value;
}

module.exports = { normalizeInquiryCreationLayout, saveInquiryCreationLayout, restoreCustomIncidentFields };
