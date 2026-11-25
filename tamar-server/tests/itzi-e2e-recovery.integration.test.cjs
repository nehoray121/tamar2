'use strict';
const assert = require('node:assert/strict');
const { before, beforeEach, after, test } = require('./helpers/activeItziContract.cjs').forFile(__filename);
const fs = require('node:fs'), path = require('node:path');
const { connectTestDatabase, clearTestCollections, dropAndDisconnectTestDatabase } = require('./helpers/testDatabase.js');
const fixtureApi = require('../../e2e/itzi/fixture.cjs');
const { application, createFixture, person, body, id } = fixtureApi;
const factory = require('../src/infrastructure/database/modelFactory.js');
const Ticket = require('../src/modules/tickets/models/Ticket.js');
const History = require('../src/modules/tickets/models/TicketHistory.js');
const Room = require('../src/modules/organization/models/Room.js');
const SubEnvironment = require('../src/modules/organization/models/SubEnvironment.js');
const { SlaEvent } = require('../src/modules/sla/slaSchemas.js');
const { Intake, Link } = require('../src/modules/itzi/models.js');
const prefix = '/api/integrations/itzi/v2', CLOSE_SCOPE = 'inquiries:self:close';
const PUBLIC_KEYS = ['id', 'ticketNumber', 'subject', 'description', 'status', 'priority', 'createdAt', 'updatedAt', 'source', 'version', 'closedAt', 'canClose'].sort();
const report = { kind: 'real postcommit HTTP response loss and requester TOCTOU + owned Mongo', tests: [], requests: [], evidence: {}, smtpDeliveryExecuted: false };
let runtime, activeCase = '';
const save = () => { if (process.env.TAMAR_ITZI_TEST_OUTPUT) fs.writeFileSync(path.join(process.env.TAMAR_ITZI_TEST_OUTPUT, 'recovery-report.json'), JSON.stringify(report, null, 2)); };
const record = (name, value) => { report.evidence[name] = value; save(); };
const ok = (response, status = 200) => { assert.equal(response.status, status, JSON.stringify(response.body)); return response.data || response.body; };
const denied = (response, status, code) => { assert.equal(response.status, status, JSON.stringify(response.body)); if (code) assert.equal(response.body.error.code, code); };
async function call(url, options = {}) {
  const response = await fixtureApi.request(runtime, url, options);
  // Request authorization and person-token headers are deliberately never saved.
  const responseBody = structuredClone(response.body);
  if (responseBody?.data?.credential) responseBody.data.credential = '[one-time credential redacted]';
  report.requests.push({ test: activeCase, path: url, method: options.method || 'GET', headers: options.headers || {}, requestBody: options.body, status: response.status, responseBody }); save();
  return response;
}
async function fixture({ grant = true, sla = true, oneEnvironment = false } = {}) {
  const f = await createFixture(runtime);
  if (oneEnvironment) {
    const created = ok(await call('/api/itzi/clients', { token: f.users.super.token, method: 'POST', body: { name: 'Requester close origin-only synthetic client', environmentIds: [id(f.environment)], scopes: ['intake:read', 'intake:write', 'inquiries:self'] } }), 201);
    f.client = created.client; f.credential = created.credential;
  }
  f.personA = await person('close-a-' + f.sequence, { personalNumber: '0000123' });
  f.personB = await person('close-b-' + f.sequence, { personalNumber: '0000123' });
  if (grant) ok(await setScopes(f, [...f.client.scopes, CLOSE_SCOPE]));
  ok(await call(fixtureApi.configPath(f), { token: f.users.super.token, method: 'PUT', body: fixtureApi.configInput(f) }));
  if (sla) {
    const policy = { mode: 'select', fieldId: 'priority', options: ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'].map(value => ({ value, duration: { value: 2, unit: 'days' } })) };
    const preview = ok(await call(`/api/sla/rooms/${id(f.rooms[0])}/preview`, { token: f.users.super.token, method: 'POST', body: { policy } }));
    ok(await call(`/api/sla/rooms/${id(f.rooms[0])}`, { token: f.users.super.token, method: 'PUT', body: { policy, expectedVersion: preview.expectedVersion, settingsVersion: preview.settingsVersion, previewToken: preview.previewToken } }));
  }
  return f;
}
async function setScopes(f, scopes, options = {}) {
  const response = await call(`/api/itzi/clients/${f.client.id}/scopes`, { token: options.token || f.users.super.token, method: 'PUT', body: { expectedVersion: options.expectedVersion ?? f.client.version, scopes } });
  if (response.status === 200) f.client = response.data.client || response.data;
  return response;
}
async function approved(f, personToken = f.personA) {
  const payload = body(f, { subject: 'Public synthetic requester title', description: 'Public synthetic source description', requester: { claimedPersonalNumber: '0000123', displayName: 'Same customer text for both people', phone: '0501234567' } });
  const receipt = ok(await call(prefix + '/intake-requests', { credential: f.credential, personToken, method: 'POST', body: payload, headers: { 'Idempotency-Key': payload.externalRequestId } }), 201);
  const review = ok(await call(`/api/itzi/intake-requests/${receipt.intakeRequestId}`, { token: f.users.manager.token }));
  const accepted = ok(await call(`/api/itzi/intake-requests/${review.id}/approve`, { token: f.users.manager.token, method: 'POST', body: { expectedVersion: review.version, routingVersion: review.routingVersion } }));
  return { ticket: await Ticket.findById(accepted.linkedInquiryId).lean(), intake: await Intake.findById(review.id).lean(), payload, receipt };
}
async function manual(f, { bound = true, personToken = f.personA } = {}) {
  const ticket = ok(await call('/api/tickets', { token: f.users.manager.token, method: 'POST', body: { roomId: id(f.rooms[0]), subject: 'PRIVATE_TECHNICIAN_SUBJECT', description: 'PRIVATE_TECHNICIAN_DESCRIPTION', priority: 'MEDIUM',
    fieldValues: { customerId: '0000123', customerName: 'Same customer text for both people', phone: '0501234567' } } }), 201);
  if (bound) ok(await call(`/api/itzi/clients/${f.client.id}/manual-inquiries/${ticket.id}/binding`, { token: f.users.super.token, personToken, method: 'PUT', body: { expectedVersion: 0, expectedTicketVersion: ticket.version, publicSubject: 'Reviewed public manual title', publicDescription: 'Reviewed public manual description' } }));
  return await Ticket.findById(ticket.id).lean();
}
const view = (f, ticketId, token = f.personA) => call(prefix + '/me/inquiries/' + id(ticketId), { credential: f.credential, personToken: token });
const close = (f, ticketId, input, options = {}) => call(prefix + '/me/inquiries/' + id(ticketId) + '/close', { credential: f.credential, personToken: f.personA, method: 'POST', body: input, ...options });
const command = (ticket, closureSummary = 'Resolved by verified requester') => ({ expectedVersion: ticket.version, closureSummary });
async function snapshot(ticketId) {
  const ticket = await Ticket.findById(id(ticketId)).lean();
  const model = await factory.modelForEnvironment('CustomerNotification', ticket.storageEnvironmentId);
  return { ticket, history: await History.find({ ticketId: ticket._id }).sort({ _id: 1 }).lean(), slaEvents: await SlaEvent.find({ ticketId: ticket._id }).sort({ _id: 1 }).lean(),
    outbox: await model.find({ ticketId: ticket._id, recordKind: 'CUSTOMER_EMAIL' }).sort({ _id: 1 }).lean(), link: await Link.findOne({ ticketId: ticket._id }).lean() };
}
function assertPublic(dto, expected = {}) {
  assert.deepEqual(Object.keys(dto).sort(), PUBLIC_KEYS); assert.equal(Number.isSafeInteger(dto.version), true); assert.equal(typeof dto.canClose, 'boolean');
  for (const [key, value] of Object.entries(expected)) assert.deepEqual(dto[key], value);
  for (const secret of ['PRIVATE_TECHNICIAN', 'identityKey', 'closedByExternal', 'rawPayload', 'reviewDraft', 'customerId', 'closureSummary']) assert.equal(JSON.stringify(dto).includes(secret), false, secret);
}
function assertOneClosure(before, after) {
  const history = after.history.filter(row => row.eventType === 'TICKET_CLOSED');
  const sla = after.slaEvents.filter(row => row.kind === 'CLOSED');
  const outbox = after.outbox.filter(row => row.eventType === 'CLOSED');
  assert.equal(history.length, before.history.filter(row => row.eventType === 'TICKET_CLOSED').length + 1);
  assert.equal(sla.length, before.slaEvents.filter(row => row.kind === 'CLOSED').length + 1);
  assert.equal(outbox.length, before.outbox.filter(row => row.eventType === 'CLOSED').length + 1);
  assert.equal(after.ticket.status, 'CLOSED'); assert.equal(after.ticket.version, before.ticket.version + 1); assert.equal(after.ticket.closedBy, null);
  const actor = { source: 'ITZI', integrationClientId: after.link.integrationClientId, identityKey: after.link.identityBinding.key, linkId: after.link._id };
  assert.deepEqual(after.ticket.closedByExternal, actor);
  const event = history.find(row => row.versionAfter === after.ticket.version), slaEvent = sla.find(row => row.details?.externalActor?.linkId && String(row.details.externalActor.linkId) === String(after.link._id));
  assert.ok(event); assert.equal(event.actorUserId, null); assert.equal(event.actorRoleContext, 'EXTERNAL_REQUESTER'); assert.deepEqual(event.externalActor, actor); assert.equal(event.metadata.source, 'ITZI_SELF_CLOSE');
  assert.ok(slaEvent); assert.equal(slaEvent.actorId, null); assert.equal(slaEvent.details.source, 'ITZI_SELF_CLOSE');
  assert.deepEqual(slaEvent.details.externalActor, { ...actor, integrationClientId: String(actor.integrationClientId), linkId: String(actor.linkId) });
  const intent = outbox.find(row => row.eventSequence === after.ticket.version); assert.ok(intent); assert.equal(intent.eventId, String(event._id));
  assert.equal(intent.snapshot.status, 'CLOSED'); assert.equal(after.ticket.sla.closedAt?.getTime(), after.ticket.closedAt.getTime());
  assert.equal(after.ticket.sla.nextCheckAt, null); assert.equal(after.ticket.sla.outcome, 'met');
  assert.deepEqual(after.ticket.createdBy, before.ticket.createdBy); assert.deepEqual(after.ticket.fieldValues, before.ticket.fieldValues);
  assert.equal(after.ticket.priority, before.ticket.priority); assert.equal(after.ticket.description, before.ticket.description);
}
function scenario(name, fn) { test(name, async () => { activeCase = name; const began = Date.now(); try { await fn(); report.tests.push({ name, status: 'PASS', elapsedMs: Date.now() - began }); }
  catch (error) { report.tests.push({ name, status: 'FAIL', error: error.stack, elapsedMs: Date.now() - began }); throw error; } finally { save(); } }); }
before(async () => { await connectTestDatabase(); runtime = await application(); });
beforeEach(clearTestCollections);
after(async () => { report.pass = report.tests.filter(row => row.status === 'PASS').length; report.fail = report.tests.length - report.pass; save(); if (runtime?.server?.listening) await new Promise(resolve => runtime.server.close(resolve)); await dropAndDisconnectTestDatabase(); });

const http = require('node:http'), crypto = require('node:crypto');
const digest = text => crypto.createHash('sha256').update(text).digest('hex');
const counts = value => ({ ticketVersion: value.ticket.version, ticketStatus: value.ticket.status,
  closedHistory: value.history.filter(row => row.eventType === 'TICKET_CLOSED').length,
  closedSla: value.slaEvents.filter(row => row.kind === 'CLOSED').length,
  closedOutbox: value.outbox.filter(row => row.eventType === 'CLOSED').length, linkVersion: value.link.version });
const ownedTicket = async (f, source) => source === 'ITZI' ? (await approved(f)).ticket : manual(f);

async function loseResponseAfterCommit(f, ticket, savedBody) {
  // Real intermediary: forward the saved bytes to Express, receive its complete
  // response, independently confirm persisted commit, then break only the client
  // socket without forwarding headers or bytes. No application method is mocked.
  let upstreamCount = 0, observed, resolveFinished, rejectFinished;
  const finished = new Promise((resolve, reject) => { resolveFinished = resolve; rejectFinished = reject; });
  const proxy = http.createServer((request, response) => {
    const upstream = http.request(runtime.baseUrl + request.url, { method: request.method, headers: { ...request.headers, host: new URL(runtime.baseUrl).host } }, upstreamResponse => {
      upstreamCount += 1;
      const chunks = [];
      upstreamResponse.on('data', chunk => chunks.push(chunk));
      upstreamResponse.on('error', rejectFinished);
      upstreamResponse.on('end', async () => {
        try {
          const committed = await snapshot(ticket), responseBody = JSON.parse(Buffer.concat(chunks).toString('utf8'));
          assert.equal(upstreamResponse.statusCode, 200); assert.equal(committed.ticket.status, 'CLOSED');
          assert.equal(committed.link.lastSelfClose.closedVersion, committed.ticket.version);
          assert.equal(responseBody.version, committed.ticket.version);
          observed = { upstreamStatus: upstreamResponse.statusCode, upstreamBody: responseBody, committedBeforeDisconnect: committed,
            disconnectedAfterCommit: true, downstreamHeadersSent: response.headersSent, downstreamBodyBytesSent: 0, savedBodySha256: digest(savedBody) };
          assert.equal(response.headersSent, false);
          response.destroy(); resolveFinished();
        } catch (error) { response.destroy(); rejectFinished(error); }
      });
    });
    upstream.on('error', error => { response.destroy(); rejectFinished(error); });
    request.pipe(upstream);
  });
  await new Promise(resolve => proxy.listen(0, '127.0.0.1', resolve));
  try {
    const endpoint = `/api/integrations/itzi/v2/me/inquiries/${id(ticket)}/close`;
    const transport = await new Promise((resolve, reject) => {
      const request = http.request(`http://127.0.0.1:${proxy.address().port}${endpoint}`, { method: 'POST',
        headers: { Authorization: `Bearer ${f.credential}`, 'X-ITZI-User-Token': f.personA, 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(savedBody) } }, response => {
          response.resume(); reject(Error('The client unexpectedly received HTTP response headers'));
        });
      request.on('error', error => resolve({ errorCode: error.code, responseReceived: false }));
      request.setTimeout(15000, () => request.destroy(Error('Owned response-loss test timeout')));
      request.end(savedBody);
    });
    await finished; assert.equal(upstreamCount, 1); assert.equal(transport.errorCode, 'ECONNRESET');
    const result = { ...observed, clientTransport: transport, upstreamCount };
    report.requests.push({ test: activeCase, method: 'POST', path: endpoint, requestBody: JSON.parse(savedBody), status: null,
      clientTransport: transport, upstreamStatus: observed.upstreamStatus, upstreamResponseBody: observed.upstreamBody,
      droppedAfterCommittedMongoRead: true }); save();
    return result;
  } finally { proxy.closeAllConnections(); await new Promise(resolve => proxy.close(resolve)); }
}

scenario('RC01 real postcommit response loss recovers by read and byte-identical retry for owned ITZI and MANUAL inquiries without duplicate lifecycle writes', async () => {
  const f = await fixture(), evidence = [];
  for (const source of ['ITZI', 'MANUAL']) {
    const ticket = await ownedTicket(f, source), before = await snapshot(ticket);
    const displayed = ok(await view(f, ticket)); assertPublic(displayed, { source, canClose: true, status: 'OPEN' });
    const savedBody = JSON.stringify({ expectedVersion: displayed.version, closureSummary: `Synthetic ${source} resolution with lost response` });
    const savedBodyHash = digest(savedBody), lost = await loseResponseAfterCommit(f, ticket, savedBody);
    const committed = await snapshot(ticket); assertOneClosure(before, committed); assert.deepEqual(committed, lost.committedBeforeDisconnect);
    const read = ok(await view(f, ticket)); assertPublic(read, { source, status: 'CLOSED', canClose: false, version: displayed.version + 1 });
    const list = ok(await call(prefix + '/me/inquiries?status=CLOSED', { credential: f.credential, personToken: f.personA }));
    assert.deepEqual(list.items.find(row => row.id === id(ticket)), read);
    const replay = ok(await call(`${prefix}/me/inquiries/${id(ticket)}/close`, { credential: f.credential, personToken: f.personA, method: 'POST', rawBody: savedBody }));
    assert.deepEqual(replay, read); assert.equal(digest(savedBody), savedBodyHash); assert.deepEqual(await snapshot(ticket), committed);
    denied(await view(f, ticket, f.personB), 404, 'ITZI_INQUIRY_NOT_FOUND');
    denied(await close(f, ticket, JSON.parse(savedBody), { personToken: f.personB }), 404, 'ITZI_INQUIRY_NOT_FOUND');
    assert.deepEqual(await snapshot(ticket), committed);
    evidence.push({ source, savedBody, savedBodyHash, before, lost, read, replay, after: committed, countsBefore: counts(before), countsAfter: counts(committed), unchangedAfterReplayAndOtherPerson: true });
  }
  record('postcommit-real-socket-loss', evidence);
});

scenario('RC02 displayed canClose true is not authority after explicit close-scope revocation; no close effects occur', async () => {
  const f = await fixture(), ticket = (await approved(f)).ticket, displayed = ok(await view(f, ticket));
  assertPublic(displayed, { canClose: true });
  ok(await setScopes(f, f.client.scopes.filter(scope => scope !== CLOSE_SCOPE)));
  const beforeAttempt = await snapshot(ticket), response = await close(f, ticket, command(displayed));
  denied(response, 403, 'ITZI_SCOPE_FORBIDDEN'); assert.deepEqual(await snapshot(ticket), beforeAttempt);
  const refreshed = ok(await view(f, ticket)); assertPublic(refreshed, { status: 'OPEN', canClose: false });
  record('scope-toctou', { displayed, revokedClient: f.client, response: response.body, refreshed, beforeAttempt, unchanged: true });
});

scenario('RC03 displayed MANUAL ownership and capability are revoked before submit; saved close request and subsequent reads are concealed', async () => {
  const f = await fixture(), ticket = await manual(f), displayed = ok(await view(f, ticket)); assertPublic(displayed, { canClose: true });
  const original = await snapshot(ticket);
  ok(await call(`/api/itzi/clients/${f.client.id}/manual-inquiries/${id(ticket)}/binding/revoke`, { token: f.users.super.token, method: 'POST', body: { expectedVersion: original.link.version, expectedTicketVersion: original.ticket.version } }));
  const revoked = await snapshot(ticket);
  denied(await close(f, ticket, command(displayed)), 404, 'ITZI_INQUIRY_NOT_FOUND'); denied(await view(f, ticket), 404, 'ITZI_INQUIRY_NOT_FOUND');
  const list = ok(await call(prefix + '/me/inquiries', { credential: f.credential, personToken: f.personA }));
  assert.equal(list.pagination.totalItems, 0); assert.deepEqual(await snapshot(ticket), revoked);
  record('binding-toctou', { displayed, revoked, list, unchangedAfterDeniedClose: true });
});

scenario('RC04 transfer started after canClose true rejects the displayed stale command and the current pending-transfer command without close effects', async () => {
  const f = await fixture(), ticket = (await approved(f)).ticket, displayed = ok(await view(f, ticket)); assertPublic(displayed, { canClose: true });
  const transfer = ok(await call(`/api/tickets/${id(ticket)}/transfers`, { token: f.users.manager.token, method: 'POST', headers: { 'If-Match': String(displayed.version) }, body: { destinationRoomId: id(f.rooms[1]), reason: 'Synthetic pending transfer after requester display' } }), 201);
  const pending = await snapshot(ticket); assert.ok(pending.ticket.activeTransferId);
  denied(await close(f, ticket, command(displayed)), 409, 'VERSION_CONFLICT');
  const refreshed = ok(await view(f, ticket)); assertPublic(refreshed, { canClose: false });
  denied(await close(f, ticket, command(refreshed)), 409, 'TICKET_CLOSE_BLOCKED'); assert.deepEqual(await snapshot(ticket), pending);
  record('transfer-toctou', { displayed, transfer, refreshed, pending, unchangedAfterBothDeniedCommands: true });
});

scenario('RC05 inactive room or subenvironment after canClose true blocks the saved close command and preserves readable state without close effects', async () => {
  const f = await fixture(), ticket = (await approved(f)).ticket, evidence = [];
  for (const [kind, model, node] of [['ROOM', Room, f.rooms[0]], ['SUB_ENVIRONMENT', SubEnvironment, f.subEnvironment]]) {
    const displayed = ok(await view(f, ticket)); assertPublic(displayed, { canClose: true });
    // This is explicit lifecycle setup in the owned test database, not a staff
    // archive workflow assertion. The close and read requests remain real HTTP.
    await model.updateOne({ _id: node._id, environmentId: f.environment._id }, { $set: { isActive: false } });
    try {
      assert.equal((await model.findById(node._id).lean()).isActive, false);
      const beforeAttempt = await snapshot(ticket), response = await close(f, ticket, command(displayed));
      denied(response, 400, 'ORGANIZATION_SCOPE_INACTIVE'); assert.deepEqual(await snapshot(ticket), beforeAttempt);
      const refreshed = ok(await view(f, ticket)); assertPublic(refreshed, { canClose: false, status: 'OPEN' });
      evidence.push({ kind, setup: 'owned model isActive=false; restored in finally', displayed, response: response.body, refreshed, beforeAttempt, unchanged: true });
    } finally { await model.updateOne({ _id: node._id, environmentId: f.environment._id }, { $set: { isActive: true } }); }
  }
  assertPublic(ok(await view(f, ticket)), { canClose: true }); record('lineage-toctou', evidence);
});

scenario('RC06 old saved close after response loss and a real reopen cannot close the new ITZI or MANUAL state', async () => {
  const f = await fixture(), evidence = [];
  for (const source of ['ITZI', 'MANUAL']) {
    const ticket = await ownedTicket(f, source), before = await snapshot(ticket), displayed = ok(await view(f, ticket));
    const savedBody = JSON.stringify(command(displayed, 'Saved command before response loss and staff reopen'));
    const lost = await loseResponseAfterCommit(f, ticket, savedBody), closed = await snapshot(ticket); assertOneClosure(before, closed);
    ok(await call(`/api/tickets/${id(ticket)}/reopen`, { token: f.users.manager.token, method: 'POST', headers: { 'If-Match': String(closed.ticket.version) }, body: {} }));
    const reopened = await snapshot(ticket); assert.equal(reopened.ticket.closedByExternal, null);
    const retry = await call(`${prefix}/me/inquiries/${id(ticket)}/close`, { credential: f.credential, personToken: f.personA, method: 'POST', rawBody: savedBody });
    denied(retry, 409, 'VERSION_CONFLICT'); assert.deepEqual(await snapshot(ticket), reopened);
    const current = ok(await view(f, ticket)); assertPublic(current, { status: 'OPEN', canClose: true, version: reopened.ticket.version });
    assert.equal(counts(reopened).closedHistory, 1); assert.equal(counts(reopened).closedSla, 1); assert.equal(counts(reopened).closedOutbox, 1);
    evidence.push({ source, savedBody, lost, closedCounts: counts(closed), reopened, current, retry: retry.body, unchangedAfterOldRetry: true });
  }
  record('lost-response-then-reopen', evidence);
});

scenario('RC07 a durable close receipt never bypasses later scope or MANUAL binding revocation after response loss', async () => {
  const evidence = [];
  for (const revocation of ['SCOPE', 'MANUAL_BINDING']) {
    const f = await fixture(), ticket = await ownedTicket(f, revocation === 'SCOPE' ? 'ITZI' : 'MANUAL');
    const savedBody = JSON.stringify(command(ok(await view(f, ticket)), 'Receipt must not bypass later access revocation'));
    const lost = await loseResponseAfterCommit(f, ticket, savedBody), closed = await snapshot(ticket);
    if (revocation === 'SCOPE') ok(await setScopes(f, f.client.scopes.filter(scope => scope !== CLOSE_SCOPE)));
    else ok(await call(`/api/itzi/clients/${f.client.id}/manual-inquiries/${id(ticket)}/binding/revoke`, { token: f.users.super.token, method: 'POST', body: { expectedVersion: closed.link.version, expectedTicketVersion: closed.ticket.version } }));
    const revoked = await snapshot(ticket);
    const retry = await call(`${prefix}/me/inquiries/${id(ticket)}/close`, { credential: f.credential, personToken: f.personA, method: 'POST', rawBody: savedBody });
    denied(retry, revocation === 'SCOPE' ? 403 : 404, revocation === 'SCOPE' ? 'ITZI_SCOPE_FORBIDDEN' : 'ITZI_INQUIRY_NOT_FOUND');
    assert.deepEqual(await snapshot(ticket), revoked);
    assert.equal(counts(revoked).closedHistory, 1); assert.equal(counts(revoked).closedSla, 1); assert.equal(counts(revoked).closedOutbox, 1);
    evidence.push({ revocation, savedBody, lost, revoked, retry: retry.body, unchangedAfterDeniedRetry: true });
  }
  record('lost-response-then-revocation', evidence);
});

