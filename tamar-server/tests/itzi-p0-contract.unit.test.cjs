const { test } = require('node:test');
const assert = require('node:assert/strict');
const { validatePayload } = require('../src/modules/itzi/validation.js');
const { credentialExpiry, assertCredentialNotExpired } = require('../src/modules/itzi/credentialExpiry.js');
const { mappingState, TEMPLATE } = require('../src/modules/itzi/managedFields.js');
const example = require('../docs/itzi-example-request.json');
const sample = () => structuredClone(example);

test('P0 subject rejects controls and all line separators without repairing input', () => {
    for (const separator of ['\n', '\r', '\t', '\0', '\u0001', '\u007f', '\u0085', '\u2028', '\u2029']) {
        const body = { ...sample(), subject: 'first' + separator + 'second' }, original = structuredClone(body);
        assert.throws(() => validatePayload(body, body.externalRequestId), { statusCode: 422 });
        assert.deepEqual(body, original);
    }
    for (const subject of ['כותרת בשורה אחת', 'x'.repeat(200)]) {
        const body = { ...sample(), subject }; assert.equal(validatePayload(body, body.externalRequestId), body);
    }
});
test('P0 new reportedAt is required, UTC and calendar-valid including leap years', () => {
    for (const reportedAt of [undefined, null, '', '2026-02-29T08:30:00Z', '2028-02-30T08:30:00Z', '2026-01-01T24:00:00Z', '2026-01-01T00:00:00+00:00']) {
        const body = { ...sample(), reportedAt }; assert.throws(() => validatePayload(body, body.externalRequestId), { statusCode: 422 });
    }
    for (const reportedAt of ['2028-02-29T08:30:00Z', '2026-01-01T00:00:00.123Z']) {
        const body = { ...sample(), reportedAt }; validatePayload(body, body.externalRequestId);
    }
});
test('P0 personal number and phone follow Tamar limits, case and leading zeros', () => {
    for (const personalNumber of ['0', '00Abc12345', ' abc09 ']) {
        const body = sample(); body.requester.claimedPersonalNumber = personalNumber;
        validatePayload(body, body.externalRequestId); assert.equal(body.requester.claimedPersonalNumber, personalNumber);
    }
    for (const value of ['01234567890', 'א123', 'a-b', 123, null]) {
        const body = sample(); body.requester.claimedPersonalNumber = value;
        assert.throws(() => validatePayload(body, body.externalRequestId), { statusCode: 422 });
    }
    for (const phone of ['0012345678', '+123', 'ab12']) {
        const body = sample(); body.requester.phone = phone; validatePayload(body, body.externalRequestId);
    }
    for (const phone of ['01234567890', '', '   ', 12, null]) {
        const body = sample(); body.requester.phone = phone; assert.throws(() => validatePayload(body, body.externalRequestId), { statusCode: 422 });
    }
});
test('P0 unknown intake fields, including nested fields, are 422; JSON/header failures remain 400', () => {
    const bodies = [{ ...sample(), status: 'APPROVED' }, { ...sample(), requester: { userId: 'fake' } }, { ...sample(), device: { bad: true } },
        { ...sample(), diagnostics: [{ code: 'x', result: 'passed', unknown: 1 }] }, { ...sample(), submission: { mode: 'SELF', bad: 1 } }];
    for (const body of bodies) assert.throws(() => validatePayload(body, body.externalRequestId), { statusCode: 422, code: 'UNKNOWN_ITZI_FIELD' });
    assert.throws(() => validatePayload([], ''), { statusCode: 400 });
    assert.throws(() => validatePayload(sample(), 'wrong'), { statusCode: 400 });
});
test('P0 expiry boundaries, default 90 days and legacy null/missing transition', () => {
    const now = Date.parse('2026-11-05T00:00:00Z');
    assert.equal(credentialExpiry(undefined, now).getTime(), now + 90 * 86400000);
    for (const client of [{}, { expiresAt: null }, { expiresAt: new Date(now + 1) }]) assert.doesNotThrow(() => assertCredentialNotExpired(client, now));
    for (const expiresAt of [new Date(now), new Date(now - 1), 'invalid']) assert.throws(() => assertCredentialNotExpired({ expiresAt }, now), { statusCode: 401, code: 'ITZI_CREDENTIAL_EXPIRED' });
    for (const value of [null, '', '2027-02-30T00:00:00Z', '2026-11-05T00:00:00Z', '2027-01-01T00:00:00+00:00']) assert.throws(() => credentialExpiry(value, now), { statusCode: 422 });
});
test('P0 explicit mappings use existing optional fields, never mandatory fields or duplicate targets', () => {
    const settings = { fields: TEMPLATE.map((template, i) => ({ id: 'ordinary-' + i, name: template.name, type: template.type, maxLength: template.maxLength, required: false })) };
    const original = structuredClone(settings);
    const bindings = Object.fromEntries(TEMPLATE.map((template, i) => [template.sourceKey, 'ordinary-' + i]));
    assert.equal(mappingState(settings).ready, false, 'same name never infers a binding');
    assert.equal(mappingState(settings, bindings).ready, true);
    assert.deepEqual(settings, original);
    for (const mutation of [field => { field.id = 'phone'; }, field => { field.maxLength = 1; }, field => { field.required = true; }, field => { field.type = 'select'; }, field => { field.showInNewInquiry = false; }]) {
        const changed = structuredClone(settings); mutation(changed.fields[0]); assert.equal(mappingState(changed, bindings).ready, false);
    }
    assert.equal(mappingState(settings, { ...bindings, 'itzi.device.os': 'ordinary-0' }).ready, false);
});
test('P0 OpenAPI is reproducible and keeps existing extension DTOs and internal errors', () => {
    const expected = require('../scripts/write-itzi-openapi.js'), actual = require('../docs/itzi-openapi.json');
    assert.deepEqual(actual, expected);
    assert.ok(actual.components.schemas.IntakePayload.required.includes('reportedAt'));
    const phone = actual.components.schemas.IntakePayload.properties.requester.properties.phone;
    assert.equal(phone.anyOf[0].maxLength, 10);
    const grouped = new RegExp(phone.anyOf[1].pattern);
    assert.ok(grouped.test('050-123-4567') && grouped.test('03-123-4567'));
    assert.ok(!grouped.test('01234567890') && !grouped.test('050-123-45678'));
    for (const key of ['source', 'submittedByName', 'reviewer']) assert.ok(actual.components.schemas.Intake.properties[key]);
    for (const key of ['status', 'reviewedAt', 'reviewer']) assert.ok(actual.components.schemas.RequestContext.properties[key]);
    assert.ok(actual.components.schemas.ActionReviewer);
    for (const [path, routes] of Object.entries(actual.paths)) for (const operation of Object.values(routes)) {
        for (const [status, response] of Object.entries(operation.responses || {})) if (Number(status) >= 400) {
            assert.equal(response.content['application/json'].schema.$ref, '#/components/schemas/' + (path.startsWith('/api/integrations/itzi/v2/') ? 'ExternalError' : 'Error'));
        }
    }
});
