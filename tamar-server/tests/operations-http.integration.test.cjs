'use strict';
const assert = require('node:assert/strict');
const { before, after, beforeEach, test } = require('./helpers/activeItziContract.cjs').forFile(__filename);
const { randomUUID, createHash } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const db = require('./helpers/testDatabase.js');
const api = require('../../e2e/itzi/windows-fixture.cjs');
const { id } = api;
const Ticket = require('../src/modules/tickets/models/Ticket.js');
const { OperationsReport } = require('../src/modules/itzi/OperationsReport.js');
const factory = require('../src/infrastructure/database/modelFactory.js');
const { runOperationsMigration } = require('../src/modules/itzi/operationsMigration.js');
let runtime;
const evidence = [];
const transcript = [];
const ok = (r, status = 200) => { assert.equal(r.status, status, JSON.stringify(r.body)); return r.data ?? r.body; };
const call = async (url, args = {}) => {
    const response = await api.request(runtime, url, args);
    const allowedHeaders = /^(content-type|x-itzi-report-id|x-itzi-report-version|x-itzi-treatment-cycle|if-match)$/i;
    const headers = Object.fromEntries(Object.entries({
        ...(args.body !== undefined || args.rawBody !== undefined ? { 'Content-Type': 'application/json' } : {}),
        ...args.headers
    }).filter(([name]) => allowedHeaders.test(name)));
    const secrets = [args.token, args.credential, args.personToken].filter(value => typeof value === 'string' && value.length);
    const redact = value => {
        if (typeof value === 'string') {
            for (const secret of secrets) value = value.split(secret).join('[REDACTED]');
            return value.replace(/\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b/g, '[REDACTED JWT]');
        }
        if (Array.isArray(value)) return value.map(redact);
        if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, item]) =>
            [key, /authorization|token|credential|password|secret/i.test(key) ? '[REDACTED]' : redact(item)]));
        return value;
    };
    transcript.push(redact({ method: args.method || 'GET', path: url, headers,
        ...(args.rawBody !== undefined ? { rawHtml: Buffer.isBuffer(args.rawBody) ? args.rawBody.toString('utf8') : args.rawBody } : {}),
        ...(args.body !== undefined ? { body: args.body } : {}), status: response.status, response: response.body }));
    return response;
};
before(async () => { await db.connectTestDatabase(); runtime = await api.application(); });
beforeEach(db.clearTestCollections);
after(async () => {
    await runtime?.services.itziOperations.activity.stop();
    runtime?.services.itziOperations.realtimePublisher.stop();
    if (runtime?.server?.listening) await new Promise(resolve => runtime.server.close(resolve));
    if (process.env.TAMAR_ITZI_TEST_OUTPUT) fs.writeFileSync(path.join(process.env.TAMAR_ITZI_TEST_OUTPUT, 'operations-http-evidence.json'), JSON.stringify(evidence, null, 2));
    if (process.env.TAMAR_ITZI_TEST_OUTPUT) fs.writeFileSync(path.join(process.env.TAMAR_ITZI_TEST_OUTPUT, 'operations-http-transcript.json'), JSON.stringify({
        baseUrl: runtime?.baseUrl, node: process.version,
        scope: 'Requests sent through this suite call helper; fixture setup and direct fixture helpers are not included.',
        redaction: 'Authentication headers are excluded; sensitive keys, request credentials and JWT strings are redacted.',
        requests: transcript
    }, null, 2));
    await db.dropAndDisconnectTestDatabase();
});
async function fixture() {
    const f = await api.createFixture(runtime);
    f.client = ok(await call(`/api/itzi/clients/${f.client.id}/scopes`, { token: f.users.super.token, method: 'PUT', body: {
        expectedVersion: f.client.version, scopes: [...f.client.scopes, 'inquiries:self:close', 'professional:activity', 'professional:reports', 'intake:reports'] } })).client;
    ok(await api.configure(runtime, f));
    f.customer = await api.person('customer-' + f.sequence);
    f.professional = await api.person('professional-' + f.sequence, { extraClaims: { scope: 'itzi:professional', name: 'טכנאי סינתטי', itzi_environment_ids: f.graphs.map(g => id(g.environment)) } });
    f.receipt = ok(await api.ingest(runtime, f, api.body(f)), 201);
    f.external = `/api/integrations/itzi/v2/professional/intake-requests/${f.receipt.intakeRequestId}`;
    f.internal = `/api/itzi/operations/intake/${f.receipt.intakeRequestId}`;
    f.auth = { credential: f.credential, personToken: f.professional };
    f.local = { token: f.users.manager.token };
    return f;
}
test('real HTTP presence, raw HTML upload, safe preview and approval preserve one origin and requester privacy', async () => {
    const f = await fixture(), sessionId = randomUUID();
    const before = ok(await call(f.internal + '/activity', f.local));
    assert.equal(before.available, false); assert.equal(before.activeCount, null);
    const opened = ok(await call(f.external + '/presence/sessions', { ...f.auth, method: 'POST', body: { sessionId, sequence: 1 } }), 201);
    assert.equal(opened.state, 'VIEWING');
    ok(await call(f.external + `/presence/sessions/${sessionId}/state`, { ...f.auth, method: 'POST', body: { sequence: 2, state: 'WORKING', workingReason: 'EXPLICIT_TREATMENT_MODE' } }));
    const details = ok(await call(f.internal + '/activity', f.local));
    assert.equal(details.totalUniqueProfessionals, 1); assert.equal(details.activeCount, 1); assert.equal(details.professionals[0].state, 'WORKING');
    const summaries = ok(await call('/api/itzi/operations/activity/summaries', { ...f.local, method: 'POST', body: { targets: [{ type: 'intake', id: f.receipt.intakeRequestId }] } }));
    assert.equal(summaries.items[0].activeCount, 1); assert(!JSON.stringify(summaries).includes('טכנאי'));
    const html = '<h1>דו״ח בדיקה</h1><script>window.PWNED=1</script><img src="https://invalid.test/leak"><form action="https://invalid.test"><input></form>' + '<p>שורה סינתטית</p>'.repeat(500);
    const externalReportId = randomUUID();
    const upload = { ...f.auth, method: 'POST', rawBody: html, headers: { 'Content-Type': 'text/html; charset=utf-8', 'X-ITZI-Report-Id': externalReportId, 'X-ITZI-Report-Version': '0' } };
    const report = ok(await call(f.external + '/reports/ISSUE_REPORT', upload), 201).current;
    assert.equal(report.sha256, createHash('sha256').update(html).digest('hex'));
    assert(report.storedBytes < report.originalBytes);
    assert.equal(ok(await call(f.external + '/reports/ISSUE_REPORT', upload)).current.id, report.id);
    const preview = await call(`${f.internal}/reports/${report.id}/view?version=${report.version}`, f.local);
    assert.equal(preview.status, 200); assert.match(preview.headers.get('content-security-policy'), /sandbox/);
    assert(!/<script|<img|<form|PWNED|invalid\.test/.test(preview.body));
    const source = await call(`${f.internal}/reports/${report.id}/source?version=${report.version}`, f.local);
    assert.match(source.headers.get('content-disposition'), /^attachment/); assert.equal(source.body, html);
    assert.equal(ok(await call(f.internal + '/activity', f.local)).totalUniqueProfessionals, 1);
    const review = ok(await api.detail(runtime, f, f.receipt));
    const approved = ok(await api.approval(runtime, f, review));
    const inquiryId = approved.linkedInquiryId, target = `/api/itzi/operations/inquiry/${inquiryId}`;
    assert.equal(ok(await call(target + '/reports', f.local)).items[0].id, report.id);
    assert.equal(await OperationsReport.countDocuments({}), 1);
    const ticketBefore = await Ticket.findById(inquiryId).lean();
    ok(await call(f.external + `/presence/sessions/${sessionId}/leave`, { ...f.auth, method: 'POST', body: { sequence: 3 } }));
    assert.equal((await call(f.external + `/presence/sessions/${sessionId}/heartbeat`, { ...f.auth, method: 'POST', body: { sequence: 4 } })).status, 409);
    assert.equal(ok(await call(target + '/activity', f.local)).activeCount, 0);
    assert.deepEqual(await Ticket.findById(inquiryId).lean(), ticketBefore);
    const self = ok(await call(`/api/integrations/itzi/v2/me/inquiries/${inquiryId}`, { credential: f.credential, personToken: f.customer }));
    assert(!/professional|rawPayload|report|identityKey|טכנאי/.test(JSON.stringify(self)));
    evidence.push({ scenario: 'HTTP presence/report/approval/private DTO', status: 'PASS', intakeId: f.receipt.intakeRequestId, inquiryId, reportId: report.id,
        originalBytes: report.originalBytes, gzipBytes: report.storedBytes, sha256: report.sha256, sourceRoundTrip: true });
});
test('HTTP gates, invalid uploads and cross-target access do not write', async () => {
    const f = await fixture();
    const body = { sessionId: randomUUID(), sequence: 1 };
    assert.equal((await call(f.external + '/presence/sessions', { method: 'POST', body })).status, 401);
    const requesterToken = await call(f.external + '/presence/sessions', { ...f.auth, personToken: f.customer, method: 'POST', body });
    assert.equal(requesterToken.status, 401); assert.match(JSON.stringify(requesterToken.body), /INVALID_ITZI_USER_TOKEN/);
    assert.equal((await call(f.external + '/presence/sessions', { ...f.auth, method: 'POST', body: { ...body, displayName: 'spoof' } })).status, 400);
    const bad = await call(f.external + '/reports/ISSUE_REPORT', { ...f.auth, method: 'POST', body: { html: '<p>base64 forbidden</p>' }, headers: { 'X-ITZI-Report-Id': randomUUID(), 'X-ITZI-Report-Version': '0' } });
    assert.equal(bad.status, 415);
    const large = await call(f.external + '/reports/ISSUE_REPORT', { ...f.auth, method: 'POST', rawBody: 'x'.repeat(5 * 1024 * 1024 + 1), headers: { 'Content-Type': 'text/html', 'X-ITZI-Report-Id': randomUUID() } });
    assert.equal(large.status, 413); assert.equal(await OperationsReport.countDocuments({}), 0);
    const none = await call(f.internal + '/reports/' + 'f'.repeat(24) + '/view?version=1', f.local); assert.equal(none.status, 404);
    runtime.config.itzi.enabled = false;
    try { assert.equal((await call(f.external + '/presence/sessions', { ...f.auth, method: 'POST', body })).status, 503); }
    finally { runtime.config.itzi.enabled = true; }
    evidence.push({ scenario: 'HTTP identity/content/size/not-found/disabled', status: 'PASS', statuses: [401, 401, 400, 415, 413, 404, 503] });
});

const htmlUpload = (auth, html, expectedVersion, { operationId = randomUUID(), treatmentCycle } = {}) => ({
    ...auth, method: 'POST', rawBody: html, headers: { 'Content-Type': 'text/html; charset=utf-8',
        'X-ITZI-Report-Id': operationId, 'X-ITZI-Report-Version': String(expectedVersion),
        ...(treatmentCycle === undefined ? {} : { 'X-ITZI-Treatment-Cycle': String(treatmentCycle) }) }
});
test('Support narrow credential uploads only its own issue report, CAS replacement and superseded retry preserve current bytes through approval', async () => {
    const f = await fixture();
    const support = ok(await call('/api/itzi/clients', { token: f.users.super.token, method: 'POST', body: { name: 'Synthetic narrow Support report client', environmentIds: [id(f.environment)], scopes: ['intake:write', 'intake:reports'] } }), 201);
    const receipt = ok(await api.ingest(runtime, { ...f, credential: support.credential }, api.body(f)), 201);
    const endpoint = `/api/integrations/itzi/v2/intake-requests/${receipt.intakeRequestId}/reports`, auth = { credential: support.credential };
    const empty = ok(await call(endpoint, auth)); assert.deepEqual(empty.items, []); assert.equal(empty.canWrite.ISSUE_REPORT, true); assert.equal(empty.canWrite.TREATMENT_REPORT, false);
    assert.equal((await call(endpoint, { credential: f.credential, personToken: f.professional })).status, 404, 'same environment or signed person does not confer another client ownership');
    assert.equal((await call(f.external + '/reports/ISSUE_REPORT', htmlUpload({ ...auth, personToken: f.professional }, '<p>No professional grant</p>', 0))).status, 403);
    assert.equal((await call(endpoint + '/TREATMENT_REPORT', htmlUpload(auth, '<p>Forbidden treatment</p>', 0, { treatmentCycle: 0 }))).status, 403);
    assert.equal((await call(f.internal + '/reports/ISSUE_REPORT', htmlUpload({ token: f.users.ordinary.token }, '<p>Reviewer role required</p>', 0))).status, 404);
    ok(await call(f.internal + '/reports/ISSUE_REPORT', htmlUpload(f.local, '<p>Authorized internal intake reviewer</p>', 0)), 201);
    const firstInput = htmlUpload(auth, '<h1>Support A original</h1>', 0), first = ok(await call(endpoint + '/ISSUE_REPORT', firstInput), 201);
    const second = ok(await call(endpoint + '/ISSUE_REPORT', htmlUpload(auth, '<h1>Support B replacement</h1>', 1)), 201);
    assert.equal(first.current.id, second.current.id); assert.equal(second.current.version, 2);
    const replay = ok(await call(endpoint + '/ISSUE_REPORT', firstInput));
    assert.equal(replay.replayed, true); assert.equal(replay.superseded, true); assert.equal(replay.operation.sha256, first.operation.sha256); assert.equal(replay.current.sha256, second.current.sha256);
    assert.equal((await call(endpoint + '/ISSUE_REPORT', { ...firstInput, rawBody: '<p>Changed same operation</p>' })).status, 409);
    const internal = `/api/itzi/operations/intake/${receipt.intakeRequestId}/reports/${first.current.id}`;
    assert.equal((await call(internal + '/source?version=1', f.local)).status, 409);
    assert.equal((await call(internal + '/source?version=2', f.local)).body, '<h1>Support B replacement</h1>');
    const review = ok(await api.detail(runtime, f, receipt));
    const [replacement, approval] = await Promise.all([
        call(endpoint + '/ISSUE_REPORT', htmlUpload(auth, '<h1>Support C during approval</h1>', 2)), api.approval(runtime, f, review)
    ]);
    ok(replacement, 201); const accepted = ok(approval);
    const after = ok(await call(`/api/itzi/operations/inquiry/${accepted.linkedInquiryId}/reports`, f.local));
    assert.equal(after.items[0].id, first.current.id); assert.equal(after.items[0].version, 3);
    assert.equal(await OperationsReport.countDocuments({ resourceId: `intake:${receipt.intakeRequestId}` }), 1);
    ok(await call(endpoint + '/ISSUE_REPORT', htmlUpload(auth, '<h1>Support D after approval</h1>', 3)), 201);
    const concurrent = await Promise.all(['E', 'F'].map(label => call(endpoint + '/ISSUE_REPORT', htmlUpload(auth, `<h1>Concurrent ${label}</h1>`, 4))));
    assert.deepEqual(concurrent.map(row => row.status).sort(), [201, 409]);
    assert.equal(ok(await call(endpoint, auth)).items[0].version, 5);
    const beforeTransfer = await Ticket.findById(accepted.linkedInquiryId).lean();
    ok(await call(`/api/tickets/${accepted.linkedInquiryId}/transfers`, { token: f.users.super.token, method: 'POST', headers: { 'If-Match': String(beforeTransfer.version) }, body: { destinationRoomId: id(f.graphs[1].rooms[0]), reason: 'Synthetic Support environment authorization boundary' } }), 201);
    assert.equal((await call(endpoint, auth)).status, 404);
    assert.equal((await call(endpoint + '/ISSUE_REPORT', firstInput)).status, 404, 'ownership does not bypass current environment authority');
    ok(await call(`/api/itzi/clients/${support.client.id}/scopes`, { token: f.users.super.token, method: 'PUT', body: { expectedVersion: support.client.version, scopes: ['intake:write'] } }));
    assert.equal((await call(endpoint + '/ISSUE_REPORT', firstInput)).status, 403, 'old receipt does not bypass revoked scope');
    evidence.push({ scenario: 'Support own-intake narrow scope, CAS, superseded receipt, approval race, scope revocation', status: 'PASS', intakeId: receipt.intakeRequestId, inquiryId: accepted.linkedInquiryId, reportId: first.current.id });
});

test('internal reports on ordinary unlinked inquiry work with ITZI disabled, require editing authority and prepare optional treatment before explicit closure', async () => {
    const f = await fixture();
    const ticket = ok(await call('/api/tickets', { token: f.users.manager.token, method: 'POST', body: { roomId: id(f.rooms[0]), subject: 'Synthetic ordinary report inquiry', description: 'A normal unlinked inquiry', priority: 'LOW', fieldValues: { customerId: '0000123', customerName: 'Synthetic test', phone: '0501234567' } } }), 201);
    const endpoint = `/api/itzi/operations/inquiry/${ticket.id}/reports`;
    runtime.config.itzi.enabled = false;
    try {
        const initial = ok(await call(endpoint, f.local)); assert.deepEqual(initial.items, []); assert.equal(initial.currentCycle, 0); assert.equal(initial.canWrite.TREATMENT_REPORT, true);
        assert.equal(ok(await call(`/api/itzi/operations/inquiry/${ticket.id}/activity`, f.local)).linked, false, 'reports do not invent an Operations presence binding');
        const sourceBefore = await Ticket.findById(ticket.id).lean();
        const issue = ok(await call(endpoint + '/ISSUE_REPORT', htmlUpload(f.local, '<h1>Ordinary issue</h1>', 0)), 201);
        const treatmentInput = htmlUpload(f.local, '<h1>Prepared treatment</h1>', 0, { treatmentCycle: initial.currentCycle });
        const treatment = ok(await call(endpoint + '/TREATMENT_REPORT', treatmentInput), 201);
        assert.deepEqual(await Ticket.findById(ticket.id).lean(), sourceBefore, 'report preparation alone does not close or mutate the ticket');
        assert.equal((await call(`/api/tickets/${ticket.id}/close`, { ...f.local, method: 'POST', headers: { 'If-Match': String(ticket.version) }, body: { treatmentReport: { id: treatment.current.id, version: 1 } } })).status, 400, 'file is never a substitute for required summary');
        const closed = ok(await call(`/api/tickets/${ticket.id}/close`, { ...f.local, method: 'POST', headers: { 'If-Match': String(ticket.version) }, body: { closureSummary: 'Synthetic explicit summary', treatmentReport: { id: treatment.current.id, version: 1 } } }));
        assert.equal(closed.status, 'CLOSED');
        assert.equal((await call(endpoint + '/TREATMENT_REPORT', htmlUpload(f.local, '<p>Too late new write</p>', 1, { treatmentCycle: 0 }))).status, 409);
        const replay = ok(await call(endpoint + '/TREATMENT_REPORT', treatmentInput)); assert.equal(replay.replayed, true);
        assert.equal((await call(endpoint + '/ISSUE_REPORT', htmlUpload({ token: f.users.destinationManager.token }, '<p>Not authorized</p>', issue.current.version))).status, 404);
        ok(await call(`/api/tickets/${ticket.id}/reopen`, { ...f.local, method: 'POST', headers: { 'If-Match': String(closed.version) }, body: {} }));
        const reopened = ok(await call(endpoint, f.local)); assert(reopened.currentCycle > 0);
        assert.equal(reopened.items.find(row => row.kind === 'TREATMENT_REPORT').isCurrentTreatmentCycle, false);
        const replacement = ok(await call(endpoint + '/TREATMENT_REPORT', htmlUpload(f.local, '<h1>New cycle treatment</h1>', 1, { treatmentCycle: reopened.currentCycle })), 201);
        assert.equal(replacement.current.id, treatment.current.id); assert.equal(replacement.current.version, 2);
        assert.equal((await call(endpoint + `/${treatment.current.id}/view?version=1`, f.local)).status, 409);
        assert.equal(await OperationsReport.countDocuments({ resourceId: `manual:${ticket.id}` }), 2);
        const beforeTransfer = await Ticket.findById(ticket.id).lean();
        ok(await call(`/api/tickets/${ticket.id}/transfers`, { ...f.local, method: 'POST', headers: { 'If-Match': String(beforeTransfer.version) }, body: { destinationRoomId: id(f.rooms[1]), reason: 'Synthetic report write-authority boundary' } }), 201);
        const historical = ok(await call(endpoint, f.local)); assert.equal(historical.items.length, 2); assert.equal(historical.canWrite.ISSUE_REPORT, false);
        assert.equal((await call(endpoint + '/ISSUE_REPORT', htmlUpload(f.local, '<p>Historical reader may not edit</p>', issue.current.version))).status, 403);
        evidence.push({ scenario: 'internal ordinary reports with ITZI disabled, required summary, explicit closure, closed retry, reopen cycle', status: 'PASS', inquiryId: ticket.id, issueId: issue.current.id, treatmentId: treatment.current.id });
    } finally { runtime.config.itzi.enabled = true; }
});

test('optional reports never block intake, approval or summary-only close; obsolete and missing headers fail without writes', async () => {
    const f = await fixture(), review = ok(await api.detail(runtime, f, f.receipt)), accepted = ok(await api.approval(runtime, f, review));
    const ticket = await Ticket.findById(accepted.linkedInquiryId).lean();
    assert.equal(await OperationsReport.countDocuments({}), 0);
    const closed = ok(await call(`/api/integrations/itzi/v2/me/inquiries/${ticket._id}/close`, { credential: f.credential, personToken: f.customer, method: 'POST', body: { expectedVersion: ticket.version, closureSummary: 'No report is required' } }));
    assert.equal(closed.status, 'CLOSED'); assert.equal(await OperationsReport.countDocuments({}), 0);
    const missing = htmlUpload(f.auth, '<p>Missing version</p>', 0); delete missing.headers['X-ITZI-Report-Version'];
    assert.equal((await call(f.external + '/reports/ISSUE_REPORT', missing)).status, 400);
    const obsolete = htmlUpload(f.auth, '<p>Obsolete closure input</p>', 0); obsolete.headers['X-ITZI-Closure-Version'] = '2';
    assert.equal((await call(f.external + '/reports/ISSUE_REPORT', obsolete)).status, 400);
    evidence.push({ scenario: 'optional no-file intake approval and self-close; rejected obsolete/missing metadata', status: 'PASS', inquiryId: String(ticket._id) });
});
test('additive Operations migration dry-run/apply/repeat installs strict validators and TTL without changing existing data', async () => {
    db.assertTestIsolation();
    const f = await fixture();
    const management = factory.connectionFor('management').db;
    const env = (await factory.modelForEnvironment('OperationsActivityState', id(f.environment))).db.db;
    for (const [database, names] of [[management, ['operationsReports']], [env, ['operationsViews', 'operationsSessions', 'operationsActivity']]]) {
        for (const name of names) { assert.equal(await database.collection(name).countDocuments(), 0); await database.collection(name).drop(); }
    }
    const oldIntake = await env.collection('intakeRequests').findOne({});
    const plan = await runOperationsMigration();
    assert.equal(plan.safeToApply, true); assert.equal(plan.applied, false);
    assert.equal(plan.plan.filter(row => row.actions.includes('CREATE_COLLECTION')).length, 4);
    assert.equal(await management.listCollections({ name: 'operationsReports' }).hasNext(), false);
    assert.equal((await runOperationsMigration({ dryRun: false })).applied, true);
    assert((await runOperationsMigration()).plan.every(row => row.actions.length === 0));
    const indexes = await env.collection('operationsSessions').indexes();
    assert.equal(indexes.find(row => row.name === 'operations_presence_cleanup').expireAfterSeconds, 0);
    await assert.rejects(env.collection('operationsViews').insertOne({ resourceId: 'bad' }), error => error.code === 121);
    assert.deepEqual(await env.collection('intakeRequests').findOne({ _id: oldIntake._id }), oldIntake);
    evidence.push({ scenario: 'additive migration/dryrun/repeat/TTL/source preservation', status: 'PASS', newCollections: 4 });
});

test('background lease expiry emits authorized socket invalidation without any client polling or new HTTP request', async () => {
    const f = await fixture();
    const { initializeSocket, closeSocket } = require('../src/infrastructure/socket/initializeSocket.js');
    const { io: connect } = require('socket.io-client');
    const io = initializeSocket({ httpServer: runtime.server, config: runtime.config, logger: runtime.logger, services: runtime.services });
    const operations = runtime.services.itziOperations;
    operations.realtimePublisher.setIo(io);
    const socket = connect(runtime.baseUrl, { transports: ['websocket'], auth: { accessToken: f.users.manager.token }, reconnection: false });
    const previousActivity = runtime.config.itzi.activity;
    try {
        await new Promise((resolve, reject) => {
            const timer = setTimeout(() => reject(new Error('Socket connection timeout')), 5000);
            socket.once('connect', () => { clearTimeout(timer); resolve(); });
            socket.once('connect_error', error => { clearTimeout(timer); reject(error); });
        });
        ok(await call(f.external + '/presence/sessions', { ...f.auth, method: 'POST', body: { sessionId: randomUUID(), sequence: 1 } }), 201);
        await new Promise(resolve => setTimeout(resolve, 600));
        const event = new Promise((resolve, reject) => {
            const timer = setTimeout(() => reject(new Error('Background expiry did not publish')), 5000);
            socket.once('itzi:activity-changed', payload => { clearTimeout(timer); resolve(payload); });
        });
        // Advance only the injected server lease clock. No UI/API polling is
        // used to discover expiry, and the signed identity remains valid.
        operations.activity.clock = () => new Date(Date.now() + 61000);
        runtime.config.itzi.activity = { heartbeatSeconds: 15, ttlSeconds: 60, sweepSeconds: 1 };
        operations.activity.start();
        const payload = await event;
        assert.deepEqual(payload, { resourceId: `intake:${f.receipt.intakeRequestId}`, type: 'intake', id: f.receipt.intakeRequestId });
        const Model = await factory.modelForEnvironment('OperationsActivityState', id(f.environment));
        const stored = await Model.findOne({ resourceId: payload.resourceId }).lean();
        assert.equal(stored.activeCount, 0); assert.equal(stored.totalUniqueProfessionals, 1);
        evidence.push({ scenario: 'background expiry real socket without polling', status: 'PASS', payload, storedActive: stored.activeCount });
    } finally {
        await operations.activity.stop(); operations.activity.clock = () => new Date();
        runtime.config.itzi.activity = previousActivity;
        socket.disconnect(); operations.realtimePublisher.stop(); await closeSocket(io);
    }
});
