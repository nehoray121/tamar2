'use strict';
const assert = require('node:assert/strict');
const { before, beforeEach, after, test } = require('./helpers/activeItziContract.cjs').forFile(__filename);
const { randomUUID } = require('node:crypto');
const { gzipSync } = require('node:zlib');
const mongoose = require('mongoose');
const { connectTestDatabase, clearTestCollections, dropAndDisconnectTestDatabase } = require('./helpers/testDatabase.js');
const fapi = require('../../e2e/itzi/windows-fixture.cjs');
const { id } = fapi;
const factory = require('../src/infrastructure/database/modelFactory.js');
const OperationsAccessService = require('../src/modules/itzi/operations/OperationsAccessService.js');
const OperationsReportService = require('../src/modules/itzi/OperationsReportService.js');
const { OperationsReport, OperationsReportReceipt } = require('../src/modules/itzi/OperationsReport.js');
const { runOperationsMigration } = require('../src/modules/itzi/operationsMigration.js');
const content = require('../src/modules/itzi/operationsReportContent.js');
const Ticket = require('../src/modules/tickets/models/Ticket.js');
const History = require('../src/modules/tickets/models/TicketHistory.js');
const { Intake, Link, Client } = require('../src/modules/itzi/models.js');
const { SlaEvent } = require('../src/modules/sla/slaSchemas.js');
let runtime, access, reports;
const ok = (result, status = 200) => { assert.equal(result.status, status, JSON.stringify(result.body)); return result.data ?? result.body; };
const code = expected => error => error.code === expected;
const html = Buffer.from('<!doctype html><h1>דו״ח סינתטי</h1><p>מחשב בדיקה בלבד</p>'.repeat(100));
const newer = Buffer.from('<!doctype html><p>Updated synthetic report B</p>');
const options = (more = {}) => ({ externalReportId: randomUUID(), expectedVersion: 0, contentType: 'text/html; charset=utf-8', ...more });
const call = (url, params) => fapi.request(runtime, url, params);
before(async () => {
    await connectTestDatabase(); runtime = await fapi.application();
    access = new OperationsAccessService({ itziService: runtime.services.itziService });
    reports = new OperationsReportService({ accessService: access });
});
beforeEach(clearTestCollections);
after(async () => { runtime?.services.itziOperations.activity.stop(); runtime?.services.itziOperations.realtimePublisher.stop();
    if (runtime?.server?.listening) await new Promise(resolve => runtime.server.close(resolve)); await dropAndDisconnectTestDatabase(); });
async function fixture() {
    const f = await fapi.createFixture(runtime);
    f.client = ok(await call('/api/itzi/clients/' + f.client.id + '/scopes', { token: f.users.super.token, method: 'PUT', body: { expectedVersion: f.client.version, scopes: [...f.client.scopes, 'inquiries:self:close', 'professional:reports', 'intake:reports'] } })).client;
    ok(await fapi.configure(runtime, f));
    f.customer = await fapi.person('report-customer-' + f.sequence);
    f.professional = await fapi.person('report-professional-' + f.sequence, { displayName: 'בודק דוחות', extraClaims: { scope: 'itzi:professional', itzi_environment_ids: f.graphs.map(graph => id(graph.environment)) } });
    f.context = { kind: 'INTERNAL', actorId: f.users.manager.id };
    f.internal = { kind: 'INTERNAL', actorId: f.users.manager.id };
    return f;
}
async function intake(f) { return ok(await fapi.ingest(runtime, f, fapi.body(f)), 201); }
async function approve(f, receipt) { return ok(await fapi.approval(runtime, f, ok(await fapi.detail(runtime, f, receipt)))); }
async function manual(f) {
    return ok(await call('/api/tickets', { token: f.users.manager.token, method: 'POST', body: { roomId: id(f.rooms[0]), subject: 'Synthetic optional report', description: 'Synthetic manual report test', priority: 'LOW', fieldValues: { customerId: '0000123', customerName: 'Synthetic test', phone: '0501234567' } } }), 201);
}
async function snapshot(ticketId) {
    const ticket = await Ticket.findById(ticketId).lean();
    const outbox = await factory.modelForEnvironment('CustomerNotification', ticket.storageEnvironmentId);
    return { ticket, history: await History.find({ ticketId }).sort({ _id: 1 }).lean(), sla: await SlaEvent.find({ ticketId }).sort({ _id: 1 }).lean(),
        link: await Link.findOne({ ticketId }).lean(), outbox: await outbox.find({ ticketId }).sort({ _id: 1 }).lean() };
}
const close = (f, ticket, treatmentReport, closureSummary = 'Synthetic explicit closure') => call('/api/tickets/' + id(ticket) + '/close', {
    token: f.users.manager.token, method: 'POST', headers: { 'If-Match': String(ticket.version) },
    body: { closureSummary, ...(treatmentReport ? { treatmentReport } : {}) }
});
const reopen = (f, ticket) => call('/api/tickets/' + id(ticket) + '/reopen', { token: f.users.manager.token, method: 'POST', headers: { 'If-Match': String(ticket.version) }, body: {} });

test('optional files: intake and approval without reports; summary-only close succeeds and summary remains required', async () => {
    const f = await fixture(), receipt = await intake(f), accepted = await approve(f, receipt);
    assert.equal(await OperationsReport.countDocuments({}), 0);
    const ticket = await Ticket.findById(accepted.linkedInquiryId).lean();
    assert.equal((await close(f, ticket, null, '')).status, 400);
    assert.equal((await Ticket.findById(ticket._id)).status, 'OPEN');
    const closed = ok(await close(f, ticket)); assert.equal(closed.status, 'CLOSED');
    assert.equal(await OperationsReport.countDocuments({}), 0);
    assert.equal((await History.findOne({ ticketId: ticket._id, eventType: 'TICKET_CLOSED' }).lean()).metadata?.treatmentReport, undefined);
});

test('issue replacement keeps one slot; old A retry after B returns A receipt/current B without resurrecting old bytes', async () => {
    const f = await fixture(), pending = await intake(f), inputA = options();
    const A = await reports.upload(f.context, 'intake', pending.intakeRequestId, 'ISSUE_REPORT', inputA, html);
    assert.equal(A.current.version, 1); assert.equal(A.replayed, false);
    const inputB = options({ expectedVersion: 1 });
    const B = await reports.upload(f.context, 'intake', pending.intakeRequestId, 'ISSUE_REPORT', inputB, newer);
    assert.equal(B.current.id, A.current.id); assert.equal(B.current.version, 2);
    const replay = await reports.upload(f.context, 'intake', pending.intakeRequestId, 'ISSUE_REPORT', inputA, html);
    assert.equal(replay.replayed, true); assert.equal(replay.superseded, true); assert.deepEqual(replay.operation, A.operation);
    assert.equal(replay.current.sha256, B.current.sha256); assert.equal(replay.current.version, 2);
    assert.deepEqual((await reports.source(f.users.super.id, 'intake', pending.intakeRequestId, A.current.id, 2)).buffer, newer);
    await assert.rejects(reports.preview(f.users.super.id, 'intake', pending.intakeRequestId, A.current.id, 1), code('REPORT_VERSION_CONFLICT'));
    await assert.rejects(reports.upload(f.context, 'intake', pending.intakeRequestId, 'ISSUE_REPORT', inputA, newer), code('EXTERNAL_REPORT_ID_CONFLICT'));
    const before = await OperationsReport.findById(A.current.id).select('+content').lean();
    await assert.rejects(reports.upload(f.context, 'intake', pending.intakeRequestId, 'ISSUE_REPORT', options({ expectedVersion: 2 }), Buffer.from([0xc0, 0xaf])), code('INVALID_REPORT_UTF8'));
    assert.deepEqual(await OperationsReport.findById(A.current.id).select('+content').lean(), before);
    // A storage failure after replacing content but before recording the receipt
    // must roll back both writes, not merely reject malformed input early.
    const createReceipt = OperationsReportReceipt.create;
    OperationsReportReceipt.create = async () => { throw new Error('SYNTHETIC_RECEIPT_STORAGE_FAILURE'); };
    try { await assert.rejects(reports.upload(f.context, 'intake', pending.intakeRequestId, 'ISSUE_REPORT', options({ expectedVersion: 2 }), html), /SYNTHETIC_RECEIPT_STORAGE_FAILURE/); }
    finally { OperationsReportReceipt.create = createReceipt; }
    assert.deepEqual(await OperationsReport.findById(A.current.id).select('+content').lean(), before);
    assert.equal(await OperationsReport.countDocuments({}), 1); assert.equal(await OperationsReportReceipt.countDocuments({}), 2);
    const receipts = await factory.connectionFor('management').collection('operationsReportReceipts').find({}).toArray();
    for (const row of receipts) for (const field of ['content', 'html', 'rawPayload']) assert.equal(Object.hasOwn(row, field), false);
    await assert.rejects(factory.connectionFor('management').collection('operationsReportReceipts').insertOne({ ...receipts[0], _id: new mongoose.Types.ObjectId(), operationId: randomUUID(), version: 99, content: Buffer.from('forbidden archive') }), error => error.code === 121);
    assert.deepEqual(Object.keys(replay.current.uploadedBy), ['source']);
});

test('concurrent replacements have one winner, identical operation races replay once, and approval does not duplicate slots', async () => {
    const f = await fixture(), pending = await intake(f), A = await reports.upload(f.context, 'intake', pending.intakeRequestId, 'ISSUE_REPORT', options(), html);
    const replacements = await Promise.allSettled([
        reports.upload(f.context, 'intake', pending.intakeRequestId, 'ISSUE_REPORT', options({ expectedVersion: 1 }), newer),
        reports.upload(f.context, 'intake', pending.intakeRequestId, 'ISSUE_REPORT', options({ expectedVersion: 1 }), Buffer.from('<p>Competing C</p>'))
    ]);
    assert.equal(replacements.filter(r => r.status === 'fulfilled').length, 1);
    assert.equal(replacements.find(r => r.status === 'rejected').reason.code, 'REPORT_VERSION_CONFLICT');
    const repeat = options({ expectedVersion: 2 });
    const concurrent = await Promise.all([1, 2].map(() => reports.upload(f.context, 'intake', pending.intakeRequestId, 'ISSUE_REPORT', repeat, html)));
    assert.deepEqual(concurrent.map(r => r.replayed).sort(), [false, true]);
    const [approved, replacement] = await Promise.all([approve(f, pending), reports.upload(f.context, 'intake', pending.intakeRequestId, 'ISSUE_REPORT', options({ expectedVersion: 3 }), newer)]);
    assert.equal(replacement.current.id, A.current.id);
    const metadata = await reports.metadata(f.users.manager.id, 'inquiry', approved.linkedInquiryId);
    assert.equal(metadata.items.length, 1); assert.equal(metadata.items[0].id, A.current.id); assert.equal(metadata.items[0].version, 4);
    assert.equal(await OperationsReport.countDocuments({}), 1); assert.equal(await Intake.countDocuments({}), 1);
});

test('treatment is prepared while OPEN, close binds selected bytes, CLOSED permits only exact replay, reopen requires new cycle', async () => {
    const f = await fixture(), pending = await intake(f), accepted = await approve(f, pending);
    const ticketId = new mongoose.Types.ObjectId(accepted.linkedInquiryId), before = await snapshot(ticketId), raw = await Intake.findById(pending.intakeRequestId).lean();
    const inputA = options({ treatmentCycle: 0 });
    const A = await reports.upload(f.context, 'inquiry', id(ticketId), 'TREATMENT_REPORT', inputA, html);
    assert.equal(A.current.isCurrentTreatmentCycle, true);
    assert.deepEqual(await snapshot(ticketId), before); assert.deepEqual(await Intake.findById(pending.intakeRequestId).lean(), raw);
    assert.equal((await close(f, before.ticket, { id: A.current.id, version: 1 }, '')).status, 400);
    const closedDto = ok(await close(f, before.ticket, { id: A.current.id, version: 1 }));
    const closed = await Ticket.findById(ticketId).lean(), closeHistory = await History.findOne({ ticketId, eventType: 'TICKET_CLOSED' }).lean();
    assert.equal(closedDto.status, 'CLOSED'); assert.equal(closeHistory.metadata.treatmentReport.sha256, A.current.sha256);
    assert.equal((await reports.metadata(f.users.manager.id, 'inquiry', id(ticketId))).items[0].isCurrentClosure, true);
    const closedBeforeReplay = await snapshot(ticketId);
    const replay = await reports.upload(f.context, 'inquiry', id(ticketId), 'TREATMENT_REPORT', inputA, html);
    assert.equal(replay.replayed, true); assert.equal(replay.superseded, false);
    await assert.rejects(reports.upload(f.context, 'inquiry', id(ticketId), 'TREATMENT_REPORT', options({ expectedVersion: 1, treatmentCycle: 0 }), newer), code('REPORT_RESOURCE_STATE_CONFLICT'));
    assert.deepEqual(await snapshot(ticketId), closedBeforeReplay);
    ok(await reopen(f, closed));
    const reopened = await Ticket.findById(ticketId).lean(), metadata = await reports.metadata(f.users.manager.id, 'inquiry', id(ticketId));
    assert.equal(metadata.currentCycle, reopened.version); assert.equal(metadata.items[0].isCurrentTreatmentCycle, false);
    await assert.rejects(reports.upload(f.context, 'inquiry', id(ticketId), 'TREATMENT_REPORT', options({ expectedVersion: 1, treatmentCycle: 0 }), newer), code('REPORT_TREATMENT_CYCLE_CONFLICT'));
    const B = await reports.upload(f.context, 'inquiry', id(ticketId), 'TREATMENT_REPORT', options({ expectedVersion: 1, treatmentCycle: metadata.currentCycle }), newer);
    assert.equal(B.current.id, A.current.id); assert.equal(B.current.version, 2);
    const after = await reports.metadata(f.users.manager.id, 'inquiry', id(ticketId));
    assert.equal(after.replacedClosures[0].eventId, id(closeHistory)); assert.equal(after.replacedClosures[0].contentAvailable, false);
    assert.equal(after.replacedClosures[0].sha256, A.current.sha256);
    assert.equal((await reports.upload(f.context, 'inquiry', id(ticketId), 'TREATMENT_REPORT', inputA, html)).superseded, true);
    assert.equal(await OperationsReport.countDocuments({}), 1);
    ok(await close(f, reopened)); // The new cycle may still close with summary only.
});

test('real close/replacement race either binds version one or detects replacement, never closes with unapproved bytes', async () => {
    const f = await fixture(), pending = await intake(f), accepted = await approve(f, pending), ticket = await Ticket.findById(accepted.linkedInquiryId).lean();
    const A = await reports.upload(f.context, 'inquiry', id(ticket), 'TREATMENT_REPORT', options({ treatmentCycle: 0 }), html);
    const [closing, replacing] = await Promise.all([
        close(f, ticket, { id: A.current.id, version: 1 }),
        reports.upload(f.context, 'inquiry', id(ticket), 'TREATMENT_REPORT', options({ expectedVersion: 1, treatmentCycle: 0 }), newer).then(value => ({ value }), error => ({ error }))
    ]);
    const current = await OperationsReport.findById(A.current.id).lean(), stored = await Ticket.findById(ticket._id).lean();
    if (closing.status === 200) {
        assert.equal(replacing.error?.code, 'REPORT_RESOURCE_STATE_CONFLICT'); assert.equal(current.version, 1);
        const event = await History.findOne({ ticketId: ticket._id, eventType: 'TICKET_CLOSED' }).lean();
        assert.equal(event.metadata.treatmentReport.sha256, A.current.sha256); assert.equal(stored.status, 'CLOSED');
    } else {
        assert.equal(closing.status, 409, JSON.stringify(closing.body)); assert(replacing.value); assert.equal(current.version, 2); assert.equal(stored.status, 'OPEN');
        assert.equal(await History.countDocuments({ ticketId: ticket._id, eventType: 'TICKET_CLOSED' }), 0);
    }
});

test('normal unlinked employee inquiry accepts two slots; revoked external binding and disabled intake do not hide authorized internal files', async () => {
    const f = await fixture(), ticket = await manual(f);
    const A = await reports.upload(f.internal, 'inquiry', ticket.id, 'ISSUE_REPORT', options(), html);
    const T = await reports.upload(f.internal, 'inquiry', ticket.id, 'TREATMENT_REPORT', options({ treatmentCycle: 0 }), newer);
    assert.equal(await OperationsReport.countDocuments({ resourceId: 'manual:' + ticket.id }), 2);
    assert.equal(A.current.uploadedBy.source, 'TAMAR');
    await assert.rejects(reports.upload({ kind: 'INTERNAL', actorId: f.users.destinationManager.id }, 'inquiry', ticket.id, 'ISSUE_REPORT', options({ expectedVersion: 1 }), newer), code('OPERATIONS_RESOURCE_NOT_FOUND'));
    ok(await call('/api/itzi/clients/' + f.client.id + '/manual-inquiries/' + ticket.id + '/binding', { token: f.users.super.token, personToken: f.customer, method: 'PUT', body: { expectedVersion: 0, expectedTicketVersion: ticket.version, publicSubject: 'Public test', publicDescription: 'Synthetic public text' } }));
    const binding = await Link.findOne({ ticketId: ticket.id }).lean(), stored = await Ticket.findById(ticket.id).lean();
    ok(await call('/api/itzi/clients/' + f.client.id + '/manual-inquiries/' + ticket.id + '/binding/revoke', { token: f.users.super.token, method: 'POST', body: { expectedVersion: binding.version, expectedTicketVersion: stored.version } }));
    assert.equal((await reports.metadata(f.users.manager.id, 'inquiry', ticket.id)).items.length, 2);
    assert.deepEqual((await reports.source(f.users.manager.id, 'inquiry', ticket.id, T.current.id, 1)).buffer, newer);
    const prior = runtime.services.itziService.config.enabled;
    runtime.services.itziService.config.enabled = false;
    try { assert.equal((await reports.metadata(f.users.manager.id, 'inquiry', ticket.id)).items.length, 2); }
    finally { runtime.services.itziService.config.enabled = prior; }
});

test('fresh permissions guard writes and historical operation retries; version-pinned preview rechecks concurrent replacement', { timeout: 30000 }, async () => {
    const f = await fixture(), pending = await intake(f), input = options(), A = await reports.upload(f.context, 'intake', pending.intakeRequestId, 'ISSUE_REPORT', input, html);
    const original = content.originalReport;
    let entered, release;
    const started = new Promise(resolve => { entered = resolve; }), resume = new Promise(resolve => { release = resolve; });
    content.originalReport = async report => { const bytes = await original(report); entered(); await resume; return bytes; };
    let preview;
    try {
        preview = reports.preview(f.users.manager.id, 'intake', pending.intakeRequestId, A.current.id, 1);
        const failure = assert.rejects(preview, code('REPORT_VERSION_CONFLICT'));
        await started;
        await reports.upload(f.context, 'intake', pending.intakeRequestId, 'ISSUE_REPORT', options({ expectedVersion: 1 }), newer);
        release(); await failure;
    } finally { release?.(); content.originalReport = original; }
    await assert.rejects(access.authenticate(f.credential, 'professional:reports', f.customer), code('ITZI_WINDOWS_REQUIRED'));
    await require('../src/modules/users/models/User.js').updateOne({ _id: f.users.manager.id }, { $set: { isActive: false } });
    await assert.rejects(reports.upload(f.context, 'intake', pending.intakeRequestId, 'ISSUE_REPORT', input, html), code('OPERATIONS_RESOURCE_NOT_FOUND'));
    assert.equal(await OperationsReport.countDocuments({}), 1); assert.equal(await OperationsReportReceipt.countDocuments({}), 2);
});

test('legacy migration dry-run preserves bytes and closure; apply adds version/receipts and upgrades only known index safely', async () => {
    const f = await fixture(), pending = await intake(f), accepted = await approve(f, pending), ticket = await Ticket.findById(accepted.linkedInquiryId).lean();
    ok(await close(f, ticket)); const event = await History.findOne({ ticketId: ticket._id, eventType: 'TICKET_CLOSED' }).lean();
    const management = factory.connectionFor('management').db;
    const raw = management.collection('operationsReports'), receipts = management.collection('operationsReportReceipts');
    assert.equal(await receipts.countDocuments({}), 0, 'Only an empty owned fixture collection may be removed to simulate the previous installation');
    await receipts.drop();
    assert.equal(await management.listCollections({ name: 'operationsReportReceipts' }).hasNext(), false);
    await raw.dropIndex('uniq_operations_external_report');
    await raw.createIndex({ integrationClientId: 1, externalReportId: 1 }, { name: 'uniq_operations_external_report', unique: true, sparse: true });
    const incompatible = await runOperationsMigration({ dryRun: false });
    assert.equal(incompatible.applied, false); assert.equal(incompatible.safeToApply, false);
    assert(incompatible.conflicts.some(row => row.code === 'INDEX_NAME_CONFLICT'));
    assert.equal(await management.listCollections({ name: 'operationsReportReceipts' }).hasNext(), false, 'Failed preflight must not create the missing collection');
    assert.equal((await raw.listIndexes().toArray()).find(index => index.name === 'uniq_operations_external_report').sparse, true);
    await raw.dropIndex('uniq_operations_external_report');
    await raw.createIndex({ integrationClientId: 1, externalReportId: 1 }, { name: 'uniq_operations_external_report', unique: true });
    const compressed = gzipSync(html), original = content.validateReportBody(html, 'text/html');
    const base = { resourceId: 'intake:' + pending.intakeRequestId, systemId: f.system._id, storageEnvironmentId: f.environment._id,
        integrationClientId: new mongoose.Types.ObjectId(f.client.id), source: 'ITZI_OPERATIONS', contentType: 'text/html; charset=utf-8', encoding: 'gzip',
        ...original, storedBytes: compressed.length, content: compressed, uploadedByIdentityKey: 'a'.repeat(64), createdAt: new Date() };
    const legacy = [
        { ...base, _id: new mongoose.Types.ObjectId(), kind: 'ISSUE_REPORT', externalReportId: randomUUID() },
        { ...base, _id: new mongoose.Types.ObjectId(), kind: 'TREATMENT_REPORT', externalReportId: randomUUID(), closureEventId: event._id, closureVersion: event.versionAfter, closureEventAt: event.createdAt }
    ];
    await raw.insertMany(legacy);
    const before = await raw.find({}).sort({ _id: 1 }).toArray();
    const dry = await runOperationsMigration();
    assert.equal(dry.applied, false); assert.equal(dry.safeToApply, true, JSON.stringify(dry.conflicts)); assert.equal(dry.legacyReports.length, 2);
    assert(dry.plan.find(row => row.database === management.databaseName && row.collection === 'operationsReportReceipts').actions.includes('CREATE_COLLECTION'));
    assert.equal(await management.listCollections({ name: 'operationsReportReceipts' }).hasNext(), false, 'Dry-run plans receipt creation without creating it');
    assert.deepEqual(await raw.find({}).sort({ _id: 1 }).toArray(), before); assert.equal(await receipts.countDocuments({}), 0);
    const applied = await runOperationsMigration({ dryRun: false }); assert.equal(applied.applied, true); assert.equal(applied.upgradedReports, 2);
    const receiptCollection = await management.listCollections({ name: 'operationsReportReceipts' }).next();
    assert.deepEqual(receiptCollection.options.validator, require('../src/modules/itzi/operationsReportPolicy.js').receiptValidator);
    assert.equal(receiptCollection.options.validationLevel, 'strict'); assert.equal(receiptCollection.options.validationAction, 'error');
    const receiptIndexes = await receipts.listIndexes().toArray();
    assert(receiptIndexes.some(index => index.unique && JSON.stringify(index.key) === JSON.stringify({ writeActorKey: 1, operationId: 1 })));
    assert(receiptIndexes.some(index => index.unique && JSON.stringify(index.key) === JSON.stringify({ reportId: 1, version: 1 })));
    for (const old of before) {
        const current = await raw.findOne({ _id: old._id });
        for (const [key, value] of Object.entries(old)) assert.deepEqual(current[key], value, key);
        assert.equal(current.version, 1);
        const receipt = await receipts.findOne({ reportId: old._id }); assert.equal(receipt.sha256, old.sha256); assert.equal(receipt.version, 1); assert.equal(receipt.content, undefined);
    }
    assert.equal((await raw.listIndexes().toArray()).find(i => i.name === 'uniq_operations_external_report').partialFilterExpression.externalReportId.$type, 'string');
    const migratedReports = await raw.find({}).sort({ _id: 1 }).toArray(), migratedReceipts = await receipts.find({}).sort({ _id: 1 }).toArray();
    assert.equal((await runOperationsMigration({ dryRun: false })).upgradedReports, 0);
    assert.deepEqual(await raw.find({}).sort({ _id: 1 }).toArray(), migratedReports);
    assert.deepEqual(await receipts.find({}).sort({ _id: 1 }).toArray(), migratedReceipts);
    const legacyTreatment = legacy[1];
    // A current internal actor cannot replay a historical external actor's receipt.
    await assert.rejects(reports.upload(f.context, 'inquiry', id(ticket), 'TREATMENT_REPORT', options({ externalReportId: legacyTreatment.externalReportId, treatmentCycle: 0 }), html), code('REPORT_RESOURCE_STATE_CONFLICT'));
    assert.deepEqual(await raw.find({}).sort({ _id: 1 }).toArray(), migratedReports);
    assert.deepEqual(await receipts.find({}).sort({ _id: 1 }).toArray(), migratedReceipts);
    const closed = await Ticket.findById(ticket._id).lean(); ok(await reopen(f, closed));
    const metadata = await reports.metadata(f.users.manager.id, 'inquiry', id(ticket));
    const replacement = await reports.upload(f.context, 'inquiry', id(ticket), 'TREATMENT_REPORT', options({ expectedVersion: 1, treatmentCycle: metadata.currentCycle }), newer);
    assert.equal(replacement.current.id, id(legacyTreatment));
    assert.equal((await reports.metadata(f.users.manager.id, 'inquiry', id(ticket))).replacedClosures[0].eventId, id(event));
    assert.equal(await raw.countDocuments({}), 2); assert.equal(await receipts.countDocuments({}), 3);
});

