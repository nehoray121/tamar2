const validId = value => typeof value === 'string' && /^[a-zA-Z0-9_-]{1,64}$/.test(value);
const validText = (value, max = 200) => typeof value === 'string' && value.length <= max && !/[\u0000-\u001f\u007f]/u.test(value);
const unique = items => new Set(items).size === items.length;
const hasChoices = value => Array.isArray(value?.checkboxChoices);
const hasSelection = value => hasChoices(value) && value.checkboxChoices.some(row => row?.[3] === true);
const rowKey = (id, label) => id ? `id:${id}` : `label:${label}`;
const onlyKeys = (value, allowed) => Object.keys(value).every(key => allowed.includes(key));

function validateNotesDefinition(field, invalid) {
    const notes = field.checkboxNotes;
    if (notes === undefined) return;
    if (field.type !== 'checkboxes' || !notes || typeof notes !== 'object' || Array.isArray(notes)
        || !onlyKeys(notes, ['enabled', 'title', 'placeholder', 'values', 'options', 'onlyChecked', 'required', 'clearOnUncheck'])
        || ['enabled', 'onlyChecked', 'required', 'clearOnUncheck'].some(key => typeof notes[key] !== 'boolean')
        || !validText(notes.title, 100) || !validText(notes.placeholder, 100)
        || !Array.isArray(notes.values) || notes.values.length > 1000 || !unique(notes.values)
        || notes.values.some(value => !validText(value) || !value || value.trim() !== value)
        || notes.enabled && notes.required && !notes.values.length
        || !Array.isArray(notes.options) || notes.options.length !== field.options?.length
        || notes.options.some(option => !option || typeof option !== 'object' || Array.isArray(option)
            || !onlyKeys(option, ['id', 'label']) || !validId(option.id) || !field.options.includes(option.label))
        || !unique(notes.options.map(option => option.id)) || !unique(notes.options.map(option => option.label))) {
        invalid(field, 'הגדרת ההערות לאפשרויות אינה תקינה.');
    }
}

function validateCheckboxChoices(field, value, previous, invalid) {
    const settings = field.checkboxNotes;
    const enabled = settings?.enabled === true;
    if (!hasChoices(value) || !onlyKeys(value, ['checkboxChoices']) || value.checkboxChoices.length > 1000
        || (!enabled && !hasChoices(previous))) invalid(field, 'ערך ההערות לאפשרויות אינו תקין.');
    const previousRows = hasChoices(previous) ? previous.checkboxChoices
        : (Array.isArray(previous) ? previous : []).map(label => ['', label, '', true]);
    const old = new Map(previousRows.filter(row => Array.isArray(row) && row.length === 4).map(row => [rowKey(row[0], row[1]), row]));
    const configured = new Map((settings?.options || []).map(({ id, label }) => [id, label]));
    const seen = new Set();
    const rows = [];
    for (const row of value.checkboxChoices) {
        if (!Array.isArray(row) || row.length !== 4) invalid(field, 'ערך אפשרות אינו תקין.');
        const [id, label, note, checked] = row;
        if ((id !== '' && !validId(id)) || !validText(label) || !label.trim() || !validText(note) || typeof checked !== 'boolean') {
            invalid(field, 'ערך אפשרות אינו תקין.');
        }
        const key = rowKey(id, label);
        const prior = old.get(key);
        const current = configured.get(id) ?? (!settings && !id && field.options?.includes(label) ? label : undefined);
        const retired = current === undefined;
        if (seen.has(key) || (retired && (!prior || checked && !prior[3]))) invalid(field, 'נבחרה אפשרות שאינה זמינה.');
        seen.add(key);
        if (note && prior?.[2] !== note && (!enabled || retired || !settings.values.includes(note) || settings.onlyChecked && !checked)) {
            invalid(field, 'נבחרה הערה שאינה זמינה.');
        }
        const storedNote = !checked && (enabled && settings.clearOnUncheck && prior?.[3]) ? '' : note;
        if (enabled && settings.required && checked && !retired && !storedNote) {
            invalid(field, `יש לבחור הערה עבור ${current}.`);
        }
        if (checked || storedNote) rows.push([id, current ?? prior[1], storedNote, checked]);
    }
    return { checkboxChoices: rows };
}

module.exports = { hasChoices, hasSelection, validateNotesDefinition, validateCheckboxChoices };
