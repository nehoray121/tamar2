const { test } = require('node:test');
const assert = require('node:assert/strict');
const { validateTypedDefinitions, validateTypedValues } = require('../src/modules/tickets/domain/typedFieldValidation.js');
const { captureRequiredPolicy } = require('../src/modules/tickets/domain/historicalFieldPolicy.js');

const field = { id: 'checklist', type: 'checkboxes', name: 'בדיקות', options: ['ראשון', 'שני', 'שלישי'], required: true,
    checkboxNotes: { enabled: true, title: 'סטטוס', placeholder: 'בחרו סטטוס', onlyChecked: true, required: true, clearOnUncheck: true,
        options: [{ id: 'first', label: 'ראשון' }, { id: 'second', label: 'שני' }, { id: 'third', label: 'שלישי' }], values: ['בוצע', 'לטיפול'] } };
const value = (...rows) => ({ checklist: { checkboxChoices: rows } });
const old = value(['first', 'ראשון', 'בוצע', true], ['second', 'שני', 'לטיפול', true]);
const updated = (options, notes = {}) => ({ ...field, options, checkboxNotes: { ...field.checkboxNotes, ...notes } });
const context = { fieldValidationPolicy: captureRequiredPolicy([field], 'room', 1) };

test('separate notes are accepted and missing or unauthorized notes are rejected', () => {
    validateTypedDefinitions([field]);
    assert.deepEqual(validateTypedValues([field], old), old);
    for (const bad of [value(['first', 'ראשון', '', true]), value(['first', 'ראשון', 'לא מוכר', true]),
        value(['unknown', 'ראשון', 'בוצע', true]), value(['first', 'ראשון', 'בוצע', false]),
        { checklist: ['ראשון'] }, value()]) assert.throws(() => validateTypedValues([field], bad), { code: 'INVALID_TYPED_FIELD_VALUE' });
    assert.throws(() => validateTypedDefinitions([updated(field.options, { options: field.options.map(label => ({ id: 'first', label })) })]));
    assert.throws(() => validateTypedDefinitions([updated(field.options, { values: ['בוצע', 'בוצע'] })]));
});

test('renaming, reordering and retiring options or note values preserves history and association', () => {
    const current = updated(['שלישי', 'שם חדש'], { options: [{ id: 'first', label: 'שם חדש' }, { id: 'third', label: 'שלישי' }], values: ['בוצע'] });
    validateTypedDefinitions([current]);
    assert.deepEqual(validateTypedValues([current], {}, old, context), old);
    const changed = value(['first', 'ראשון', 'בוצע', true], ['second', 'שני', 'לטיפול', true], ['third', 'שלישי', 'בוצע', true]);
    assert.deepEqual(validateTypedValues([current], changed, old, context), value(
        ['first', 'שם חדש', 'בוצע', true], ['second', 'שני', 'לטיפול', true], ['third', 'שלישי', 'בוצע', true]));
    assert.throws(() => validateTypedValues([current], changed), { code: 'INVALID_TYPED_FIELD_VALUE' });
});

test('legacy and disabled groups keep previous values and all three flags are respected', () => {
    const { checkboxNotes, ...legacy } = field;
    assert.deepEqual(validateTypedValues([legacy], { checklist: ['ראשון'] }), { checklist: ['ראשון'] });
    assert.deepEqual(validateTypedValues([field], {}, { checklist: ['ראשון'] }, {}), { checklist: ['ראשון'] });
    assert.deepEqual(validateTypedValues([field], value(['first', 'ראשון', 'בוצע', false], old.checklist.checkboxChoices[1]), old, context),
        value(old.checklist.checkboxChoices[1]));
    const optional = updated(field.options, { clearOnUncheck: false, onlyChecked: false, required: false });
    const unchecked = value(['first', 'ראשון', 'בוצע', false], ['second', 'שני', '', true]);
    assert.deepEqual(validateTypedValues([optional], unchecked, old, context), unchecked);
    const disabled = updated(field.options, { enabled: false });
    assert.deepEqual(validateTypedValues([disabled], {}, old, context), old);
    assert.deepEqual(validateTypedValues([disabled], { checklist: ['ראשון'] }), { checklist: ['ראשון'] });
});
