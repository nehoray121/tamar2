import { isCanonicalIncidentDescriptionField } from '../constants/settingsDefaults.js';

export const cloneDraft = (value) => structuredClone(value);
const equal = (a, b) => JSON.stringify(a) === JSON.stringify(b);

export function createDraftSession(settings, field, isNew = false) {
    const base = cloneDraft(settings);
    const value = cloneDraft(settings);
    if (isNew) value.fields.push(cloneDraft(field));
    return { id: field.id, mode: isNew ? 'create' : 'edit', templateType: isNew ? field.type : null,
        base, value, initialFields: cloneDraft(value.fields) };
}

// The persistence base excludes new fields; the clean baseline includes their
// initialized defaults. Selecting a template is not a business-data edit.
export const hasFieldDraftChanges = session => Boolean(session && !equal(session.initialFields, session.value.fields));

export function prepareFieldDraftSave(session, creationId) {
    if (session.mode !== 'create') return { base: session.base, value: session.value, id: session.id };
    return { base: session.base, id: creationId, value: { ...session.value,
        fields: session.value.fields.map(field => field.id === session.id ? { ...field, id: creationId } : field) } };
}

export const canDepend = (field) => ['select', 'multiselect'].includes(field?.type);
export const createsDependencyCycle = (fields, childId, parentId) => {
    const visited = new Set([childId]);
    for (let id = parentId; id; id = fields.find((field) => field.id === id)?.parentId) {
        if (visited.has(id)) return true;
        visited.add(id);
    }
    return false;
};
export const eligibleParents = (fields, field) => fields.filter((parent) => canDepend(parent)
    && parent.active !== false && parent.visible !== false
    && !createsDependencyCycle(fields, field.id, parent.id));

// Strings remain the persisted identities. Renames must update both directions
// of the existing dependency contract, including intentionally empty mappings.
export function editOption(fields, fieldId, operation) {
    const field = fields.find((item) => item.id === fieldId);
    const options = field.options || [];
    const { kind, value, next: raw, target } = operation;
    const next = raw?.trim();
    if (kind === 'rename' || kind === 'add') {
        if (!next) throw new Error('יש להזין שם לאפשרות.');
        if (next.length > 200 && field.type === 'checkboxes') throw new Error('שם האפשרות מוגבל ל־200 תווים.');
        if (options.includes(next) && (kind === 'add' || next !== value)) throw new Error('אפשרות בשם זה כבר קיימת.');
    }
    if (kind !== 'add' && !options.includes(value)) return fields;
    if (kind === 'rename' && next === value) return fields;
    return fields.map((item) => {
        if (item.id === fieldId) {
            let result = [...options];
            if (kind === 'add') result.push(next);
            if (kind === 'rename') result = result.map((option) => option === value ? next : option);
            if (kind === 'delete') result = result.filter((option) => option !== value);
            if (kind === 'move') {
                const index = result.indexOf(value);
                result.splice(index, 1);
                result.splice(Math.max(0, Math.min(target, result.length)), 0, value);
            }
            const dependencyMap = ['rename', 'delete'].includes(kind)
                ? Object.fromEntries(Object.entries(item.dependencyMap || {}).map(([key, values]) => [key,
                    kind === 'delete' ? values.filter((entry) => entry !== value) : values.map((entry) => entry === value ? next : entry)]))
                : item.dependencyMap;
            let checkboxNotes = item.checkboxNotes;
            if (checkboxNotes && kind !== 'move') {
                const definitions = checkboxNotes.options;
                checkboxNotes = { ...checkboxNotes, options: kind === 'add'
                    ? [...definitions, { id: globalThis.crypto.randomUUID(), label: next }]
                    : kind === 'delete' ? definitions.filter(option => option.label !== value)
                        : definitions.map(option => option.label === value ? { ...option, label: next } : option) };
            }
            return { ...item, options: result, ...(dependencyMap ? { dependencyMap } : {}), ...(checkboxNotes ? { checkboxNotes } : {}) };
        }
        if (item.parentId === fieldId && ['rename', 'delete'].includes(kind)) {
            const map = { ...(item.dependencyMap || {}) };
            if (Object.hasOwn(map, value)) {
                if (kind === 'rename') map[next] = map[value];
                delete map[value];
            }
            return { ...item, dependencyMap: map };
        }
        return item;
    });
}

export function validateFieldDraft(base, draft, fieldId) {
    const field = draft.fields.find((item) => item.id === fieldId);
    if (!field?.name?.trim()) throw new Error('יש להזין שם לשדה.');
    const original = base.fields.find((item) => item.id === fieldId);
    if (original?.locked && (field.type !== original.type || (original.required && !field.required))) {
        throw new Error('אין לשנות את סוג השדה המוגן או לבטל את החובה למלא אותו.');
    }
    if (['select', 'multiselect', 'checkboxes'].includes(field.type)) {
        const options = field.options || [];
        if (options.some((option) => typeof option !== 'string' || !option.trim()) || new Set(options).size !== options.length) {
            throw new Error('אפשרויות הבחירה חייבות להיות ייחודיות ולא ריקות.');
        }
        if (field.type === 'checkboxes' && options.some((option) => option.length > 200)) throw new Error('שם האפשרות מוגבל ל־200 תווים.');
        if (field.checkboxNotes?.enabled && !field.checkboxNotes.values.length && field.checkboxNotes.required) {
            throw new Error('הוסיפו ערך הערה או בטלו את חובת בחירת ההערה לפני השמירה.');
        }
    }
    if (field.parentId) {
        if (!canDepend(field) || !eligibleParents(draft.fields, field).some((parent) => parent.id === field.parentId)) {
            throw new Error('יש לבחור שדה אב זמין ללא תלות מעגלית.');
        }
        const parent = draft.fields.find((item) => item.id === field.parentId);
        for (const [key, values] of Object.entries(field.dependencyMap || {})) {
            if (!parent.options?.includes(key) || !Array.isArray(values) || values.some((value) => !field.options?.includes(value))) {
                throw new Error('המיפוי מכיל אפשרות שאינה זמינה. יש לבדוק את התלות.');
            }
        }
    }
    if (field.type === 'link' && field.linkConfig?.url) {
        const { url, targetType } = field.linkConfig;
        if (targetType === 'internal' ? !url.startsWith('/') : !/^https?:\/\//i.test(url)) throw new Error('יש להזין כתובת קישור תקינה.');
    }
}

const conflict = () => { throw Object.assign(new Error('ההגדרה השתנתה בשרת. הטיוטה נשמרה כאן; יש להעתיק את השינוי הרצוי או לבטל ולטעון מחדש לפני שמירה.'), { code: 'FIELD_DRAFT_CONFLICT' }); };

// Merge only draft-owned changes onto fresh server truth. Conflicting properties
// fail closed; the final PUT still uses the server's atomic If-Match version.
export function mergeFieldDraft(base, draft, latest, fieldId) {
    validateFieldDraft(base, draft, fieldId);
    const changes = draft.fields.filter((field) => !equal(field, base.fields.find((item) => item.id === field.id)));
    const merged = { ...latest, fields: [...latest.fields] };
    for (const field of changes) {
        const before = base.fields.find((item) => item.id === field.id);
        const index = merged.fields.findIndex((item) => item.id === field.id);
        if (!before) {
            if (index !== -1) conflict();
            merged.fields.push(cloneDraft(field));
            // Creation makes the field available. Display selection is separate
            // and must preserve even an intentionally empty saved layout.
            continue;
        }
        if (index === -1) conflict();
        const serverField = merged.fields[index];
        const result = { ...serverField };
        for (const key of new Set([...Object.keys(before), ...Object.keys(field)])) {
            if (equal(before[key], field[key])) continue;
            if (!equal(serverField[key], before[key]) && !equal(serverField[key], field[key])) conflict();
            if (Object.hasOwn(field, key)) result[key] = cloneDraft(field[key]);
            else delete result[key];
        }
        // A concurrently renamed/deleted parent option must not silently erase
        // a mapping during repository normalization.
        if (field.parentId && !equal(field.dependencyMap, before.dependencyMap)) {
            const oldParent = base.fields.find((item) => item.id === field.parentId);
            const newParent = latest.fields.find((item) => item.id === field.parentId);
            if (!equal(oldParent?.options, newParent?.options)) conflict();
        }
        merged.fields[index] = result;
    }
    // A child created concurrently was absent from the draft's rename/delete
    // transformations. Reject stale references before normalization can erase them.
    const changedOptions = new Set(changes.filter((item) => !equal(item.options,
        base.fields.find((original) => original.id === item.id)?.options)).map((item) => item.id));
    for (const child of merged.fields) {
        if (!changedOptions.has(child.parentId)) continue;
        const parent = merged.fields.find((item) => item.id === child.parentId);
        if (Object.keys(child.dependencyMap || {}).some((option) => !parent?.options?.includes(option))) conflict();
    }
    const field = merged.fields.find((item) => item.id === fieldId);
    if (isCanonicalIncidentDescriptionField(field)) {
        const oldField = base.fields.find((item) => item.id === fieldId);
        const incident = { ...(latest.general?.incidentDescription || {}) };
        for (const [property, key] of [['name', 'label'], ['placeholder', 'placeholder'], ['required', 'required'], ['helpText', 'helpText']]) {
            if (!equal(oldField?.[property], field[property])) incident[key] = field[property];
        }
        merged.general = { ...latest.general, incidentDescription: incident };
    }
    validateFieldDraft(base, merged, fieldId);
    validateFieldDraft(latest, merged, fieldId);
    return merged;
}

export async function saveFieldDraft(repository, roomId, base, draft, fieldId) {
    validateFieldDraft(base, draft, fieldId);
    const latest = await repository.load(roomId);
    try {
        const value = mergeFieldDraft(base, draft, latest.settings, fieldId);
        return await repository.save(roomId, value, latest.version);
    } catch (error) {
        // Keep the editor draft intact, but make fresh truth available for a
        // later Discard/open action without requiring a browser reload.
        error.latestSettings = latest;
        throw error;
    }
}
