'use strict';
const assert = require('node:assert/strict');
const { before, beforeEach, after, test } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const execFile = require('node:util').promisify(require('node:child_process').execFile);
const { connectTestDatabase, clearTestCollections, dropAndDisconnectTestDatabase } = require('./helpers/testDatabase.js');
const { application, createFixture, body, request, ingest, configure, detail, approval, id } = require('../../e2e/itzi/windows-fixture.cjs');
const { Intake, Routing } = require('../src/modules/itzi/models.js');
const Ticket = require('../src/modules/tickets/models/Ticket.js');
const Setting = require('../src/modules/settings/models/OrganizationSetting.js');
const { TEMPLATE } = require('../src/modules/itzi/managedFields.js');
let runtime;
const ok = (response, status = 200) => { assert.equal(response.status, status, JSON.stringify(response.body)); return response.data || response.body; };
const saveEvidence = (name, data) => { if (process.env.TAMAR_ITZI_TEST_OUTPUT) fs.writeFileSync(path.join(process.env.TAMAR_ITZI_TEST_OUTPUT, name), JSON.stringify(data, null, 2)); };
const settingsPath = fixture => `/api/settings/rooms/${id(fixture.rooms[0])}`;
const getSettings = async fixture => ok(await request(runtime, settingsPath(fixture), { token: fixture.users.super.token }));
const fieldsOf = setting => setting.value.fields.filter(field => field.ownerIntegration === 'ITZI');
const manualPayload = fixture => ({ roomId: id(fixture.rooms[0]), subject: 'בדיקת שדות אופציונליים', description: 'תיאור סינתטי לבדיקת שדות IT-Zi ידניים', priority: 'LOW',
    fieldValues: { customerId: '0012345', customerName: 'לקוח בדיקת שדות', phone: '0501234567' } });
before(async () => { await connectTestDatabase(); runtime = await application(); });
beforeEach(clearTestCollections);
after(async () => { if (runtime?.server) await new Promise(resolve => runtime.server.close(resolve)); await dropAndDisconnectTestDatabase(); });

test('four managed fields are optional and visible immediately; repeated provisioning preserves IDs; empty manual create succeeds', async () => {
    const fixture = await createFixture(runtime), first = ok(await configure(runtime, fixture));
    const settings = await getSettings(fixture), fields = fieldsOf(settings);
    assert.equal(fields.length, 4);
    assert.deepEqual(new Set(fields.map(field => field.protectedSourceKey)), new Set(TEMPLATE.map(field => field.sourceKey)));
    for (const field of fields) {
        for (const key of ['active', 'visible', 'showInNewInquiry', 'showInDetails', 'cannotDelete']) assert.equal(field[key], true, field.name + ':' + key);
        assert.equal(field.required, false); assert.equal(typeof field.id, 'string');
        assert.equal(settings.value.itziManagedFields.bindings[field.protectedSourceKey], field.id);
        assert.equal(settings.value.sections.flatMap(section => section.fields || []).filter(ref => ref.id === field.id && ref.visible !== false).length, 1);
    }
    ok(await configure(runtime, fixture, first.version));
    assert.deepEqual(fieldsOf(await getSettings(fixture)).map(field => field.id), fields.map(field => field.id));
    const payload = manualPayload(fixture);
    const empty = ok(await request(runtime, '/api/tickets', { token: fixture.users.manager.token, method: 'POST', body: payload }), 201);
    for (const field of fields) assert.ok(empty.fieldValues[field.id] == null || empty.fieldValues[field.id] === '', field.id);
    const explicitEmpty = { ...manualPayload(fixture), fieldValues: { ...payload.fieldValues, ...Object.fromEntries(fields.map(field => [field.id, ''])) } };
    const blank = ok(await request(runtime, '/api/tickets', { token: fixture.users.manager.token, method: 'POST', body: explicitEmpty }), 201);
    for (const field of fields) assert.equal(blank.fieldValues[field.id], '');
    saveEvidence('managed-fields-optional.json', { fields, sameIdsAfterRepeat: true, omittedOptionalFieldsTicketId: empty.id, explicitEmptyFieldsTicketId: blank.id });
});

test('review edits persist by protected field IDs into approved Ticket while source and diagnostics remain immutable', async () => {
    const fixture = await createFixture(runtime); ok(await configure(runtime, fixture));
    const fields = fieldsOf(await getSettings(fixture));
    const payload = body(fixture, { diagnostics: [{ code: 'NETWORK_CONNECTIVITY', result: 'failed', summary: 'אבחון מקור שאין לשנות' }, { code: 'DNS_RESOLUTION', result: 'passed', summary: 'פרט אבחון מקורי נוסף' }] });
    const receipt = ok(await ingest(runtime, fixture, payload), 201);
    const original = await Intake.findById(receipt.intakeRequestId).lean();
    let intake = ok(await detail(runtime, fixture, receipt, 'manager'));
    const reviewed = Object.fromEntries(fields.map((field, index) => [field.id, ['REVIEWED-PC', 'Reviewed operating system', '4.7.2', 'סיכום בדיקה אנושי\nשורה נוספת'][index]]));
    const saved = ok(await request(runtime, `/api/itzi/intake-requests/${intake.id}`, { token: fixture.users.manager.token, method: 'PATCH', body: {
        expectedVersion: intake.version, routingVersion: intake.routingVersion,
        reviewDraft: { ...intake.reviewDraft, fieldValues: { ...intake.reviewDraft.fieldValues, ...reviewed } }
    } }));
    intake = ok(await detail(runtime, fixture, receipt, 'manager'));
    for (const [fieldId, value] of Object.entries(reviewed)) assert.equal(intake.reviewDraft.fieldValues[fieldId], value);
    const approved = ok(await approval(runtime, fixture, intake, {}, 'manager'));
    const ticketId = approved.linkedInquiryId;
    const ticket = ok(await request(runtime, `/api/tickets/${ticketId}`, { token: fixture.users.manager.token }));
    for (const [fieldId, value] of Object.entries(reviewed)) assert.equal(ticket.fieldValues[fieldId], value);
    assert.equal(String((await Ticket.findById(ticketId).lean()).createdBy), fixture.users.manager.id);
    const updatedValues = { ...ticket.fieldValues, [fields[0].id]: 'EDITED-NORMAL-PC', [fields[3].id]: '' };
    ok(await request(runtime, `/api/tickets/${ticketId}`, { token: fixture.users.manager.token, method: 'PATCH', headers: { 'If-Match': String(ticket.version) }, body: { fieldValues: updatedValues } }));
    const reloaded = ok(await request(runtime, `/api/tickets/${ticketId}`, { token: fixture.users.manager.token }));
    assert.equal(reloaded.fieldValues[fields[0].id], 'EDITED-NORMAL-PC'); assert.equal(reloaded.fieldValues[fields[3].id], '');
    const final = await Intake.findById(receipt.intakeRequestId).lean();
    assert.deepEqual(final.rawPayload, original.rawPayload); assert.deepEqual(final.rawPayload.diagnostics, payload.diagnostics);
    assert.equal(final.payloadFingerprint, original.payloadFingerprint); assert.deepEqual(final.managedBindings, original.managedBindings);
    assert.deepEqual(final.reviewDraft.fieldValues, saved.reviewDraft.fieldValues);
    saveEvidence('managed-fields-approval-roundtrip.json', { intakeId: intake.id, ticketId, bindings: final.managedBindings, reviewedFieldValues: reviewed,
        finalTicketFieldValues: reloaded.fieldValues, originalRawPayload: original.rawPayload, finalRawPayload: final.rawPayload,
        rawPayloadUnchanged: true, diagnosticsUnchanged: true, fingerprintUnchanged: true });
});

test('manual populated field IDs roundtrip through create/edit; deletion remains forbidden even for scoped super', async () => {
    const fixture = await createFixture(runtime); ok(await configure(runtime, fixture));
    const settings = await getSettings(fixture), fields = fieldsOf(settings), payload = manualPayload(fixture);
    const values = Object.fromEntries(fields.map((field, index) => [field.id, `MANUAL-${index}`]));
    const created = ok(await request(runtime, '/api/tickets', { token: fixture.users.manager.token, method: 'POST', body: { ...payload, fieldValues: { ...payload.fieldValues, ...values } } }), 201);
    for (const [fieldId, value] of Object.entries(values)) assert.equal(created.fieldValues[fieldId], value);
    for (const role of ['super', 'manager']) {
        const value = structuredClone(settings.value); value.fields = value.fields.filter(field => field.id !== fields[0].id);
        const denied = await request(runtime, settingsPath(fixture), { token: fixture.users[role].token, method: 'PUT', headers: { 'If-Match': String(settings.version) }, body: { value } });
        assert.equal(denied.status, 403); assert.equal(denied.body.error.code, 'ITZI_FIELD_DELETE_FORBIDDEN');
    }
    const after = await getSettings(fixture); assert.equal(after.version, settings.version); assert.deepEqual(fieldsOf(after), fields);
    const blankValues = { ...created.fieldValues, ...Object.fromEntries(fields.map(field => [field.id, ''])) };
    const edited = ok(await request(runtime, `/api/tickets/${created.id}`, { token: fixture.users.manager.token, method: 'PATCH', headers: { 'If-Match': String(created.version) }, body: { fieldValues: blankValues } }));
    for (const field of fields) assert.equal(edited.fieldValues[field.id], '');
});

test('existing-room repair CLI dry-run/apply/CAS/repeat preserves field IDs, labels, order, layouts, routing and source records', async () => {
    const fixture = await createFixture(runtime); ok(await configure(runtime, fixture));
    const receipt = ok(await ingest(runtime, fixture), 201);
    const created = ok(await request(runtime, '/api/tickets', { token: fixture.users.manager.token, method: 'POST', body: manualPayload(fixture) }), 201);
    const current = await getSettings(fixture), legacy = structuredClone(current.value);
    legacy.fields.reverse();
    legacy.fields.forEach((field, index) => { field.name += ' קיים'; if (index === 0) delete field.showInNewInquiry; else field.showInNewInquiry = false; });
    legacy.fields.push({ id: 'ordinary-hidden-fixture', name: 'שדה רגיל נסתר', type: 'text', active: true, visible: true, required: false, showInNewInquiry: false, showInDetails: true, showInRow: false, width: 'חצי רוחב', scope: 'room', group: 'room' });
    await Setting.updateOne({ scopeType: 'ROOM', scopeId: fixture.rooms[0]._id, namespace: 'room-settings' }, { $set: { value: legacy } });
    const before = await getSettings(fixture), originalIntake = await Intake.findById(receipt.intakeRequestId).lean(), originalTicket = await Ticket.findById(created.id).lean();
    const originalRoute = await Routing.findOne({ environmentId: fixture.environment._id }).lean();
    const cli = async args => {
        const result = await execFile(process.execPath, [path.resolve(__dirname, '../scripts/upgrade-itzi-field-visibility.js'), '--actor-id', fixture.users.super.id,
            '--environment-id', id(fixture.environment), '--room-id', id(fixture.rooms[0]), ...args], {
            env: { ...process.env, ITZI_MIGRATION_URI: process.env.TEST_MONGODB_URI }, windowsHide: true, timeout: 30000
        });
        return JSON.parse(result.stdout);
    };
    const dry = await cli([]); assert.equal(dry.dryRun, true); assert.equal(dry.applied, false); assert.equal(dry.changes.length, 4);
    assert.deepEqual(await getSettings(fixture), before);
    await assert.rejects(runtime.services.itziService.repairManagedFieldDisplay(fixture.users.manager.id, id(fixture.environment), id(fixture.rooms[0]), { dryRun: false, expectedVersion: before.version }), error => error.statusCode === 403);
    await assert.rejects(runtime.services.itziService.repairManagedFieldDisplay(fixture.users.super.id, id(fixture.environment), id(fixture.rooms[0]), { dryRun: false, expectedVersion: before.version + 1 }), error => error.statusCode === 409);
    assert.deepEqual(await getSettings(fixture), before);
    const applied = await cli(['--apply', '--confirm-itzi-field-visibility', '--expected-version', String(before.version)]);
    assert.equal(applied.applied, true); assert.equal(applied.settingsVersion, before.version + 1);
    const after = await getSettings(fixture), expected = structuredClone(before.value);
    for (const field of expected.fields.filter(field => field.ownerIntegration === 'ITZI')) field.showInNewInquiry = true;
    assert.deepEqual(after.value, expected); assert.equal(after.version, before.version + 1);
    const repeated = await cli(['--apply', '--confirm-itzi-field-visibility', '--expected-version', String(after.version)]);
    assert.equal(repeated.applied, false); assert.equal(repeated.changed, false); assert.deepEqual(await getSettings(fixture), after);
    assert.deepEqual(await Intake.findById(receipt.intakeRequestId).lean(), originalIntake);
    assert.deepEqual(await Ticket.findById(created.id).lean(), originalTicket);
    assert.deepEqual(await Routing.findOne({ environmentId: fixture.environment._id }).lean(), originalRoute);
    saveEvidence('existing-managed-display-repair.json', { dry, applied, repeated, beforeSettings: before, afterSettings: after,
        fieldIdsBindingsLabelsOrderLayoutsPreserved: true, intakeSourceAndDiagnosticsUnchanged: true, ticketUnchanged: true, routingUnchanged: true });
});
