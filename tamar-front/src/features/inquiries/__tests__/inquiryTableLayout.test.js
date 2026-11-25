import assert from 'node:assert/strict';
import test from 'node:test';
import { inquirySystemControls } from '../domain/inquirySystemControls.js';
import { availableInquiryTableColumns, inquiryTableFields } from '../layout/inquiryTableLayout.js';

test('locked or hidden form metadata leaves each system column selectable and named', () => {
    const required = Object.values(inquirySystemControls);
    const fields = required.map(({ id }) => ({ id, name: '  ', required: true, locked: true, active: false, visible: false, showInRow: false }));
    const catalog = inquiryTableFields({ fields, general: { incidentDescription: { label: '  ' } } });

    const available = availableInquiryTableColumns(catalog, [], false);
    for (const field of required) {
        assert.deepEqual(available.filter(column => column.id === field.id).map(column => column.name), [field.name]);
        assert.equal(availableInquiryTableColumns(catalog, [field.id], false).some(column => column.id === field.id), false);
    }
    assert.ok(fields.every(field => field.locked && field.required && !field.visible));
});

test('the picker respects existing custom visibility and managed field permissions', () => {
    const catalog = inquiryTableFields({ fields: [
        { id: 'custom', name: 'Custom field' },
        { id: 'hidden', name: 'Hidden field', visible: false },
        { id: 'integration', name: 'Integration field', ownerIntegration: 'ITZI' }
    ] });
    const ids = canEdit => availableInquiryTableColumns(catalog, ['priority'], canEdit).map(field => field.id);
    assert.ok(ids(false).includes('custom'));
    assert.ok(!ids(false).includes('hidden'));
    assert.ok(!ids(false).includes('integration'));
    assert.ok(ids(true).includes('integration'));
});
