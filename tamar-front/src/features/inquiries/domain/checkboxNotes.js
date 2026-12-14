export const hasCheckboxNotesValue = value => Array.isArray(value?.checkboxChoices);

export function checkboxChoices(value) {
    return hasCheckboxNotesValue(value)
        ? value.checkboxChoices.filter(row => Array.isArray(row) && row.length === 4)
            .map(([id, label, note, checked]) => ({ id, label, note, checked }))
        : (Array.isArray(value) ? value : []).map(label => ({ id: '', label, note: '', checked: true }));
}

export const packCheckboxChoices = rows => ({ checkboxChoices: rows.filter(row => row.checked || row.note)
    .map(({ id, label, note, checked }) => [id, label, note, checked]) });

export const selectedCheckboxLabels = value => checkboxChoices(value).filter(row => row.checked).map(row => row.label);

export function formatCheckboxNotes(value) {
    return checkboxChoices(value).filter(row => row.checked || row.note)
        .map(({ label, note }) => note ? `${label} — ${note}` : label);
}

export function checkboxRows(field, value) {
    const saved = checkboxChoices(value);
    const oldIds = new Map(saved.filter(row => row.id).map(row => [row.id, row]));
    const oldLabels = new Map(saved.filter(row => !row.id).map(row => [row.label, row]));
    const identifiers = new Map((field.checkboxNotes?.options || []).map(({ id, label }) => [label, id]));
    const used = new Set();
    const rows = (field.options || []).map(label => {
        const id = identifiers.get(label) || '';
        const previous = oldIds.get(id) || oldLabels.get(label);
        if (previous) used.add(previous);
        return { id, label, note: previous?.note || '', checked: Boolean(previous?.checked) };
    });
    return [...rows, ...saved.filter(row => !used.has(row)).map(row => ({ ...row, historical: true }))];
}

export const filledFieldValue = value => hasCheckboxNotesValue(value) ? selectedCheckboxLabels(value).length > 0
    : Array.isArray(value) ? value.length > 0 : Boolean(String(value ?? '').trim());
