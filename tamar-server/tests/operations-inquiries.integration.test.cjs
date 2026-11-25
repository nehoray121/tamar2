'use strict';
const assert = require('node:assert/strict');
const { before, beforeEach, after, test } = require('./helpers/activeItziContract.cjs').forFile(__filename);
const { randomUUID } = require('node:crypto');
const fs = require('node:fs'), path = require('node:path');
const db = require('./helpers/testDatabase.js'), api = require('../../e2e/itzi/fixture.cjs');
const Ticket = require('../src/modules/tickets/models/Ticket.js');
const History = require('../src/modules/tickets/models/TicketHistory.js');
const Room = require('../src/modules/organization/models/Room.js');
const { Client, Intake, Link } = require('../src/modules/itzi/models.js');
const { SlaEvent } = require('../src/modules/sla/slaSchemas.js');
const factory = require('../src/infrastructure/database/modelFactory.js');
const base = '/api/integrations/itzi/v2/professional/inquiries';
let runtime;
const evidence = { requests: [], tests: [] };
const ok = (result, status = 200) => { assert.equal(result.status, status, JSON.stringify(result.body)); return result.data ?? result.body; };
async function call(url, options = {}) {
    const result = await api.request(runtime, url, options);
    evidence.requests.push({ method: options.method || 'GET', path: url, body: options.body, status: result.status, response: result.body });
    return result;
}
before(async () => { await db.connectTestDatabase(); runtime = await api.application(); evidence.baseUrl = runtime.baseUrl; evidence.node = process.version; });
beforeEach(db.clearTestCollections);
after(async () => {
    if (process.env.TAMAR_ITZI_TEST_OUTPUT) fs.writeFileSync(path.join(process.env.TAMAR_ITZI_TEST_OUTPUT, 'professional-inquiries-http.json'), JSON.stringify(evidence, null, 2));
    await runtime?.services.itziOperations.activity.stop(); runtime?.services.itziOperations.realtimePublisher.stop();
    if (runtime?.server?.listening) await new Promise(resolve => runtime.server.close(resolve));
    await db.dropAndDisconnectTestDatabase();
});
async function fixture() {
    const f = await api.createFixture(runtime);
    f.client = ok(await call(`/api/itzi/clients/${f.client.id}/scopes`, { token: f.users.super.token, method: 'PUT', body: {
        expectedVersion: f.client.version, scopes: [...f.client.scopes, 'professional:inquiries', 'professional:inquiries:close', 'professional:reports'] } })).client;
    ok(await api.configure(runtime, f));
    f.customer = await api.person('inquiry-customer-' + f.sequence);
    f.professionalSubject = 'inquiry-professional-' + f.sequence;
    f.professional = await api.person(f.professionalSubject, { extraClaims: { scope: 'itzi:professional', name: 'Synthetic professional', itzi_environment_ids: f.graphs.map(graph => api.id(graph.environment)) } });
    f.auth = { credential: f.credential, personToken: f.professional };
    return f;
}
async function approved(f, overrides = {}) {
    const pending = ok(await api.ingest(runtime, f, api.body(f, overrides), f.customer), 201);
    const detail = ok(await api.detail(runtime, f, pending));
    const approval = ok(await api.approval(runtime, f, detail));
    return { pending, ticket: await Ticket.findById(approval.linkedInquiryId).lean() };
}
async function manual(f, bind = false) {
    const ticket = ok(await call('/api/tickets', { token: f.users.manager.token, method: 'POST', body: {
        roomId: api.id(f.rooms[0]), subject: 'Synthetic manual inquiry', description: 'Synthetic professional list test', priority: 'LOW',
        fieldValues: { customerId: '0000123', customerName: 'Synthetic', phone: '0501234567', treatment: 'Synthetic' } } }), 201);
    if (bind) ok(await call(`/api/itzi/clients/${f.client.id}/manual-inquiries/${ticket.id}/binding`, { token: f.users.super.token, personToken: f.customer,
        method: 'PUT', body: { expectedVersion: 0, expectedTicketVersion: ticket.version, publicSubject: 'Public manual title', publicDescription: 'Public manual description' } }));
    return ticket;
}
const close = (f, ticket, body = {}) => call(`${base}/${api.id(ticket)}/close`, { ...f.auth, method: 'POST', body: {
    expectedVersion: ticket.version, closureSummary: 'Synthetic professional resolved the issue', ...body } });
async function snapshot(ticketId) {
    const ticket = await Ticket.findById(ticketId).lean(), Outbox = await factory.modelForEnvironment('CustomerNotification', ticket.storageEnvironmentId);
    return { ticket, history: await History.find({ ticketId }).sort({ _id: 1 }).lean(), sla: await SlaEvent.find({ ticketId }).sort({ _id: 1 }).lean(), outbox: await Outbox.find({ ticketId }).sort({ _id: 1 }).lean() };
}
test('professional lists linked ITZI and bound manual inquiries, paginates authorized rows only and exposes no report or identity internals', async () => {
    const f = await fixture(), { ticket } = await approved(f), bound = await manual(f, true), unbound = await manual(f);
    const first = ok(await call(base + '?limit=1&page=1&sortBy=ticketNumber&sortDirection=asc', f.auth));
    assert.equal(first.pagination.totalItems, 2); assert.equal(first.items.length, 1);
    const second = ok(await call(base + '?limit=1&page=2&sortBy=ticketNumber&sortDirection=asc', f.auth));
    assert.notEqual(first.items[0].id, second.items[0].id); assert.equal(second.pagination.hasNextPage, false);
    assert.deepEqual([first.items[0].id, second.items[0].id].sort(), [api.id(ticket), bound.id].sort());
    const details = ok(await call(`${base}/${ticket._id}/details`, f.auth)); assert.equal(details.canClose, true); assert.equal(details.subject, ticket.subject);
    assert(!/identityKey|rawPayload|professionalClose|reports|fieldValues|actorUserId/.test(JSON.stringify(details)));
    assert.equal((await call(`${base}/${unbound.id}/details`, f.auth)).status, 404);
    const foreign = await fixture(), hidden = await approved(foreign);
    assert.equal((await call(`${base}/${hidden.ticket._id}/details`, f.auth)).status, 404);
    assert.equal((await close(f, hidden.ticket)).status, 404);
    assert.equal(ok(await call(base, f.auth)).pagination.totalItems, 2);
    assert.equal(ok(await call(base + '?search=manual', f.auth)).pagination.totalItems, 1);
    assert.equal(ok(await call(base + '?environmentId=' + api.id(foreign.environment), f.auth)).pagination.totalItems, 0);
    evidence.tests.push({ name: 'professional list/detail scope pagination/privacy', status: 'PASS' });
});
test('professional read, report and close scopes remain separate and signed requester identity grants no professional access', async () => {
    const f = await fixture(), { ticket } = await approved(f);
    assert.equal((await call(base, { ...f.auth, personToken: f.customer })).status, 401);
    const scopes = f.client.scopes.filter(scope => !['professional:reports', 'professional:inquiries:close'].includes(scope));
    f.client = ok(await call(`/api/itzi/clients/${f.client.id}/scopes`, { token: f.users.super.token, method: 'PUT', body: { expectedVersion: f.client.version, scopes } })).client;
    assert.equal(ok(await call(`${base}/${ticket._id}/details`, f.auth)).canClose, false);
    assert.equal((await call(`${base}/${ticket._id}`, f.auth)).status, 403);
    assert.equal((await close(f, ticket)).status, 403);
    const invalid = await call(`/api/itzi/clients/${f.client.id}/scopes`, { token: f.users.super.token, method: 'PUT', body: { expectedVersion: f.client.version, scopes: ['professional:inquiries:close'] } });
    assert.equal(invalid.status, 400);
    const reportOnly = await Client.findById(f.client.id); reportOnly.scopes = ['professional:reports']; await reportOnly.save();
    assert.equal((await call(`${base}/${ticket._id}`, f.auth)).status, 200);
    assert.equal((await call(base, f.auth)).status, 403);
});
test('professional close uses ordinary history SLA and outbox exactly once under concurrent retries without becoming requester', async () => {
    const f = await fixture();
    const policy = { mode: 'select', fieldId: 'priority', options: ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'].map(value => ({ value, duration: { value: 2, unit: 'days' } })) };
    const preview = ok(await call(`/api/sla/rooms/${api.id(f.rooms[0])}/preview`, { token: f.users.super.token, method: 'POST', body: { policy } }));
    ok(await call(`/api/sla/rooms/${api.id(f.rooms[0])}`, { token: f.users.super.token, method: 'PUT', body: { policy, expectedVersion: preview.expectedVersion, settingsVersion: preview.settingsVersion, previewToken: preview.previewToken } }));
    const { ticket, pending } = await approved(f), original = await Intake.findById(pending.intakeRequestId).lean();
    const [a, b] = await Promise.all([close(f, ticket), close(f, ticket)]);
    assert.equal(ok(a).status, 'CLOSED'); assert.deepEqual(ok(b), a.body);
    const stored = await snapshot(ticket._id), event = stored.history.find(row => row.eventType === 'TICKET_CLOSED');
    assert.equal(stored.history.filter(row => row.eventType === 'TICKET_CLOSED').length, 1);
    assert.equal(event.actorRoleContext, 'EXTERNAL_PROFESSIONAL'); assert.equal(event.actorUserId, null);
    assert.equal(event.metadata.source, 'ITZI_PROFESSIONAL_CLOSE'); assert.equal(event.externalActor.actorKind, 'PROFESSIONAL');
    assert.equal(stored.ticket.closedBy, null); assert.equal(String(stored.ticket.createdBy), String(ticket.createdBy));
    assert.deepEqual((await Intake.findById(pending.intakeRequestId).lean()).rawPayload, original.rawPayload);
    assert.equal(stored.sla.filter(row => row.kind === 'CLOSED').length, 1);
    assert.equal(stored.sla.find(row => row.kind === 'CLOSED').details.source, 'ITZI_PROFESSIONAL_CLOSE');
    assert.equal(stored.outbox.filter(row => row.eventType === 'CLOSED').length, 1);
    ok(await close(f, ticket)); assert.deepEqual(await snapshot(ticket._id), stored);
    assert.equal((await close(f, ticket, { closureSummary: 'Different frozen command' })).status, 409);
    const staff = ok(await call('/api/tickets/' + ticket._id, { token: f.users.manager.token }));
    assert.equal(staff.closure.actor.kind, 'EXTERNAL_PROFESSIONAL'); assert(!JSON.stringify(staff).includes(event.externalActor.identityKey));
    assert.equal(ok(await call(base + '?status=CLOSED', f.auth)).pagination.totalItems, 1);
    assert.equal(ok(await call(base + '?status=OPEN', f.auth)).pagination.totalItems, 0);
    ok(await call(`/api/tickets/${ticket._id}/reopen`, { token: f.users.manager.token, method: 'POST', headers: { 'If-Match': String(stored.ticket.version) }, body: {} }));
    assert.equal((await close(f, ticket)).status, 409);
    evidence.tests.push({ name: 'professional concurrent close/retry/reopen and ordinary domain effects', status: 'PASS', inquiryId: api.id(ticket), ticketNumber: ticket.ticketNumber });
});
test('professional close validates summary version pending targets and exact current treatment report without partial writes', async () => {
    const f = await fixture(), { ticket, pending } = await approved(f);
    for (const body of [{ closureSummary: '' }, { closureSummary: 'ab' }, { expectedVersion: '1' }, { expectedVersion: 0 }, { unrelated: true }]) {
        assert.equal((await close(f, ticket, body)).status, 400); assert.equal((await Ticket.findById(ticket._id).lean()).status, 'OPEN');
    }
    assert.equal((await call(`${base}/${pending.intakeRequestId}/close`, { ...f.auth, method: 'POST', body: { expectedVersion: 1, closureSummary: 'Synthetic summary' } })).status, 404);
    const upload = async (version, html) => ok(await call(`${base}/${ticket._id}/reports/TREATMENT_REPORT`, { ...f.auth, method: 'POST', rawBody: html,
        headers: { 'Content-Type': 'text/html; charset=utf-8', 'X-ITZI-Report-Id': randomUUID(), 'X-ITZI-Report-Version': String(version), 'X-ITZI-Treatment-Cycle': '0' } }), 201).current;
    const a = await upload(0, '<p>Synthetic treatment A</p>'), b = await upload(1, '<p>Synthetic treatment B</p>');
    const before = await snapshot(ticket._id);
    assert.equal((await close(f, ticket, { treatmentReport: { id: a.id, version: a.version } })).status, 409);
    assert.deepEqual(await snapshot(ticket._id), before);
    const command = { treatmentReport: { id: b.id, version: b.version } }; ok(await close(f, ticket, command)); ok(await close(f, ticket, command));
    const event = await History.findOne({ ticketId: ticket._id, eventType: 'TICKET_CLOSED' }).lean();
    assert.equal(event.metadata.treatmentReport.sha256, b.sha256); assert(!JSON.stringify(event).includes('Synthetic treatment B'));
});
test('revoked binding and current room inactivity or local room restriction remove professional capabilities', async () => {
    const f = await fixture(), bound = await manual(f, true), { ticket } = await approved(f);
    const link = await Link.findOne({ ticketId: bound.id }).lean(), current = await Ticket.findById(bound.id).lean();
    ok(await call(`/api/itzi/clients/${f.client.id}/manual-inquiries/${bound.id}/binding/revoke`, { token: f.users.super.token, method: 'POST', body: { expectedVersion: link.version, expectedTicketVersion: current.version } }));
    assert.equal((await call(`${base}/${bound.id}/details`, f.auth)).status, 404);
    assert.equal((await close(f, { _id: bound.id, version: current.version })).status, 404);
    await Room.updateOne({ _id: f.rooms[0]._id }, { $set: { isActive: false } });
    assert.equal(ok(await call(`${base}/${ticket._id}/details`, f.auth)).canClose, false);
    assert.equal((await close(f, ticket)).status, 403);
    await Room.updateOne({ _id: f.rooms[0]._id }, { $set: { isActive: true } });
    // Bind this professional identity to an existing local user whose room is
    // different. Signed environment authority cannot bypass local room policy.
    const User = require('../src/modules/users/models/User.js');
    await User.updateOne({ _id: f.users.destinationManager.id }, { $set: { externalIdentity: { provider: 'itzi-test', subject: f.professionalSubject } } });
    assert.equal(ok(await call(base, f.auth)).pagination.totalItems, 0);
    assert.equal((await close(f, ticket)).status, 404);
});

test('current environment transfer and identity revocation invalidate previously advertised professional close capability', async () => {
    const f = await fixture(), { ticket } = await approved(f);
    const narrow = await api.person(f.professionalSubject, { extraClaims: { scope: 'itzi:professional', name: 'Synthetic professional', itzi_environment_ids: [api.id(f.environment)] } });
    f.auth.personToken = narrow;
    assert.equal(ok(await call(`${base}/${ticket._id}/details`, f.auth)).canClose, true);
    ok(await call(`/api/tickets/${ticket._id}/transfers`, { token: f.users.super.token, method: 'POST', headers: { 'If-Match': String(ticket.version) }, body: {
        destinationRoomId: api.id(f.graphs[1].rooms[0]), reason: 'Synthetic professional current environment boundary' } }), 201);
    assert.equal((await call(`${base}/${ticket._id}/details`, f.auth)).status, 404);
    assert.equal((await close(f, ticket)).status, 404);
    assert.equal(ok(await call(base, f.auth)).pagination.totalItems, 0);
    f.auth.personToken = f.professional;
    const identity = await runtime.services.itziOperations.access.authenticate(f.credential, 'professional:inquiries', f.professional);
    await Client.updateOne({ _id: f.client.id }, { $push: { revokedIdentityKeys: identity.professionalIdentity.key }, $inc: { version: 1 } });
    assert.equal((await call(base, f.auth)).status, 403);
    assert.equal((await close(f, ticket)).status, 403);
    assert.equal(await History.countDocuments({ ticketId: ticket._id, eventType: 'TICKET_CLOSED' }), 0);
});

test('reference professional client exercises actual HTTP list details and lost-response close recovery with the frozen command', async () => {
    const f = await fixture(), { ticket } = await approved(f);
    const { OperationsProfessionalClient } = require('../../e2e/itzi/operations-professional-client.cjs');
    const directory = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'tamar-professional-inquiry-client-'));
    const stateFile = path.join(directory, 'state.json');
    try {
        const options = { baseUrl: runtime.baseUrl, credential: f.credential, personToken: f.professional, type: 'inquiry', id: api.id(ticket), stateFile };
        const client = new OperationsProfessionalClient(options);
        assert.equal((await client.inquiries()).pagination.totalItems, 1);
        const details = await client.inquiry(); assert.equal(details.canClose, true);
        const body = { expectedVersion: details.version, closureSummary: 'Synthetic sample client close recovery' };
        client.fetchImpl = async (url, init) => { const reply = await fetch(url, init); assert.equal(reply.status, 200); await reply.text(); throw Error('Synthetic response discarded after commit'); };
        await assert.rejects(client.closeInquiry(body), error => error.code === 'RESULT_UNKNOWN_RETRY_FROZEN_COMMAND');
        assert.equal((await Ticket.findById(ticket._id).lean()).status, 'CLOSED');
        const resumed = new OperationsProfessionalClient(options);
        assert.equal((await resumed.inquiry()).status, 'CLOSED');
        assert.equal((await resumed.retryClose()).version, details.version + 1);
        assert.equal((await resumed.inquiries({ status: 'CLOSED' })).pagination.totalItems, 1);
        assert.equal(await History.countDocuments({ ticketId: ticket._id, eventType: 'TICKET_CLOSED' }), 1);
        const saved = fs.readFileSync(stateFile, 'utf8'); assert(!saved.includes(f.credential)); assert(!saved.includes(f.professional));
        evidence.tests.push({ name: 'sample professional client real HTTP lost-response recovery', status: 'PASS', inquiryId: api.id(ticket), command: body });
    } finally {
        // Fixed mkdtemp path is owned by this synthetic test; remove only its file
        // and then the empty directory, without a recursive computed-path delete.
        if (fs.existsSync(stateFile)) fs.unlinkSync(stateFile);
        fs.rmdirSync(directory);
    }
});
