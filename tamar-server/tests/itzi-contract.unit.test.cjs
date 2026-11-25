const test = require('node:test');
const assert = require('node:assert/strict');
const { validatePayload, fingerprint, query } = require('../src/modules/itzi/validation.js');
const { sourceValues, remapDraft } = require('../src/modules/itzi/ItziService.js');
const { validateTicketCreateContract, validateTypedValues } = require('../src/modules/tickets/domain/typedFieldValidation.js');
const example = require('../../docs/itzi-example-request.json');
const clone = () => structuredClone(example);

test('v2 Field set 2 preserves exact source strings, HIGH and leading zeros', () => {
    const input = clone(), original = JSON.stringify(input);
    assert.equal(validatePayload(input, input.externalRequestId), input);
    assert.equal(JSON.stringify(input), original);
    assert.equal(sourceValues(input).customerId, '0012345');
    assert.equal(sourceValues(input).phone, '0501234567');
    assert.equal(input.priority, 'HIGH');
});
test('fingerprint ignores object key order but never silently normalizes text or array order', () => {
    const input = clone();
    assert.equal(fingerprint(input), fingerprint(Object.fromEntries(Object.entries(input).reverse())));
    assert.notEqual(fingerprint(input), fingerprint({ ...input, description: `${input.description} ` }));
    assert.notEqual(fingerprint({ diagnostics: [1, 2] }), fingerprint({ diagnostics: [2, 1] }));
});
test('OU is an exact ASCII digit string, names are descriptive, and only persisted legacy replay may omit OU', () => {
    for (const ou of ['0', '0000000001', '1234567890']) {
        const input = { ...clone(), ou }; delete input.environmentName;
        assert.equal(validatePayload(input, input.externalRequestId).ou, ou);
    }
    for (const ou of ['', ' 1', '1 ', '1\n', '1\r', '-1', '1.0', 'a', '١', '12345678901', 1, null]) {
        const input = { ...clone(), ou };
        assert.throws(() => validatePayload(input, input.externalRequestId), { code: 'INVALID_ITZI_OU', statusCode: 422 });
    }
    const input = clone(); delete input.ou;
    assert.throws(() => validatePayload(input, input.externalRequestId), { code: 'ITZI_OU_REQUIRED', statusCode: 422 });
    assert.equal(validatePayload(input, input.externalRequestId, { legacyReplay: true }), input);
    assert.notEqual(fingerprint(input), fingerprint({ ...input, ou: '0012345678' }));
});
test('new missing priority fails explicitly while an identical persisted legacy body can be validated', () => {
    const input = clone(); delete input.priority;
    assert.throws(() => validatePayload(input, input.externalRequestId), { code: 'FIELD_SET_2_REQUIRED', statusCode: 422 });
    assert.equal(validatePayload(input, input.externalRequestId, { legacyReplay: true }), input);
});
test('calendar-valid UTC, UUID and header correspondence are required', () => {
    for (const reportedAt of ['2026-02-31T08:30:00Z', '2026-10-26T25:30:00Z', '2026-10-26T08:30:00+02:00', 123]) {
        const input = { ...clone(), reportedAt }; assert.throws(() => validatePayload(input, input.externalRequestId), { code: 'INVALID_ITZI_FIELD' });
    }
    const input = clone(); assert.throws(() => validatePayload(input, input.externalRequestId.toUpperCase()), { code: 'INVALID_IDEMPOTENCY_KEY' });
});
test('unknown scope/identity and prototype keys are rejected at every object boundary', () => {
    for (const addition of [{ createdBy: 'admin' }, { roomId: 'target' }, { status: 'APPROVED' }, { userId: 'victim' }]) {
        const input = { ...clone(), ...addition }; assert.throws(() => validatePayload(input, input.externalRequestId), { code: 'UNKNOWN_ITZI_FIELD' });
    }
    const input = clone(); input.requester = JSON.parse('{"__proto__":{"admin":true}}');
    assert.throws(() => validatePayload(input, input.externalRequestId), { code: 'UNKNOWN_ITZI_FIELD' });
});
test('body and per-field limits reject without truncation and preserve maximal diagnostic source', () => {
    const input = clone(); input.diagnostics = Array.from({ length: 50 }, (_, n) => ({ code: `TEST_${n}`, result: 'failed', summary: 'A'.repeat(2000) }));
    validatePayload(input, input.externalRequestId);
    const values = sourceValues(input, { 'itzi.diagnostics.summary': 'diagnostic-summary' });
    assert.match(values['diagnostic-summary'], /50 בדיקות/u); assert.match(values['diagnostic-summary'], /TEST_49: failed/);
    assert.ok(values['diagnostic-summary'].length < 6000);
    assert.equal(input.diagnostics[49].summary.length, 2000);
    input.diagnostics.push({ code: 'ONE_TOO_MANY', result: 'passed' });
    assert.throws(() => validatePayload(input, input.externalRequestId), { statusCode: 422 });
    input.diagnostics.pop(); input.diagnostics.forEach(entry => { entry.summary = 'א'.repeat(2000); });
    validatePayload(input, input.externalRequestId);
    input.diagnostics.forEach(entry => { entry.summary = '界'.repeat(2000); });
    assert.throws(() => validatePayload(input, input.externalRequestId), { statusCode: 413 });
});
test('reroute remaps only canonical and proven managed fields, without name-based guessing', () => {
    const row = { rawPayload: clone(), managedBindings: { 'itzi.device.hostname': 'old-host' }, reviewDraft: { subject: 'Reviewed', fieldValues: { customerId: '000007', 'old-host': 'REVIEWED-HOST', unrelated: 'retained separately' } } };
    const next = remapDraft(row, { 'itzi.device.hostname': 'new-host' });
    assert.equal(next.fieldValues['new-host'], 'REVIEWED-HOST'); assert.equal(next.fieldValues.customerId, '000007');
    assert.equal(next.fieldValues.unrelated, undefined); assert.equal(row.reviewDraft.fieldValues.unrelated, 'retained separately');
});
test('public queries reject identity selection, operators, and invalid pagination', () => {
    for (const input of [{ userId: 'victim' }, { personalNumber: '123' }, { logon: 'person' }, { page: 0 }, { limit: 101 }, { page: '1.5' }]) assert.throws(() => query(input, true));
    assert.equal(query(Object.assign(Object.create(null), { page: '2', limit: '10' }), true).page, 2);
});
test('shared create contract requires three string customer fields and preserves manual description capacity', () => {
    const payload = { subject: 'Valid subject', description: 'x'.repeat(20000), priority: 'LOW', fieldValues: { customerId: '00001', customerName: 'Synthetic', phone: '+123' } };
    validateTicketCreateContract(payload);
    for (const field of ['customerId', 'customerName', 'phone']) {
        assert.throws(() => validateTicketCreateContract({ ...payload, fieldValues: { ...payload.fieldValues, [field]: '' } }), { code: 'INVALID_TYPED_FIELD_VALUE' });
        assert.throws(() => validateTicketCreateContract({ ...payload, fieldValues: { ...payload.fieldValues, [field]: 123 } }), { code: 'INVALID_TYPED_FIELD_VALUE' });
    }
    assert.equal(payload.fieldValues.customerId, '00001');
    const normalized = validateTicketCreateContract({ ...payload, description: '  Ａ\n  ב  ', subject: '  ＡBC  ' });
    assert.equal(normalized.description, 'A\n  ב'); assert.equal(normalized.subject, 'ABC');
    assert.throws(() => validateTicketCreateContract({ ...payload, description: 'bad\u0001text' }), { code: 'VALIDATION_ERROR' });
});
test('dynamic requiredness respects visibility/dependency, typed options and calendar dates', () => {
    const fields = [
        { id: 'hidden', name: 'Hidden', type: 'time', required: true, showInNewInquiry: false },
        { id: 'parent', name: 'Parent', type: 'select', options: ['one', 'none'] },
        { id: 'child', name: 'Child', type: 'select', required: true, parentId: 'parent', options: ['value'], dependencyMap: { one: ['value'] } },
        { id: 'date', name: 'Date', type: 'date' },
        { id: 'text', name: 'Text', type: 'text', maxLength: null }
    ];
    assert.equal(validateTypedValues(fields, { parent: 'none', text: 'unbounded' }).child, '');
    assert.throws(() => validateTypedValues(fields, { parent: 'one' }), { code: 'INVALID_DEPENDENT_FIELD_VALUE' });
    assert.throws(() => validateTypedValues(fields, { parent: 'bad' }), { code: 'INVALID_TYPED_FIELD_VALUE' });
    assert.throws(() => validateTypedValues(fields, { parent: 'none', date: '2026-02-31' }), { code: 'INVALID_TYPED_FIELD_VALUE' });
    assert.equal(validateTypedValues(fields, { parent: 'one', child: 'value', date: '2026-10-26' }).child, 'value');
});
test('unrelated historical updates keep old answers without requiring newly added fields', () => {
    const fields = [{ id: 'added', type: 'text', required: true }, { id: 'old', type: 'select', options: ['new'] }];
    assert.deepEqual(validateTypedValues(fields, { other: 'changed' }, { old: 'historic' }), { old: 'historic', other: 'changed' });
});
test('checked-in OpenAPI describes Windows v2.1 and gated connection-owned v2.2', () => {
    const contract = require('../../docs/itzi-openapi.json');
    const base = '/api/integrations/itzi/v2';
    for (const [path, method] of [['/intake-requests', 'post'], ['/intake-requests/{intakeRequestId}', 'get'], ['/catalog', 'get'], ['/inquiries', 'get'], ['/inquiries/{inquiryId}', 'get'], ['/inquiries/{inquiryId}/close', 'post']]) assert.ok(contract.paths[base + path]?.[method]);
    assert.deepEqual(contract.paths[base + '/inquiries'].get.security, [{ WindowsConnection: [] }]);
    assert.equal(contract.components.schemas.IntakePayload.additionalProperties, false);
    assert.equal(contract.components.schemas.PublicInquiry.properties.rawPayload, undefined);
});
