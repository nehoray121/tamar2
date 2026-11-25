'use strict';
const assert = require('node:assert/strict');
const { before, beforeEach, after, test } = require('./helpers/activeItziContract.cjs').forFile(__filename);
const { randomUUID } = require('node:crypto');
const fs = require('node:fs'), path = require('node:path');
const db = require('./helpers/testDatabase.js'), api = require('../../e2e/itzi/windows-fixture.cjs');
const Ticket = require('../src/modules/tickets/models/Ticket.js');
const History = require('../src/modules/tickets/models/TicketHistory.js');
const { Intake, Link } = require('../src/modules/itzi/models.js');
const { OperationsReport } = require('../src/modules/itzi/OperationsReport.js');
const { SlaEvent } = require('../src/modules/sla/slaSchemas.js');
const factory = require('../src/infrastructure/database/modelFactory.js');
let runtime;
const evidence = { contract: 'optional replaceable reports prepared before closure', requests: [], tests: [] };
const save = () => { if (process.env.TAMAR_ITZI_TEST_OUTPUT) fs.writeFileSync(path.join(process.env.TAMAR_ITZI_TEST_OUTPUT, 'replacement-lifecycle-evidence.json'), JSON.stringify(evidence, null, 2)); };
const ok = (reply, status = 200) => { assert.equal(reply.status, status, JSON.stringify(reply.body)); return reply.data ?? reply.body; };
async function call(url, options = {}) {
    const result = await api.request(runtime, url, options);
    evidence.requests.push({ method: options.method || 'GET', path: url, headers: options.headers || {},
        requestBody: options.body, rawHtml: options.rawBody, status: result.status, body: result.body }); save();
    return result;
}
before(async () => { await db.connectTestDatabase(); runtime = await api.application(); evidence.serverUrl = runtime.baseUrl; evidence.node = process.version; save(); });
beforeEach(db.clearTestCollections);
after(async () => { save(); if (runtime?.server?.listening) await new Promise(resolve => runtime.server.close(resolve)); await db.dropAndDisconnectTestDatabase(); });
async function fixture() {
    const f = await api.createFixture(runtime);
    f.client = ok(await call(`/api/itzi/clients/${f.client.id}/scopes`, { token: f.users.super.token, method: 'PUT', body: {
        expectedVersion: f.client.version, scopes: [...f.client.scopes, 'inquiries:self:close', 'professional:reports', 'intake:reports'] } })).client;
    ok(await api.configure(runtime, f));
    f.customer = await api.person('replacement-customer-' + f.sequence);
    return f;
}
async function approved(f) {
    const pending = ok(await api.ingest(runtime, f, api.body(f), f.customer), 201);
    assert.equal(await OperationsReport.countDocuments(), 0);
    const original = await Intake.findById(pending.intakeRequestId).lean();
    const detail = ok(await api.detail(runtime, f, pending));
    const accepted = ok(await api.approval(runtime, f, detail));
    return { ticket: await Ticket.findById(accepted.linkedInquiryId).lean(), pending, original };
}
async function manual(f) {
    const dto = ok(await call('/api/tickets', { token: f.users.manager.token, method: 'POST', body: {
        roomId: api.id(f.rooms[0]), subject: 'Synthetic optional reports', description: 'Synthetic replacement lifecycle only', priority: 'LOW',
        fieldValues: { customerId: '0000123', customerName: 'Synthetic', phone: '0501234567', treatment: 'Room treatment value is not closureSummary' } } }), 201);
    return await Ticket.findById(dto.id).lean();
}
const target = ticket => `/api/itzi/operations/inquiry/${ticket._id}`;
const upload = (f, ticket, kind, html, version, cycle, operationId = randomUUID()) => ({
    url: target(ticket) + '/reports/' + kind,
    options: { token: f.users.manager.token, method: 'POST', rawBody: html, headers: {
        'Content-Type': 'text/html; charset=utf-8', 'X-ITZI-Report-Id': operationId, 'X-ITZI-Report-Version': String(version),
        ...(kind === 'TREATMENT_REPORT' ? { 'X-ITZI-Treatment-Cycle': String(cycle) } : {}) } }
});
const send = command => call(command.url, command.options);
const close = (f, ticket, summary, report) => call(`/api/tickets/${ticket._id}/close`, { token: f.users.manager.token, method: 'POST',
    headers: { 'If-Match': String(ticket.version) }, body: { ...(summary !== undefined ? { closureSummary: summary } : {}), ...(report ? { treatmentReport: { id: report.id, version: report.version } } : {}) } });
async function snapshot(ticketId) {
    const ticket = await Ticket.findById(ticketId).lean();
    const Outbox = await factory.modelForEnvironment('CustomerNotification', ticket.storageEnvironmentId);
    return { ticket, history: await History.find({ ticketId }).sort({ _id: 1 }).lean(),
        sla: await SlaEvent.find({ ticketId }).sort({ _id: 1 }).lean(),
        outbox: await Outbox.find({ ticketId }).sort({ _id: 1 }).lean(), link: await Link.findOne({ ticketId }).lean() };
}
test('intake and approval need no file; requester summary-only close remains exact-retry safe and source immutable', async () => {
    const f = await fixture(), { ticket, pending, original } = await approved(f);
    const body = { expectedVersion: ticket.version, closureSummary: 'Synthetic summary without any HTML attachment' };
    const url = `/api/integrations/itzi/v2/me/inquiries/${ticket._id}/close`;
    const options = { credential: f.credential, personToken: f.customer, method: 'POST', body };
    const [a, b] = await Promise.all([call(url, options), call(url, options)]);
    assert.equal(ok(a).status, 'CLOSED'); assert.equal(ok(b).version, a.body.version);
    assert.equal(await OperationsReport.countDocuments(), 0);
    assert.equal(await History.countDocuments({ ticketId: ticket._id, eventType: 'TICKET_CLOSED' }), 1);
    const source = await Intake.findById(pending.intakeRequestId).lean(); assert.deepEqual(source.rawPayload, original.rawPayload);
    const event = await History.findOne({ ticketId: ticket._id, eventType: 'TICKET_CLOSED' }).lean();
    assert.equal(event.metadata.treatmentReport, undefined);
    evidence.tests.push({ name: 'optional intake/approval/self-close without file', status: 'PASS', inquiryId: String(ticket._id), ticketNumber: ticket.ticketNumber }); save();
});

test('ordinary unbound staff inquiry: replacement preserves summary, exact closure reference, historical metadata and one current body', async () => {
    const f = await fixture(), ticket = await manual(f);
    runtime.config.itzi.enabled = false;
    try {
        const base = await snapshot(ticket._id), metadata = ok(await call(target(ticket) + '/reports', { token: f.users.manager.token }));
        assert.equal(metadata.currentCycle, 0); assert.equal(metadata.canWrite.TREATMENT_REPORT, true);
        const aCommand = upload(f, ticket, 'TREATMENT_REPORT', '<p>synthetic treatment A</p>', 0, metadata.currentCycle);
        const a = ok(await send(aCommand), 201);
        assert.equal(a.current.version, 1); assert.equal(a.current.treatmentCycle, 0);
        assert.deepEqual(await snapshot(ticket._id), base, 'upload does not close, change fields/history/SLA or delivery intent');
        assert.equal((await close(f, ticket, undefined, a.current)).status, 400);
        assert.equal((await close(f, ticket, ' ', a.current)).status, 400);
        const bCommand = upload(f, ticket, 'TREATMENT_REPORT', '<p>synthetic treatment B</p>', 1, 0);
        const b = ok(await send(bCommand), 201); assert.equal(b.current.id, a.current.id); assert.equal(b.current.version, 2);
        const staleClose = await close(f, ticket, 'Summary typed before the replacement', a.current);
        assert.equal(staleClose.status, 409); assert.equal((staleClose.body.error || staleClose.body).code, 'REPORT_VERSION_CONFLICT');
        assert.deepEqual(await snapshot(ticket._id), base);
        const closed = ok(await close(f, ticket, 'Summary typed before the replacement', b.current));
        const closedSnapshot = await snapshot(ticket._id);
        assert.equal(closed.status, 'CLOSED'); assert.equal(closedSnapshot.ticket.closureSummary, 'Summary typed before the replacement');
        assert.equal(closedSnapshot.history.filter(row => row.eventType === 'TICKET_CLOSED').length, 1);
        const closure = closedSnapshot.history.find(row => row.eventType === 'TICKET_CLOSED');
        assert.equal(closure.metadata.treatmentReport.version, 2); assert.equal(closure.metadata.treatmentReport.sha256, b.current.sha256);
        const oldRetry = ok(await send(aCommand)); assert.equal(oldRetry.replayed, true); assert.equal(oldRetry.superseded, true);
        assert.equal(oldRetry.operation.version, 1); assert.equal(oldRetry.current.version, 2);
        assert.equal((await send(upload(f, ticket, 'TREATMENT_REPORT', '<p>closed must reject</p>', 2, 0))).status, 409);
        assert.deepEqual(await snapshot(ticket._id), closedSnapshot);
        const staleFile = await call(target(ticket) + `/reports/${a.current.id}/view?version=1`, { token: f.users.manager.token });
        assert.equal(staleFile.status, 409);
        const reopened = ok(await call(`/api/tickets/${ticket._id}/reopen`, { token: f.users.manager.token, method: 'POST', headers: { 'If-Match': String(closed.version) }, body: {} }));
        const reopenedTicket = await Ticket.findById(ticket._id).lean();
        const next = ok(await call(target(ticket) + '/reports', { token: f.users.manager.token }));
        assert.equal(next.currentCycle, reopened.version); assert.equal(next.items[0].isCurrentTreatmentCycle, false);
        assert.equal((await close(f, reopenedTicket, 'A previous cycle file must not silently bind', b.current)).status, 409);
        const c = ok(await send(upload(f, ticket, 'TREATMENT_REPORT', '<p>new cycle C</p>', 2, next.currentCycle)), 201);
        const history = ok(await call(`/api/tickets/${ticket._id}/history`, { token: f.users.manager.token }));
        const historical = history.items.find(row => row.eventType === 'TICKET_CLOSED');
        assert.equal(historical.metadata.treatmentReport.version, 2); assert.equal(historical.metadata.treatmentReport.contentAvailable, false);
        assert.equal((await close(f, ticket, 'Stale pre-reopen close command', b.current)).status, 409);
        const final = ok(await close(f, reopenedTicket, 'New cycle can explicitly omit its optional file'));
        assert.equal(final.status, 'CLOSED');
        const finalHistory = await History.findOne({ ticketId: ticket._id, eventType: 'TICKET_CLOSED', versionAfter: final.version }).lean();
        assert.equal(finalHistory.metadata?.treatmentReport, undefined);
        assert.equal(await OperationsReport.countDocuments(), 1);
        const current = await OperationsReport.findById(c.current.id).lean(); assert.equal(current.version, 3); assert.equal(current.content, undefined);
        evidence.tests.push({ name: 'unbound internal staff replacement and closure cycles', status: 'PASS', inquiryId: String(ticket._id), versions: [1,2,3], closedVersions: [closed.version, final.version] }); save();
    } finally { runtime.config.itzi.enabled = true; }
});

test('concurrent closure and replacement serialize: chosen report content cannot change beneath closure', async () => {
    const f = await fixture(), ticket = await manual(f);
    const a = ok(await send(upload(f, ticket, 'TREATMENT_REPORT', '<p>concurrent A</p>', 0, 0)), 201);
    const before = await snapshot(ticket._id);
    const [closedReply, uploadReply] = await Promise.all([
        close(f, ticket, 'Explicit close with selected A', a.current),
        send(upload(f, ticket, 'TREATMENT_REPORT', '<p>concurrent B</p>', 1, 0))
    ]);
    assert([200,409].includes(closedReply.status)); assert([201,409].includes(uploadReply.status));
    assert.notEqual(closedReply.status === 200, uploadReply.status === 201, 'only one conflicting operation can win');
    const after = await snapshot(ticket._id), report = await OperationsReport.findById(a.current.id).lean();
    if (closedReply.status === 200) {
        assert.equal(after.ticket.status, 'CLOSED'); assert.equal(report.version, 1);
        const event = after.history.find(row => row.eventType === 'TICKET_CLOSED');
        assert.equal(event.metadata.treatmentReport.version, 1); assert.equal(event.metadata.treatmentReport.sha256, report.sha256);
    } else {
        assert.equal(after.ticket.status, 'OPEN'); assert.equal(report.version, 2); assert.deepEqual(after, before);
        ok(await close(f, ticket, 'Explicitly reviewed replacement B', uploadReply.data.current));
    }
    assert.equal(await History.countDocuments({ ticketId: ticket._id, eventType: 'TICKET_CLOSED' }), 1);
    evidence.tests.push({ name: 'close vs replacement atomicity', status: 'PASS', closeStatus: closedReply.status, uploadStatus: uploadReply.status }); save();
});

test('requester close binds an explicitly selected prepared report and preserves the full frozen close body across retries', async () => {
    const f = await fixture(), { ticket } = await approved(f);
    const prepared = ok(await send(upload(f, ticket, 'TREATMENT_REPORT', '<p>prepared for verified requester close</p>', 0, 0)), 201);
    const input = { expectedVersion: ticket.version, closureSummary: 'Requester confirms the prepared treatment',
        treatmentReport: { id: prepared.current.id, version: prepared.current.version } };
    const url = `/api/integrations/itzi/v2/me/inquiries/${ticket._id}/close`;
    const options = { credential: f.credential, personToken: f.customer, method: 'POST', body: input };
    const concurrent = await Promise.all([call(url, options), call(url, options)]);
    const first = ok(concurrent[0]); assert.equal(ok(concurrent[1]).version, first.version);
    const stored = await snapshot(ticket._id);
    assert.equal(stored.history.filter(row => row.eventType === 'TICKET_CLOSED').length, 1);
    const retry = ok(await call(url, options)); assert.equal(retry.version, first.version);
    assert.deepEqual(await snapshot(ticket._id), stored, 'receipt retry must not repeat history/SLA/notifications');
    assert.equal((await call(url, { ...options, body: { ...input, treatmentReport: { ...input.treatmentReport, version: 2 } } })).status, 409);
    const event = stored.history.find(row => row.eventType === 'TICKET_CLOSED');
    assert.equal(event.metadata.treatmentReport.sha256, prepared.current.sha256);
    assert.equal(event.actorUserId, null); assert(event.externalActor);
    assert(!JSON.stringify(first).includes('treatmentReport'), 'requester public DTO stays unchanged');
    ok(await call(`/api/tickets/${ticket._id}/reopen`, { token: f.users.manager.token, method: 'POST', headers: { 'If-Match': String(first.version) }, body: {} }));
    assert.equal((await call(url, options)).status, 409);
    evidence.tests.push({ name: 'self close with exact report reference and immutable retry body', status: 'PASS', inquiryId: String(ticket._id) }); save();
});
