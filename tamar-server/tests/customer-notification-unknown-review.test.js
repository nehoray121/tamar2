'use strict';
const assert = require('node:assert/strict');
const { before, after, test } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const net = require('node:net');
const { fork } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const mongoose = require('mongoose');
const factory = require('../src/infrastructure/database/modelFactory.js');
const createApp = require('../src/app.js');
const createServices = require('../src/infrastructure/bootstrap/createServiceContainer.js');
const { connectTestDatabase, clearTestCollections, dropAndDisconnectTestDatabase } = require('./helpers/testDatabase.js');
const { createTestConfig, initializeAuthKeys, signToken, createVerifier } = require('./helpers/authFixture.js');
const { addMembership } = require('./helpers/phase7aFixture.js');
const { ROLES } = require('../src/shared/auth/policy/constants.js');
const Worker = require('../src/modules/customerNotifications/CustomerNotificationWorker.js');
const { readCustomerEmailConfig } = require('../src/modules/customerNotifications/config.js');
const { reviewCapture } = require('../../e2e/customer-email-notifications/review-capture.cjs');
const output = process.env.TAMAR_EMAIL_QA_OUTPUT;
const logger = { info() {}, warn() {}, error() {}, debug() {} };
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
const evidence = (name, value) => fs.writeFileSync(path.join(output, name), JSON.stringify(value, null, 2));
async function until(predicate, limit = 4000) { const end = Date.now() + limit; while (Date.now() < end) { if (await predicate()) return; await pause(20); } assert.fail('Bounded condition deadline exceeded'); }
let capture, services, config, server, baseUrl, a, b, worker;
async function request(route, { token = a.token, method = 'GET', body, version } = {}) {
    const response = await fetch(baseUrl + route, { method, signal: AbortSignal.timeout(8000), headers: { Authorization: `Bearer ${token}`, ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(version ? { 'If-Match': `"${version}"` } : {}) }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
    return { status: response.status, body: await response.json() };
}
async function create(email, graph = a) {
    const r = await request('/api/tickets', { token: graph.token, method: 'POST', body: { roomId: String(graph.room._id), subject: 'בדיקת אי ודאות', description: 'PRIVATE_REVIEW_DESCRIPTION', priority: 'MEDIUM', clientRequestId: randomUUID(), fieldValues: { customerId: require('node:crypto').createHash('sha256').update(email).digest('hex').slice(0, 10), phone: '0501234567', customerName: 'לקוח סינתטי', customerEmail: email } } });
    assert.equal(r.status, 201, JSON.stringify(r)); assert.equal(r.body.data.status, 'OPEN'); return r.body.data;
}
async function close(ticket, graph = a) {
    const r = await request(`/api/tickets/${ticket.id}/close`, { token: graph.token, method: 'POST', version: ticket.version, body: { closureSummary: 'PRIVATE_REVIEW_CLOSURE' } });
    assert.equal(r.status, 200, JSON.stringify(r)); assert.equal(r.body.data.status, 'CLOSED'); return r.body.data;
}
async function model(graph = a) { return factory.modelForEnvironment('CustomerNotification', graph.environment._id); }
async function jobs(ticket, graph = a) { return (await model(graph)).find({ ticketId: ticket.id }).sort({ eventSequence: 1 }).lean(); }
async function processOpening(ticket, target = worker, graph = a) { await target.process(await model(graph), (await jobs(ticket, graph))[0]); return (await jobs(ticket, graph))[0]; }
const identity = row => ({ id: row._id, eventId: row.eventId, messageId: row.messageId, recipient: row.recipient, snapshot: row.snapshot });
// RFC header folding is legal; compare the complete unfolded header value.
const capturedMessageId = raw => /^Message-ID:\s*(.+)$/mi.exec(raw.split('\r\n\r\n')[0].replace(/\r\n[ \t]+/g, ' '))?.[1].trim();
async function graph(system, suffix) {
    const m = services.organization.managementService;
    const environment = await m.createEnvironment({ systemId: system._id, key: `review-${suffix}`, name: `סקירת דואר ${suffix}` });
    const subEnvironment = await m.createSubEnvironment({ systemId: system._id, environmentId: environment._id, key: `review-sub-${suffix}`, name: `תת סביבה ${suffix}` });
    const room = await m.createRoom({ systemId: system._id, environmentId: environment._id, subEnvironmentId: subEnvironment._id, key: `review-room-${suffix}`, name: `חדר סקירה ${suffix}` });
    const personalNumber = suffix === 'a' ? '9190001' : '9190002', subject = `email-review-${suffix}`;
    const user = await services.userRepository.create({ externalIdentity: { provider: config.auth.providerKey, subject }, personalNumber, displayName: `מנהל סקירה ${suffix}`, email: `operator-${suffix}@example.test`, isActive: true });
    const result = { system, environment, subEnvironment, room, user, token: await signToken({ subject, personalNumber, displayName: user.displayName, email: user.email, expiresIn: '30m' }) };
    await addMembership(services, user, ROLES.ROOM_MANAGER, result); return result;
}
before(async () => {
    await initializeAuthKeys(); await connectTestDatabase(); await clearTestCollections(); capture = await reviewCapture();
    config = createTestConfig(); config.customerEmail = readCustomerEmailConfig({ NODE_ENV: 'test', TAMAR_EMAIL_DOMAIN: '@example.test', CUSTOMER_EMAIL_MODE: 'capture', SMTP_HOST: '127.0.0.1', SMTP_PORT: String(capture.port), SMTP_TLS_MODE: 'plain', SMTP_FROM: 'notifications@example.test', CUSTOMER_EMAIL_POLL_MS: '250', CUSTOMER_EMAIL_MAX_ATTEMPTS: '2', CUSTOMER_EMAIL_RETRY_BASE_MS: '250', SMTP_CONNECTION_TIMEOUT_MS: '500', SMTP_GREETING_TIMEOUT_MS: '500', SMTP_SOCKET_TIMEOUT_MS: '2000', SMTP_DELIVERY_TIMEOUT_MS: '1000', CUSTOMER_EMAIL_LEASE_MS: '2000' });
    assert.equal(config.customerEmail.host, '127.0.0.1'); assert.equal(config.customerEmail.mode, 'capture');
    services = createServices({ config, logger }); services.auth.accessTokenVerifier = createVerifier(config.auth);
    const system = await services.organization.managementService.createSystem({ key: 'REVIEWQA', name: 'מערכת סקירה מבודדת' });
    a = await graph(system, 'a'); b = await graph(system, 'b');
    server = createApp({ config, logger, services }).listen(0, '127.0.0.1'); await new Promise(resolve => server.once('listening', resolve)); baseUrl = `http://127.0.0.1:${server.address().port}`;
    worker = new Worker({ config: config.customerEmail, logger });
});
after(async () => { await worker?.stop(); await capture?.close(); if (server) await new Promise(resolve => server.close(resolve)); await dropAndDisconnectTestDatabase(); });

test('real connection refusal before transmission retries with stable identity and event-time snapshot', { timeout: 10000 }, async () => {
    const closedServer = net.createServer(); await new Promise(resolve => closedServer.listen(0, '127.0.0.1', resolve)); const port = closedServer.address().port; await new Promise(resolve => closedServer.close(resolve));
    const ticket = await create('pre-send@example.test'), original = (await jobs(ticket))[0];
    const failing = new Worker({ config: { ...config.customerEmail, port }, logger });
    let row; try { row = await processOpening(ticket, failing); } finally { await failing.stop(); }
    assert.equal(row.state, 'RETRY'); assert.equal(row.lastErrorCode, 'SMTP_CONNECTION_FAILED'); assert.equal(row.attemptCount, 1); assert.equal(capture.messages.some(m => m.recipient === original.recipient), false);
    await pause(Math.max(0, row.nextAttemptAt - Date.now()) + 20); row = await processOpening(ticket);
    assert.equal(row.state, 'ACCEPTED'); assert.equal(row.attemptCount, 2); assert.deepEqual(identity(row), identity(original));
    const message = capture.messages.find(m => m.recipient === original.recipient); assert.equal(capturedMessageId(message.raw), row.messageId);
    evidence('review-pre-send.json', { states: ['RETRY', row.state], error: 'SMTP_CONNECTION_FAILED', attemptCount: row.attemptCount, stableIdentity: true, capturedMessages: 1, perAttemptHistoryStored: Array.isArray(row.attempts) });
});

test('real partial DATA loss, accepted DATA acknowledgement loss and deadline terminate sockets as UNKNOWN', { timeout: 12000 }, async () => {
    const observations = [];
    for (const mode of ['drop-during-data', 'ack-drop', 'hold-ack']) {
        capture.state.mode = mode; const ticket = await create(`${mode}@example.test`), original = (await jobs(ticket))[0];
        const before = capture.messages.length, sessionIndex = capture.sessions.length, started = Date.now();
        const row = await processOpening(ticket); assert.equal(row.state, 'UNKNOWN'); assert.equal(row.lastErrorCode, 'SMTP_OUTCOME_UNKNOWN'); assert.equal(row.attemptCount, 1);
        await until(() => capture.activeSockets === 0); assert.equal(worker.transport.active.size, 0);
        assert.deepEqual(identity(row), identity(original));
        const received = capture.messages.length - before; assert.equal(received, mode === 'drop-during-data' ? 0 : 1); assert.ok(capture.sessions[sessionIndex].partialDataLines > 0);
        capture.state.mode = 'accept'; await worker.runOnce();
        assert.equal((await jobs(ticket))[0].state, 'UNKNOWN'); assert.equal(capture.messages.length - before, received);
        const retry = await request(`/api/tickets/${ticket.id}/customer-notifications/${row._id}/retry`, { method: 'POST', body: {} }); assert.equal(retry.status, 409);
        observations.push({ injectedFailure: mode, state: row.state, capturedCompleteMessages: received, activeSocketsAfter: capture.activeSockets, ownedTransportsAfter: worker.transport.active.size, retryHttpStatus: retry.status, elapsedMs: Date.now() - started, stableIdentity: true });
    }
    evidence('review-smtp-failures.json', observations);
});

test('killed real worker after claim and after SMTP acceptance recovers expired leases without resend', { timeout: 16000 }, async t => {
    const observations = [];
    for (const phase of ['after-claim', 'after-accept']) {
        capture.state.mode = 'accept'; const ticket = await create(`${phase}@example.test`), original = (await jobs(ticket))[0];
        const beforeSessions = capture.sessions.length;
        const child = fork(path.resolve(__dirname, '../../e2e/customer-email-notifications/review-worker-child.cjs'), [], { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe', 'ipc'], env: { ...process.env } });
        let stderr = ''; child.stderr.on('data', data => { stderr += data; });
        t.after(() => { if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL'); });
        const reached = new Promise((resolve, reject) => { const timer = setTimeout(() => reject(Error(`Child phase deadline: ${stderr}`)), 6000); child.once('message', message => { clearTimeout(timer); message.error ? reject(Error(message.error)) : resolve(message); }); child.once('exit', () => { clearTimeout(timer); reject(Error('Child exited before failure point')); }); });
        child.send({ config: config.customerEmail, environmentId: String(a.environment._id), notificationId: original._id, phase });
        assert.equal((await reached).phase, phase); const claimed = (await jobs(ticket))[0]; assert.equal(claimed.state, 'IN_FLIGHT'); assert.equal(claimed.attemptCount, 1);
        const ended = new Promise(resolve => child.once('exit', (code, signal) => resolve({ code, signal }))); child.kill('SIGKILL'); const exit = await ended;
        if (phase === 'after-claim') assert.equal(capture.sessions.length, beforeSessions);
        await pause(Math.max(0, claimed.leaseUntil - Date.now()) + 30);
        const replacement = new Worker({ config: config.customerEmail, logger }); try { await replacement.runOnce(); await replacement.runOnce(); } finally { await replacement.stop(); }
        const recovered = (await jobs(ticket))[0]; assert.equal(recovered.state, 'UNKNOWN'); assert.equal(recovered.lastErrorCode, 'SMTP_LEASE_EXPIRED'); assert.equal(recovered.attemptCount, 1); assert.deepEqual(identity(recovered), identity(original));
        const messages = capture.messages.filter(m => m.recipient === original.recipient); assert.equal(messages.length, phase === 'after-accept' ? 1 : 0);
        observations.push({ phase, actualChildTerminated: true, exit, state: recovered.state, reason: recovered.lastErrorCode, capturedMessages: messages.length, attempts: recovered.attemptCount, stableIdentity: true });
    }
    evidence('review-killed-workers.json', observations);
});

test('late worker completion cannot overwrite lease recovery or a newer lease owner', { timeout: 10000 }, async () => {
    const observations = [];
    for (const scenario of ['recovered-unknown', 'newer-owner-injected']) {
        const ticket = await create(`${scenario}@example.test`), Model = await model(), candidate = (await jobs(ticket))[0];
        const delayed = new Worker({ config: config.customerEmail, logger }); let release, accepted;
        const ready = new Promise(resolve => { accepted = resolve; }), barrier = new Promise(resolve => { release = resolve; });
        const send = delayed.transport.send.bind(delayed.transport);
        delayed.transport.send = async args => { const result = await send(args); accepted(); await barrier; return result; };
        const pending = delayed.process(Model, candidate); await ready;
        try {
            if (scenario === 'recovered-unknown') {
                const replacement = new Worker({ config: config.customerEmail, logger });
                await replacement.recover(Model, new Date(Date.now() + config.customerEmail.leaseMs + 10));
                assert.equal(await replacement.claim(Model, candidate), null); await replacement.stop();
            } else {
                // Synthetic CAS boundary only: no public path creates a new attempt from UNKNOWN.
                await Model.updateOne({ _id: candidate._id, state: 'IN_FLIGHT', leaseOwner: delayed.owner }, { $set: { leaseOwner: 'injected-new-owner' }, $inc: { attemptCount: 1 } });
            }
            const fenced = (await jobs(ticket))[0]; release(); await pending; const after = (await jobs(ticket))[0];
            assert.equal(after.state, fenced.state); assert.equal(after.leaseOwner, fenced.leaseOwner); assert.equal(after.attemptCount, fenced.attemptCount); assert.equal(after.acceptedAt, null);
            observations.push({ scenario, realSmtpAcceptances: 1, state: after.state, staleWriteIgnored: true, boundaryInjection: scenario === 'newer-owner-injected' });
            if (after.state === 'IN_FLIGHT') await delayed.recover(Model, new Date(Date.now() + config.customerEmail.leaseMs + 20));
        } finally { release(); await pending; await delayed.stop(); }
    }
    evidence('review-stale-worker.json', observations);
});

test('UNKNOWN opening permits committed closure, retains its queued mail and does not starve another inquiry or Environment', { timeout: 18000 }, async () => {
    const blocked = [];
    for (let i = 0; i < 5; i++) {
        capture.state.mode = 'ack-drop'; let ticket = await create(`blocked-${i}@example.test`); assert.equal((await processOpening(ticket)).state, 'UNKNOWN');
        ticket = await close(ticket); const rows = await jobs(ticket); assert.deepEqual(rows.map(r => r.state), ['UNKNOWN', 'QUEUED']); blocked.push(ticket);
    }
    capture.state.mode = 'accept'; let same = await create('eligible-same@example.test'); same = await close(same);
    let other = await create('eligible-other@example.test', b); other = await close(other, b);
    const small = new Worker({ config: { ...config.customerEmail, batchSize: 2 }, logger }); const cycles = [];
    try {
        for (let i = 0; i < 12; i++) { cycles.push(await small.runOnce()); if ((await jobs(same)).every(r => r.state === 'ACCEPTED') && (await jobs(other, b)).every(r => r.state === 'ACCEPTED')) break; }
    } finally { await small.stop(); }
    assert.ok((await jobs(same)).every(r => r.state === 'ACCEPTED')); assert.ok((await jobs(other, b)).every(r => r.state === 'ACCEPTED'));
    for (const ticket of blocked) { const rows = await jobs(ticket); assert.deepEqual(rows.map(r => r.state), ['UNKNOWN', 'QUEUED']); assert.equal(rows[1].attemptCount, 0); assert.equal(capture.messages.filter(m => m.recipient === rows[0].recipient).length, 1); }
    for (const [ticket, graph] of [[same, a], [other, b]]) {
        const rows = await jobs(ticket, graph), messages = capture.messages.filter(m => m.recipient === rows[0].recipient);
        assert.equal(messages.length, 2); rows.forEach((row, index) => assert.equal(capturedMessageId(messages[index].raw), row.messageId));
    }
    const visible = await request(`/api/tickets/${blocked[0].id}/customer-notifications`); assert.equal(visible.status, 200);
    assert.deepEqual(visible.body.data.notifications.map(n => n.state), ['UNKNOWN', 'QUEUED']); assert.ok(visible.body.data.notifications.every(n => n.canRetry === false));
    const history = await request(`/api/tickets/${blocked[0].id}/history`); assert.match(JSON.stringify(history.body), /CLOSED/);
    evidence('review-blocking-progress.json', { blockedInquiries: blocked.length, batchSize: 2, cycles, businessStatus: blocked[0].status, retainedStates: ['UNKNOWN', 'QUEUED'], closureAttempts: 0, sameEnvironmentAccepted: 2, otherEnvironmentAccepted: 2, apiNotifications: visible.body.data.notifications, explicitBlockedReasonExposed: Object.hasOwn(visible.body.data.notifications[1], 'blockedBy'), submissionOrderVerified: true });
});

test('actual ordering predicate blocks RETRY but releases later events after FAILED', { timeout: 12000 }, async () => {
    capture.state.mode = 'temporary'; let ticket = await create('retry-order@example.test'); let opening = await processOpening(ticket); assert.equal(opening.state, 'RETRY'); ticket = await close(ticket);
    const Model = await model(), closure = (await jobs(ticket))[1]; assert.equal(await worker.process(Model, closure), 0); assert.equal((await jobs(ticket))[1].attemptCount, 0);
    capture.state.mode = 'reject'; await pause(Math.max(0, opening.nextAttemptAt - Date.now()) + 20); opening = await processOpening(ticket); assert.equal(opening.state, 'FAILED');
    capture.state.mode = 'accept'; await pause(Math.max(0, (await jobs(ticket))[1].nextAttemptAt - Date.now()) + 20); await worker.process(Model, (await jobs(ticket))[1]);
    const rows = await jobs(ticket); assert.deepEqual(rows.map(r => r.state), ['FAILED', 'ACCEPTED']); assert.equal(capture.messages.filter(m => m.recipient === opening.recipient).length, 1);
    evidence('review-ordering-states.json', { observedBlocking: 'RETRY', observedNonBlocking: 'FAILED', finalStates: rows.map(r => r.state), sourceBlockingStates: ['QUEUED', 'RETRY', 'IN_FLIGHT', 'UNKNOWN'], sourceNonBlockingStates: ['FAILED', 'ACCEPTED', 'SKIPPED'] });
});

test('browser exposes UNKNOWN and retained queued closure through the actual authenticated status API', { timeout: 45000 }, async () => {
    capture.state.mode = 'ack-drop'; let ticket = await create('unknown-ui@example.test'); assert.equal((await processOpening(ticket)).state, 'UNKNOWN');
    ticket = await close(ticket); capture.state.mode = 'accept'; await worker.runOnce();
    const result = await require('../../e2e/customer-email-notifications/review-unknown-browser.cjs').inspectUnknownUi({ config, a, baseUrl, ticket, output });
    assert.deepEqual((await jobs(ticket)).map(r => r.state), ['UNKNOWN', 'QUEUED']);
    evidence('review-unknown-ui.json', result);
});
