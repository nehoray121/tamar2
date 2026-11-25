// Tamar historical field compatibility v1
const AppError = require('../../../shared/errors/AppError.js');
const fail = message => { throw new AppError({ statusCode: 400, code: 'INVALID_FIELD_DEFINITIONS', message }); };
const types = new Set(['text', 'longtext', 'phone', 'select', 'multiselect', 'date', 'time', 'checkboxes', 'link', 'user']);
const safeId = id => typeof id === 'string' && id.length > 0 && id.length <= 128
    && !/[.$]/.test(id) && !['__proto__', 'prototype', 'constructor'].includes(id);

function validateFieldDefinitions(fields) {
    if (!Array.isArray(fields) || fields.length > 1000) fail('fields must be a bounded array');
    const byId = new Map();
    for (const field of fields) {
        if (!field || typeof field !== 'object' || Array.isArray(field) || !safeId(field.id)
            || !types.has(field.type) || byId.has(field.id)) fail('Invalid or duplicate field definition');
        byId.set(field.id, field);
        for (const key of ['required', 'active', 'visible', 'showInNewInquiry']) {
            if (field[key] !== undefined && typeof field[key] !== 'boolean') fail(`Invalid ${key} for ${field.id}`);
        }
        if (field.options !== undefined && (!Array.isArray(field.options)
            || field.options.some(value => typeof value !== 'string' || !value.trim() || value.length > 200)
            || new Set(field.options).size !== field.options.length)) fail(`Invalid options for ${field.id}`);
        if (field.parentId) {
            if (!safeId(field.parentId) || !['select', 'multiselect'].includes(field.type)) fail(`Invalid dependency for ${field.id}`);
            const map = field.dependencyMap;
            if (!map || typeof map !== 'object' || Array.isArray(map)
                || Object.entries(map).some(([key, values]) => !key || !Array.isArray(values)
                    || values.some(value => typeof value !== 'string' || !value.trim() || !field.options?.includes(value)))) fail(`Invalid dependency map for ${field.id}`);
        }
    }
    for (const field of fields) {
        const visited = new Set([field.id]);
        let parent = field.parentId;
        while (parent) {
            if (visited.has(parent)) fail(`Dependency cycle at ${field.id}`);
            visited.add(parent);
            if (parent === 'priority') break; // the fixed priority control is outside settings.fields
            const definition = byId.get(parent);
            if (!definition || !['select', 'multiselect'].includes(definition.type)) fail(`Invalid parent for ${field.id}`);
            parent = definition.parentId;
        }
    }
}
function validateFieldSettingsValue(value) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) fail('Room settings must be an object');
    validateFieldDefinitions(value.fields === undefined ? [] : value.fields);
}
module.exports = { validateFieldDefinitions, validateFieldSettingsValue };
