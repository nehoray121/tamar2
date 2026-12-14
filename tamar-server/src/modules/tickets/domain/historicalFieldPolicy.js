// Tamar historical field compatibility v1
const AppError = require('../../../shared/errors/AppError.js');
const { hasChoices, hasSelection, validateCheckboxChoices } = require('./checkboxNotes.js');

const empty = value => value == null || (typeof value === 'string' && !value.trim())
    || (Array.isArray(value) && value.length === 0) || (hasChoices(value) && !hasSelection(value));
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const priorityValue = value => ({ CRITICAL: 'גבוהה-1', HIGH: 'גבוהה-1', MEDIUM: 'בינונית-2', LOW: 'נמוכה-3' }[value] || value);
const invalid = (field, message) => { throw new AppError({ statusCode: 400, code: 'INVALID_TYPED_FIELD_VALUE',
    message: `${field.name || field.id}: ${message}`, fieldErrors: { [field.id]: message } }); };

// Only requiredness and its activation predicates are retained, never the room
// layout, option lists, managed bindings or a complete definition per ticket.
// Missing policy means pre-feature data: its historical rules are unknowable.
function captureRequiredPolicy(fields, roomId, settingsVersion = 0) {
    return { version: 1, roomId: String(roomId), settingsVersion,
        required: fields.filter(field => field.required && field.active !== false && field.visible !== false
            && field.showInNewInquiry !== false && !['treatment', 'customerEmail', 'priority', 'description'].includes(field.id)
            && field.type !== 'link').map(field => ({ id: field.id,
            ...(field.parentId ? { parentId: field.parentId,
                parentValues: Object.keys(field.dependencyMap || {}).filter(key => field.dependencyMap[key]?.length) } : {}) })) };
}

function assertHistoricalRequired(policy, values, priority) {
    if (policy == null) return; // explicit legacy policy; never infer a creation schema from today's settings
    if (policy.version !== 1 || !Array.isArray(policy.required)) {
        throw new AppError({ statusCode: 409, code: 'INVALID_FIELD_POLICY', message: 'Ticket field policy is not supported' });
    }
    for (const rule of policy.required) {
        const parent = rule.parentId === 'priority' ? priorityValue(priority) : values[rule.parentId];
        if (rule.parentId && !rule.parentValues?.includes(String(parent ?? ''))) continue;
        if (empty(values[rule.id])) invalid(rule, 'שדה שהיה חובה בעת יצירת הפנייה.');
    }
}

function validateHistoricalUpdate(fields, incoming, previous, context, validateCurrentValue) {
    const result = { ...previous, ...incoming };
    const changed = new Set(Object.keys(incoming).filter(id => !same(incoming[id], previous[id])));
    if (context.priority !== undefined && context.priority !== context.previousPriority) changed.add('priority');
    const affected = new Set(changed);
    for (let pass = 0; pass < fields.length; pass++) {
        let added = false;
        for (const field of fields) if (field.parentId && affected.has(field.parentId) && !affected.has(field.id)) {
            affected.add(field.id); added = true;
        }
        if (!added) break;
    }
    const effective = { ...result, ...(context.priority !== undefined ? { priority: priorityValue(context.priority) } : {}) };
    for (const field of fields) {
        if (!affected.has(field.id)) continue;
        if (field.active === false || field.visible === false) {
            if (changed.has(field.id)) invalid(field, 'השדה אינו זמין לעריכה.');
            continue;
        }
        const value = result[field.id];
        if (field.parentId && ['select', 'multiselect'].includes(field.type)) {
            const key = effective[field.parentId];
            const options = key && Object.hasOwn(field.dependencyMap || {}, key) ? field.dependencyMap[key] : [];
            if (empty(value)) continue;
            const valid = field.type === 'multiselect'
                ? Array.isArray(value) && value.every(item => typeof item === 'string' && options.includes(item))
                : typeof value === 'string' && options.includes(value);
            if (!valid) invalid(field, 'יש לעדכן במפורש את השדה התלוי בהתאם לבחירה הנוכחית. הערך הקודם נשמר.');
        } else if (changed.has(field.id)) {
            if (field.type === 'checkboxes' && (hasChoices(value) || hasChoices(previous[field.id]))) {
                result[field.id] = validateCheckboxChoices(field, value, previous[field.id], invalid);
                continue;
            }
            // Existing checkbox selections may be retained while adding a current
            // option; a retired selection cannot be introduced after removal.
            const options = ['checkboxes', 'multiselect'].includes(field.type) && Array.isArray(previous[field.id])
                ? [...new Set([...(field.options || []), ...previous[field.id]])] : field.options;
            const validated = validateCurrentValue([{ ...field, required: false, options }], { [field.id]: value });
            result[field.id] = validated[field.id];
        }
    }
    assertHistoricalRequired(context.fieldValidationPolicy, result, context.priority);
    return result;
}

module.exports = { captureRequiredPolicy, assertHistoricalRequired, validateHistoricalUpdate };
