'use strict';
const assert = require('node:assert/strict');
const { createHash, randomUUID } = require('node:crypto');
const { before, after, beforeEach, test } = require('node:test');
const db = require('./helpers/testDatabase.js');
const api = require('../../e2e/itzi/windows-fixture.cjs');
const { Client, Intake, CommandReceipt } = require('../src/modules/itzi/models.js');
const Ticket = require('../src/modules/tickets/models/Ticket.js');
const TicketHistory = require('../src/modules/tickets/models/TicketHistory.js');
const { SlaEvent } = require('../src/modules/sla/slaSchemas.js');
const { modelForEnvironment } = require('../src/infrastructure/database/modelFactory.js');
const { OperationsReport } = require('../src/modules/itzi/OperationsReport.js');
const Setting = require('../src/modules/settings/models/OrganizationSetting.js');
const User = require('../src/modules/users/models/User.js');

const prefix = '/api/integrations/itzi/v2';
const sids = { sender: 'S-1-5-21-111-222-333-9999', other: 'S-1-5-21-111-222-333-9998',
    ordinary: 'S-1-5-21-111-222-333-1001', manager: 'S-1-5-21-111-222-333-1002',
    destinationManager: 'S-1-5-21-111-222-333-1003', environmentAdmin: 'S-1-5-21-111-222-333-1004' };
let runtime;
before(async () => { await db.connectTestDatabase(); runtime = await api.application(); });
beforeEach(async () => {
    await db.clearTestCollections();
    Object.assign(runtime.services.itziService.config, { enabled: true, supportV22Enabled: false, windowsOperations: true, windowsRequester: true, windowsReports: true });
});
after(async () => { await new Promise(resolve => runtime.server.close(resolve)); await db.dropAndDisconnectTestDatabase(); });

const req = (path, sid, options) => api.request(runtime, prefix + path, { sid, ...options });
const want = (response, status = 200, code) => {
    assert.equal(response.status, status, JSON.stringify(response.body));
    if (code) {
        assert.equal(response.body.code, code);
        assert.deepEqual(Object.keys(response.body).sort(), ['code', 'details', 'message']);
    }
    return response.data || response.body;
};
const write = (path, sid, body, key = randomUUID()) => req(path, sid, { method: 'POST', body, headers: { 'Idempotency-Key': key } });
const internal = (f, path, method, body, version, actor = 'manager') => api.request(runtime, '/api' + path, {
    token: f.users[actor].token, method, body, ...(version === undefined ? {} : { headers: { 'If-Match': String(version) } })
});

async function fixture() {
    const f = await api.createFixture(runtime);
    const directory = Object.keys(sids).filter(name => f.users[name]).map((name, i) => ({
        sid: sids[name], userId: f.users[name].id, personalNumber: f.users[name].personalNumber,
        technicianCode: 'T0' + i, catalog: name === 'environmentAdmin'
    }));
    runtime.services.itziService.windowsDirectory = () => directory;
    await Client.updateOne({ _id: f.client.id }, { $addToSet: { scopes: { $each: [
        'intake:reports', 'inquiries:self:close', 'catalog:read', 'professional:inquiries', 'professional:inquiries:close'
    ] } } });
    want(await api.configure(runtime, f));
    return f;
}

async function approve(f, sender = sids.sender, overrides = {}) {
    const payload = api.body(f, overrides);
    const receipt = want(await write('/intake-requests', sender, payload, payload.externalRequestId), 201);
    const review = want(await api.detail(runtime, f, receipt));
    const approved = want(await api.approval(runtime, f, review));
    return { id: approved.linkedInquiryId, receipt, approved, payload };
}

test('Windows SID owns new receipts, by-external recovery and replay; claimed identity and forged headers confer no visibility', async () => {
    const f = await fixture();
    const { receipt, payload, approved } = await approve(f, sids.sender,
        { description: 'תמ"ר — שורה ראשונה\nמיקום: קומה 2\nאסמכתה: ITZ-1' });
    const path = '/intake-requests/' + receipt.intakeRequestId;
    assert.equal(want(await req(path, sids.sender)).linkedInquiryNumber, approved.linkedInquiryNumber);
    want(await req(path, sids.other), 404, 'ITZI_INTAKE_NOT_FOUND');
    want(await req('/intake-requests/by-external/' + payload.externalRequestId, sids.other), 404, 'ITZI_INTAKE_NOT_FOUND');
    want(await write('/intake-requests', sids.other, payload, payload.externalRequestId), 404, 'ITZI_INTAKE_NOT_FOUND');
    want(await write('/intake-requests', sids.sender, { ...payload, subject: 'changed' }, payload.externalRequestId), 409, 'IDEMPOTENCY_CONFLICT');
    assert.equal(want(await write('/intake-requests', sids.sender, payload, payload.externalRequestId)).intakeRequestId, receipt.intakeRequestId);
    assert.equal((await Intake.findById(receipt.intakeRequestId).lean()).rawPayload.description, payload.description);
    want(await req(path, sids.other, { headers: { 'X-Tamar-IIS-Sid': sids.sender, 'X-IISNODE-AUTH_USER': 'DOMAIN\\other' } }), 401);
    want(await req('/unavailable', sids.sender), 404, 'NOT_IMPLEMENTED');
    assert.equal((await api.request(runtime, '/api/auth/me', { token: f.users.manager.token })).status, 200);
    assert.equal((await api.request(runtime, '/api/auth/me', { headers: api.proof(runtime, '/api/auth/me') })).status, 401);
});

test('Director grant and direct room membership precede projection and technician identity selectors are checked', async () => {
    const f = await fixture();
    const item = await approve(f);
    const a = '/rooms/' + api.id(f.rooms[0]), b = '/rooms/' + api.id(f.rooms[1]);
    const catalog = want(await req('/catalog', sids.environmentAdmin));
    assert.deepEqual(catalog.environments, [{ ou: f.environment.ou, name: f.environment.name }]);
    assert.equal(catalog.rooms.length, 2);
    want(await req('/catalog', sids.manager), 403, 'ITZI_CATALOG_FORBIDDEN');
    const path = '/technicians/' + f.users.ordinary.personalNumber + '/rooms';
    assert.equal(want(await req(path, sids.ordinary)).items[0].roomId, api.id(f.rooms[0]));
    want(await req(path, sids.manager), 403, 'ITZI_PERSONAL_NUMBER_MISMATCH');
    want(await req(path, sids.other), 403, 'ITZI_WINDOWS_ACCOUNT_NOT_MAPPED');
    const listing = want(await req(a + '/inquiries?status=open', sids.ordinary));
    assert.equal(listing.nextPage, null);
    assert.equal(listing.items[0].inquiryId, item.id);
    assert.equal(listing.items[0].inquiryNumber, item.approved.linkedInquiryNumber);
    assert.equal(listing.items[0].requester.personalNumber, '0012345');
    assert.equal(listing.items[0].assignee, '');
    assert.ok(listing.items[0].version > 0);
    want(await req(b + '/inquiries?status=open', sids.ordinary), 403, 'NOT_ROOM_MEMBER');
    want(await req(a + '/inquiries?status=open', sids.environmentAdmin), 403, 'NOT_ROOM_MEMBER');
    want(await req(a + '/members', sids.ordinary), 403, 'NOT_ROOM_MANAGER');
    const members = want(await req(a + '/members', sids.manager));
    assert.ok(members.items.some(m => m.personalNumber === f.users.ordinary.personalNumber));
    assert.ok(members.items.every(m => m.assigneeCode === ''));
});

test('Support 4.1.23 formatted phone, visible number, original receipt identity and personal pagination', async () => {
    const f = await fixture();
    const first = await approve(f, sids.sender, { requester: { ...api.body(f).requester, phone: '050-123-4567' } });
    const second = await approve(f, sids.sender, { requester: { ...api.body(f).requester, phone: '03-123-4567' } });
    assert.equal((await Ticket.findById(first.id).lean()).fieldValues.phone, '0501234567');
    assert.equal((await Ticket.findById(second.id).lean()).fieldValues.phone, '031234567');
    const path = '/intake-requests/' + first.receipt.intakeRequestId;
    const options = { headers: { 'User-Agent': 'IT-Zi' } };
    const receipt = want(await req(path, sids.sender));
    assert.equal(receipt.linkedInquiryId, first.id);
    assert.equal(want(await req(path, sids.sender, options)).linkedInquiryId, receipt.linkedInquiryNumber);
    want(await req(path, sids.other, options), 404, 'ITZI_INTAKE_NOT_FOUND');
    const page = want(await req('/me/inquiries?limit=1', sids.sender));
    assert.equal(page.nextPage, 2);
    const last = want(await req('/me/inquiries?limit=1&page=2', sids.sender));
    assert.equal(last.nextPage, null);
    assert.notEqual(last.items[0].id, page.items[0].id);
});

test('4.1.23 gets more than 25 inquiries and mapped members, with a 100-item cap', async () => {
    const f = await fixture();
    const { id: ticketId } = await approve(f);
    const stored = await Ticket.findById(ticketId).lean();
    const { _id, creationRequestKey, ...fields } = stored;
    const count = 101;
    await Ticket.insertMany(Array.from({ length: count }, (_, index) => ({
        ...fields, ticketNumber: 'ITZI-Page-' + index, sequenceNumber: stored.sequenceNumber + index + 1
    })));
    const users = await User.insertMany(Array.from({ length: 27 }, (_, index) => ({
        displayName: 'Technician ' + index, personalNumber: '00Pg' + index
    })));
    for (const [index, user] of users.entries()) {
        await runtime.services.membershipRepository.create({
            userId: user._id, role: 'ROOM_USER', scopeType: 'ROOM', scopeId: f.rooms[0]._id,
            roomId: f.rooms[0]._id, systemId: f.system._id, environmentId: f.environment._id,
            subEnvironmentId: f.subEnvironment._id, assignedBy: f.users.manager.id, isActive: true
        });
        runtime.services.itziService.windowsDirectory().push({
            userId: api.id(user), personalNumber: user.personalNumber, technicianCode: 'PG' + index
        });
    }
    const path = '/rooms/' + api.id(f.rooms[0]);
    const inquiries = want(await req(path + '/inquiries?status=open', sids.ordinary));
    assert.equal(inquiries.items.length, 100);
    assert.equal(inquiries.nextPage, 2);
    const operations = { headers: { 'User-Agent': 'IT-Zi Operations' } };
    const complete = want(await req(path + '/inquiries?status=open', sids.ordinary, operations));
    assert.equal(new Set(complete.items.map(row => row.inquiryId)).size, count + 1);
    assert.equal(complete.nextPage, null);
    assert.equal(want(await req(path + '/inquiries?status=open&limit=5', sids.ordinary, operations)).items.length, 5);
    const remainder = want(await req(path + '/inquiries?status=open&page=2&limit=100', sids.ordinary));
    assert.equal(remainder.items.length, 2);
    assert.equal(remainder.nextPage, null);
    assert.equal(new Set([...inquiries.items, ...remainder.items].map(item => item.inquiryId)).size, count + 1);
    assert.equal(want(await req(path + '/inquiries?status=open&page=1', sids.ordinary)).items.length, 25);
    const members = want(await req(path + '/members', sids.manager));
    assert.ok(members.items.length > 25);
    assert.ok(users.every(user => members.items.some(item => item.personalNumber === user.personalNumber)));
    assert.equal(want(await req(path + '/members?limit=25', sids.manager)).nextPage, 2);
    want(await req(path + '/members', sids.ordinary), 403, 'NOT_ROOM_MANAGER');
});

test('verified requester text leaves the body, replays and historical ownership intact', async () => {
    const f = await fixture();
    const service = runtime.services.itziService;
    await Client.updateOne({ _id: f.client.id }, { $addToSet: { scopes: 'intake:on-behalf' } });
    const context = await service.authenticateWindowsConnection(f.client.id, 'intake:write');
    const owner = (sid, windowsPersonalNumber) => ({
        ...context, windowsPersonalNumber, windowsSid: sid,
        windowsOwnerKey: createHash('sha256').update(f.client.id + '\n' + sid).digest('hex')
    });
    const verified = '00New012';
    const original = owner(sids.sender, verified);
    const replacement = owner(sids.other, verified);
    const cases = [
        { requester: { displayName: 'Self' }, submission: { mode: 'SELF' }, expected: verified },
        { requester: { claimedPersonalNumber: '00new012' }, expected: verified },
        { requester: { displayName: 'Unspecified' }, expected: '' },
        { requester: { claimedPersonalNumber: '00Other12' }, expected: '00Other12' },
        { requester: { displayName: 'Another person' }, expected: '',
            submission: { mode: 'ON_BEHALF', deviceRelationship: 'UNKNOWN', diagnosticsSource: 'NOT_COLLECTED' }, diagnostics: [] }
    ];
    for (const { expected, ...overrides } of cases) {
        const payload = api.body(f, overrides);
        const accepted = await service.ingest(original, payload, payload.externalRequestId);
        const receipt = accepted.receipt;
        const stored = await Intake.findById(receipt.intakeRequestId).lean();
        assert.equal(stored.reviewDraft.fieldValues.customerId, expected);
        assert.deepEqual(stored.rawPayload, payload);
        assert.equal(stored.windowsOwnerKey, original.windowsOwnerKey);
        assert.deepEqual(await service.ingest(original, payload, payload.externalRequestId), { replayed: true, receipt });
        await assert.rejects(service.getReceipt(replacement, receipt.intakeRequestId), { code: 'ITZI_INTAKE_NOT_FOUND' });
        await assert.rejects(service.ingest(replacement, payload, payload.externalRequestId), { code: 'ITZI_INTAKE_NOT_FOUND' });
    }
});

test('4.1.23 commands without versions or assignment keys preserve current ownership and work replay', async () => {
    const f = await fixture();
    const alpha = 'A0012345';
    await User.updateOne({ _id: f.users.ordinary.id }, { personalNumber: alpha });
    runtime.services.itziService.windowsDirectory().find(row => row.sid === sids.ordinary).personalNumber = alpha;
    assert.equal(want(await req('/technicians/' + alpha + '/rooms', sids.ordinary)).items[0].roomId, api.id(f.rooms[0]));
    assert.ok(want(await req('/rooms/' + api.id(f.rooms[0]) + '/members', sids.manager)).items.some(row => row.personalNumber === alpha));

    const claim = '/inquiries/' + (await approve(f)).id + '/claim';
    const unkeyed = (path, sid, body, headers) => req(path, sid, { method: 'POST', body, headers });
    const tech = { assigneePersonalNumber: alpha };
    const manager = { assigneePersonalNumber: f.users.manager.personalNumber };
    want(await unkeyed(claim, sids.ordinary, tech, { 'Idempotency-Key': '' }), 400, 'INVALID_IDEMPOTENCY_KEY');
    const race = await Promise.all([unkeyed(claim, sids.ordinary, tech), unkeyed(claim, sids.manager, manager)]);
    const winner = race[0].status === 200 ? 0 : 1;
    const first = want(race[winner]);
    want(race[1 - winner], 409, 'ALREADY_ASSIGNED');
    assert.deepEqual(want(await unkeyed(claim, [sids.ordinary, sids.manager][winner], [tech, manager][winner])), first);

    const assign = '/inquiries/' + (await approve(f)).id + '/assign';
    const assignAsManager = { ...tech, assignedByPersonalNumber: f.users.manager.personalNumber };
    want(await unkeyed(assign, sids.ordinary, assignAsManager), 403, 'NOT_ROOM_MANAGER');
    want(await unkeyed(assign, sids.manager, { ...assignAsManager, assignedByPersonalNumber: alpha }), 403, 'ITZI_PERSONAL_NUMBER_MISMATCH');
    const assigned = await Promise.all([unkeyed(assign, sids.manager, assignAsManager), unkeyed(assign, sids.manager, assignAsManager)]);
    assert.deepEqual(want(assigned[0]), want(assigned[1]));
    want(await unkeyed(assign, sids.manager, { ...assignAsManager, ...manager }), 409, 'ALREADY_ASSIGNED');
    const competing = '/inquiries/' + (await approve(f)).id + '/assign';
    const assignmentRace = await Promise.all([
        unkeyed(competing, sids.manager, assignAsManager),
        unkeyed(competing, sids.manager, { ...assignAsManager, ...manager })
    ]);
    const assignmentWinner = assignmentRace[0].status === 200 ? 0 : 1;
    want(assignmentRace[assignmentWinner]);
    want(assignmentRace[1 - assignmentWinner], 409, 'ALREADY_ASSIGNED');

    const work = assign.replace(/assign$/, 'work-updates');
    const update = { updateId: randomUUID(), status: 'in_progress', treatmentText: 'Checked network access' };
    want(await unkeyed(work, sids.ordinary, update), 400, 'INVALID_IDEMPOTENCY_KEY');
    want(await write(work, sids.manager, update, update.updateId), 403, 'NOT_ASSIGNEE');
    const updated = want(await write(work, sids.ordinary, update, update.updateId));
    assert.deepEqual(want(await write(work, sids.ordinary, update, update.updateId)), updated);
    want(await write(work, sids.ordinary, { ...update, treatmentText: 'Different summary' }, update.updateId), 409, 'IDEMPOTENCY_CONFLICT');

    const close = { ...update, updateId: randomUUID(), status: 'resolved', treatmentText: 'Resolved network problem' };
    const template = { ...close, treatmentText: 'אופן הטיפול: מרחוק\nמחשב / יעד: TEST-PC\nבוצע: —\nלא הצליח: —\nהערות מנהל הרשת: —\nבדיקות לקריאה בלבד: 0\nתוצאה: —\nזמן עבודה פעיל: כ-0 דקות' };
    want(await write(work, sids.ordinary, template, template.updateId), 422, 'VALIDATION_ERROR');
    assert.equal((await Ticket.findById(updated.inquiryId).lean()).status, 'OPEN');
    const responses = await Promise.all([write(work, sids.ordinary, close, close.updateId), write(work, sids.ordinary, close, close.updateId)]);
    const closed = want(responses[0]);
    assert.equal(closed.status, 'CLOSED');
    assert.deepEqual(want(responses[1]), closed);
    assert.equal((await Ticket.findById(updated.inquiryId).lean()).fieldValues.treatment, close.treatmentText);
    const stale = { ...update, updateId: randomUUID() };
    want(await write(work, sids.ordinary, stale, stale.updateId), 409, 'INQUIRY_CLOSED');
});

test('unowned historical receipts are concealed without changing the original or blocking review', async () => {
    const f = await fixture();
    const payload = api.body(f);
    const accepted = want(await write('/intake-requests', sids.sender, payload, payload.externalRequestId), 201);
    const { modelForEnvironment } = require('../src/infrastructure/database/modelFactory.js');
    const storage = await modelForEnvironment('ItziIntakeRequest', f.environment._id);
    const original = await Intake.findById(accepted.intakeRequestId).lean();
    // Model ownership is immutable. Simulate bytes written by the earlier release.
    assert.equal((await storage.collection.updateOne({ _id: original._id }, { $unset: { windowsOwnerKey: '' } })).modifiedCount, 1);
    const historical = await Intake.findById(accepted.intakeRequestId).lean();
    const expected = { code: 'ITZI_INTAKE_NOT_FOUND', message: 'The request was not found', details: [] };
    for (const sid of [sids.other, sids.sender]) {
        for (const response of [
            await write('/intake-requests', sid, payload, payload.externalRequestId),
            await write('/intake-requests', sid, { ...payload, subject: 'Changed request' }, payload.externalRequestId),
            await req('/intake-requests/' + accepted.intakeRequestId, sid),
            await req('/intake-requests/by-external/' + payload.externalRequestId, sid)
        ]) {
            want(response, 404, expected.code);
            assert.deepEqual(response.body, expected);
        }
    }
    assert.deepEqual(await Intake.findById(accepted.intakeRequestId).lean(), historical);
    const review = want(await api.detail(runtime, f, accepted));
    const approved = want(await api.approval(runtime, f, review));
    assert.equal(approved.status, 'APPROVED');
    assert.ok(approved.linkedInquiryId);
    Object.assign(runtime.services.itziService.config, { supportV22Enabled: true });
    await Client.updateOne({ _id: f.client.id }, { $addToSet: { scopes: { $each: ['inquiries:read', 'inquiries:close'] } } });
    assert.deepEqual(want(await req('/inquiries', sids.other)).items, []);
    want(await req('/inquiries/' + approved.linkedInquiryId, sids.other), 404, 'ITZI_INQUIRY_NOT_FOUND');
    want(await write('/inquiries/' + approved.linkedInquiryId + '/close', sids.other,
        { expectedVersion: 1, closureSummary: 'Historical record stays inside Tamar' }), 404, 'ITZI_INQUIRY_NOT_FOUND');
    assert.equal((await Ticket.findById(approved.linkedInquiryId).lean()).status, 'OPEN');
});

test('multiple assignees retain native authority, and removed technicians cannot write or replay', async () => {
    const f = await fixture();
    const item = await approve(f);
    const path = '/inquiries/' + item.id, native = '/tickets/' + item.id;
    const listPath = '/rooms/' + api.id(f.rooms[0]) + '/inquiries?status=open';
    const list = async () => (await req(listPath, sids.manager)).body.items.find(row => row.inquiryId === item.id);
    assert.deepEqual((await list()).assignees, []);
    const initial = await Ticket.findById(item.id).lean();
    const one = want(await internal(f, native + '/assignees', 'PUT', { assigneeIds: [f.users.ordinary.id] }, initial.version));
    assert.equal((await list()).assignees.length, 1);
    const multi = want(await internal(f, native + '/assignees', 'PUT', { assigneeIds: [f.users.manager.id, f.users.ordinary.id] }, one.version));
    assert.deepEqual((await list()).assignees.map(account => account.personalNumber).sort(),
        [f.users.ordinary.personalNumber, f.users.manager.personalNumber].sort());
    want(await write(path + '/assign', sids.manager, { expectedVersion: multi.version,
        assignedByPersonalNumber: f.users.manager.personalNumber, assigneePersonalNumber: f.users.manager.personalNumber }), 409, 'MULTIPLE_ASSIGNEES');
    const updateKey = randomUUID(), update = { expectedVersion: multi.version, updateId: updateKey,
        status: 'in_progress', treatmentText: 'טיפול מתועד לפני סגירה' };
    const updated = want(await write(path + '/work-updates', sids.ordinary, update, updateKey));
    assert.equal((await list()).assignees.length, 2);
    const remaining = want(await internal(f, native + '/assignees', 'PUT', { assigneeIds: [f.users.manager.id] }, updated.version));
    want(await write(path + '/work-updates', sids.ordinary, update, updateKey), 403, 'NOT_ASSIGNEE');
    const closeKey = randomUUID(), close = { expectedVersion: remaining.version, updateId: closeKey, status: 'closed', treatmentText: 'סיכום סגירה עצמאי' };
    want(await write(path + '/work-updates', sids.ordinary, close, closeKey), 403, 'NOT_ASSIGNEE');
    want(await write(path + '/work-updates', sids.manager, close, closeKey));
    const ticket = want(await internal(f, native, 'GET'));
    assert.equal(ticket.closure.summary, close.treatmentText);
    assert.equal(ticket.fieldValues.treatment, update.treatmentText);
    assert.equal(await TicketHistory.countDocuments({ ticketId: item.id, eventType: 'TICKET_CLOSED' }), 1);
});

test('missing or stale AD mappings do not change ordinary Tamar authentication or Support intake', async () => {
    const f = await fixture();
    const check = '/technicians/' + f.users.ordinary.personalNumber + '/rooms';
    want(await req(check, sids.ordinary));
    await User.updateOne({ _id: f.users.ordinary.id }, { $set: { isActive: false } });
    want(await req(check, sids.ordinary), 403, 'ITZI_WINDOWS_ACCOUNT_NOT_MAPPED');
    await User.updateOne({ _id: f.users.ordinary.id }, { $set: { isActive: true, personalNumber: '000070001' } });
    want(await req(check, sids.ordinary), 403, 'ITZI_WINDOWS_ACCOUNT_NOT_MAPPED');
    const file = require('node:path').join(process.env.TAMAR_ITZI_TEST_OUTPUT, 'missing-windows-directory.json');
    const previous = process.env.ITZI_WINDOWS_DIRECTORY_PATH;
    delete runtime.services.itziService.windowsDirectory;
    process.env.ITZI_WINDOWS_DIRECTORY_PATH = file;
    try {
        want(await req(check, sids.ordinary), 503, 'ITZI_DIRECTORY_UNAVAILABLE');
        const payload = api.body(f);
        want(await write('/intake-requests', sids.sender, payload, payload.externalRequestId), 201);
        assert.equal((await api.request(runtime, '/api/auth/me', { token: f.users.manager.token })).status, 200);
    } finally {
        if (previous === undefined) delete process.env.ITZI_WINDOWS_DIRECTORY_PATH;
        else process.env.ITZI_WINDOWS_DIRECTORY_PATH = previous;
    }
});

test('disabled extensions preserve authorized Support v2.2 and ordinary Tamar independently', async () => {
    const f = await fixture();
    const config = runtime.services.itziService.config;
    Object.assign(config, { supportV22Enabled: true, windowsOperations: false, windowsRequester: false, windowsReports: false });
    await Client.updateOne({ _id: f.client.id }, { $addToSet: { scopes: 'inquiries:read' } });
    const item = await approve(f);
    assert.equal(want(await req('/catalog?limit=10', sids.other)).contractVersion, '2.2');
    assert.equal(want(await req('/inquiries', sids.other)).items[0].id, item.id);
    for (const [path, method] of [
        ['/me/inquiries', 'GET'],
        ['/rooms/' + api.id(f.rooms[0]) + '/inquiries', 'GET'],
        ['/intake-requests/' + item.receipt.intakeRequestId + '/reports/ISSUE_REPORT?expectedVersion=0', 'POST']
    ]) want(await req(path, sids.sender, { method }), 404, 'NOT_IMPLEMENTED');
    config.enabled = false;
    want(await req('/catalog', sids.other), 503, 'ITZI_DISABLED');
    assert.equal((await api.request(runtime, '/api/auth/me', { token: f.users.manager.token })).status, 200);
});

test('parallel claim yields one assignment; retries and conflicts are stable; work applies authorization, CAS, treatment and real closure', async () => {
    const f = await fixture();
    const item = await approve(f);
    const path = '/inquiries/' + item.id;
    const before = await Ticket.findById(item.id).lean();
    const claim = { assigneePersonalNumber: f.users.ordinary.personalNumber, expectedVersion: before.version };
    const managerClaim = { assigneePersonalNumber: f.users.manager.personalNumber, expectedVersion: before.version };
    want(await write(path + '/claim', sids.manager, claim), 403, 'ITZI_PERSONAL_NUMBER_MISMATCH');
    const key = randomUUID(), managerKey = randomUUID();
    const race = await Promise.all([write(path + '/claim', sids.ordinary, claim, key), write(path + '/claim', sids.manager, managerClaim, managerKey)]);
    const winner = race[0].status === 200 ? 'ordinary' : 'manager';
    const won = want(race[winner === 'ordinary' ? 0 : 1]);
    want(race[winner === 'ordinary' ? 1 : 0], 409, 'ALREADY_ASSIGNED');
    const winningKey = winner === 'ordinary' ? key : managerKey;
    const winningBody = winner === 'ordinary' ? claim : managerClaim;
    assert.deepEqual(want(await write(path + '/claim', sids[winner], winningBody, winningKey)), won);
    want(await write(path + '/claim', sids[winner], { ...winningBody, expectedVersion: won.version }, winningKey), 409, 'IDEMPOTENCY_CONFLICT');
    const assign = { expectedVersion: won.version, assigneePersonalNumber: f.users.destinationManager.personalNumber, assignedByPersonalNumber: f.users.manager.personalNumber };
    want(await write(path + '/assign', sids.manager, assign), 403, 'NOT_ROOM_MEMBER');
    want(await write(path + '/assign', sids.ordinary, assign), 403, 'NOT_ROOM_MANAGER');
    const assigned = want(await write(path + '/assign', sids.manager, { ...assign, assigneePersonalNumber: f.users.ordinary.personalNumber }));
    const key2 = randomUUID();
    const work = { updateId: key2, expectedVersion: assigned.version, status: 'resolved', treatmentText: 'טיפול: בוצעה בדיקה\nתוצאה: הרשת חזרה' };
    want(await write(path + '/work-updates', sids.manager, work, key2), 403, 'NOT_ASSIGNEE');
    want(await write(path + '/work-updates', sids.ordinary, { ...work, expectedVersion: before.version }, key2), 409, 'VERSION_CONFLICT');
    want(await write(path + '/work-updates', sids.ordinary, { ...work, treatmentText: ' \n ' }, key2), 422, 'VALIDATION_ERROR');
    assert.equal((await Ticket.findById(item.id).lean()).status, 'OPEN');
    const closed = want(await write(path + '/work-updates', sids.ordinary, work, key2));
    assert.equal(closed.status, 'CLOSED');
    assert.deepEqual(want(await write(path + '/work-updates', sids.ordinary, work, key2)), closed);
    const key3 = randomUUID();
    want(await write(path + '/work-updates', sids.ordinary, { ...work, updateId: key3, expectedVersion: closed.version }, key3), 409, 'INQUIRY_CLOSED');
    const saved = await Ticket.findById(item.id).lean();
    assert.equal(saved.closureSummary, work.treatmentText);
    assert.equal(saved.fieldValues.treatment, work.treatmentText);
    assert.equal(String(saved.closedBy), f.users.ordinary.id);
    assert.equal(saved.ticketNumber, before.ticketNumber);
    assert.equal(await TicketHistory.countDocuments({ ticketId: item.id, eventType: 'TICKET_CLOSED' }), 1);
    assert.equal(await CommandReceipt.countDocuments({ commandId: key2 }), 1);
});

// Recovery cases from the retired requester protocol, using Windows ownership
// and the current Idempotency-Key contract.
async function requesterCloseFixture() {
    const f = await fixture();
    const slaPath = '/sla/rooms/' + api.id(f.rooms[0]);
    const policy = { mode: 'select', fieldId: 'priority', options: ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL']
        .map(value => ({ value, duration: { value: 8, unit: 'hours' } })) };
    const { expectedVersion, settingsVersion, previewToken } = want(await internal(f, slaPath + '/preview',
        'POST', { policy }, undefined, 'super'));
    want(await internal(f, slaPath, 'PUT', { policy, expectedVersion, settingsVersion, previewToken }, undefined, 'super'));
    const { id } = await approve(f);
    const ticket = await Ticket.findById(id).lean();
    assert.equal(ticket.sla.dueAt - ticket.createdAt, 8 * 3600000);
    const notification = await modelForEnvironment('CustomerNotification', ticket.storageEnvironmentId);
    const key = randomUUID(), path = '/me/inquiries/' + id + '/close';
    const input = { expectedVersion: ticket.version, closureSummary: 'Customer confirmed service restored' };
    const close = (body = input, command = key) => write(path, sids.sender, body, command);
    const counts = () => Promise.all([
        TicketHistory.countDocuments({ ticketId: id, eventType: 'TICKET_CLOSED' }),
        SlaEvent.countDocuments({ ticketId: id, kind: 'CLOSED' }),
        notification.countDocuments({ ticketId: id, recordKind: 'CUSTOMER_EMAIL', eventType: 'CLOSED' }),
        CommandReceipt.countDocuments({ 'response.inquiryId': id })
    ]);
    assert.deepEqual(await counts(), [0, 0, 0, 0]);
    return { f, id, input, ticket, close, counts };
}

test('Windows recovery: atomic self-close retry after failure in the transactional mail outbox', async () => {
    const { id, ticket, close, counts } = await requesterCloseFixture();
    const notifications = runtime.services.tickets.ticketService.customerNotifications;
    const enqueue = notifications.enqueue;
    let injected = false;
    notifications.enqueue = async function (options) {
        const result = await enqueue.call(this, options);
        if (options.eventType === 'CLOSED') {
            injected = true;
            throw new Error('Test rollback after writing the close notification');
        }
        return result;
    };
    try { want(await close(), 500); } finally { notifications.enqueue = enqueue; }
    assert.ok(injected);
    assert.deepEqual(await Ticket.findById(id).lean(), ticket);
    assert.deepEqual(await counts(), [0, 0, 0, 0]);
    const saved = want(await close());
    assert.equal(saved.status, 'CLOSED');
    assert.deepEqual(want(await close()), saved);
    assert.deepEqual(await counts(), [1, 1, 1, 1]);
});

test('Windows recovery: concurrent requester retries, reopen and scope removal preserve one closure', async () => {
    const { f, id, close, counts, input } = await requesterCloseFixture();
    const [first, second] = await Promise.all([close(), close()]);
    const saved = want(first);
    assert.deepEqual(want(second), saved);
    want(await close({ ...input, closureSummary: 'A different resolution' }), 409, 'IDEMPOTENCY_CONFLICT');
    assert.deepEqual(await counts(), [1, 1, 1, 1]);
    want(await internal(f, '/tickets/' + id + '/reopen', 'POST', {}, saved.version));
    // A receipt describes the earlier command. It must never reapply that command.
    assert.deepEqual(want(await close()), saved);
    want(await close(input, randomUUID()), 409, 'VERSION_CONFLICT');
    const current = want(await req('/me/inquiries', sids.sender)).items.find(row => row.id === id);
    assert.equal(current.status, 'OPEN');
    assert.ok(current.version > saved.version);
    await Client.updateOne({ _id: f.client.id }, { $pull: { scopes: 'inquiries:self:close' } });
    const denied = await close();
    assert.ok([401, 403].includes(denied.status), JSON.stringify(denied.body));
    assert.equal((await Ticket.findById(id).lean()).status, 'OPEN');
    assert.deepEqual(await counts(), [1, 1, 1, 1]);
});

test('Windows recovery: competing requester summaries commit one consistent SLA and mail event', async () => {
    const { id, close, counts, input } = await requesterCloseFixture();
    const other = { ...input, closureSummary: 'Resolved in another session' };
    const responses = await Promise.all([close(), close(other, randomUUID())]);
    const winner = responses.findIndex(r => r.status === 200);
    assert.notEqual(winner, -1);
    want(responses[1 - winner], 409, 'INQUIRY_CLOSED');
    const ticket = await Ticket.findById(id).lean();
    assert.equal(ticket.closureSummary, [input, other][winner].closureSummary);
    assert.equal(ticket.sla.closedAt.getTime(), ticket.closedAt.getTime());
    assert.deepEqual(await counts(), [1, 1, 1, 1]);
});

test('owner can self-close without staff role; on-behalf never delegates personal access', async () => {
    const f = await fixture();
    const item = await approve(f, sids.sender, { requester: { claimedPersonalNumber: f.users.ordinary.personalNumber, displayName: 'לקוח', phone: '0123456789' } });
    const listing = want(await req('/me/inquiries', sids.sender));
    assert.equal(listing.items[0].id, item.id);
    assert.deepEqual(want(await req('/me/inquiries', sids.ordinary)).items, []);
    const path = '/me/inquiries/' + item.id + '/close';
    const body = { expectedVersion: listing.items[0].version, closureSummary: 'נפתר לאחר בדיקה' };
    want(await write(path, sids.ordinary, body), 404, 'ITZI_INQUIRY_NOT_FOUND');
    const key = randomUUID(), closed = want(await write(path, sids.sender, body, key));
    assert.equal(closed.status, 'CLOSED');
    assert.deepEqual(want(await write(path, sids.sender, body, key)), closed);
    want(await write(path, sids.sender, body), 409, 'INQUIRY_CLOSED');
    assert.equal(await TicketHistory.countDocuments({ ticketId: item.id, eventType: 'TICKET_CLOSED' }), 1);
    await Client.updateOne({ _id: f.client.id }, { $addToSet: { scopes: 'intake:on-behalf' } });
    const delegated = await approve(f, sids.sender, { submission: { mode: 'ON_BEHALF', deviceRelationship: 'SAME_DEVICE', diagnosticsSource: 'AFFECTED_DEVICE' } });
    assert.ok(!want(await req('/me/inquiries', sids.sender)).items.some(row => row.id === delegated.id));
});

test('issue and treatment reports use existing protected storage, exact UTF-8, current owners, size and atomic closure', async () => {
    const f = await fixture();
    const payload = api.body(f);
    const receipt = want(await write('/intake-requests', sids.sender, payload, payload.externalRequestId), 201);
    const reportUrl = '/intake-requests/' + receipt.intakeRequestId + '/reports/ISSUE_REPORT?expectedVersion=0';
    const send = (sid, rawBody, key = randomUUID()) => req(reportUrl, sid, { method: 'POST', rawBody,
        headers: { 'Content-Type': 'text/html; charset=utf-8', 'Idempotency-Key': key } });
    want(await send(sids.other, '<p>מזויף</p>'), 404);
    want(await send(sids.sender, '<p onclick="x">בדיקה</p>'), 422, 'INVALID_REPORT_HTML');
    want(await send(sids.sender, '<script>void 0</script>'), 422, 'INVALID_REPORT_HTML');
    want(await send(sids.sender, '<img src="https://example.invalid/picture.png">'), 422, 'INVALID_REPORT_HTML');
    want(await send(sids.sender, '<p>' + 'a'.repeat(2 * 1024 * 1024) + '</p>'), 413);
    const html = '<!doctype html><html><body><p>דו"ח בדיקה</p></body></html>';
    const reportKey = randomUUID(), report = want(await send(sids.sender, html, reportKey));
    const previewPath = '/itzi/operations/intake/' + receipt.intakeRequestId + '/reports/' + report.current.id + '/view?version=' + report.current.version;
    const preview = await internal(f, previewPath, 'GET');
    assert.equal(preview.status, 200, JSON.stringify(preview.body));
    assert.match(preview.headers.get('content-security-policy'), /sandbox/);
    assert.match(preview.headers.get('content-security-policy'), /default-src 'none'/);
    assert.match(preview.body, /בדיקה/);
    assert.equal((await internal(f, previewPath, 'GET', undefined, undefined, 'destinationManager')).status, 404);
    assert.deepEqual(want(await send(sids.sender, html, reportKey)), report);
    want(await send(sids.sender, '<p>אחר</p>', reportKey), 409, 'IDEMPOTENCY_CONFLICT');
    const approved = want(await api.approval(runtime, f, want(await api.detail(runtime, f, receipt))));
    const path = '/inquiries/' + approved.linkedInquiryId;
    const ticket = await Ticket.findById(approved.linkedInquiryId).lean();
    const claim = want(await write(path + '/claim', sids.ordinary, { expectedVersion: ticket.version, assigneePersonalNumber: f.users.ordinary.personalNumber }));
    const key = randomUUID(), update = { updateId: key, expectedVersion: claim.version, status: 'closed', treatmentText: 'נבדק ותוקן',
        treatmentReportHtml: '<p>סיכום טיפול</p>' };
    want(await write(path + '/work-updates', sids.ordinary, { ...update, treatmentReportHtml: '<iframe src="https://example.invalid"></iframe>' }, key), 422, 'INVALID_REPORT_HTML');
    assert.equal((await Ticket.findById(ticket._id).lean()).version, claim.version);
    assert.equal(want(await write(path + '/work-updates', sids.ordinary, update, key)).status, 'CLOSED');
    assert.equal(await OperationsReport.countDocuments({ resourceId: 'intake:' + receipt.intakeRequestId }), 2);
    const closed = await TicketHistory.findOne({ ticketId: ticket._id, eventType: 'TICKET_CLOSED' }).lean();
    assert.ok(closed.metadata.treatmentReport?.version);
});

test('IT-Zi uses the existing work field and preserves hidden or categorical treatment and legacy required fields', async () => {
    const f = await fixture();
    const roomId = api.id(f.rooms[0]);
    const settingFilter = { scopeType: 'ROOM', scopeId: roomId, namespace: 'room-settings' };
    const configured = await Setting.findOne(settingFilter).lean();
    const initial = configured.value.fields;
    const text = 'תקלה נבדקה\nהלקוח קיבל תשובה';
    const originalLabel = 'טיפול מקומי';
    const definitions = [
        { type: 'longtext', visible: true, active: true, required: true, options: [] },
        { type: 'select', visible: true, active: true, required: true, options: [originalLabel] },
        { type: 'select', visible: false, active: true, required: true, options: [originalLabel] },
        { type: 'longtext', visible: true, active: false, required: true, options: [] }
    ];
    for (const type of definitions) {
        await Setting.updateOne(settingFilter, { $set: { 'value.fields': initial } });
        const item = await approve(f);
        const original = await Ticket.findById(item.id).lean();
        const edited = want(await internal(f, '/tickets/' + item.id, 'PATCH',
            { fieldValues: { treatment: originalLabel } }, original.version));
        await Setting.updateOne(settingFilter, { $set: { 'value.fields': [
            ...initial, { id: 'treatment', name: 'אופן טיפול', ...type },
            { id: 'added-required', name: 'נוסף לאחר פתיחה', type: 'text', active: true, visible: true, required: true }
        ] } });
        const path = '/inquiries/' + item.id;
        const assigned = want(await write(path + '/claim', sids.ordinary,
            { assigneePersonalNumber: f.users.ordinary.personalNumber, expectedVersion: edited.version }));
        const key = randomUUID();
        const update = { updateId: key, expectedVersion: assigned.version, status: 'in_progress', treatmentText: text };
        const acceptsText = type.type === 'longtext' && type.active && type.visible;
        let closeVersion = assigned.version;
        if (acceptsText) closeVersion = want(await write(path + '/work-updates', sids.ordinary, update, key)).version;
        else want(await write(path + '/work-updates', sids.ordinary, update, key), 422, 'INVALID_STATUS_TRANSITION');
        const closeKey = randomUUID();
        const close = { ...update, updateId: closeKey, expectedVersion: closeVersion, status: 'closed' };
        const closed = want(await write(path + '/work-updates', sids.ordinary, close, closeKey));
        assert.equal(closed.status, 'CLOSED');
        const saved = await Ticket.findById(item.id).lean();
        assert.deepEqual(saved.fieldValues, { ...original.fieldValues, treatment: acceptsText ? text : originalLabel });
        assert.equal(saved.closureSummary, text);
        assert.equal(await TicketHistory.countDocuments({ ticketId: item.id, eventType: 'TICKET_CLOSED' }), 1);
    }
});

test('ordinary Tamar edits and transfers fence IT-Zi updates, reassignments and self-close', async () => {
    const f = await fixture();
    const item = await approve(f);
    const path = '/inquiries/' + item.id, regular = '/tickets/' + item.id;
    const original = await Ticket.findById(item.id).lean();
    const assignment = { assigneePersonalNumber: f.users.ordinary.personalNumber, assignedByPersonalNumber: f.users.manager.personalNumber, expectedVersion: original.version };
    const assignmentKey = randomUUID();
    const assigned = want(await write(path + '/assign', sids.manager, assignment, assignmentKey));
    assert.deepEqual(want(await write(path + '/assign', sids.manager, assignment, assignmentKey)), assigned);
    assert.equal(await TicketHistory.countDocuments({ ticketId: item.id, eventType: 'TICKET_ASSIGNEES_UPDATED' }), 1);
    const updateKey = randomUUID();
    const competingUpdate = { updateId: updateKey, status: 'in_progress', treatmentText: 'בדיקת תחרות', expectedVersion: assigned.version };
    const race = await Promise.all([
        internal(f, regular, 'PATCH', { priority: 'HIGH' }, assigned.version),
        write(path + '/work-updates', sids.ordinary, competingUpdate, updateKey)
    ]);
    assert.deepEqual(race.map(response => response.status).sort(), [200, 409]);
    const failed = race.find(response => response.status === 409).body;
    assert.equal(failed.code || failed.error.code, 'VERSION_CONFLICT');
    const reread = await Ticket.findById(item.id).lean();
    assert.equal(reread.version, assigned.version + 1);
    want(await write('/me/inquiries/' + item.id + '/close', sids.sender,
        { expectedVersion: assigned.version, closureSummary: 'ניסיון מול גרסה ישנה' }), 409, 'VERSION_CONFLICT');
    const nativeAssignment = want(await internal(f, regular + '/assignees', 'PUT', { assigneeIds: [f.users.manager.id] }, reread.version));
    assert.equal(nativeAssignment.version, reread.version + 1);
    const managerKey = randomUUID();
    want(await write(path + '/work-updates', sids.manager, { ...competingUpdate, updateId: managerKey,
        expectedVersion: reread.version }, managerKey), 409, 'VERSION_CONFLICT');
    const pending = want(await internal(f, regular + '/transfers', 'POST',
        { destinationRoomId: api.id(f.rooms[1]), reason: 'מבחן העברה מורשית' }, nativeAssignment.version), 201);
    assert.equal(pending.ticket.version, nativeAssignment.version + 1);
    want(await write(path + '/work-updates', sids.manager, { ...competingUpdate, updateId: managerKey,
        expectedVersion: pending.ticket.version }, managerKey), 403, 'NOT_ROOM_MEMBER');
    want(await write('/me/inquiries/' + item.id + '/close', sids.sender,
        { expectedVersion: pending.ticket.version, closureSummary: 'ניסיון סגירה בזמן העברה' }), 409, 'TICKET_CLOSE_BLOCKED');
    const accepted = want(await internal(f, '/ticket-transfers/' + pending.transfer.id + '/accept',
        'POST', {}, pending.ticket.version, 'destinationManager'));
    assert.equal(accepted.ticket.version, pending.ticket.version + 1);
    want(await write(path + '/work-updates', sids.manager, { ...competingUpdate, updateId: managerKey,
        expectedVersion: accepted.ticket.version }, managerKey), 403, 'NOT_ROOM_MEMBER');
    assert.equal((await Ticket.findById(item.id).lean()).status, 'OPEN');
});
