// Tamar historical field compatibility v1
import test from 'node:test';
import assert from 'node:assert/strict';
import { firstTypedFieldError } from '../domain/typedFieldValues.js';
import { historicalValueLabel, ticketFieldRequired, ticketDetailLayout } from '../domain/historicalFields.js';
import { inquiryDetailLayout } from '../layout/inquiryDetailLayout.js';

test('new required time and checkbox fields do not block an unchanged old draft', () => {
    const fields = [{ id: 'time', type: 'time', required: true }, { id: 'checks', type: 'checkboxes', required: true }];
    assert.equal(firstTypedFieldError(fields, { old: 'edit' }, { old: 'old' }), '');
    assert.ok(firstTypedFieldError(fields, {}));
    assert.ok(firstTypedFieldError(fields, { time: '25:00' }, {}));
});
test('detail uses historical requiredness, shows new empty fields and retains removed field values', () => {
    const settings = { fields: [{ id: 'new', type: 'time', name: 'New', required: true }], sections: [] };
    const layout = ticketDetailLayout(inquiryDetailLayout(settings), settings, { fieldValues: { deleted: ['old'] }, fieldValidationPolicy: { version: 1, required: [] } });
    assert.equal(layout.fields.find(f => f.id === 'new').required, false);
    assert.equal(layout.fields.find(f => f.id === 'deleted').readOnly, true);
    assert.ok(layout.sections.some(s => s.fields.some(f => f.id === 'new')));
    assert.ok(layout.sections.some(s => s.fields.some(f => f.id === 'deleted')));
    assert.deepEqual(settings.sections, []);
});
test('historical value labels survive option and type changes without mutating values', () => {
    assert.match(historicalValueLabel({ type: 'select', options: ['new'] }, 'old'), /old/);
    assert.match(historicalValueLabel({ type: 'time' }, 'old text'), /old text/);
    assert.match(historicalValueLabel({ type: 'checkboxes', options: ['new'] }, 'old scalar'), /old scalar/);
    assert.equal(historicalValueLabel({ type: 'select', options: ['new'] }, 'new'), '');
    assert.equal(historicalValueLabel({ type: 'time' }, null), '');
});
test('required dependency predicates use creation rules', () => {
    const field = { id: 'child', required: true };
    const policy = { version: 1, required: [{ id: 'child', parentId: 'p', parentValues: ['A'] }] };
    assert.equal(ticketFieldRequired(field, policy, { p: 'A' }), true);
    assert.equal(ticketFieldRequired(field, policy, { p: 'B' }), false);
    assert.equal(ticketFieldRequired(field, null, { p: 'A' }), false);
});
