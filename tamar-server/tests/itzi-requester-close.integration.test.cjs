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
const report = { kind: 'real requester close HTTP + owned Mongo', tests: [], requests: [], evidence: {}, smtpDeliveryExecuted: false };
let runtime, activeCase = '';
const save = () => { if (process.env.TAMAR_ITZI_TEST_OUTPUT) fs.writeFileSync(path.join(process.env.TAMAR_ITZI_TEST_OUTPUT, 'requester-close-report.json'), JSON.stringify(report, null, 2)); };
const record = (name, value) => { report.evidence[name] = value; save(); };
const ok = (response, status = 200) => { assert.equal(response.status, status, JSON.stringify(response.body)); return response.data || response.body; };
const denied = (response, status, code) => { assert.equal(response.status, status, JSON.stringify(response.body)); if (code) assert.equal((response.body.error || response.body).code, code); };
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

scenario('SC01 explicit close scope requires read and scoped administration; old clients cannot close until grant and lose capability after revoke', async () => {
  const f = await fixture({ grant: false }), item = await approved(f);
  assert.equal(f.client.scopes.includes(CLOSE_SCOPE), false); assertPublic(ok(await view(f, item.ticket)), { canClose: false, status: 'OPEN' });
  denied(await close(f, item.ticket, command(item.ticket)), 403, 'ITZI_SCOPE_FORBIDDEN');
  denied(await setScopes(f, [CLOSE_SCOPE]), 400, 'INVALID_ITZI_CLIENT');
  denied(await setScopes(f, [...f.client.scopes, CLOSE_SCOPE], { token: f.users.manager.token }), 403);
  denied(await setScopes(f, [...f.client.scopes, CLOSE_SCOPE], { expectedVersion: 0 }), 409, 'ITZI_VERSION_CONFLICT');
  const granted = ok(await setScopes(f, [...f.client.scopes, CLOSE_SCOPE])); assert.equal(f.client.scopes.includes(CLOSE_SCOPE), true);
  assertPublic(ok(await view(f, item.ticket)), { canClose: true });
  ok(await setScopes(f, f.client.scopes.filter(scope => scope !== CLOSE_SCOPE))); assertPublic(ok(await view(f, item.ticket)), { canClose: false });
  const before = await snapshot(item.ticket); denied(await close(f, item.ticket, command(item.ticket)), 403, 'ITZI_SCOPE_FORBIDDEN'); assert.deepEqual(await snapshot(item.ticket), before);
  record('explicit-scope-grant-revoke', { granted, finalClient: f.client, unchanged: before });
});

scenario('SC02 own inquiry list/read unifies approved ITZI and verified manual links, excludes two-person/leading-zero customer matches and pending IDs', async () => {
  const f = await fixture(), first = await approved(f), other = await approved(f, f.personB), bound = await manual(f), unbound = await manual(f, { bound: false });
  const pendingPayload = body(f), pending = ok(await call(prefix + '/intake-requests', { credential: f.credential, personToken: f.personA, method: 'POST', body: pendingPayload, headers: { 'Idempotency-Key': pendingPayload.externalRequestId } }), 201);
  const list = ok(await call(prefix + '/me/inquiries', { credential: f.credential, personToken: f.personA }));
  assert.deepEqual(list.items.map(row => row.id).sort(), [id(first.ticket), id(bound)].sort()); assert.equal(list.pagination.totalItems, 2);
  list.items.forEach(row => assertPublic(row, { canClose: true, status: 'OPEN' }));
  const page1 = ok(await call(prefix + '/me/inquiries?limit=1&page=1', { credential: f.credential, personToken: f.personA })), page2 = ok(await call(prefix + '/me/inquiries?limit=1&page=2', { credential: f.credential, personToken: f.personA }));
  assert.equal(page1.pagination.totalItems, 2); assert.equal(page2.pagination.totalItems, 2); assert.notEqual(page1.items[0].id, page2.items[0].id);
  for (const target of [other.ticket, unbound, pending.intakeRequestId]) { denied(await view(f, target), 404, 'ITZI_INQUIRY_NOT_FOUND'); denied(await close(f, target, { expectedVersion: 1, closureSummary: 'Unowned close forbidden' }), 404, 'ITZI_INQUIRY_NOT_FOUND'); }
  denied(await view(f, first.ticket, f.personB), 404, 'ITZI_INQUIRY_NOT_FOUND'); denied(await close(f, first.ticket, command(first.ticket), { personToken: f.personB }), 404, 'ITZI_INQUIRY_NOT_FOUND');
  const claimedWithoutZeros = await person('close-b-' + f.sequence, { personalNumber: '123' }); denied(await view(f, first.ticket, claimedWithoutZeros), 404, 'ITZI_INQUIRY_NOT_FOUND');
  denied(await close(f, first.ticket, command(first.ticket), { personToken: undefined }), 401);
  assert.equal((await Ticket.findById(id(first.ticket)).lean()).status, 'OPEN'); assert.equal((await Intake.findById(pending.intakeRequestId).lean()).status, 'PENDING');
  record('identity-separated-read', { list, page1, page2, ownedIds: [id(first.ticket), id(bound)], deniedIds: [id(other.ticket), id(unbound), pending.intakeRequestId], customerClaimInBothTokens: '0000123' });
});

scenario('SC03 ITZI requester close records one typed external history, SLA close and notification intent; equivalent replay and current-closed reads do not write', async () => {
  const f = await fixture(), item = await approved(f), before = await snapshot(item.ticket), input = command(item.ticket, '  Resolved by verified requester  ');
  const dto = ok(await close(f, item.ticket, input)); assertPublic(dto, { status: 'CLOSED', canClose: false, version: item.ticket.version + 1 });
  const after = await snapshot(item.ticket); assertOneClosure(before, after); assert.equal(after.ticket.closureSummary, input.closureSummary.trim());
  assert.deepEqual(await Intake.findById(item.intake._id).lean(), item.intake);
  assert.deepEqual(Object.keys(after.link.lastSelfClose).sort(), ['expectedVersion', 'closedVersion', 'payloadFingerprint', 'closedAt'].sort());
  assert.equal(after.link.lastSelfClose.expectedVersion, item.ticket.version); assert.equal(after.link.lastSelfClose.closedVersion, after.ticket.version); assert.match(after.link.lastSelfClose.payloadFingerprint, /^[0-9a-f]{64}$/);
  assert.deepEqual(ok(await close(f, item.ticket, { closureSummary: input.closureSummary, expectedVersion: input.expectedVersion })), dto);
  assert.deepEqual(ok(await close(f, item.ticket, { expectedVersion: after.ticket.version, closureSummary: 'Already closed status observation' })), dto);
  assert.deepEqual(await snapshot(item.ticket), after);
  denied(await close(f, item.ticket, command(item.ticket, 'Different old command')), 409, 'VERSION_CONFLICT'); assert.deepEqual(await snapshot(item.ticket), after);
  record('itzi-close-and-replay', { input, before, after, publicResponse: dto, immutableIntake: item.intake });
});

scenario('SC04 manual verified binding closes through the same transaction while private Ticket text remains private and link revocation blocks requester access', async () => {
  const f = await fixture(), ticket = await manual(f), before = await snapshot(ticket);
  const dto = ok(await close(f, ticket, command(ticket))); assertPublic(dto, { source: 'MANUAL', subject: 'Reviewed public manual title', description: 'Reviewed public manual description', status: 'CLOSED', canClose: false });
  const after = await snapshot(ticket); assertOneClosure(before, after); assert.equal(after.ticket.description, 'PRIVATE_TECHNICIAN_DESCRIPTION');
  ok(await call(`/api/itzi/clients/${f.client.id}/manual-inquiries/${id(ticket)}/binding/revoke`, { token: f.users.super.token, method: 'POST', body: { expectedVersion: after.link.version, expectedTicketVersion: after.ticket.version } }));
  const revoked = await snapshot(ticket); denied(await view(f, ticket), 404, 'ITZI_INQUIRY_NOT_FOUND'); denied(await close(f, ticket, command(revoked.ticket)), 404, 'ITZI_INQUIRY_NOT_FOUND'); assert.deepEqual(await snapshot(ticket), revoked);
  record('manual-close-revoke', { before, after, revoked, publicResponse: dto });
});

scenario('SC05 concurrent identical self-close commands both resolve safely with one lifecycle transition and one durable receipt', async () => {
  const f = await fixture(), item = await approved(f), before = await snapshot(item.ticket), input = command(item.ticket);
  const responses = await Promise.all([close(f, item.ticket, input), close(f, item.ticket, input)]);
  responses.forEach(response => ok(response)); assert.deepEqual(responses[0].body, responses[1].body);
  const after = await snapshot(item.ticket); assertOneClosure(before, after); assert.equal(after.link.lastSelfClose.closedVersion, after.ticket.version);
  assert.deepEqual(ok(await close(f, item.ticket, input)), responses[0].body); assert.deepEqual(await snapshot(item.ticket), after);
  record('identical-close-race', { input, responses: responses.map(row => ({ status: row.status, body: row.body })), before, after });
});

scenario('SC06 concurrent different summaries have one success and one version conflict, with no duplicate history/SLA/outbox', async () => {
  const f = await fixture(), item = await approved(f), before = await snapshot(item.ticket);
  const inputs = [command(item.ticket, 'First verified resolution'), command(item.ticket, 'Second competing resolution')];
  const responses = await Promise.all(inputs.map(input => close(f, item.ticket, input))); assert.deepEqual(responses.map(row => row.status).sort(), [200, 409]);
  denied(responses.find(row => row.status === 409), 409, 'VERSION_CONFLICT');
  const after = await snapshot(item.ticket); assertOneClosure(before, after); assert.equal(after.ticket.closureSummary, inputs[responses.findIndex(row => row.status === 200)].closureSummary);
  record('different-close-race', { inputs, responses: responses.map(row => ({ status: row.status, body: row.body })), before, after });
});

scenario('SC07 stale and malformed commands fail without writes; reopen clears current external attribution and rejects old retry before a new close cycle', async () => {
  const f = await fixture(), item = await approved(f), before = await snapshot(item.ticket);
  denied(await close(f, item.ticket, { expectedVersion: item.ticket.version + 1, closureSummary: 'Stale future version' }), 409, 'VERSION_CONFLICT');
  for (const value of [0, -1, 1.5, '1', null]) denied(await close(f, item.ticket, { expectedVersion: value, closureSummary: 'Bad version' }), 400, 'INVALID_VERSION');
  for (const value of ['', 'ab', 'a'.repeat(5001), 'bad\u0000summary', 42, null]) denied(await close(f, item.ticket, { expectedVersion: item.ticket.version, closureSummary: value }), 400, 'VALIDATION_ERROR');
  denied(await close(f, item.ticket, { ...command(item.ticket), priority: 'CRITICAL' }), 400, 'VALIDATION_ERROR'); assert.deepEqual(await snapshot(item.ticket), before);
  const input = command(item.ticket); ok(await close(f, item.ticket, input)); const closed = await snapshot(item.ticket);
  const reopened = ok(await call(`/api/tickets/${id(item.ticket)}/reopen`, { token: f.users.manager.token, method: 'POST', headers: { 'If-Match': String(closed.ticket.version) }, body: {} }));
  const reopenedSnapshot = await snapshot(item.ticket); assert.equal(reopenedSnapshot.ticket.closedByExternal, null); assert.equal(reopenedSnapshot.ticket.closedBy, null);
  denied(await close(f, item.ticket, input), 409, 'VERSION_CONFLICT'); assert.deepEqual(await snapshot(item.ticket), reopenedSnapshot);
  ok(await close(f, item.ticket, command(reopenedSnapshot.ticket, 'Resolved after explicit reopen'))); const final = await snapshot(item.ticket); assertOneClosure(reopenedSnapshot, final);
  assert.equal(final.history.filter(row => row.eventType === 'TICKET_CLOSED').length, 2); assert.equal(final.history.filter(row => row.eventType === 'TICKET_REOPENED').length, 1);
  assert.equal(final.slaEvents.filter(row => row.kind === 'CLOSED').length, 2); assert.equal(final.outbox.filter(row => row.eventType === 'CLOSED').length, 2);
  record('stale-validation-and-reopen', { before, closed, reopened, reopenedSnapshot, final });
});

scenario('SC08 injected failure after actual outbox insert rolls back Ticket, history, SLA, notification and receipt; same command retry closes exactly once', async () => {
  const f = await fixture(), item = await approved(f), before = await snapshot(item.ticket), input = command(item.ticket);
  const notifier = runtime.services.tickets.ticketService.customerNotifications, original = notifier.enqueue;
  let injected = false;
  notifier.enqueue = async function (options) { const value = await original.call(this, options); if (options.eventType === 'CLOSED') { injected = true; throw Error('Owned requester-close rollback injection after real outbox write'); } return value; };
  try { denied(await close(f, item.ticket, input), 500); } finally { notifier.enqueue = original; }
  assert.equal(injected, true); assert.deepEqual(await snapshot(item.ticket), before);
  ok(await close(f, item.ticket, input)); const after = await snapshot(item.ticket); assertOneClosure(before, after);
  record('transaction-rollback', { injection: 'throw after original enqueue completed its real transaction write', before, rollbackSnapshotUnchanged: true, afterSuccessfulRetry: after });
});

scenario('SC09 pending transfer blocks self-close and hides capability; after acceptance both origin/current environment authorization is enforced', async () => {
  const f = await fixture({ oneEnvironment: true }), item = await approved(f);
  const initiated = ok(await call(`/api/tickets/${id(item.ticket)}/transfers`, { token: f.users.manager.token, method: 'POST', headers: { 'If-Match': String(item.ticket.version) }, body: { destinationRoomId: id(f.rooms[1]), reason: 'Synthetic same-environment pending handoff' } }), 201);
  let pending = await snapshot(item.ticket); assert.ok(pending.ticket.activeTransferId); assertPublic(ok(await view(f, item.ticket)), { canClose: false });
  denied(await close(f, item.ticket, command(pending.ticket)), 409, 'TICKET_CLOSE_BLOCKED'); assert.deepEqual(await snapshot(item.ticket), pending);
  ok(await call(`/api/ticket-transfers/${initiated.transfer.id}/accept`, { token: f.users.super.token, method: 'POST', headers: { 'If-Match': String(pending.ticket.version) }, body: {} }));
  const accepted = await snapshot(item.ticket); assertPublic(ok(await view(f, item.ticket)), { canClose: true });
  // Move onward across environments using the real transfer workflow. The
  // privileged staff can manage both; this integration client may only use origin.
  const cross = ok(await call(`/api/tickets/${id(item.ticket)}/transfers`, { token: f.users.super.token, method: 'POST', headers: { 'If-Match': String(accepted.ticket.version) }, body: { destinationRoomId: id(f.graphs[1].rooms[0]), reason: 'Synthetic cross-environment visibility boundary' } }), 201);
  const outside = await snapshot(item.ticket); assert.equal(String(outside.ticket.environmentId), id(f.graphs[1].environment)); assert.equal(String(outside.ticket.storageEnvironmentId), id(f.environment));
  denied(await view(f, item.ticket), 404, 'ITZI_INQUIRY_NOT_FOUND'); denied(await close(f, item.ticket, command(outside.ticket)), 404, 'ITZI_INQUIRY_NOT_FOUND');
  const list = ok(await call(prefix + '/me/inquiries', { credential: f.credential, personToken: f.personA })); assert.equal(list.pagination.totalItems, 0); assert.deepEqual(list.items, []); assert.deepEqual(await snapshot(item.ticket), outside);
  record('transfer-state-and-client-boundary', { initiated, pending, accepted, cross, outside, filteredList: list });
});

scenario('SC10 delivered admin and fake-client CLIs grant scope, read, close and replay a saved command against the real isolated application', async () => {
  const f = await fixture({ grant: false }), item = await approved(f), execFile = require('node:util').promisify(require('node:child_process').execFile);
  const output = process.env.TAMAR_ITZI_TEST_OUTPUT; assert.ok(output);
  const scopeFile = path.join(output, 'cli-scope-input.json'), closeFile = path.join(output, 'cli-close-input.json');
  const scopeInput = { clientId: f.client.id, expectedVersion: f.client.version, scopes: [...f.client.scopes, CLOSE_SCOPE] }, closeInput = command(item.ticket, 'Synthetic requester CLI resolution');
  fs.writeFileSync(scopeFile, JSON.stringify(scopeInput, null, 2)); fs.writeFileSync(closeFile, JSON.stringify(closeInput, null, 2));
  const transport = [], observer = (req, res) => res.once('finish', () => transport.push({ method: req.method, path: req.originalUrl || req.url, status: res.statusCode, requestBody: req.body }));
  runtime.server.on('request', observer);
  try {
    const admin = await execFile(process.execPath, [path.resolve(__dirname, '../scripts/itzi-client-admin.js'), 'scopes', scopeFile], { windowsHide: true, timeout: 30000,
      env: { ...process.env, TAMAR_ITZI_ADMIN_URL: runtime.baseUrl, TAMAR_ITZI_ADMIN_TOKEN: f.users.super.token } });
    const granted = JSON.parse(admin.stdout); assert.ok((granted.client || granted).scopes.includes(CLOSE_SCOPE));
    const cli = async args => {
      const result = await execFile(process.execPath, [path.resolve(__dirname, '../scripts/fake-itzi-client.js'), ...args], { windowsHide: true, timeout: 30000,
        env: { ...process.env, ITZI_TEST_BASE_URL: runtime.baseUrl, ITZI_TEST_CREDENTIAL: f.credential, ITZI_TEST_USER_TOKEN: f.personA } });
      const newline = result.stdout.indexOf('\n'); return { status: Number(result.stdout.slice(0, newline)), body: JSON.parse(result.stdout.slice(newline + 1)) };
    };
    const read = await cli(['inquiry', id(item.ticket)]); assert.equal(read.status, 200); assertPublic(read.body, { status: 'OPEN', canClose: true });
    const before = await snapshot(item.ticket), closed = await cli(['close', id(item.ticket), closeFile]); assert.equal(closed.status, 200); assertPublic(closed.body, { status: 'CLOSED', canClose: false });
    const after = await snapshot(item.ticket); assertOneClosure(before, after);
    const replay = await cli(['close', id(item.ticket), closeFile]); assert.equal(replay.status, 200); assert.deepEqual(replay.body, closed.body); assert.deepEqual(await snapshot(item.ticket), after);
    assert.equal(transport.length, 4); assert.deepEqual(transport.map(row => row.status), [200, 200, 200, 200]);
    assert.equal(transport[0].method, 'PUT'); assert.equal(transport[0].path, `/api/itzi/clients/${f.client.id}/scopes`);
    for (const row of transport.slice(2)) assert.deepEqual(row.requestBody, closeInput);
    record('real-cli-roundtrip', { scopeInput, closeInput, granted, read, closed, replay, transport, before, after });
  } finally { runtime.server.off('request', observer); }
});

scenario('SC11 inactive current room or subenvironment keeps requester list and detail readable with canClose false and no business writes', async () => {
  const f = await fixture(), item = await approved(f), before = await snapshot(item.ticket), evidence = [];
  const lineage = [{ model: Room, node: f.rooms[0], kind: 'ROOM' }, { model: SubEnvironment, node: f.subEnvironment, kind: 'SUB_ENVIRONMENT' }];
  for (const { model, node, kind } of lineage) {
    // Explicit synthetic lifecycle setup in this freshly owned replica. The HTTP
    // under test is requester read, not the separate staff archive workflow.
    const changed = await model.updateOne({ _id: node._id, environmentId: f.environment._id }, { $set: { isActive: false } });
    assert.equal(changed.modifiedCount, 1);
    try {
      assert.equal((await model.findById(node._id).lean()).isActive, false);
      const detail = ok(await view(f, item.ticket)); assertPublic(detail, { id: id(item.ticket), canClose: false, status: 'OPEN' });
      const list = ok(await call(prefix + '/me/inquiries', { credential: f.credential, personToken: f.personA }));
      assert.equal(list.pagination.totalItems, 1); assert.equal(list.items.length, 1);
      assertPublic(list.items[0], { id: id(item.ticket), canClose: false, status: 'OPEN' });
      assert.deepEqual(await snapshot(item.ticket), before);
      evidence.push({ kind, fixtureSetup: 'owned model update isActive=false, restored in finally', detail, list, businessSnapshotUnchanged: true });
    } finally {
      await model.updateOne({ _id: node._id, environmentId: f.environment._id }, { $set: { isActive: true } });
    }
  }
  assertPublic(ok(await view(f, item.ticket)), { canClose: true });
  assert.deepEqual(await snapshot(item.ticket), before);
  record('inactive-lineage-read-capability', { before, evidence, restoredCapability: true, businessSnapshotUnchanged: true });
});
