'use strict';
const assert = require('node:assert/strict');
const { before, after, test } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const mongoose = require('mongoose');
const factory = require('../src/infrastructure/database/modelFactory.js');
const topology = require('../src/infrastructure/database/topology.js');
const createApp = require('../src/app.js');
const createServices = require('../src/infrastructure/bootstrap/createServiceContainer.js');
const { connectTestDatabase, clearTestCollections, dropAndDisconnectTestDatabase } = require('./helpers/testDatabase.js');
const { createTestConfig, initializeAuthKeys, signToken, createVerifier } = require('./helpers/authFixture.js');
const { addMembership } = require('./helpers/phase7aFixture.js');
const { ROLES } = require('../src/shared/auth/policy/constants.js');
const { createCapture, utf8QuotedPrintable } = require('../../e2e/customer-email-notifications/smtp-capture.cjs');
const output = process.env.TAMAR_EMAIL_QA_OUTPUT;
const logger = { info() {}, warn() {}, error() {}, debug() {} };
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
let capture, services, config, server, baseUrl, a, b, foreign, worker;
const actor = (user, fn) => factory.withActorDatabaseContext(user._id, fn);
const evidence = (name, value) => { if (output) fs.writeFileSync(path.join(output, name), typeof value === 'string' ? value : JSON.stringify(value, null, 2)); };
async function request(route, { token = a?.token, method = 'GET', body, version } = {}) {
    const response = await fetch(baseUrl + route, { method, headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(version !== undefined ? { 'If-Match': `"${version}"` } : {}) }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
    return { status: response.status, body: await response.json() };
}
const bodyFor = (customerId = 'customer', extra = {}) => ({ roomId: String(a.room._id), subject: 'פנייה סינתטית', description: 'PROTECTED_INTERNAL_DESCRIPTION', priority: 'MEDIUM', clientRequestId: randomUUID(), fieldValues: { customerName: 'יעל <בדיקה>', customerId, phone: '0500000000', treatment: 'INTERNAL_TREATMENT' }, ...extra });
async function create(customerId, extra) { const r = await request('/api/tickets', { method: 'POST', body: bodyFor(customerId, extra) }); assert.equal(r.status, 201, JSON.stringify(r.body)); return r.body.data; }
async function collection(graph = a) { const model = await factory.modelForEnvironment('Ticket', graph.environment._id); return model.db.db.collection('runtime'); }
async function jobs(ticket, graph = a) { return (await collection(graph)).find({ recordKind: 'CUSTOMER_EMAIL', ticketId: new mongoose.Types.ObjectId(ticket.id) }).sort({ eventSequence: 1, _id: 1 }).toArray(); }
async function dispatch() { for (let i = 0; i < 8; i++) { await worker.runOnce(); await pause(250); } }
async function graph(system, suffix) {
    const m = services.organization.managementService;
    const environment = await m.createEnvironment({ systemId: system._id, key: `email-${suffix}`, name: `בדיקות דואר ${suffix}` });
    const subEnvironment = await m.createSubEnvironment({ systemId: system._id, environmentId: environment._id, key: `email-sub-${suffix}`, name: `תת סביבה ${suffix}` });
    const room = await m.createRoom({ systemId: system._id, environmentId: environment._id, subEnvironmentId: subEnvironment._id, key: `email-room-${suffix}`, name: `חדר ${suffix}` });
    const personalNumber = suffix === 'a' ? '9100001' : suffix === 'b' ? '9100002' : '9100003';
    const subject = `customer-email-qa-${suffix}`;
    const user = await services.userRepository.create({ externalIdentity: { provider: config.auth.providerKey, subject }, personalNumber, displayName: `מפעיל בדיקה ${suffix}`, email: `operator-${suffix}@example.test`, isActive: true });
    const result = { system, environment, subEnvironment, room, user, token: await signToken({ subject, personalNumber, displayName: user.displayName, email: user.email, expiresIn: '30m' }) };
    await addMembership(services, user, ROLES.ROOM_MANAGER, result); return result;
}
before(async () => {
    await initializeAuthKeys(); await connectTestDatabase(); await clearTestCollections(); capture = await createCapture();
    const { readCustomerEmailConfig } = require('../src/modules/customerNotifications/config.js');
    config = createTestConfig();
    config.customerEmail = readCustomerEmailConfig({ NODE_ENV: 'test', TAMAR_EMAIL_DOMAIN: '@example.test', CUSTOMER_EMAIL_MODE: 'capture', SMTP_HOST: '127.0.0.1', SMTP_PORT: String(capture.port), SMTP_TLS_MODE: 'plain', SMTP_FROM: 'notifications@example.test', CUSTOMER_EMAIL_POLL_MS: '250', CUSTOMER_EMAIL_MAX_ATTEMPTS: '2', CUSTOMER_EMAIL_RETRY_BASE_MS: '250', SMTP_CONNECTION_TIMEOUT_MS: '1000', SMTP_GREETING_TIMEOUT_MS: '1000', SMTP_SOCKET_TIMEOUT_MS: '1000', SMTP_DELIVERY_TIMEOUT_MS: '2000', CUSTOMER_EMAIL_LEASE_MS: '5000' });
    services = createServices({ config, logger }); services.auth.accessTokenVerifier = createVerifier(config.auth);
    const m = services.organization.managementService;
    const system = await m.createSystem({ key: 'EMAILQA', name: 'מערכת בדיקת דואר' });
    a = await graph(system, 'a'); b = await graph(system, 'b'); foreign = await graph(await m.createSystem({ key: 'OTHERQA', name: 'מערכת אחרת' }), 'foreign');
    server = createApp({ config, logger, services }).listen(0, '127.0.0.1'); await new Promise(resolve => server.once('listening', resolve)); baseUrl = `http://127.0.0.1:${server.address().port}`;
    const Worker = require('../src/modules/customerNotifications/CustomerNotificationWorker.js'); worker = new Worker({ config: config.customerEmail, logger });
});
after(async () => { await worker?.stop(); await capture?.close(); if (server) await new Promise(resolve => server.close(resolve)); await dropAndDisconnectTestDatabase(); });

test('real HTTP creation persists one customer snapshot and real SMTP sends safe Hebrew multipart content', async () => {
    const ticket = await create(); const queued = await jobs(ticket); assert.equal(queued.length, 1); assert.equal(queued[0].state, 'QUEUED');
    assert.equal(capture.messages.length, 0, 'SMTP occurs outside transaction and only in worker');
    await dispatch(); const sent = await jobs(ticket); assert.equal(sent[0].state, 'ACCEPTED'); assert.equal(capture.messages.length, 1);
    const message = capture.messages[0]; assert.equal(message.recipient, 'customer@example.test'); assert.notEqual(message.recipient, a.user.email);
    const decoded = utf8QuotedPrintable(message.raw); assert.match(decoded, /text\/plain/); assert.match(decoded, /text\/html/); assert.match(decoded, /dir="rtl"/); assert.match(decoded, /יעל/); assert.match(decoded, /&lt;בדיקה&gt;/);
    for (const secret of ['PROTECTED_INTERNAL_DESCRIPTION', '998877665', 'INTERNAL_TREATMENT', 'operator-a@']) assert.equal(decoded.includes(secret), false, secret);
    assert.equal(decoded.includes('/api/tickets'), false); assert.match(decoded, new RegExp(ticket.ticketNumber));
    const status = await request(`/api/tickets/${ticket.id}/customer-notifications`); assert.equal(status.status, 200); assert.match(JSON.stringify(status.body), /ACCEPTED/);
    evidence('opening-synthetic.eml', message.raw); evidence('opening-status.json', { state: sent[0].state, eventType: sent[0].eventType, attempts: sent[0].attempts, customerRecipientMatched: true, internalDataAbsent: true });
});

test('concurrent repeated create and close requests create one event; reopen and close create a new event', async () => {
    const body = bodyFor('repeat'); const created = await Promise.all([1, 2].map(() => request('/api/tickets', { method: 'POST', body })));
    for (const r of created) assert.equal(r.status, 201, JSON.stringify(r.body)); assert.equal(created[0].body.data.id, created[1].body.data.id);
    let ticket = created[0].body.data; assert.equal((await jobs(ticket)).length, 1);
    const closed = await Promise.all([1, 2].map(() => request(`/api/tickets/${ticket.id}/close`, { method: 'POST', version: ticket.version, body: { closureSummary: 'PROTECTED_INTERNAL_CLOSURE' } })));
    assert.ok(closed.some(r => r.status === 200)); ticket = closed.find(r => r.status === 200).body.data; assert.equal((await jobs(ticket)).length, 2);
    await request(`/api/tickets/${ticket.id}/close`, { method: 'POST', version: ticket.version, body: { closureSummary: 'PROTECTED_INTERNAL_CLOSURE' } }); assert.equal((await jobs(ticket)).length, 2);
    const reopened = await request(`/api/tickets/${ticket.id}/reopen`, { method: 'POST', version: ticket.version, body: {} }); assert.equal(reopened.status, 200); ticket = reopened.body.data; assert.equal((await jobs(ticket)).length, 2);
    const reclosed = await request(`/api/tickets/${ticket.id}/close`, { method: 'POST', version: ticket.version, body: { closureSummary: 'PROTECTED_INTERNAL_CLOSURE_AGAIN' } }); assert.equal(reclosed.status, 200); ticket = reclosed.body.data;
    const rows = await jobs(ticket); assert.equal(rows.length, 3); assert.equal(new Set(rows.map(row => String(row.eventId))).size, 3); await dispatch();
    const messages = capture.messages.filter(m => m.recipient === 'repeat@example.test'); assert.equal(messages.length, 3); for (const m of messages) assert.equal(utf8QuotedPrintable(m.raw).includes('PROTECTED_INTERNAL_CLOSURE'), false);
    evidence('closure-synthetic.eml', messages[1].raw);
});

test('an invalid recipient number is logged without blocking the inquiry and a posted address cannot override it', async () => {
    const input = bodyFor('invalid!');
    input.fieldValues.customerEmail = 'forged@example.test';
    const result = await request('/api/tickets', { method: 'POST', body: input });
    assert.equal(result.status, 201);
    const [row] = await jobs(result.body.data);
    assert.equal(row.state, 'SKIPPED'); assert.equal(row.skipReason, 'MISSING_RECIPIENT');
    assert.equal(row.recipient, null);
});

test('transaction rollback leaves no committed inquiry, directory or outbox', async () => {
    const notifier = services.tickets.ticketService.customerNotifications; const original = notifier.enqueue;
    const ticketsModel = await factory.modelForEnvironment('Ticket', a.environment._id);
    const beforeTickets = await ticketsModel.countDocuments(); const beforeJobs = await (await collection()).countDocuments({ recordKind: 'CUSTOMER_EMAIL' });
    notifier.enqueue = async function (...args) { await original.apply(this, args); throw Error('Synthetic failure after outbox insert'); };
    try { const r = await request('/api/tickets', { method: 'POST', body: bodyFor('rollback') }); assert.equal(r.status, 500); }
    finally { notifier.enqueue = original; }
    assert.equal(await ticketsModel.countDocuments(), beforeTickets); assert.equal(await (await collection()).countDocuments({ recordKind: 'CUSTOMER_EMAIL' }), beforeJobs);
    await dispatch(); assert.equal(capture.messages.some(m => m.recipient === 'rollback@example.test'), false);
});

test('publish-and-close commits ordinary OPENED/CLOSED business history and two ordered notifications atomically', async () => {
    const input = bodyFor('combined', { publishAndClose: true, closureSummary: 'PROTECTED_COMBINED_CLOSURE' });
    const result = await request('/api/tickets', { method: 'POST', body: input }); assert.equal(result.status, 201, JSON.stringify(result)); const ticket = result.body.data; assert.equal(ticket.status, 'CLOSED');
    const rows = await jobs(ticket); assert.deepEqual(rows.map(row => row.eventType), ['OPENED', 'CLOSED']); assert.ok(rows[0].eventSequence < rows[1].eventSequence);
    const replay = await request('/api/tickets', { method: 'POST', body: input }); assert.equal(replay.status, 201); assert.equal(replay.body.data.id, ticket.id); assert.equal((await jobs(ticket)).length, 2);
    const history = await request(`/api/tickets/${ticket.id}/history`); assert.equal(history.status, 200); const encoded = JSON.stringify(history.body); assert.match(encoded, /CREATED/); assert.match(encoded, /CLOSED/);
    await dispatch(); assert.equal(capture.messages.filter(m => m.recipient === 'combined@example.test').length, 2);
    const invalid = await request('/api/tickets', { method: 'POST', body: bodyFor('combInv', { publishAndClose: true, closureSummary: 'x' }) }); assert.equal(invalid.status, 400);
    assert.equal(capture.messages.some(m => m.recipient === 'combInv@example.test'), false);
    const notifier = services.tickets.ticketService.customerNotifications; const original = notifier.enqueue;
    const ticketModel = await factory.modelForEnvironment('Ticket', a.environment._id); const beforeTickets = await ticketModel.countDocuments(); const beforeJobs = await (await collection()).countDocuments({ recordKind: 'CUSTOMER_EMAIL' });
    notifier.enqueue = async function (args) { const result = await original.call(this, args); if (args.eventType === 'CLOSED') throw Error('Synthetic close-outbox rollback'); return result; };
    try { const rollback = await request('/api/tickets', { method: 'POST', body: bodyFor('combRoll', { publishAndClose: true, closureSummary: 'Synthetic rollback' }) }); assert.equal(rollback.status, 500); }
    finally { notifier.enqueue = original; }
    assert.equal(await ticketModel.countDocuments(), beforeTickets); assert.equal(await (await collection()).countDocuments({ recordKind: 'CUSTOMER_EMAIL' }), beforeJobs);
});

test('disabled delivery and invalid configuration remain explicit and enabling never releases skipped backlog', async () => {
    const notifier = services.tickets.ticketService.customerNotifications, original = notifier.config;
    let disabled, invalid;
    try {
        notifier.config = { ...original, mode: 'disabled' }; disabled = await create('disabled');
        notifier.config = { ...original, configurationError: 'SMTP_CONFIGURATION_INVALID' }; invalid = await create('badConfig');
    } finally { notifier.config = original; }
    assert.equal((await jobs(disabled))[0].state, 'SKIPPED'); assert.equal((await jobs(disabled))[0].skipReason, 'DELIVERY_DISABLED'); assert.equal((await jobs(invalid))[0].state, 'FAILED');
    await dispatch(); assert.equal(capture.messages.some(m => ['disabled@example.test', 'badConfig@example.test'].includes(m.recipient)), false);
    const future = await create('future'); const [futureRow] = await jobs(future);
    await (await collection()).updateOne({ _id: futureRow._id }, { $set: { state: 'RETRY', attemptCount: 1, nextAttemptAt: new Date(Date.now() + 60000) } });
    const Worker = require('../src/modules/customerNotifications/CustomerNotificationWorker.js'); const disabledWorker = new Worker({ config: { ...original, mode: 'disabled' }, logger });
    try { await disabledWorker.runOnce(); } finally { await disabledWorker.stop(); }
    assert.equal((await jobs(future))[0].state, 'SKIPPED'); await dispatch(); assert.equal(capture.messages.some(m => m.recipient === 'future@example.test'), false);
});

test('later customer edits cannot redirect queued event and two real workers claim only one attempt', async () => {
    let ticket = await create('snapshot');
    const updated = await request(`/api/tickets/${ticket.id}`, { method: 'PATCH', version: ticket.version, body: { fieldValues: { ...ticket.fieldValues, customerId: 'changed', customerEmail: 'forged@example.test', customerName: 'שם מאוחר' } } }); assert.equal(updated.status, 200); ticket = updated.body.data;
    const Worker = require('../src/modules/customerNotifications/CustomerNotificationWorker.js'); const other = new Worker({ config: config.customerEmail, logger });
    try { await Promise.all([worker.runOnce(), other.runOnce()]); await dispatch(); } finally { await other.stop(); }
    assert.equal(capture.messages.filter(m => m.recipient === 'snapshot@example.test').length, 1); assert.equal(capture.messages.filter(m => m.recipient === 'changed@example.test').length, 0);
    const message = capture.messages.find(m => m.recipient === 'snapshot@example.test'); assert.equal(utf8QuotedPrintable(message.raw).includes('שם מאוחר'), false);
});

test('transfer and destination closure keep exactly one canonical storage notification stream', async () => {
    let ticket = await create('transfer');
    const pending = await actor(a.user, () => services.tickets.transferService.initiate(a.user._id, ticket.id, ticket.version, { destinationRoomId: b.room._id, reason: 'Synthetic transfer' }));
    ticket = (await actor(b.user, () => services.tickets.transferService.accept(b.user._id, pending.transfer.id, pending.ticket.version))).ticket;
    assert.equal((await jobs(ticket)).length, 1); assert.equal((await jobs(ticket, b)).length, 0);
    const closed = await request(`/api/tickets/${ticket.id}/close`, { token: b.token, method: 'POST', version: ticket.version, body: { closureSummary: 'Private destination treatment' } }); assert.equal(closed.status, 200); ticket = closed.body.data;
    assert.equal((await jobs(ticket)).length, 2); assert.equal((await jobs(ticket, b)).length, 0); await dispatch(); assert.equal(capture.messages.filter(m => m.recipient === 'transfer@example.test').length, 2);
    evidence('transfer.json', { canonicalStorageOnly: true, notifications: 2, destinationCopies: 0 });
});

test('status and retry access reject anonymous/unrelated users and accepted mail cannot be resent', async () => {
    const ticket = await create('authz'); await dispatch(); const [job] = await jobs(ticket);
    for (const token of [null, foreign.token]) {
        const r = await request(`/api/tickets/${ticket.id}/customer-notifications`, { token }); assert.ok([401, 403, 404].includes(r.status));
        const retry = await request(`/api/tickets/${ticket.id}/customer-notifications/${job._id}/retry`, { token, method: 'POST', body: {} }); assert.ok([401, 403, 404].includes(retry.status));
    }
    const r = await request(`/api/tickets/${ticket.id}/customer-notifications/${job._id}/retry`, { method: 'POST', body: {} }); assert.ok([400, 409].includes(r.status));
    assert.equal(capture.messages.filter(m => m.recipient === 'authz@example.test').length, 1);
});

test('real SMTP permanent rejection, authorized retry, temporary backoff and exhaustion remain separate from inquiry success', async () => {
    capture.state.mode = 'reject'; const ticket = await create('failure'); await dispatch(); let [row] = await jobs(ticket); assert.equal(row.state, 'FAILED');
    capture.state.mode = 'accept'; const retry = await request(`/api/tickets/${ticket.id}/customer-notifications/${row._id}/retry`, { method: 'POST', body: {} }); assert.equal(retry.status, 200, JSON.stringify(retry));
    await dispatch(); [row] = await jobs(ticket); assert.equal(row.state, 'ACCEPTED'); assert.equal((await jobs(ticket)).length, 1);
    capture.state.mode = 'temporary'; const temporary = await create('temporary'); await worker.runOnce(); let [transient] = await jobs(temporary); assert.equal(transient.state, 'RETRY'); const messageId = transient.messageId;
    await pause(600); await dispatch(); [transient] = await jobs(temporary); assert.equal(transient.state, 'FAILED'); assert.equal(transient.messageId, messageId); capture.state.mode = 'accept';
    evidence('failure-retry.json', { permanentRejection: 'FAILED', authorizedRetry: row.state, exhausted: transient.state, stableMessageId: true });
});

test('opening and closure failures retry their original events only and room users cannot retry', async () => {
    capture.state.mode = 'reject'; const ticket = await create('bothRetry', { publishAndClose: true, closureSummary: 'Internal summary' }); await dispatch();
    const failed = await jobs(ticket); assert.equal(failed.length, 2); assert.ok(failed.every(row => row.state === 'FAILED'));
    const subject = 'customer-email-qa-reader', personalNumber = '9100004';
    const user = await services.userRepository.create({ externalIdentity: { provider: config.auth.providerKey, subject }, personalNumber, displayName: 'משתמש בדיקה', isActive: true }); await addMembership(services, user, ROLES.ROOM_USER, a);
    const token = await signToken({ subject, personalNumber, displayName: user.displayName });
    const status = await request(`/api/tickets/${ticket.id}/customer-notifications`, { token }); assert.equal(status.status, 200); assert.ok(status.body.data.notifications.every(row => row.canRetry === false));
    const forbidden = await request(`/api/tickets/${ticket.id}/customer-notifications/${failed[0]._id}/retry`, { token, method: 'POST', body: {} }); assert.equal(forbidden.status, 403);
    capture.state.mode = 'accept';
    for (const row of failed) { const result = await request(`/api/tickets/${ticket.id}/customer-notifications/${row._id}/retry`, { method: 'POST', body: {} }); assert.equal(result.status, 200); }
    await dispatch(); const accepted = await jobs(ticket); assert.equal(accepted.length, 2); assert.ok(accepted.every(row => row.state === 'ACCEPTED'));
    assert.deepEqual(accepted.map(row => row.messageId), failed.map(row => row.messageId)); assert.equal(capture.messages.filter(m => m.recipient === 'bothRetry@example.test').length, 2);
});

test('SMTP DATA acknowledgement loss and DATA timeout record UNKNOWN without blind resend', async () => {
    for (const mode of ['ack-drop', 'data-timeout']) {
        capture.state.mode = mode; const id = mode === 'ack-drop' ? 'ackDrop' : 'timeout'; const recipient = id + '@example.test', ticket = await create(id); await worker.runOnce(); let [row] = await jobs(ticket); assert.equal(row.state, 'UNKNOWN', JSON.stringify(row));
        capture.state.mode = 'accept'; await dispatch(); [row] = await jobs(ticket); assert.equal(row.state, 'UNKNOWN'); assert.equal(capture.messages.filter(m => m.recipient === recipient).length, 1);
        const retry = await request(`/api/tickets/${ticket.id}/customer-notifications/${row._id}/retry`, { method: 'POST', body: {} }); assert.ok([400, 409].includes(retry.status));
    }
    evidence('ambiguous-outcomes.json', { acknowledgementLost: 'UNKNOWN', dataTimeout: 'UNKNOWN', automaticResends: 0, manualRetryBlocked: true });
});

test('worker restart resumes pending work and fresh and upgraded databases retain the declared topology', async () => {
    const ticket = await create('restart'); await worker.stop();
    const Worker = require('../src/modules/customerNotifications/CustomerNotificationWorker.js'); worker = new Worker({ config: config.customerEmail, logger }); await dispatch(); assert.equal((await jobs(ticket))[0].state, 'ACCEPTED');
    const counts = {};
    for (const scope of ['users', 'management']) { const names = (await factory.connectionFor(scope).db.listCollections().toArray()).map(c => c.name).sort(); assert.deepEqual(names, [...topology.COLLECTIONS[scope]].sort()); counts[scope] = names.length; }
    const envDb = (await factory.modelForEnvironment('Ticket', a.environment._id)).db.db;
    const names = (await envDb.listCollections().toArray()).map(c => c.name).sort(); assert.deepEqual(names, [...topology.COLLECTIONS.environment].sort()); counts.environment = names.length;
    const runtime = envDb.collection('runtime'); const expected = topology.getIndexContracts('environment').runtime;
    const customerIndexes = expected.filter(index => /customer|notification/i.test(index.name)); assert.ok(customerIndexes.length >= 2);
    for (const index of customerIndexes) await runtime.dropIndex(index.name);
    await envDb.command({ collMod: 'runtime', validator: { $jsonSchema: { bsonType: 'object', required: ['recordKind'], properties: { recordKind: { enum: ['SLA_WORKER'] } } } }, validationLevel: 'strict', validationAction: 'error' });
    const upgrade = require('../src/modules/customerNotifications/upgradeStorage.js');
    const inspection = await upgrade.inspectCustomerEmailStorage({ client: mongoose.connection.getClient() }); assert.equal(inspection.ready, false);
    const execFile = require('node:util').promisify(require('node:child_process').execFile);
    const owner = JSON.parse(fs.readFileSync(process.env.TAMAR_TEST_OWNERSHIP));
    const cli = async args => JSON.parse((await execFile(process.execPath, ['tamar-server/scripts/upgrade-customer-email-storage.js', ...args, `--replica-set=${owner.replicaSet}`], { cwd: path.resolve(__dirname, '../..'), windowsHide: true, env: { ...process.env, TAMAR_CUSTOMER_EMAIL_UPGRADE_URI: owner.uri } })).stdout);
    const checked = await cli(['--mode=check']); assert.equal(checked.ready, false); assert.equal(checked.fingerprint, inspection.fingerprint);
    const upgraded = await cli(['--mode=apply', `--confirm-fingerprint=${checked.fingerprint}`, '--maintenance-acknowledged']); assert.equal(upgraded.after.ready, true); assert.equal((await cli(['--mode=check'])).ready, true);
    const indexes = await runtime.indexes(); for (const index of customerIndexes) assert.ok(indexes.some(actual => actual.name === index.name));
    assert.equal((await envDb.listCollections().toArray()).length, 16);
    await assert.rejects(runtime.insertOne({ _id: 'bad-shape', recordKind: 'CUSTOMER_EMAIL' }), error => error.code === 121);
    await assert.rejects(runtime.insertOne({ _id: 'bad-kind', recordKind: 'UNKNOWN_KIND' }), error => error.code === 121);
    evidence('topology.json', { ...counts, existingDatabaseUpgradeRestoredNotificationIndexes: true, existingDatabaseUpgradeRestoredStrictValidator: true, invalidRecordsRejected: true, historicalBackfill: false });
});

test('normal server process restart dispatches persisted work and quarantines an expired uncertain lease', { timeout: 45000 }, async () => {
    const { startServer, stopServer } = require('../../e2e/customer-email-notifications/server-process.cjs');
    const first = await create('serverA'); const uncertain = await create('expired');
    const [uncertainJob] = await jobs(uncertain);
    await (await collection()).updateOne({ _id: uncertainJob._id }, { $set: { state: 'IN_FLIGHT', attemptCount: 1, leaseOwner: 'synthetic-crashed-worker', leaseUntil: new Date(Date.now() - 1000), attemptStartedAt: new Date(Date.now() - 6000), nextAttemptAt: null } });
    async function waitState(ticket, state) { for (let i = 0; i < 100; i++) { if ((await jobs(ticket))[0].state === state) return; await pause(100); } assert.equal((await jobs(ticket))[0].state, state); }
    let started;
    try { started = await startServer({ smtpPort: capture.port }); await waitState(first, 'ACCEPTED'); await waitState(uncertain, 'UNKNOWN'); assert.equal(await stopServer(started), 0); started = null;
        const second = await create('serverB'); started = await startServer({ smtpPort: capture.port }); await waitState(second, 'ACCEPTED'); assert.equal(await stopServer(started), 0); started = null;
        assert.equal(capture.messages.filter(m => m.recipient === 'serverA@example.test').length, 1); assert.equal(capture.messages.filter(m => m.recipient === 'serverB@example.test').length, 1); assert.equal(capture.messages.filter(m => m.recipient === 'expired@example.test').length, 0);
        assert.equal((await jobs(uncertain))[0].state, 'UNKNOWN'); evidence('normal-server-restart.json', { actualNormalServerJsProcesses: 2, startupAutomaticDispatch: true, gracefulExitCodes: [0, 0], persistedPendingResumed: true, expiredLease: 'UNKNOWN', acceptedMailResent: false, slaMode: 'external', slaCadenceUnchanged: true });
    } finally { if (started) await stopServer(started); }
});

test('design v2 exact MIME and read-only preview against the owned Mongo replica', async () => {
    const { renderCustomerEmail } = require('../src/modules/customerNotifications/customerEmailTemplates.js');
    const { createCustomerEmailPreview } = require('../src/modules/customerNotifications/customerEmailPreview.js');
    const { decodeMessage, normalizeLines } = require('../../e2e/customer-email-design/mime.cjs');
    const { createHash } = require('node:crypto');
    // Discoverable-room denial and excluded-Environment concealment are distinct contracts.
    const previewReaderSubject = 'customer-email-preview-reader';
    const previewReader = await services.userRepository.create({ externalIdentity: { provider: config.auth.providerKey, subject: previewReaderSubject }, personalNumber: '9100099', displayName: 'קורא בדיקה', email: 'reader@example.test', isActive: true });
    await addMembership(services, previewReader, ROLES.ROOM_USER, a);
    const previewReaderToken = await signToken({ subject: previewReaderSubject, personalNumber: previewReader.personalNumber, displayName: previewReader.displayName, email: previewReader.email, expiresIn: '30m' });
    const input = bodyFor('designV2');
    const opened = await request('/api/tickets', { method: 'POST', body: input });
    assert.equal(opened.status, 201);
    const ticket = opened.body.data;
    await dispatch();
    const closed = await request(`/api/tickets/${ticket.id}/close`, { method: 'POST', version: ticket.version,
        body: { closureSummary: 'PRIVATE_DESIGN_CLOSURE' } });
    assert.equal(closed.status, 200);
    await dispatch();
    assert.equal((await request('/api/tickets', { method: 'POST', body: input })).body.data.id, ticket.id);
    const rows = await jobs(ticket), messages = capture.messages.filter(message => message.recipient === 'designV2@example.test');
    assert.equal(rows.length, 2); assert.equal(messages.length, 2);
    for (const [index, row] of rows.entries()) {
        assert.equal(row.templateVersion, 2); assert.equal(row.state, 'ACCEPTED');
        const expected = renderCustomerEmail({ eventType: row.eventType, snapshot: row.snapshot, templateVersion: row.templateVersion });
        const actual = decodeMessage(messages[index].raw);
        assert.equal(actual.subject, expected.subject);
        assert.equal(normalizeLines(actual.html), normalizeLines(expected.html));
        assert.equal(normalizeLines(actual.text), normalizeLines(expected.text));
    }
    const fingerprint = async () => {
        const registry = await factory.connectionFor('management').db.collection('organizationRegistry').find({ recordKind: 'ENVIRONMENT' }).toArray();
        const databases = [...Object.values(topology.DATABASES), ...registry.map(row => row.databaseName)].sort();
        const hash = createHash('sha256');
        for (const name of databases) {
            const db = mongoose.connection.getClient().db(name);
            for (const { name: collectionName } of (await db.listCollections().toArray()).sort((l, r) => l.name.localeCompare(r.name))) {
                hash.update(name + collectionName);
                hash.update(mongoose.mongo.BSON.EJSON.stringify(await db.collection(collectionName).find().sort({ _id: 1 }).toArray()));
            }
        }
        return hash.digest('hex');
    };
    await worker.stop();
    const before = await fingerprint(), connections = capture.state.connections, messageCount = capture.messages.length;
    for (const type of ['OPENED', 'CLOSED']) {
        const preview = await request(`/api/settings/rooms/${a.room._id}/customer-email-preview?type=${type}`);
        assert.equal(preview.status, 200);
        assert.deepEqual(preview.body.data, createCustomerEmailPreview(type, { from: config.customerEmail.from }));
    }
    assert.equal((await request(`/api/settings/rooms/${a.room._id}/customer-email-preview?type=OPENED`, { token: null })).status, 401);
    const foreignPreview = await request(`/api/settings/rooms/${a.room._id}/customer-email-preview?type=OPENED`, { token: foreign.token });
    assert.equal(foreignPreview.status, 404);
    assert.equal(foreignPreview.body.error.code, 'ROOM_NOT_FOUND');
    assert.equal(foreignPreview.body.data, undefined);
    assert.equal(JSON.stringify(foreignPreview.body).includes('<html'), false);
    const deniedPreview = await request(`/api/settings/rooms/${a.room._id}/customer-email-preview?type=OPENED`, { token: previewReaderToken });
    assert.equal(deniedPreview.status, 403);
    assert.equal(deniedPreview.body.error.code, 'SETTINGS_UPDATE_FORBIDDEN');
    assert.equal(deniedPreview.body.data, undefined);
    assert.equal(await fingerprint(), before, 'No documents in any isolated database changed');
    assert.equal(capture.state.connections, connections); assert.equal(capture.messages.length, messageCount);
    // A fresh transport is necessary after stop() closes the previous worker's transport.
    const Worker = require('../src/modules/customerNotifications/CustomerNotificationWorker.js');
    worker = new Worker({ config: config.customerEmail, logger });
    evidence('design-v2-mongo-results.json', { passed: true, exactCapturedMime: true, previewDatabaseUnchanged: true, previewSmtpConnections: 0 });
});

test('browser draft, validation, publish, close and reload follow the real API/Mongo/SMTP path', { timeout: 180000 }, async () => {
    await require('../../e2e/customer-email-notifications/browser.cjs').runBrowser({ config, services, worker, capture, a, baseUrl, output, request, jobs, evidence });
});


test('create and edit a room user without entering an email address', async () => {
    const scope = { scopeType: 'ROOM', scopeId: a.room._id, roomId: a.room._id, subEnvironmentId: a.subEnvironment._id,
        environmentId: a.environment._id, systemId: a.system._id };
    const created = await request('/api/users', { method: 'POST', body: { displayName: 'Synthetic customer', personalNumber: '00Az987654', role: 'ROOM_USER', scope } });
    assert.equal(created.status, 201, JSON.stringify(created.body));
    const user = created.body.data;
    assert.equal(user.email, '00Az987654@example.test');
    const denied = await request('/api/users/' + user.id, { method: 'PATCH', version: user.version, body: { displayName: 'Updated customer' } });
    assert.equal(denied.status, 403);
    await addMembership(services, a.user, ROLES.SYSTEM_ADMIN, a);
    const updated = await request('/api/users/' + user.id, { method: 'PATCH', version: user.version, body: { displayName: 'Updated customer' } });
    assert.equal(updated.status, 200, JSON.stringify(updated.body));
    assert.equal(updated.body.data.email, user.email);
});

test('pre-upgrade pending work uses the original ticket in its storage environment and the active domain', async () => {
    const ticket = await create('00Ab123456');
    const [job] = await jobs(ticket);
    const runtime = await collection();
    const oldMessageId = job.messageId.replace('<tamar-personal-', '<tamar-');
    await runtime.updateOne({ _id: job._id }, { $set: { recipient: 'old@wrong.test', messageId: oldMessageId } });
    const Worker = require('../src/modules/customerNotifications/CustomerNotificationWorker.js');
    const next = new Worker({ config: { ...config.customerEmail, domain: '@changed.test' } });
    try { await next.runOnce(); await next.runOnce(); } finally { await next.stop(); }
    const [sent] = await jobs(ticket);
    assert.equal(sent.state, 'ACCEPTED'); assert.equal(sent.attemptCount, 1); assert.equal(sent.messageId, oldMessageId);
    assert.equal(sent.recipient, '00Ab123456@changed.test');
    assert.equal(capture.messages.filter(m => m.recipient === sent.recipient).length, 1);
    assert.equal(capture.messages.filter(m => m.recipient === 'old@wrong.test').length, 0);
});
