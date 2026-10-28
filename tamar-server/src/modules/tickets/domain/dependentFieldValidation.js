const AppError = require('../../../shared/errors/AppError.js');

const availableOptions = (field, values) => values[field.parentId]
    ? (field.dependencyMap?.[values[field.parentId]] || []) : [];
const sameValue = (left, right) => JSON.stringify(left) === JSON.stringify(right);
const priorityOption = value => ({ CRITICAL: 'גבוהה-1', HIGH: 'גבוהה-1', MEDIUM: 'בינונית-2', LOW: 'נמוכה-3' }[value] || value);
const invalid = (field, message) => {
    throw new AppError({ statusCode: 400, code: 'INVALID_DEPENDENT_FIELD_VALUE',
        message: `${field.name || field.id}: ${message}`, fieldErrors: { [field.id]: message } });
};

// Apply the inquiry dependency contract only to a changed dependency chain.
// Existing unrelated historical answers and ordinary field contracts are kept.
function validateDependentValues(fields = [], incoming = {}, previous, context = {}) {
    const dependents = fields.filter((field) => field.parentId
        && ['select', 'multiselect'].includes(field.type)
        && field.active !== false && field.visible !== false
        && (previous || field.showInNewInquiry !== false));
    const affected = new Set(previous
        ? Object.keys(incoming).filter((id) => !sameValue(incoming[id], previous[id]))
        : dependents.map((field) => field.id));
    if (context.priority !== undefined && context.priority !== context.previousPriority) affected.add('priority');
    for (let pass = 0; pass < fields.length; pass += 1) {
        for (const field of dependents) {
            if (affected.has(field.parentId)) affected.add(field.id);
        }
    }
    const effective = { ...previous, ...incoming };
    // Priority is stored on Ticket, while dependency mappings use the form's
    // existing option labels. It must not be added to persisted fieldValues.
    if (context.priority !== undefined) effective.priority = priorityOption(context.priority);
    const result = { ...incoming };
    // Clear unavailable answers before validating their descendants, regardless
    // of definition order. Arrays intentionally use the existing string key.
    for (let pass = 0; pass < dependents.length; pass += 1) {
        for (const field of dependents) {
            if (!affected.has(field.id) || availableOptions(field, effective).length) continue;
            effective[field.id] = field.type === 'multiselect' ? [] : '';
            result[field.id] = effective[field.id];
        }
    }
    for (const field of dependents) {
        if (!affected.has(field.id)) continue;
        const options = availableOptions(field, effective);
        if (!options.length) continue;
        const value = effective[field.id];
        const empty = value == null || value === '' || (Array.isArray(value) && !value.length);
        if (empty) {
            if (field.required) invalid(field, 'יש למלא את שדה החובה עבור הבחירה הנוכחית.');
            continue;
        }
        if (field.type === 'multiselect') {
            if (!Array.isArray(value) || value.some((item) => !options.includes(item))) invalid(field, 'יש לבחור רק אפשרויות הזמינות לבחירה הנוכחית.');
        } else if (!options.includes(value)) invalid(field, 'יש לבחור אפשרות הזמינה לבחירה הנוכחית.');
    }
    return result;
}

module.exports = { validateDependentValues };
