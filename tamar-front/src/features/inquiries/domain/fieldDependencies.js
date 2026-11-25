// Preserve the current inquiry-form lookup, including the existing string-key
// coercion for multiselect parents. Do not substitute union/intersection rules.
export const availableFieldOptions = (field, values) => {
    if (!field.parentId) return field.options || [];
    const key = values[field.parentId];
    return key && Object.hasOwn(field.dependencyMap || {}, key) ? field.dependencyMap[key] || [] : [];
};

// Pure answer reconciliation; callers own their draft, never settings mappings.
export function prunePreviewValues(fields, values) {
    const next = { ...values };
    for (let pass = 0; pass < fields.length; pass += 1) {
        let changed = false;
        for (const field of fields) {
            if (!['select', 'multiselect'].includes(field.type)) continue;
            const allowed = availableFieldOptions(field, next);
            const value = next[field.id];
            const valid = Array.isArray(value) ? value.filter((item) => allowed.includes(item)) : allowed.includes(value) ? value : '';
            if (JSON.stringify(value ?? '') !== JSON.stringify(valid)) { next[field.id] = valid; changed = true; }
        }
        if (!changed) break;
    }
    return next;
}

export function pruneDependentValues(fields, values, changedId) {
    const affected = new Set([changedId]);
    for (let pass = 0; pass < fields.length; pass += 1) {
        let changed = false;
        for (const field of fields) {
            if (field.parentId && affected.has(field.parentId) && !affected.has(field.id)) {
                affected.add(field.id); changed = true;
            }
        }
        if (!changed) break;
    }
    return prunePreviewValues(fields.filter(field => field.id !== changedId && affected.has(field.id)), values);
}
