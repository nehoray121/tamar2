const { hasSystemAuthority } = require('../../shared/auth/policy/authority.js');
const AppError = require('../../shared/errors/AppError.js');

// Same fixed detail controls as inquiryDetailLayout; configured definitions
// override them, including explicit visibility restrictions.
const fixedFields = [
    ['priority', 'דחיפות', 'select'], ['customerId', 'מספר אישי של הלקוח', 'text'],
    ['customerName', 'שם הלקוח', 'text'], ['phone', 'טלפון ליצירת קשר', 'phone'],
    ['customerEmail', 'דוא״ל הלקוח', 'text'], ['treatment', 'אופן טיפול בפנייה', 'text'],
    ['location', 'מיקום', 'text'], ['description', 'תיאור הפנייה', 'longtext']
].map(([id, name, type]) => ({ id, name, type }));
const safeId = value => typeof value === 'string' && /^[A-Za-z0-9_-]+$/.test(value) && !['__proto__', 'constructor', 'prototype', 'handler'].includes(value);

function exportFields(settings = {}) {
    const configured = (settings.fields || []).filter(field => safeId(field.id));
    const configuredIds = new Set(configured.map(field => field.id));
    const references = new Map();
    (settings.sections || []).forEach(section => (section.fields || []).forEach(reference => {
        const id = typeof reference === 'string' ? reference : reference.id;
        references.set(id, references.get(id) || (section.visible !== false && reference.visible !== false));
    }));
    const fields = [...fixedFields.filter(field => !configuredIds.has(field.id)), ...configured]
        .filter(field => field.active !== false && field.visible !== false && field.showInDetails !== false
            && (!configuredIds.has(field.id) || !Array.isArray(settings.sections) || references.get(field.id) === true));
    const visibleIds = new Set(fields.map(field => field.id));
    return fields.map(field => ({
        id: field.id, name: String(field.name || field.id), type: String(field.type || 'text'),
        parentId: visibleIds.has(field.parentId) ? field.parentId : null,
        options: (field.options || []).filter(value => typeof value === 'string'),
        dependencyMap: Object.fromEntries(Object.entries(field.dependencyMap || {}).filter(([, values]) => Array.isArray(values)).map(([key, values]) => [key, values.filter(value => typeof value === 'string')]))
    }));
}

function projectExportValues(ticket, fields) {
    const values = ticket.fieldValues || {};
    // Only configured, visible keys cross the analytics boundary. No raw field
    // bag, user profile, personal-number lookup or arbitrary DTO is returned.
    return Object.fromEntries(fields.filter(field => Object.hasOwn(values, field.id)).map(field => [field.id, values[field.id]]));
}

async function loadExportSchema(roomIds, access, models) {
    if (!models) models = {
        Room: require('../organization/models/Room.js'), Environment: require('../organization/models/Environment.js'),
        SubEnvironment: require('../organization/models/SubEnvironment.js'), OrganizationSetting: require('../settings/models/OrganizationSetting.js')
    };
    const ids = [...new Set(roomIds.filter(Boolean).map(String))];
    if (!ids.length) return { version: 1, rooms: [] };
    const rooms = await models.Room.find({ _id: { $in: ids } }).select('_id name systemId environmentId subEnvironmentId').lean().exec();
    if (rooms.length !== ids.length || rooms.some(room => !access.isActive || (!hasSystemAuthority(access, room.systemId) && !access.roomIds.some(id => String(id) === String(room._id))))) {
        throw new AppError({statusCode:403, code:'ANALYTICS_EXPORT_SCOPE_FORBIDDEN', message:'Export room is outside the authenticated authority'});
    }
    const [environments, subEnvironments, settings] = await Promise.all([
        models.Environment.find({_id:{$in:[...new Set(rooms.map(room => String(room.environmentId)))]}}).select('_id name').lean().exec(),
        models.SubEnvironment.find({_id:{$in:[...new Set(rooms.map(room => String(room.subEnvironmentId)))]}}).select('_id name').lean().exec(),
        models.OrganizationSetting.find({scopeType:'ROOM', scopeId:{$in:ids}, namespace:'room-settings'}).select('scopeId value').lean().exec()
    ]);
    const names = list => new Map(list.map(item => [String(item._id), item.name]));
    const envNames = names(environments), subNames = names(subEnvironments);
    const definitions = new Map(settings.map(setting => [String(setting.scopeId), setting.value]));
    return { version: 1, rooms: rooms.map(room => ({
        id:String(room._id), room:room.name, environment:envNames.get(String(room.environmentId)) || '',
        subEnvironment:subNames.get(String(room.subEnvironmentId)) || '', fields:exportFields(definitions.get(String(room._id)))
    })) };
}

module.exports = { exportFields, projectExportValues, loadExportSchema };
