// Tamar historical field compatibility v1
const test = require('node:test');
const assert = require('node:assert/strict');
const { validateTypedValues: validate, validateTypedDefinitions, validateRoomTypedValues, validateTicketCreateContract } = require('../src/modules/tickets/domain/typedFieldValidation.js');
const { captureRequiredPolicy } = require('../src/modules/tickets/domain/historicalFieldPolicy.js');
const Setting = require('../src/modules/settings/models/OrganizationSetting.js');
const text = (id, required = false) => ({ id, type: 'text', required });
const context = fields => ({ fieldValidationPolicy: captureRequiredPolicy(fields, 'room', 7) });

test('the ten-character contact limits apply only to ticket creation and preserve leading zeros', () => {
    const contact = { customerId: '0012345678', phone: '0123456789', customerName: 'Synthetic' };
    const input = { subject: 'Test subject', description: 'Test description', priority: 'LOW', fieldValues: contact };
    assert.equal(validateTicketCreateContract(input).fieldValues.customerId, contact.customerId);
    assert.equal(validateTicketCreateContract(input).fieldValues.phone, contact.phone);
    for (const key of ['customerId', 'phone']) {
        const longer = { ...contact, [key]: contact[key] + '0' };
        assert.throws(() => validateTicketCreateContract({ ...input, fieldValues: longer }), { code: 'INVALID_TYPED_FIELD_VALUE' });
        assert.deepEqual(validate([], longer, contact), longer);
    }
});
test('new tickets require current fields and reject invalid current options, dates, dependencies', () => {
    const fields = [text('required', true), { id: 'choice', type: 'select', options: ['A'] }];
    for (const value of [undefined, null, '', '  ']) assert.throws(() => validate(fields, { required: value }));
    assert.deepEqual(validate(fields, { required: 'present', choice: 'A' }), { required: 'present', choice: 'A' });
    assert.throws(() => validate(fields, { required: 'present', choice: 'retired' }));
});
test('requiredness is captured compactly and does not follow new fields or optional-to-required changes', () => {
    const oldFields = [text('oldRequired', true), text('optional')];
    const policy = context(oldFields);
    const current = [text('oldRequired', false), text('optional', true), text('newRequired', true), { id: 'newTime', type: 'time', required: true }];
    const previous = { oldRequired: 'keep', optional: '', obsolete: { old: 'data' } };
    assert.deepEqual(validate(current, { optional: '', newRequired: '', unrelated: 'edit' }, previous, policy), { ...previous, newRequired: '', unrelated: 'edit' });
    assert.throws(() => validate(current, { oldRequired: '' }, previous, policy));
    assert.throws(() => validate(current, { newTime: '25:00' }, previous, policy));
    assert.deepEqual(policy.fieldValidationPolicy, { version: 1, roomId: 'room', settingsVersion: 7, required: [{ id: 'oldRequired' }] });
});
test('legacy policy never guesses requiredness but still validates changed values and JSON safety', () => {
    const fields = [text('new', true), { id: 'time', type: 'time', required: true }];
    assert.deepEqual(validate(fields, { new: '' }, { obsolete: 'saved' }), { obsolete: 'saved', new: '' });
    assert.throws(() => validate(fields, { time: 'bad' }, {}));
    for (const value of [null, [], { $where: 'bad' }, JSON.parse('{"__proto__":{"bad":1}}')]) assert.throws(() => validate(fields, value, {}));
    assert.throws(() => validate(fields, { customerId: '' }, { customerId: '123' }));
});
test('new mandatory fields accept explicit empty null on old tickets while original mandatory fields reject it', () => {
    const fields = [{ id: 'time', type: 'time', required: true }, { id: 'checks', type: 'checkboxes', required: true, options: ['A'] }];
    assert.deepEqual(validate(fields, { time: null, checks: null }, {}, context([])), { time: null, checks: null });
    assert.throws(() => validate(fields, { time: null }, { time: '12:00', checks: ['A'] }, context(fields)));
    assert.throws(() => validate(fields, { time: null, checks: null }));
});
test('partial updates preserve all omitted keys, nulls, old IDs and historical email without accepting its replacement', () => {
    const old = { gone: 'A', nil: null, structured: { a: [1] }, customerEmail: 'historical@example.test' };
    assert.deepEqual(validate([text('new')], { new: 'B', customerEmail: 'forged@example.test' }, old), { ...old, new: 'B' });
    assert.deepEqual(old, { gone: 'A', nil: null, structured: { a: [1] }, customerEmail: 'historical@example.test' });
});
test('removed options and changed types stay intact; edited values obey current definitions', () => {
    const fields = [{ id: 'choice', type: 'select', options: ['new'] }, { id: 'changedType', type: 'time' }];
    const previous = { choice: 'retired', changedType: ['historic'] };
    assert.deepEqual(validate(fields, previous, previous), previous);
    assert.deepEqual(validate(fields, { choice: 'new' }, previous), { ...previous, choice: 'new' });
    assert.throws(() => validate(fields, { choice: 'forged' }, previous));
    assert.throws(() => validate(fields, { changedType: 'invalid' }, previous));
});
test('changed dependencies alone preserve values; changing a parent requires an explicit compatible child update', () => {
    const fields = [{ id: 'parent', type: 'select', options: ['A', 'B'] },
        { id: 'child', type: 'select', parentId: 'parent', dependencyMap: { B: ['Y'] }, options: ['Y'], required: true }];
    const previous = { parent: 'A', child: 'removed', gone: 'keep' };
    assert.deepEqual(validate(fields, { unrelated: 'edit' }, previous), { ...previous, unrelated: 'edit' });
    assert.throws(() => validate(fields, { parent: 'B' }, previous));
    assert.deepEqual(validate(fields, { parent: 'B', child: 'Y' }, previous), { ...previous, parent: 'B', child: 'Y' });
    assert.deepEqual(validate(fields, { parent: 'B', child: '' }, previous), { ...previous, parent: 'B', child: '' });
    const policy = context(fields);
    assert.throws(() => validate(fields, { parent: 'B', child: '' }, previous, policy));
    assert.equal(previous.child, 'removed');
});
test('historical required predicates survive a changed mapping and priority dependencies', () => {
    const fields = [{ id: 'child', type: 'select', parentId: 'priority', dependencyMap: { 'גבוהה-1': ['X'] }, required: true }];
    const policy = context(fields);
    assert.throws(() => validate([], { child: '' }, { child: 'X' }, { ...policy, priority: 'HIGH', previousPriority: 'HIGH' }));
    assert.equal(validate([], { child: '' }, { child: 'X' }, { ...policy, priority: 'LOW', previousPriority: 'HIGH' }).child, '');
});
test('invalid field configurations fail explicitly, including null, duplicate IDs and cycles', () => {
    for (const fields of [null, {}, [null], [text('a'), text('a')], [{ id: 'a', type: 'unknown' }],
        [{ id: 'a', type: 'select', options: [null] }],
        [{ id: 'a', type: 'select', parentId: 'missing', dependencyMap: {} }],
        [{ id: 'a', type: 'select', parentId: 'b', dependencyMap: {} }, { id: 'b', type: 'select', parentId: 'a', dependencyMap: {} }]]) {
        assert.throws(() => validateTypedDefinitions(fields), { code: 'INVALID_FIELD_DEFINITIONS' });
    }
});
test('room validation and policy use one settings read in the same transaction', async t => {
    const session = {}, fields = [text('atCreation', true)];
    let reads = 0, policy;
    t.mock.method(Setting, 'findOne', () => { reads++; return { session(received) { assert.equal(received, session); return this; }, async lean() { return { version: 9, value: { fields } }; } }; });
    const values = await validateRoomTypedValues('room', { atCreation: 'ok' }, session, undefined, { capturePolicy: value => { policy = value; } });
    assert.equal(reads, 1); assert.equal(values.atCreation, 'ok'); assert.equal(policy.settingsVersion, 9);
    fields.push(text('later', true));
    assert.deepEqual(policy.required, [{ id: 'atCreation' }]);
});
