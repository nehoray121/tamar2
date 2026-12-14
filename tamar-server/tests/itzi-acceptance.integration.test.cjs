'use strict';
const assert = require('node:assert/strict');
const { before, after, beforeEach, test } = require('./helpers/activeItziContract.cjs').forFile(__filename);
const fs = require('node:fs');
const path = require('node:path');
const execFile = require('node:util').promisify(require('node:child_process').execFile);
const { connectTestDatabase, clearTestCollections, dropAndDisconnectTestDatabase } = require('./helpers/testDatabase.js');
const { application, createFixture, body, person, request, ingest, configure, configPath, configInput, detail, approval, id } = require('../../e2e/itzi/windows-fixture.cjs');
const Ticket = require('../src/modules/tickets/models/Ticket.js');
const Setting = require('../src/modules/settings/models/OrganizationSetting.js');
const { Client, Directory, Intake, Link } = require('../src/modules/itzi/models.js');
const factory = require('../src/infrastructure/database/modelFactory.js');

let runtime;
const ok = (response, status = 200) => assert.equal(response.status, status, JSON.stringify(response.body));
const itemId = receipt => receipt.intakeRequestId || receipt.id;
const internalPath = intake => '/api/itzi/intake-requests/' + itemId(intake);
const me = '/api/integrations/itzi/v2/me';
const settingsPath = room => '/api/settings/rooms/' + id(room);
const managed = settings => settings.fields.filter(field => field.ownerIntegration === 'ITZI');
async function settings(fixture, room = fixture.rooms[0]) {
    const response = await request(runtime, settingsPath(room), { token: fixture.users.super.token }); ok(response); return response.data;
}
async function saveSettings(fixture, current, value, actor = 'super', room = fixture.rooms[0]) {
    return request(runtime, settingsPath(room), { token: fixture.users[actor].token, method: 'PUT',
        body: { value }, headers: { 'If-Match': String(current.version) } });
}
async function accepted(fixture, overrides, personToken) {
    const response = await ingest(runtime, fixture, body(fixture, overrides), personToken); ok(response, 201);
    const found = await detail(runtime, fixture, response.body); ok(found); return found.data;
}
async function linked(fixture, overrides, personToken) {
    const intake = await accepted(fixture, overrides, personToken);
    const result = await approval(runtime, fixture, intake); ok(result); return result.data;
}
const publicItems = response => response.body.items;

before(async () => { await connectTestDatabase(); runtime = await application(); });
beforeEach(clearTestCollections);
after(async () => {
    if (runtime?.server) await new Promise(resolve => runtime.server.close(resolve));
    await dropAndDisconnectTestDatabase();
});

test('B02 C01-C04: no implicit destination; ingest persists PENDING LOW without Ticket/number/email and exposes unresolved queue', async () => {
    const fixture = await createFixture(runtime);
    await require('../src/modules/organization/models/Room.js').updateOne({ _id: fixture.rooms[1]._id }, { $set: { isActive: false } });
    const config = await request(runtime, configPath(fixture), { token: fixture.users.super.token }); ok(config);
    assert.equal(config.data.roomId, null); assert.equal(config.data.version, 0);
    const beforeTickets = await Ticket.countDocuments({});
    const beforeRuntime = await factory.connectionFor('management').collection('runtime').countDocuments({ recordKind: { $in: ['TICKET_SEQUENCE', 'NUMBER_RESERVATION'] } });
    const payload = body(fixture), receipt = await ingest(runtime, fixture, payload); ok(receipt, 201);
    assert.equal(receipt.body.status, 'PENDING'); assert.equal(receipt.body.routeStatus, 'NEEDS_CONFIGURATION');
    assert.equal(receipt.body.linkedInquiryId, null);
    const stored = await Intake.findById(receipt.body.intakeRequestId).lean();
    assert.equal(stored.effectivePriority, 'LOW'); assert.deepEqual(stored.rawPayload, payload); assert.equal(stored.roomId, null);
    assert.equal(await Ticket.countDocuments({}), beforeTickets);
    assert.equal(await factory.connectionFor('management').collection('runtime').countDocuments({ recordKind: { $in: ['TICKET_SEQUENCE', 'NUMBER_RESERVATION'] } }), beforeRuntime);
    const environmentModel = await factory.modelForEnvironment('Ticket', fixture.environment._id);
    assert.equal(await environmentModel.db.collection('runtime').countDocuments({ recordKind: 'CUSTOMER_EMAIL' }), 0);
    assert.equal(await environmentModel.db.collection('events').countDocuments({ recordKind: 'SLA_EVENT' }), 0);
    const unresolved = await request(runtime, `/api/itzi/environments/${id(fixture.environment)}/unresolved`, { token: fixture.users.super.token }); ok(unresolved);
    assert.equal(unresolved.data.items.length, 1);
    const availability = await request(runtime, `/api/itzi/rooms/${id(fixture.rooms[0])}/availability`, { token: fixture.users.manager.token }); ok(availability);
    assert.equal(availability.data.enabled, false);
});

test('B01 B03 B10: explicit save reuses historical fields before first POST, retains similar ordinary fields and has CAS/idempotent bindings', async () => {
    const fixture = await createFixture(runtime);
    const current = await settings(fixture);
    const collision = { id: 'ordinary-similar', name: 'מחשב התקלה — IT‑Zi', type: 'longtext', required: false, active: true,
        visible: true, showInDetails: true, showInNewInquiry: true, showInRow: false, width: 'חצי רוחב', scope: 'room', group: 'room' };
    ok(await saveSettings(fixture, current, { ...current.value, fields: [...current.value.fields, collision] }));
    const first = await configure(runtime, fixture); ok(first);
    const value = (await settings(fixture)).value;
    assert.equal(managed(value).length, 4); assert.equal(value.fields.find(field => field.id === collision.id).type, 'longtext');
    assert.equal(await Intake.countDocuments({}), 0);
    const repeated = await configure(runtime, fixture, first.data.version); ok(repeated);
    assert.deepEqual((await settings(fixture)).value.itziManagedFields, value.itziManagedFields);
    const competing = await Promise.all([configure(runtime, fixture, repeated.data.version), configure(runtime, fixture, repeated.data.version)]);
    assert.deepEqual(competing.map(result => result.status).sort(), [200, 409]);
    assert.equal(managed((await settings(fixture)).value).length, 4);
});

test('B04 B05: only scoped SUPER_ADMIN configures; foreign room/sub-environment and foreign system are denied', async () => {
    const fixture = await createFixture(runtime, { foreign: true });
    for (const actor of ['manager', 'ordinary', 'environmentAdmin', 'subAdmin']) {
        const response = await request(runtime, configPath(fixture), { token: fixture.users[actor].token, method: 'PUT', body: configInput(fixture) });
        assert.equal(response.status, 403, actor + JSON.stringify(response.body));
    }
    const wrongRoom = await request(runtime, configPath(fixture), { token: fixture.users.super.token, method: 'PUT',
        body: { ...configInput(fixture), roomId: id(fixture.graphs[1].rooms[0]) } });
    assert.ok([400, 403, 422].includes(wrongRoom.status), JSON.stringify(wrongRoom.body));
    const foreign = fixture.graphs[2];
    const foreignConfig = await request(runtime, `/api/itzi/environments/${id(foreign.environment)}/config`, { token: fixture.users.super.token });
    assert.equal(foreignConfig.status, 403);
    await require('../src/modules/organization/models/SubEnvironment.js').updateOne({ _id: fixture.subEnvironment._id }, { $set: { isActive: false } });
    const inactive = await configure(runtime, fixture); assert.ok([400, 403, 404, 422].includes(inactive.status), JSON.stringify(inactive.body));
});

test('B06 B07 B08 B09: settings reject deletion/rebinding/deactivation even by super; ordinary fields stay editable', async () => {
    const fixture = await createFixture(runtime); ok(await configure(runtime, fixture));
    const current = await settings(fixture);
    const protectedId = managed(current.value)[0].id;
    const mutations = [
        value => { value.fields = value.fields.filter(field => field.id !== protectedId); },
        value => { value.fields.find(field => field.id === protectedId).id += '-changed'; },
        value => { delete value.fields.find(field => field.id === protectedId).ownerIntegration; },
        value => { value.fields.find(field => field.id === protectedId).protectedSourceKey = 'forged.source'; },
        value => { value.fields.find(field => field.id === protectedId).type = 'longtext'; },
        value => { value.fields.find(field => field.id === protectedId).active = false; },
        value => { value.fields.find(field => field.id === protectedId).showInDetails = false; },
        value => { delete value.itziManagedFields; },
        value => { value.sections = []; }
    ];
    for (const actor of ['super', 'manager']) for (const mutate of mutations) {
        const value = structuredClone(current.value); mutate(value);
        const response = await saveSettings(fixture, current, value, actor);
        assert.equal(response.status, 403, JSON.stringify(response.body));
    }
    const ordinary = { id: 'new-ordinary-field', name: 'שדה רגיל', type: 'text', active: true, visible: true,
        required: false, showInNewInquiry: true, showInDetails: true, showInRow: false, width: 'חצי רוחב', group: 'room', scope: 'room' };
    const added = await saveSettings(fixture, current, { ...current.value, fields: [...current.value.fields, ordinary] }, 'manager'); ok(added);
    const rename = structuredClone(added.data.value); rename.fields.find(field => field.id === protectedId).name = 'שם תצוגה מורשה';
    assert.equal((await saveSettings(fixture, added.data, rename, 'manager')).status, 403);
    ok(await saveSettings(fixture, added.data, rename, 'super'));
    assert.equal(managed((await settings(fixture)).value).length, 4);
});

test('C05 C06 C10: strict v2 validates OU, payload keys/types/headers and new missing priority; names never route', async () => {
    const fixture = await createFixture(runtime);
    for (const overrides of [{ schemaVersion: 3 }, { subject: '' }, { description: 5 }, { priority: 'CRITICAL' }, { createdBy: fixture.users.super.id },
        { requester: { claimedPersonalNumber: 12345 } }, { device: { hostname: 'x', unknown: true } },
        { diagnostics: [{ code: 'D', result: 'unknown', summary: 'x' }] }, { reportedAt: '2026-99-99T00:00:00Z' }]) {
        const result = await ingest(runtime, fixture, body(fixture, overrides));
        assert.ok([400, 422].includes(result.status), JSON.stringify(result.body));
    }
    const missingPriority = body(fixture); delete missingPriority.priority;
    assert.ok([400, 422].includes((await ingest(runtime, fixture, missingPriority)).status));
    const mismatch = await ingest(runtime, fixture, body(fixture), undefined, { headers: { 'Idempotency-Key': 'dba225fb-6b91-45d9-9e49-95dd876d21b6' } });
    assert.equal(mismatch.status, 400);
    const unknown = await ingest(runtime, fixture, body(fixture, { ou: '9999999999' }));
    assert.ok([403, 404].includes(unknown.status));
    const oversized = await request(runtime, '/api/integrations/itzi/v2/intake-requests', { credential: fixture.credential, method: 'POST',
        rawBody: JSON.stringify({ ...body(fixture), description: 'x'.repeat(270000) }) }); assert.equal(oversized.status, 413);
    const malicious = JSON.stringify(body(fixture)).replace('"schemaVersion":2', '"schemaVersion":2,"__proto__":{"admin":true}');
    assert.ok([400, 422].includes((await request(runtime, '/api/integrations/itzi/v2/intake-requests', { credential: fixture.credential, method: 'POST', rawBody: malicious })).status));
    await require('../src/modules/organization/models/Environment.js').updateOne({ _id: fixture.graphs[1].environment._id }, { $set: { name: fixture.environment.name } });
    assert.equal(await Intake.countDocuments({}), 0);
    const sameName = await ingest(runtime, fixture, body(fixture));
    assert.equal(sameName.status, 201, JSON.stringify(sameName.body));
    assert.equal(String((await Intake.findById(sameName.body.intakeRequestId).lean()).environmentId), String(fixture.environment._id));
});

test('C07 C11 C12: concurrent/replayed ingest resolves one immutable receipt; altered body conflicts and other client cannot read', async () => {
    const fixture = await createFixture(runtime); ok(await configure(runtime, fixture));
    const payload = body(fixture);
    const results = await Promise.all(Array.from({ length: 6 }, () => ingest(runtime, fixture, payload)));
    assert.equal(results.filter(result => result.status === 201).length, 1);
    assert.ok(results.every(result => [200, 201].includes(result.status)), JSON.stringify(results.map(r => r.body)));
    assert.equal(new Set(results.map(result => result.body.intakeRequestId)).size, 1);
    assert.equal(await Directory.countDocuments({}), 1); assert.equal(await Intake.countDocuments({}), 1);
    assert.equal((await ingest(runtime, fixture, { ...payload, description: 'changed' })).status, 409);
    const receiptPath = '/api/integrations/itzi/v2/intake-requests/' + results[0].body.intakeRequestId;
    ok(await request(runtime, receiptPath, { credential: fixture.credential }));
    const other = await runtime.services.itziService.registerClient(fixture.users.super.id, { name: 'אחר', environmentIds: [id(fixture.environment)], scopes: ['intake:read', 'intake:write'] });
    runtime.windows.clientId = other.client.id;
    assert.equal((await request(runtime, receiptPath)).status, 404);
});

test('C08: rotating credentials and renaming an environment keep the same global external idempotency record', async () => {
    const fixture = await createFixture(runtime);
    const payload = body(fixture), first = await ingest(runtime, fixture, payload); ok(first, 201);
    const rotation = await runtime.services.itziService.changeClient(fixture.users.super.id, fixture.client.id, { expectedVersion: fixture.client.version }, 'rotate');
    assert.equal((await ingest(runtime, fixture, payload)).status, 401);
    fixture.credential = rotation.credential;
    await require('../src/modules/organization/models/Environment.js').updateOne({ _id: fixture.environment._id }, { $set: { name: 'שם סביבה חדש' } });
    const replay = await ingest(runtime, fixture, payload); ok(replay);
    assert.equal(replay.body.intakeRequestId, first.body.intakeRequestId);
    assert.equal(await Directory.countDocuments({}), 1); assert.equal(await Intake.countDocuments({}), 1);
    await runtime.services.itziService.changeClient(fixture.users.super.id, fixture.client.id, { expectedVersion: rotation.client.version }, 'revoke');
    assert.equal((await ingest(runtime, fixture, payload)).status, 401);
});

test('C10: a historical body lacking priority is not replayed without a verified owner', async () => {
    const fixture = await createFixture(runtime);
    const payload = body(fixture); delete payload.priority;
    const fingerprint = require('../src/modules/itzi/validation.js').fingerprint(payload);
    const [legacy] = await Intake.create([{ integrationClientId: fixture.client.id, externalRequestId: payload.externalRequestId,
        rawPayload: payload, source: 'ITZI', effectivePriority: 'LOW', payloadFingerprint: fingerprint, receivedAt: new Date(), systemId: fixture.system._id,
        environmentId: fixture.environment._id, routingVersion: 0, routeStatus: 'NEEDS_CONFIGURATION' }]);
    await Directory.create([{ integrationClientId: fixture.client.id, externalRequestId: payload.externalRequestId,
        payloadFingerprint: fingerprint, intakeRequestId: legacy._id, systemId: fixture.system._id, environmentId: fixture.environment._id }]);
    const replay = await ingest(runtime, fixture, payload);
    assert.equal(replay.status, 404);
    assert.equal(replay.body.code, 'ITZI_INTAKE_NOT_FOUND');
    assert.equal(replay.body.intakeRequestId, undefined);
    assert.deepEqual((await Intake.findById(legacy._id).lean()).rawPayload, payload);
    const changed = { ...payload, externalRequestId: require('node:crypto').randomUUID() };
    const rejected = await ingest(runtime, fixture, changed); assert.equal(rejected.status, 422);
    assert.equal((rejected.body.error || rejected.body).code, 'FIELD_SET_2_REQUIRED');
});

test('D01 D02 D05 D06 D07 D09 B12: route save moves all PENDING, preserves raw/drafts and clears room board state; final records stay', async () => {
    const fixture = await createFixture(runtime);
    const unresolved = await accepted(fixture);
    ok(await configure(runtime, fixture));
    const first = (await detail(runtime, fixture, unresolved)).data;
    assert.equal(first.roomId, id(fixture.rooms[0]));
    const resolved = await accepted(fixture);
    const otherEnvironment = await accepted({ ...fixture, ...fixture.graphs[1] });
    const unchangedOther = await Intake.findById(otherEnvironment.id).lean();
    const approved = await linked(fixture);
    const rejected = await accepted(fixture);
    ok(await request(runtime, internalPath(rejected) + '/reject', { token: fixture.users.manager.token, method: 'POST',
        body: { expectedVersion: rejected.version, routingVersion: rejected.routingVersion, reason: 'סיבה פנימית' } }));
    const currentSetting = await settings(fixture);
    const ordinaryField = { id: 'old-only', name: 'הערת חדר ישן', type: 'text', active: true, visible: true, required: false,
        showInNewInquiry: true, showInDetails: true, showInRow: false, width: 'חצי רוחב', group: 'room', scope: 'room' };
    ok(await saveSettings(fixture, currentSetting, { ...currentSetting.value, fields: [...currentSetting.value.fields, ordinaryField] }));
    const draft = await request(runtime, internalPath(resolved), { token: fixture.users.manager.token, method: 'PATCH',
        body: { expectedVersion: resolved.version, routingVersion: resolved.routingVersion,
            reviewDraft: { description: 'טיוטה פרטית', fieldValues: { ...resolved.reviewDraft.fieldValues, 'old-only': 'ערך שצריך להישמר' } } } }); ok(draft);
    const board = `/api/itzi/rooms/${id(fixture.rooms[0])}`;
    const category = await request(runtime, board + '/categories', { token: fixture.users.manager.token, method: 'POST', body: { name: 'קטגוריה בחדר הישן' } }); ok(category, 201);
    ok(await request(runtime, board + `/items/${resolved.id}/state`, { token: fixture.users.manager.token, method: 'PATCH',
        body: { categoryId: category.data.id, isPinned: true }, headers: { 'If-Match': '"0"' } }));
    const before = await Intake.findById(resolved.id).lean();
    assert.equal(String(before.boardState.categoryId), category.data.id); assert.equal(before.boardState.isPinned, true);
    const changed = await configure(runtime, fixture, 1, 1); ok(changed);
    const after = await Intake.findById(resolved.id).lean();
    assert.equal(String(after.roomId), id(fixture.rooms[1])); assert.equal(after.routingVersion, changed.data.version);
    assert.deepEqual(after.rawPayload, before.rawPayload); assert.equal(after.payloadFingerprint, before.payloadFingerprint);
    assert.equal(after.receivedAt.getTime(), before.receivedAt.getTime());
    assert.match(JSON.stringify(after.reviewDraft) + JSON.stringify(after.preservedDrafts), /ערך שצריך להישמר/);
    assert.equal(after.boardState.categoryId, null); assert.equal(after.boardState.isPinned, false);
    assert.equal((await approval(runtime, fixture, first)).status, 409);
    assert.equal((await detail(runtime, fixture, resolved, 'manager')).status, 404);
    assert.equal((await detail(runtime, fixture, resolved, 'destinationManager')).status, 200);
    assert.equal(String((await Intake.findById(approved.id).lean()).roomId), id(fixture.rooms[0]));
    assert.equal(String((await Intake.findById(rejected.id).lean()).roomId), id(fixture.rooms[0]));
    assert.deepEqual(await Intake.findById(otherEnvironment.id).lean(), unchangedOther);
    assert.equal(managed((await settings(fixture)).value).length, 4);
    assert.equal(managed((await settings(fixture, fixture.rooms[1])).value).length, 4);
    const removed = await request(runtime, configPath(fixture), { token: fixture.users.super.token, method: 'PUT',
        body: { expectedVersion: changed.data.version, roomId: null, subEnvironmentId: null } }); ok(removed);
    assert.equal((await Intake.findById(resolved.id).lean()).routeStatus, 'NEEDS_CONFIGURATION');
});

test('D03 D04: ingestion and approval racing a destination change respect the committed route fence', async () => {
    const fixture = await createFixture(runtime); ok(await configure(runtime, fixture));
    const previous = await accepted(fixture);
    const race = await Promise.all([approval(runtime, fixture, previous), configure(runtime, fixture, 1, 1),
        ...Array.from({ length: 5 }, () => ingest(runtime, fixture))]);
    ok(race[1]); assert.ok([200, 409].includes(race[0].status), JSON.stringify(race[0].body));
    race.slice(2).forEach(result => ok(result, 201));
    const pending = await Intake.find({ status: 'PENDING' }).lean();
    assert.ok(pending.every(row => String(row.roomId) === id(fixture.rooms[1]) && row.routingVersion === race[1].data.version));
    const stored = await Intake.findById(previous.id).lean();
    if (stored.status === 'APPROVED') {
        const ticket = await Ticket.findById(stored.linkedInquiryId).lean();
        assert.equal(String(ticket.currentRoomId), id(fixture.rooms[0]));
    } else { assert.equal(stored.status, 'PENDING'); assert.equal(String(stored.roomId), id(fixture.rooms[1])); }
});

test('B11 D08: injected failure after mapping leaves fields intact and rolls back config and retry completes the entire route change', async () => {
    const fixture = await createFixture(runtime);
    const pending = await accepted(fixture);
    const provisioner = require('../src/modules/itzi/managedFields.js');
    const original = provisioner.ensureManagedFields;
    let invoked = false;
    provisioner.ensureManagedFields = async (...args) => { await original(...args); invoked = true; throw Error('QA failure after field mapping'); };
    try { assert.equal((await configure(runtime, fixture)).status, 500); }
    finally { provisioner.ensureManagedFields = original; }
    assert.equal(invoked, true);
    assert.equal(managed((await settings(fixture)).value).length, 4);
    assert.equal((await Intake.findById(pending.id).lean()).roomId, null);
    const retry = await configure(runtime, fixture); ok(retry);
    assert.equal(managed((await settings(fixture)).value).length, 4);
    assert.equal(String((await Intake.findById(pending.id).lean()).roomId), id(fixture.rooms[0]));
});

test('E01 E02: incomplete customer fields and required dynamic values block approval; valid data uses shared manual validation', async () => {
    const fixture = await createFixture(runtime);
    const initial = await settings(fixture);
    const custom = { id: 'required-choice', name: 'בחירה נדרשת', type: 'select', options: ['א', 'ב'], required: true, active: true,
        visible: true, showInDetails: true, showInNewInquiry: true, showInRow: false, width: 'חצי רוחב', scope: 'room', group: 'room' };
    ok(await saveSettings(fixture, initial, { ...initial.value, fields: [...initial.value.fields, custom] }));
    ok(await configure(runtime, fixture));
    const intake = await accepted(fixture, { requester: {} });
    assert.ok([400, 422].includes((await approval(runtime, fixture, intake)).status));
    assert.equal(await Ticket.countDocuments({}), 0);
    const fieldValues = { customerId: '000123', customerName: 'לקוח', phone: '031234567', 'required-choice': 'לא חוקי' };
    assert.ok([400, 422].includes((await approval(runtime, fixture, intake, { reviewDraft: { description: 'תיאור מלא', fieldValues } })).status));
    fieldValues['required-choice'] = 'א';
    const approved = await approval(runtime, fixture, intake, { reviewDraft: { description: 'תיאור מלא', fieldValues } }); ok(approved);
    const ticket = await Ticket.findById(approved.data.linkedInquiryId).lean();
    assert.equal(ticket.fieldValues.customerId, '000123'); assert.equal(ticket.fieldValues.phone, '031234567');
});

test('E03 E04 E05 E07 E10: parallel/replayed approval creates one LOW ticket under human actor; retry preserves later HIGH', async () => {
    const fixture = await createFixture(runtime); ok(await configure(runtime, fixture));
    const intake = await accepted(fixture);
    const results = await Promise.all([approval(runtime, fixture, intake, {}, 'manager'), approval(runtime, fixture, intake, {}, 'manager')]);
    assert.ok(results.every(result => [200, 409].includes(result.status)), JSON.stringify(results.map(r => r.body)));
    const successful = results.find(result => result.status === 200); assert.ok(successful);
    const ticket = await Ticket.findById(successful.data.linkedInquiryId).lean();
    assert.equal(await Ticket.countDocuments({}), 1); assert.equal(await Link.countDocuments({}), 1);
    assert.equal(ticket.priority, 'LOW'); assert.equal(String(ticket.createdBy), fixture.users.manager.id);
    assert.notEqual(ticket.ticketNumber, intake.externalRequestId); assert.equal(ticket.fieldValues.customerId, '0012345');
    assert.match(ticket.ticketNumber, /^ITZI\d+-\d{8}$/);
    const updated = await request(runtime, '/api/tickets/' + id(ticket), { token: fixture.users.manager.token, method: 'PATCH',
        body: { priority: 'HIGH' }, headers: { 'If-Match': String(ticket.version) } }); ok(updated);
    ok(await approval(runtime, fixture, intake, {}, 'manager'));
    assert.equal((await Ticket.findById(ticket._id).lean()).priority, 'HIGH');
});

test('E02: actual approval applies LOW-dependent options, calendar/time rules and hidden-required exemptions', async () => {
    const fixture = await createFixture(runtime); const current = await settings(fixture);
    const base = { active: true, visible: true, showInDetails: true, showInNewInquiry: true, required: true, width: 'חצי רוחב', scope: 'room', group: 'room' };
    const fields = [
        { ...base, id: 'low-child', name: 'תלוי דחיפות', type: 'select', parentId: 'priority', options: ['רגיל', 'דחוף'], dependencyMap: { 'נמוכה-3': ['רגיל'], 'גבוהה-1': ['דחוף'] } },
        { ...base, id: 'calendar', name: 'תאריך', type: 'date', minDate: '2026-01-01', maxDate: '2026-12-31' },
        { ...base, id: 'clock', name: 'שעה', type: 'time' },
        { ...base, id: 'hidden-clock', name: 'זמן מוסתר', type: 'time', showInNewInquiry: false }
    ];
    ok(await saveSettings(fixture, current, { ...current.value, fields: [...current.value.fields, ...fields] }));
    ok(await configure(runtime, fixture)); const intake = await accepted(fixture);
    const valid = { ...intake.reviewDraft.fieldValues, 'low-child': 'רגיל', calendar: '2026-10-26', clock: '23:59' };
    for (const values of [{ ...valid, 'low-child': '' }, { ...valid, 'low-child': 'דחוף' }, { ...valid, calendar: '2026-02-31' },
        { ...valid, calendar: '2027-01-01' }, { ...valid, clock: '24:00' }]) {
        const invalid = await approval(runtime, fixture, intake, { reviewDraft: { fieldValues: values } });
        assert.equal(invalid.status, 400, JSON.stringify(invalid.body)); assert.equal(await Ticket.countDocuments({}), 0);
    }
    const approved = await approval(runtime, fixture, intake, { reviewDraft: { fieldValues: valid } }); ok(approved);
    const ticket = await Ticket.findById(approved.data.linkedInquiryId).lean();
    assert.equal(ticket.fieldValues['low-child'], 'רגיל'); assert.equal(ticket.fieldValues.calendar, '2026-10-26');
    assert.equal(ticket.fieldValues.clock, '23:59'); assert.equal(ticket.fieldValues.priority, undefined);
});

test('E06 E09: real injected failure between Ticket creation and Intake update rolls back Ticket, sequence, link and events', async () => {
    const fixture = await createFixture(runtime); ok(await configure(runtime, fixture));
    const intake = await accepted(fixture);
    const publisher = runtime.services.tickets.ticketService.realtimePublisher;
    const originalPublish = publisher.publish;
    const events = [];
    publisher.publish = (...args) => { events.push(args[0]); return originalPublish.apply(publisher, args); };
    let sawUncommittedTicket = false;
    runtime.services.itziService.afterTicketCreated = async ({ ticket, session }) => {
        sawUncommittedTicket = Boolean(await Ticket.findById(ticket._id).session(session));
        throw Error('QA injected failure after Ticket before link');
    };
    try {
        assert.equal((await approval(runtime, fixture, intake)).status, 500);
        assert.equal(sawUncommittedTicket, true);
        assert.equal(await Ticket.countDocuments({}), 0); assert.equal(await Link.countDocuments({}), 0);
        assert.equal(await factory.connectionFor('management').collection('ticketDirectory').countDocuments({}), 0);
        assert.equal((await Intake.findById(intake.id).lean()).status, 'PENDING');
        assert.equal((await Intake.findById(intake.id).lean()).version, intake.version);
        assert.equal(events.includes('ticket:created'), false);
        delete runtime.services.itziService.afterTicketCreated;
        const successful = await approval(runtime, fixture, intake); ok(successful);
        assert.match(successful.data.linkedInquiryNumber, /-00000001$/);
        ok(await approval(runtime, fixture, intake));
        assert.equal(events.filter(event => event === 'ticket:created').length, 1);
    } finally { delete runtime.services.itziService.afterTicketCreated; publisher.publish = originalPublish; }
});

test('E05 E08: approval versus rejection has one terminal outcome; rejected retries never reopen or disclose internal reason', async () => {
    const fixture = await createFixture(runtime); ok(await configure(runtime, fixture));
    const payload = body(fixture), receipt = await ingest(runtime, fixture, payload); ok(receipt, 201);
    const intake = (await detail(runtime, fixture, receipt.body)).data;
    const results = await Promise.all([approval(runtime, fixture, intake), request(runtime, internalPath(intake) + '/reject', {
        token: fixture.users.super.token, method: 'POST', body: { expectedVersion: intake.version, routingVersion: intake.routingVersion, reason: 'סיבה סודית פנימית' }
    })]);
    assert.ok(results.some(result => result.status === 200));
    assert.ok(results.every(result => [200, 409].includes(result.status)));
    const stored = await Intake.findById(intake.id).lean();
    assert.ok(['APPROVED', 'REJECTED'].includes(stored.status));
    assert.equal(await Ticket.countDocuments({}), stored.status === 'APPROVED' ? 1 : 0);
    const replay = await ingest(runtime, fixture, payload); ok(replay);
    assert.equal(replay.body.status, stored.status); assert.equal(replay.body.rejectionReason, undefined);
});

test('F01 F02 F03 F04 F05 F08 F10 F11: person identity is independent from claimed customer/ingest credential and public DTO is whitelisted', async () => {
    const fixture = await createFixture(runtime); ok(await configure(runtime, fixture));
    const personA = await person('subject-a'), personB = await person('subject-b');
    const a = await linked(fixture, { requester: { claimedPersonalNumber: '0099999', displayName: 'שם זהה', phone: '123' } }, personA);
    const b = await linked(fixture, { requester: { claimedPersonalNumber: '0099999', displayName: 'שם זהה', phone: '123' } }, personB);
    const unbound = await linked(fixture);
    const mine = await request(runtime, me + '/inquiries', { credential: fixture.credential, personToken: personA }); ok(mine);
    assert.equal(publicItems(mine).length, 1); assert.equal(publicItems(mine)[0].id, a.linkedInquiryId);
    assert.equal(publicItems(mine)[0].status, 'OPEN');
    for (const key of ['rawPayload', 'fieldValues', 'reviewDraft', 'identityBinding', 'notes', 'messages', 'createdBy', 'databaseName']) {
        assert.equal(Object.hasOwn(publicItems(mine)[0], key), false, key);
    }
    assert.equal((await request(runtime, me + '/inquiries/' + b.linkedInquiryId, { credential: fixture.credential, personToken: personA })).status, 404);
    assert.equal((await request(runtime, me + '/inquiries/' + unbound.linkedInquiryId, { credential: fixture.credential, personToken: personA })).status, 404);
    assert.ok([401, 403].includes((await request(runtime, me + '/inquiries', { credential: fixture.credential })).status));
    for (const parameter of ['personalNumber', 'userId', 'logon']) {
        assert.equal((await request(runtime, me + '/inquiries?' + parameter + '=subject-b', { credential: fixture.credential, personToken: personA })).status, 400);
    }
    const pending = await accepted(fixture, {}, personA);
    const mineIntake = await request(runtime, me + '/intake-requests', { credential: fixture.credential, personToken: personA }); ok(mineIntake);
    assert.ok(publicItems(mineIntake).some(item => item.intakeRequestId === pending.id && item.status === 'PENDING'));
    assert.ok(publicItems(mineIntake).every(item => ['PENDING', 'APPROVED', 'REJECTED'].includes(item.status)));
    assert.equal((await request(runtime, `/api/itzi/rooms/${id(fixture.rooms[0])}/items`, { token: personA })).status, 401);
});

test('F06: signature/issuer/audience/expiry/scope, central account deactivation and explicit identity revocation are enforced', async () => {
    const fixture = await createFixture(runtime);
    const auth = require('./helpers/authFixture.js');
    const invalidTokens = [
        await person('a', { issuer: 'https://untrusted.invalid/' }), await person('a', { audience: 'api://other' }),
        await person('a', { expiresIn: '-1h' }), await person('a', { extraClaims: { scope: 'ingest:write' } }),
        await person('a', { privateKey: auth.getAuthKeys().alternate.privateKey })
    ];
    for (const token of invalidTokens) assert.equal((await request(runtime, me + '/inquiries', { credential: fixture.credential, personToken: token })).status, 401);
    const token = await person('revoked-person');
    ok(await request(runtime, me + '/inquiries', { credential: fixture.credential, personToken: token }));
    const key = require('../src/modules/itzi/ExternalUserIdentityVerifier.js').identityKey('https://itzi-test.invalid/', 'revoked-person');
    await Client.updateOne({ _id: fixture.client.id || fixture.client._id }, { $addToSet: { revokedIdentityKeys: key } });
    assert.equal((await request(runtime, me + '/inquiries', { credential: fixture.credential, personToken: token })).status, 403);
    await runtime.services.userRepository.create({ externalIdentity: { provider: 'itzi-test', subject: 'disabled-person' },
        personalNumber: '000080080', displayName: 'משתמש מושבת', isActive: false });
    assert.equal((await request(runtime, me + '/inquiries', { credential: fixture.credential, personToken: await person('disabled-person') })).status, 403);
});

test('F07 F09 F12: public pagination/search is applied after identity filtering across environments; manual/unbound records never leak', async () => {
    const fixture = await createFixture(runtime); ok(await configure(runtime, fixture));
    const other = { ...fixture, ...fixture.graphs[1] }; ok(await configure(runtime, other));
    const tokenA = await person('pages-a'), tokenB = await person('pages-b');
    const expected = [];
    for (let index = 0; index < 5; index++) expected.push((await linked(index % 2 ? other : fixture, { subject: `public-page-${index}` }, tokenA)).linkedInquiryId);
    await linked(fixture, { subject: 'private-other-person' }, tokenB);
    await linked(fixture, { subject: 'unbound-do-not-show' });
    await runtime.services.tickets.ticketService.create(fixture.users.manager.id, { roomId: id(fixture.rooms[0]),
        subject: 'manual-same-customer-do-not-show', description: 'Manual record has no verified identity binding', priority: 'LOW',
        fieldValues: { customerId: '0012345', customerName: 'לקוח סינתטי', phone: '0501234567' } });
    const found = [];
    for (let page = 1; page <= 3; page++) {
        const result = await request(runtime, me + `/inquiries?page=${page}&limit=2`, { credential: fixture.credential, personToken: tokenA }); ok(result);
        assert.equal(result.body.pagination.totalItems, 5);
        found.push(...publicItems(result).map(item => item.id));
    }
    assert.equal(new Set(found).size, 5); assert.deepEqual(found.sort(), expected.sort());
    const deniedSearch = await request(runtime, me + '/inquiries?search=private-other-person', { credential: fixture.credential, personToken: tokenA }); ok(deniedSearch);
    assert.equal(deniedSearch.body.pagination.totalItems, 0); assert.deepEqual(publicItems(deniedSearch), []);
});

test('G02 G03: server search beyond page one, stable totals, category and pin persistence remain isolated from Ticket boards', async () => {
    const fixture = await createFixture(runtime); ok(await configure(runtime, fixture));
    const records = [];
    for (let index = 0; index < 5; index++) records.push(await accepted(fixture, { subject: 'search-row-' + index }));
    const board = `/api/itzi/rooms/${id(fixture.rooms[0])}`;
    const first = await request(runtime, board + '/items?limit=2&page=1', { token: fixture.users.manager.token }); ok(first);
    assert.equal(first.data.pagination.totalItems, 5); assert.equal(first.data.items.length, 2);
    const result = await request(runtime, board + '/items?limit=2&page=1&search=search-row-0', { token: fixture.users.manager.token }); ok(result);
    assert.equal(result.data.pagination.totalItems, 1); assert.equal(result.data.items[0].intake.id, records[0].id);
    assert.equal(result.data.items[0].itemType, 'INTAKE'); assert.equal(result.data.items[0].ticket, undefined);
    const category = await request(runtime, board + '/categories', { token: fixture.users.manager.token, method: 'POST', body: { name: 'קטגוריית בדיקה', color: '#2563eb' } }); ok(category, 201);
    const state = await request(runtime, board + `/items/${records[0].id}/state`, { token: fixture.users.manager.token, method: 'PATCH',
        body: { categoryId: category.data.id, isPinned: true }, headers: { 'If-Match': '"0"' } }); ok(state);
    const filtered = await request(runtime, board + '/items?categoryId=' + category.data.id + '&pinMode=PINNED', { token: fixture.users.manager.token }); ok(filtered);
    assert.equal(filtered.data.items.length, 1); assert.equal(filtered.data.items[0].boardState.isPinned, true);
    const persisted = await request(runtime, board + `/items/${records[0].id}/state`, { token: fixture.users.manager.token }); ok(persisted);
    assert.equal(persisted.data.category.id, category.data.id); assert.equal(persisted.data.isPinned, true);
    assert.equal(await Ticket.countDocuments({}), 0);
});

test('A04: physical collections, validators and uniqueness indexes exist for an existing and newly provisioned environment', async () => {
    const fixture = await createFixture(runtime);
    const topology = require('../src/infrastructure/database/topology.js');
    for (const graph of fixture.graphs) {
        const registry = await factory.connectionFor('management').collection('organizationRegistry').findOne({ _id: graph.environment._id });
        const db = require('mongoose').connection.useDb(registry.databaseName, { useCache: true }).db;
        const collections = await db.listCollections().toArray();
        for (const name of ['itziRouting', 'intakeRequests', 'integrationTicketLinks', 'intakeCategories']) {
            assert.ok(collections.some(collection => collection.name === name && collection.options.validator), name);
        }
        const indexes = await db.collection('intakeRequests').indexes();
        assert.ok(indexes.some(index => index.name === 'uniq_itzi_intake_external' && index.unique));
        await topology.prepareDatabase(db, 'environment'); // controlled idempotent provisioning rerun on the owned test database.
    }
    const indexes = await factory.connectionFor('management').collection('intakeDirectory').indexes();
    assert.ok(indexes.some(index => index.name === 'uniq_itzi_external_request' && index.unique));
});

test('local verified example: PENDING → APPROVED → Tamar number → authenticated person API', async () => {
    const fixture = await createFixture(runtime); ok(await configure(runtime, fixture));
    const token = await person('delivery-example');
    const output = process.env.TAMAR_ITZI_TEST_OUTPUT;
    assert.ok(output, 'Owned runner provides artifact output');
    const documented = JSON.parse(fs.readFileSync(path.resolve(__dirname, '../docs/itzi-example-request.json'), 'utf8'));
    const payload = { ...documented, ou: fixture.environment.ou, environmentName: fixture.environment.name };
    const inputPath = path.join(output, 'verified-example-input.json');
    fs.writeFileSync(inputPath, JSON.stringify(payload, null, 2));
    const adminPath = path.join(output, 'verified-example-client-input.json');
    fs.writeFileSync(adminPath, JSON.stringify({ name: 'Synthetic delivered CLI example', environmentIds: [id(fixture.environment)], scopes: ['intake:write', 'intake:read', 'inquiries:self'] }));
    const admin = await execFile(process.execPath, [path.resolve(__dirname, '../scripts/itzi-client-admin.js'), 'create', adminPath], {
        env: { ...process.env, TAMAR_ITZI_ADMIN_URL: runtime.baseUrl, TAMAR_ITZI_ADMIN_TOKEN: fixture.users.super.token }, windowsHide: true });
    const issued = JSON.parse(admin.stdout); fixture.credential = issued.credential;
    const fake = async (action, input) => {
        const result = await execFile(process.execPath, [path.resolve(__dirname, '../scripts/fake-itzi-client.js'), action, ...(input ? [input] : [])], {
            env: { ...process.env, ITZI_TEST_BASE_URL: runtime.baseUrl, ITZI_TEST_CREDENTIAL: fixture.credential, ITZI_TEST_USER_TOKEN: token }, windowsHide: true });
        const newline = result.stdout.indexOf('\n'); return { status: Number(result.stdout.slice(0, newline)), body: JSON.parse(result.stdout.slice(newline + 1)) };
    };
    const receipt = await fake('submit', inputPath); ok(receipt, 201);
    const recovered = await fake('recover', payload.externalRequestId); ok(recovered); assert.equal(recovered.body.intakeRequestId, receipt.body.intakeRequestId);
    const current = await detail(runtime, fixture, receipt.body); ok(current);
    const approved = await approval(runtime, fixture, current.data); ok(approved);
    const publicRecord = await request(runtime, me + '/inquiries/' + approved.data.linkedInquiryId, { credential: fixture.credential, personToken: token }); ok(publicRecord);
    const listed = await fake('inquiries'); ok(listed); assert.equal(listed.body.items[0].id, approved.data.linkedInquiryId);
    const openapi = JSON.parse(fs.readFileSync(path.resolve(__dirname, '../docs/itzi-openapi.json'), 'utf8'));
    assert.match(openapi.openapi, /^3\./);
    for (const suffix of ['/intake-requests', '/intake-requests/{intakeRequestId}', '/me/inquiries', '/me/intake-requests']) {
        assert.ok(openapi.paths['/api/integrations/itzi/v2' + suffix], suffix);
    }
    if (process.env.TAMAR_ITZI_TEST_OUTPUT) fs.writeFileSync(path.join(process.env.TAMAR_ITZI_TEST_OUTPUT, 'verified-example.json'), JSON.stringify({
        evidence: 'Local owned replica and real Express HTTP with signed test JWTs; NOT VERIFIED AGAINST ORGANIZATIONAL IDP / REAL IT-Zi',
        documentedRequestConsumed: true, changedFields: ['ou', 'environmentName'], adminCliCreatedCredential: true, fakeCliSubmitRecoverAndInquiries: true,
        receipt: receipt.body, approved: { id: approved.data.id, status: approved.data.status, linkedInquiryId: approved.data.linkedInquiryId, linkedInquiryNumber: approved.data.linkedInquiryNumber },
        publicRecord: publicRecord.body
    }, null, 2));
});
