'use strict';
const assert = require('node:assert/strict');
const { before, after, beforeEach, test } = require('./helpers/activeItziContract.cjs').forFile(__filename);
const db = require('./helpers/testDatabase.js');
const api = require('../../e2e/itzi/windows-fixture.cjs');
const { Client, Intake, Directory } = require('../src/modules/itzi/models.js');
const Setting = require('../src/modules/settings/models/OrganizationSetting.js');
const Ticket = require('../src/modules/tickets/models/Ticket.js');
const Environment = require('../src/modules/organization/models/Environment.js');
const factory = require('../src/infrastructure/database/modelFactory.js');
const { TEMPLATE } = require('../src/modules/itzi/managedFields.js');
const { fingerprint } = require('../src/modules/itzi/validation.js');
const { validateResponse } = require('../../e2e/itzi/http-audit-contract.cjs');
const contract = require('../docs/itzi-openapi.json');
const prefix = '/api/integrations/itzi/v2';
const ok = (r, status = 200) => { assert.equal(r.status, status, JSON.stringify(r.body)); return r.data || r.body; };
const error = (r, status, code) => { assert.equal(r.status, status, JSON.stringify(r.body)); assert.equal(r.body.code, code); assert.deepEqual(Object.keys(r.body).sort(), ['code', 'details', 'message']); };
let runtime;
before(async () => { await db.connectTestDatabase(); runtime = await api.application(); });
beforeEach(db.clearTestCollections);
after(async () => {
    if (runtime?.server) await new Promise(resolve => {
        runtime.server.close(resolve);
        runtime.server.closeAllConnections();
    });
    await db.dropAndDisconnectTestDatabase();
});
const configure = (f, input) => api.request(runtime, api.configPath(f), { token: f.users.super.token, method: 'PUT', body: { ...api.configInput(f), ...input } });
const readSetting = room => Setting.findOne({ scopeType: 'ROOM', scopeId: room._id, namespace: 'room-settings' }).lean();
async function addOrdinaryFields(f) {
    const url = '/api/settings/rooms/' + api.id(f.rooms[0]);
    const old = ok(await api.request(runtime, url, { token: f.users.super.token }));
    const fields = TEMPLATE.map((template, i) => ({ id: 'existing-' + i, name: 'שדה קיים ' + i, type: template.type, maxLength: template.maxLength,
        group: 'room', scope: 'room', active: true, visible: true, showInDetails: true, showInNewInquiry: true, required: false, showInRow: false, width: 'חצי רוחב' }));
    ok(await api.request(runtime, url, { token: f.users.super.token, method: 'PUT', headers: { 'If-Match': String(old.version) }, body: { value: { ...old.value, fields: [...old.value.fields, ...fields] } } }));
    return Object.fromEntries(TEMPLATE.map((template, i) => [template.sourceKey, 'existing-' + i]));
}

test('P0 HTTP validates personal/phone/subject/reportedAt without mutation; approval retains LOW and leading zeros', async () => {
    const f = await api.createFixture(runtime); ok(await api.configure(runtime, f));
    const body = api.body(f, { requester: { claimedPersonalNumber: '00Abc12345', displayName: 'בדיקה', phone: '0012345678' } });
    const receipt = ok(await api.ingest(runtime, f, body), 201);
    const stored = await Intake.findById(receipt.intakeRequestId).lean(); assert.deepEqual(stored.rawPayload, body);
    const intake = ok(await api.detail(runtime, f, receipt));
    const approved = ok(await api.approval(runtime, f, intake));
    const ticket = await Ticket.findById(approved.linkedInquiryId).lean();
    assert.equal(ticket.priority, 'LOW'); assert.equal(ticket.fieldValues.customerId, '00Abc12345'); assert.equal(ticket.fieldValues.phone, '0012345678');
    assert.equal(ok(await api.approval(runtime, f, intake)).linkedInquiryId, approved.linkedInquiryId);
    for (const input of [{ reportedAt: undefined }, { reportedAt: '2026-02-30T08:30:00Z' }, { reportedAt: '2026-01-01T00:00:00+02:00' },
        { subject: 'first\nsecond' }, { subject: 'first\tsecond' }, { subject: 'x'.repeat(201) },
        { requester: { phone: '01234567890' } }, { requester: { claimedPersonalNumber: '01234567890' } }, { requester: { claimedPersonalNumber: 'a-b' } }]) {
        const result = await api.ingest(runtime, f, api.body(f, input)); error(result, 422, 'INVALID_ITZI_FIELD'); assert.ok(result.body.details.length);
    }
    assert.equal(await Intake.countDocuments({}), 1); assert.equal(await Ticket.countDocuments({}), 1);
});

test('P0 missing mappings never create fields/sections; explicit existing mapping resolves pending and retains the normal required fields', async () => {
    const f = await api.createFixture(runtime, { roomFields: 'none' });
    await Environment.updateOne({ _id: f.environment._id }, { $set: { ou: '0000000001' } }); f.environment.ou = '0000000001';
    const original = await readSetting(f.rooms[0]);
    const config = ok(await configure(f)); assert.equal(config.readiness, 'NEEDS_REPAIR'); assert.equal(config.mappingIssues.length, 4);
    assert.deepEqual(await readSetting(f.rooms[0]), original, 'config does not even create a settings document');
    const receipt = ok(await api.ingest(runtime, f), 201); assert.equal(receipt.routeStatus, 'NEEDS_CONFIGURATION');
    const pending = ok(await api.detail(runtime, f, receipt));
    assert.equal((await api.approval(runtime, f, pending)).status, 409);
    const bindings = await addOrdinaryFields(f), before = await readSetting(f.rooms[0]);
    const choicesPath = `/api/itzi/environments/${api.id(f.environment)}/rooms/${api.id(f.rooms[0])}/field-mappings`;
    const choices = await api.request(runtime, choicesPath, { token: f.users.super.token });
    assert.deepEqual(validateResponse('GET', choicesPath, 200, choices.body, contract), []);
    assert.equal(ok(choices).bindings['itzi.device.hostname'], undefined, 'ordinary field names never bind implicitly');
    assert.equal((await api.request(runtime, choicesPath, { token: f.users.manager.token })).status, 403);
    const ready = ok(await configure(f, { expectedVersion: config.version, bindings })); assert.equal(ready.readiness, 'READY');
    assert.deepEqual(await readSetting(f.rooms[0]), before, 'explicit mapping never changes definitions, layout or settings version');
    const current = ok(await api.detail(runtime, f, receipt)); assert.equal(current.routeStatus, 'RESOLVED');
    ok(await api.approval(runtime, f, current));
    const incomplete = ok(await api.ingest(runtime, f, api.body(f, { requester: {} })), 201);
    assert.ok([400, 422].includes((await api.approval(runtime, f, ok(await api.detail(runtime, f, incomplete)))).status));
    const bad = await configure(f, { expectedVersion: ready.version, bindings: { ...bindings, 'itzi.device.hostname': 'phone' } });
    assert.equal(bad.status, 422); assert.equal(bad.body.error.code, 'ITZI_FIELD_MAPPING_INVALID');
    assert.equal((await readSetting(f.rooms[0])).value.fields.some(field => field.ownerIntegration === 'ITZI'), false);
});

test('P0 existing managed fields remain intact; invalidated mapping blocks approval and preserves pending raw data', async () => {
    const f = await api.createFixture(runtime), before = await readSetting(f.rooms[0]);
    const config = ok(await api.configure(runtime, f)); assert.equal(config.readiness, 'READY'); assert.deepEqual(await readSetting(f.rooms[0]), before);
    const receipt = ok(await api.ingest(runtime, f), 201), pending = ok(await api.detail(runtime, f, receipt));
    await Setting.updateOne({ _id: before._id }, { $set: { 'value.fields.0.active': false } });
    assert.equal((await api.approval(runtime, f, pending)).status, 409);
    assert.equal(ok(await api.ingest(runtime, f), 201).routeStatus, 'NEEDS_CONFIGURATION');
    assert.equal(await Ticket.countDocuments({}), 0);
    const row = await Intake.findById(pending.id).lean(); assert.deepEqual(row.rawPayload, pending.rawPayload);
});

test('P0 credential expiry rejects write/read/replay, rotation renews stable client namespace and revoke remains final', async () => {
    const f = await api.createFixture(runtime), body = api.body(f);
    assert.ok(new Date(f.client.expiresAt).getTime() > Date.now() + 89 * 86400000);
    const receipt = ok(await api.ingest(runtime, f, body), 201);
    const context = await runtime.services.itziService.authenticateWindowsConnection(f.credential, 'intake:write');
    await Client.updateOne({ _id: f.client.id }, { $set: { expiresAt: new Date(Date.now() - 1000) } });
    error(await api.ingest(runtime, f, body), 401, 'ITZI_CREDENTIAL_EXPIRED');
    error(await api.ingest(runtime, f), 401, 'ITZI_CREDENTIAL_EXPIRED');
    error(await api.request(runtime, prefix + '/intake-requests/' + receipt.intakeRequestId, { credential: f.credential }), 401, 'ITZI_CREDENTIAL_EXPIRED');
    await assert.rejects(runtime.services.itziService.ingest(context, body, body.externalRequestId), { statusCode: 401, code: 'ITZI_CREDENTIAL_EXPIRED' });
    const rotate = ok(await api.request(runtime, `/api/itzi/clients/${f.client.id}/rotate`, { token: f.users.super.token, method: 'POST', body: { expectedVersion: f.client.version } }));
    assert.equal(rotate.client.id, f.client.id); error(await api.ingest(runtime, f, body), 401, 'INVALID_ITZI_CREDENTIAL');
    f.credential = rotate.credential;
    assert.equal(ok(await api.ingest(runtime, f, body)).intakeRequestId, receipt.intakeRequestId);
    ok(await api.request(runtime, `/api/itzi/clients/${f.client.id}/revoke`, { token: f.users.super.token, method: 'POST', body: { expectedVersion: rotate.client.version } }));
    error(await api.ingest(runtime, f, body), 401, 'INVALID_ITZI_CREDENTIAL'); assert.equal(await Intake.countDocuments({}), 1);
});

test('P0 legacy expiry remains valid until explicit CAS administrator transition; no migration or credential disclosure', async () => {
    const f = await api.createFixture(runtime); await Client.updateOne({ _id: f.client.id }, { $unset: { expiresAt: 1 } });
    const body = api.body(f); ok(await api.ingest(runtime, f, body), 201);
    const listed = ok(await api.request(runtime, `/api/itzi/environments/${api.id(f.environment)}/clients`, { token: f.users.super.token }));
    assert.equal(listed.items[0].expiryStatus, 'LEGACY_UNBOUNDED'); assert.equal(listed.items[0].expiresAt, null);
    const path = `/api/itzi/clients/${f.client.id}/expiry`, input = { expectedVersion: f.client.version, expiresAt: new Date(Date.now() + 86400000).toISOString() };
    assert.equal((await api.request(runtime, path, { token: f.users.manager.token, method: 'PUT', body: input })).status, 403);
    const response = await api.request(runtime, path, { token: f.users.super.token, method: 'PUT', body: input }); const changed = ok(response);
    assert.deepEqual(validateResponse('PUT', path, 200, response.body, contract), []);
    assert.equal(changed.client.expiryStatus, 'VALID'); assert.equal(changed.credential, undefined);
    assert.equal((await api.request(runtime, path, { token: f.users.super.token, method: 'PUT', body: input })).status, 409);
    assert.equal((await api.request(runtime, path, { token: f.users.super.token, method: 'PUT', body: { expectedVersion: changed.client.version, expiresAt: null } })).status, 422);
    ok(await api.ingest(runtime, f, body));
    const audit = await factory.connectionFor('management').collection('auditEvents').find({ entityId: new (require('mongoose').Types.ObjectId)(f.client.id) }).toArray();
    assert.ok(audit.length); assert.equal(JSON.stringify(audit).includes(f.credential), false);
});

test('P0 exact historical replay bypasses newer validation while changed content conflicts and final rejection never creates a ticket', async () => {
    const f = await api.createFixture(runtime), body = api.body(f), receipt = ok(await api.ingest(runtime, f, body), 201);
    const historical = { ...body, subject: 'historical\nsubject', requester: { ...body.requester, phone: '12345678901234567890123456789012', claimedPersonalNumber: '12345678901234567890' } }; delete historical.reportedAt;
    const model = await factory.modelForEnvironment('ItziIntakeRequest', f.environment._id);
    await model.collection.updateOne({ _id: new (require('mongoose').Types.ObjectId)(receipt.intakeRequestId) }, { $set: { rawPayload: historical, payloadFingerprint: fingerprint(historical) }, $unset: { reportedAt: 1 } });
    await factory.connectionFor('management').collection('intakeDirectory').updateOne({ intakeRequestId: new (require('mongoose').Types.ObjectId)(receipt.intakeRequestId) }, { $set: { payloadFingerprint: fingerprint(historical) } });
    assert.equal(ok(await api.ingest(runtime, f, historical)).intakeRequestId, receipt.intakeRequestId);
    error(await api.ingest(runtime, f, { ...historical, description: 'changed' }), 409, 'IDEMPOTENCY_CONFLICT');
    error(await api.ingest(runtime, f, { ...historical, externalRequestId: require('node:crypto').randomUUID() }), 422, 'INVALID_ITZI_FIELD');
    const pending = ok(await api.detail(runtime, f, receipt));
    ok(await api.request(runtime, `/api/itzi/intake-requests/${pending.id}/reject`, { token: f.users.super.token, method: 'POST', body: { expectedVersion: pending.version, routingVersion: pending.routingVersion, reason: 'בדיקה סינתטית' } }));
    assert.equal(ok(await api.ingest(runtime, f, historical)).status, 'REJECTED');
    assert.equal(await Intake.countDocuments({}), 1); assert.equal(await Ticket.countDocuments({}), 0);
});

test('P0 external HTTP errors use the contract, including JSON/parser failures; internal API envelope is unchanged', async () => {
    const f = await api.createFixture(runtime);
    error(await api.request(runtime, prefix + '/intake-requests', { credential: f.credential, method: 'POST', rawBody: '{broken' }), 400, 'VALIDATION_ERROR');
    error(await api.ingest(runtime, f, api.body(f), undefined, { headers: { 'Idempotency-Key': 'bad' } }), 400, 'INVALID_IDEMPOTENCY_KEY');
    error(await api.ingest(runtime, f, api.body(f, { roomId: 'fake' })), 422, 'UNKNOWN_ITZI_FIELD');
    error(await api.ingest(runtime, f, api.body(f, { device: { unexpected: true } })), 422, 'UNKNOWN_ITZI_FIELD');
    await Client.updateOne({ _id: f.client.id }, { $set: { scopes: ['intake:read'] } });
    error(await api.ingest(runtime, f), 403, 'ITZI_SCOPE_FORBIDDEN');
    const internal = await api.request(runtime, api.configPath(f), { token: f.users.manager.token });
    assert.equal(internal.status, 403); assert.equal(internal.body.success, false); assert.equal(internal.body.error.code, 'ITZI_CONFIGURATION_FORBIDDEN');
    const auth = runtime.services.itziService.authenticateWindowsConnection;
    runtime.services.itziService.authenticateWindowsConnection = async () => { throw Error('SECRET C:\\private\\key ' + f.credential); };
    try { const failed = await api.ingest(runtime, f); error(failed, 500, 'INTERNAL_ERROR'); assert.equal(JSON.stringify(failed.body).includes('SECRET'), false); assert.equal(JSON.stringify(failed.body).includes('private'), false); }
    finally { runtime.services.itziService.authenticateWindowsConnection = auth; }
});
