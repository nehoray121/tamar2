'use strict';
// Independent review: exclusively launched by the existing fresh-replica runner.
const assert = require('node:assert/strict');
const { before, after, test } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const net = require('node:net');
const { randomUUID, createHash } = require('node:crypto');
const { spawn, execFile } = require('node:child_process');
const { promisify } = require('node:util');
const mongoose = require('mongoose');
const { readReplicaStatus } = require('../src/infrastructure/database/readReplicaStatus.js');
const factory = require('../src/infrastructure/database/modelFactory.js');
const topology = require('../src/infrastructure/database/topology.js');
const { assertTestIsolation, connectTestDatabase, dropAndDisconnectTestDatabase } = require('./helpers/testDatabase.js');
const { createTestConfig, initializeAuthKeys, signToken, createVerifier } = require('./helpers/authFixture.js');
const { addMembership } = require('./helpers/phase7aFixture.js');
const { ROLES } = require('../src/shared/auth/policy/constants.js');
const { createCapture } = require('../../e2e/customer-email-notifications/smtp-capture.cjs');
const root = path.resolve(__dirname, '../..');
const logger = { info() {}, warn() {}, error() {}, debug() {} };
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
const legacyValidator = { $jsonSchema: { bsonType: 'object', required: ['recordKind'], properties: { recordKind: { enum: ['SLA_WORKER'] } } } };
const indexContract = row => ({ key: row.key, name: row.name, ...(row.unique ? { unique: true } : {}),
    ...(row.partialFilterExpression ? { partialFilterExpression: row.partialFilterExpression } : {}),
    ...(row.expireAfterSeconds !== undefined ? { expireAfterSeconds: row.expireAfterSeconds } : {}) });
const evidence = (name, data) => fs.writeFileSync(path.join(process.env.TAMAR_EMAIL_QA_OUTPUT, name), JSON.stringify(data, null, 2));
let owner, capture, config, services, server, baseUrl, a, b, worker, legacyTicket;
async function graph(system, suffix, role = ROLES.ROOM_MANAGER) {
    const m = services.organization.managementService;
    const environment = await m.createEnvironment({ systemId: system._id, key: `independent-${suffix}`, name: `סקירה עצמאית ${suffix}` });
    const subEnvironment = await m.createSubEnvironment({ systemId: system._id, environmentId: environment._id, key: `sub-${suffix}`, name: `תת סביבה ${suffix}` });
    const room = await m.createRoom({ systemId: system._id, environmentId: environment._id, subEnvironmentId: subEnvironment._id, key: `room-${suffix}`, name: `חדר ${suffix}` });
    const subject = `independent-review-${suffix}`, personalNumber = suffix === 'a' ? '9200001' : '9200002';
    const user = await services.userRepository.create({ externalIdentity: { provider: config.auth.providerKey, subject }, personalNumber, displayName: `בוחן ${suffix}`, isActive: true });
    const result = { system, environment, subEnvironment, room, user, token: await signToken({ subject, personalNumber, displayName: user.displayName, email: `reviewer-${suffix}@example.test` }) };
    await addMembership(services, user, role, result); return result;
}
async function request(route, { token = a.token, method = 'GET', body } = {}) {
    const response = await fetch(baseUrl + route, { method, signal: AbortSignal.timeout(10000), headers: {
        ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(body !== undefined ? { 'Content-Type': 'application/json' } : {})
    }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
    return { status: response.status, body: await response.json() };
}
const input = (email = '', extra = {}) => ({ roomId: String(a.room._id), subject: 'פנייה לסקירת אחסון', description: 'Synthetic internal review description', priority: 'MEDIUM', clientRequestId: randomUUID(), fieldValues: { customerId: '00012345', phone: '0501234567', customerName: 'לקוח סינתטי', customerEmail: email }, ...extra });
async function create(email = '', extra = {}) { const result = await request('/api/tickets', { method: 'POST', body: input(email, extra) }); assert.equal(result.status, 201, JSON.stringify(result)); return result.body.data; }
async function envDb(graph = a) { return (await factory.modelForEnvironment('Ticket', graph.environment._id)).db.db; }
async function jobs(ticket) { return (await envDb()).collection('runtime').find({ recordKind: 'CUSTOMER_EMAIL', ticketId: new mongoose.Types.ObjectId(ticket.id) }).sort({ eventSequence: 1 }).toArray(); }
async function targets() { return [
    ...Object.entries(topology.DATABASES).map(([scope, database]) => ({ scope, database })),
    ...(await factory.connectionFor('management').db.collection('organizationRegistry').find({ recordKind: 'ENVIRONMENT' }).toArray()).map(row => ({ scope: 'environment', database: row.databaseName }))
]; }
async function storageSnapshot() {
    const result = {};
    for (const { database } of await targets()) {
        const db = mongoose.connection.getClient().db(database), collections = await db.listCollections().toArray();
        result[database] = {};
        for (const row of collections.sort((x, y) => x.name.localeCompare(y.name))) {
            const collection = db.collection(row.name);
            const documents = await collection.find().sort({ _id: 1 }).toArray();
            result[database][row.name] = { options: row.options, indexes: (await collection.listIndexes().toArray()).map(indexContract).sort((x, y) => x.name.localeCompare(y.name)),
                documentHash: createHash('sha256').update(mongoose.mongo.BSON.EJSON.stringify(documents)).digest('hex'), documentCount: documents.length };
        }
    }
    return result;
}
const documentState = snapshot => Object.fromEntries(Object.entries(snapshot).map(([db, collections]) => [db,
    Object.fromEntries(Object.entries(collections).map(([name, row]) => [name, { documentHash: row.documentHash, documentCount: row.documentCount }]))]));
async function assertPhysicalContracts() {
    const counts = [];
    for (const { scope, database } of await targets()) {
        const db = mongoose.connection.getClient().db(database), collections = await db.listCollections().toArray();
        assert.deepEqual(collections.map(row => row.name).sort(), [...topology.COLLECTIONS[scope]].sort());
        for (const row of collections) {
            assert.deepEqual(row.options.validator, topology.validatorFor(scope, row.name));
            assert.equal(row.options.validationLevel, 'strict'); assert.equal(row.options.validationAction, 'error');
            const actual = await db.collection(row.name).listIndexes().toArray();
            for (const expected of topology.getIndexContracts(scope)[row.name]) {
                const matched = actual.find(index => expected.name ? index.name === expected.name : JSON.stringify(index.key) === JSON.stringify(expected.key));
                assert.ok(matched, `${database}.${row.name} missing index ${expected.name || JSON.stringify(expected.key)}`);
                assert.deepEqual(indexContract(matched), indexContract({ ...expected, name: expected.name || matched.name }));
            }
        }
        counts.push({ scope, collections: collections.length });
    }
    return counts;
}
async function legacyRuntime() {
    const db = await envDb();
    assert.equal(await db.collection('runtime').countDocuments({ recordKind: 'CUSTOMER_EMAIL' }), 0, 'Only a notification-free historical fixture may be downgraded');
    const indexes = await db.collection('runtime').listIndexes().toArray();
    for (const index of indexes.filter(row => row.name.startsWith('customer_email_'))) await db.collection('runtime').dropIndex(index.name);
    await db.command({ collMod: 'runtime', validator: legacyValidator, validationLevel: 'strict', validationAction: 'error' });
}
async function cli(args, expectFailure = false) {
    assertTestIsolation();
    try {
        const result = await promisify(execFile)(process.execPath, ['tamar-server/scripts/upgrade-customer-email-storage.js', ...args, `--replica-set=${owner.replicaSet}`], {
            cwd: root, windowsHide: true, timeout: 15000, env: { ...process.env, TAMAR_CUSTOMER_EMAIL_UPGRADE_URI: owner.uri }
        });
        assert.equal(expectFailure, false, 'Guard should have rejected apply'); return JSON.parse(result.stdout);
    } catch (error) {
        if (!expectFailure) throw error;
        assert.equal(error.code, 1); assert.match(error.stderr, /Customer email storage check\/upgrade failed/); return { rejected: true, exitCode: error.code };
    }
}
async function disabledStartup() {
    assertTestIsolation();
    const port = await new Promise(resolve => { const socket = net.createServer(); socket.listen(0, '127.0.0.1', () => { const p = socket.address().port; socket.close(() => resolve(p)); }); });
    const env = { NODE_ENV: 'test', PORT: String(port), MONGODB_URI: owner.uri, MONGODB_DATABASE: 'tamar_management', LOG_LEVEL: 'error', CLIENT_ORIGINS: `http://127.0.0.1:${port}`,
        AUTH_MODE: 'access_token', TAMAR_AUTH_MODE: 'organizational-sso', SSO_ISSUER: 'https://sso.test.example/', SSO_AUDIENCE: 'api://tamar-test', SSO_JWKS_URI: 'https://sso.test.example/jwks',
        SSO_PROVIDER_KEY: 'test-sso', SSO_ALLOWED_ALGORITHMS: 'RS256', SSO_PERSONAL_NUMBER_CLAIM: 'personal_number', IDENTITY_SIGNING_KEY: 'disposable-independent-review-key-more-than-32-bytes',
        TAMAR_SLA_WORKER_MODE: 'external', CUSTOMER_EMAIL_MODE: 'disabled', SMTP_HOST: '127.0.0.1', SMTP_PORT: String(capture.port), SMTP_TLS_MODE: 'plain', SMTP_FROM: 'notifications@example.test',
        SMTP_USER: '', SMTP_PASSWORD: '', SMTP_CA_FILE: '', SMTP_REPLY_TO: '', SMTP_TLS_SERVERNAME: '', CUSTOMER_EMAIL_POLL_MS: '250', SMTP_DELIVERY_TIMEOUT_MS: '2000', CUSTOMER_EMAIL_LEASE_MS: '5000' };
    assert.equal(new URL(env.MONGODB_URI).hostname, '127.0.0.1'); assert.equal(env.CUSTOMER_EMAIL_MODE, 'disabled'); assert.equal(env.SMTP_HOST, '127.0.0.1');
    const child = require('./helpers/isolatedServer.cjs').startIsolatedServer(env);
    let log = '';
    child.stdout.on('data', chunk => { log += chunk; }); child.stderr.on('data', chunk => { log += chunk; });
    try {
        let ready = false;
        for (let index = 0; index < 100; index++) {
            if (child.exitCode !== null) throw Error(`Disabled server exited ${child.exitCode}: ${log}`);
            try { if ((await fetch(`http://127.0.0.1:${port}/api/health`, { signal: AbortSignal.timeout(300) })).ok) { ready = true; break; } } catch {}
            await pause(100);
        }
        assert.equal(ready, true, log); assert.equal((await cli(['--mode=check'])).ready, true);
    } finally {
        if (child.connected) child.send({ type: 'system:smoke-shutdown' });
        for (let index = 0; index < 100 && child.exitCode === null; index++) await pause(100);
        if (child.exitCode === null) { child.kill(); assert.fail('Disabled server failed its bounded graceful shutdown'); }
    }
    assert.equal(child.exitCode, 0); return { startupReady: true, exitCode: child.exitCode, mode: 'disabled' };
}
before(async () => {
    owner = assertTestIsolation();
    // Recheck the owned server before any fixture application write.
    const client = await new mongoose.mongo.MongoClient(owner.uri, { serverSelectionTimeoutMS: 5000 }).connect();
    try {
        const hello = await readReplicaStatus(client.db('admin')); const options = await client.db('admin').command({ getCmdLineOpts: 1 });
        assert.equal(hello.setName, owner.replicaSet); assert.equal(options.parsed.net.bindIp, '127.0.0.1'); assert.equal(options.parsed.net.port, owner.port);
        assert.equal(path.resolve(options.parsed.storage.dbPath), path.resolve(owner.dbPath));
        assert.equal((await client.db('admin').admin().listDatabases()).databases.filter(row => !['admin', 'config', 'local'].includes(row.name)).length, 0);
    } finally { await client.close(); }
    await initializeAuthKeys(); await connectTestDatabase(); capture = await createCapture();
    config = createTestConfig(); config.customerEmail = require('../src/modules/customerNotifications/config.js').readCustomerEmailConfig({ NODE_ENV: 'test', TAMAR_EMAIL_DOMAIN: '@example.test', CUSTOMER_EMAIL_MODE: 'capture', SMTP_HOST: '127.0.0.1', SMTP_PORT: String(capture.port), SMTP_TLS_MODE: 'plain', SMTP_FROM: 'notifications@example.test', CUSTOMER_EMAIL_POLL_MS: '250', SMTP_DELIVERY_TIMEOUT_MS: '2000', CUSTOMER_EMAIL_LEASE_MS: '5000' });
    assert.equal(config.customerEmail.host, '127.0.0.1');
    services = require('../src/infrastructure/bootstrap/createServiceContainer.js')({ config, logger }); services.auth.accessTokenVerifier = createVerifier(config.auth);
    const system = await services.organization.managementService.createSystem({ key: 'INDEPENDENT', name: 'מערכת סקירה עצמאית' });
    a = await graph(system, 'a'); b = await graph(system, 'b');
    server = require('../src/app.js')({ config, logger, services }).listen(0, '127.0.0.1'); await new Promise(resolve => server.once('listening', resolve)); baseUrl = `http://127.0.0.1:${server.address().port}`;
    worker = new (require('../src/modules/customerNotifications/CustomerNotificationWorker.js'))({ config: config.customerEmail, logger });
}, { timeout: 30000 });
after(async () => { await worker?.stop(); await capture?.close(); if (server) await new Promise(resolve => server.close(resolve)); await dropAndDisconnectTestDatabase(); }, { timeout: 20000 });

test('independent fresh provisioning creates every collection, validator and index', { timeout: 15000 }, async () => {
    const counts = await assertPhysicalContracts(); assert.deepEqual(counts.map(row => row.collections), [5, 8, 16, 16]);
    const db = await envDb(); await assert.rejects(db.collection('runtime').insertOne({ _id: 'bad-review', recordKind: 'CUSTOMER_EMAIL' }), error => error.code === 121);
    evidence('independent-fresh-storage.json', { counts, allPhysicalValidatorsAndIndexesVerified: true, invalidCustomerEmailRejected: true });
});

test('independent previous contract: check/guard failures write nothing; apply twice preserves data without retroactive intents', { timeout: 60000 }, async () => {
    legacyTicket = await create();
    // Explicit historical-fixture construction: the previous contract had no email intents.
    const db = await envDb(); await db.collection('runtime').deleteMany({ recordKind: 'CUSTOMER_EMAIL' });
    await db.collection('runtime').insertOne({ _id: 'historical-sla-review', recordKind: 'SLA_WORKER', syntheticPreservationMarker: 'unchanged' });
    await legacyRuntime(); const before = await storageSnapshot(); const checked = await cli(['--mode=check']);
    assert.equal(checked.ready, false); assert.deepEqual(await storageSnapshot(), before);
    const guards = [];
    for (const args of [ ['--mode=apply'], ['--mode=apply', '--maintenance-acknowledged'], ['--mode=apply', `--confirm-fingerprint=${checked.fingerprint}`], ['--mode=apply', '--confirm-fingerprint=incorrect', '--maintenance-acknowledged'] ]) {
        guards.push(await cli(args, true)); assert.deepEqual(await storageSnapshot(), before);
    }
    const upgraded = await cli(['--mode=apply', `--confirm-fingerprint=${checked.fingerprint}`, '--maintenance-acknowledged']); assert.equal(upgraded.after.ready, true);
    const afterFirst = await storageSnapshot(); assert.deepEqual(documentState(afterFirst), documentState(before));
    assert.equal(await db.collection('runtime').countDocuments({ recordKind: 'CUSTOMER_EMAIL' }), 0);
    const repeated = await cli(['--mode=apply', `--confirm-fingerprint=${upgraded.after.fingerprint}`, '--maintenance-acknowledged']); assert.equal(repeated.after.ready, true); assert.deepEqual(await storageSnapshot(), afterFirst);
    await cli(['--mode=apply', `--confirm-fingerprint=${checked.fingerprint}`, '--maintenance-acknowledged'], true); assert.deepEqual(await storageSnapshot(), afterFirst);
    const counts = await assertPhysicalContracts(); assert.deepEqual(await request(`/api/tickets/${legacyTicket.id}`).then(row => row.body.data), legacyTicket);
    evidence('independent-upgrade.json', { checkReadyBefore: false, checkChangedNothing: true, refusalCases: guards.length + 1, refusalExitCodes: [1, 1, 1, 1, 1], checkFingerprint: checked.fingerprint, readyAfter: true, repeatedApplyUnchanged: true, allDocumentHashesPreserved: true, retrospectiveIntents: 0, counts });
});

test('independent ordinary disabled server startup automatically upgrades old runtime schema and indexes', { timeout: 40000 }, async () => {
    await legacyRuntime(); const before = await storageSnapshot(); assert.equal((await cli(['--mode=check'])).ready, false);
    const messageCount = capture.messages.length, connections = capture.state.connections;
    const result = await disabledStartup(); const after = await storageSnapshot();
    assert.notDeepEqual(after[a.environment.databaseName].runtime.options, before[a.environment.databaseName].runtime.options);
    assert.deepEqual(documentState(after), documentState(before)); await assertPhysicalContracts();
    assert.equal(capture.messages.length, messageCount); assert.equal(capture.state.connections, connections);
    evidence('independent-disabled-startup.json', { ...result, legacyValidatorAutomaticallyReplaced: true, missingCustomerIndexesAutomaticallyCreated: true, allDocumentHashesPreserved: true, smtpConnections: 0, smtpMessages: 0, maintenanceAcknowledgementOrUpgradeFingerprintSupplied: false });
});

test('independent FAILED retry enforces current room authority, immutable body/scope, concurrency and three manual retries', { timeout: 25000 }, async () => {
    capture.state.mode = 'reject'; const ticket = await create('independent-retry@example.test'); const other = await create('independent-other@example.test'); await worker.runOnce();
    const [original] = await jobs(ticket), [otherJob] = await jobs(other); assert.equal(original.state, 'FAILED');
    const historyBefore = await request(`/api/tickets/${ticket.id}/history`);
    const route = `/api/tickets/${ticket.id}/customer-notifications/${original._id}/retry`;
    for (const token of [null, b.token]) { const denied = await request(route, { token, method: 'POST', body: {} }); assert.ok([401, 403, 404].includes(denied.status)); }
    const modifiedRecipient = await request(route, { method: 'POST', body: { recipient: 'alternate@example.test' } }); assert.equal(modifiedRecipient.status, 400);
    const mismatchedEvent = await request(`/api/tickets/${ticket.id}/customer-notifications/${otherJob._id}/retry`, { method: 'POST', body: {} }); assert.equal(mismatchedEvent.status, 409);
    const race = await Promise.all([1, 2].map(() => request(route, { method: 'POST', body: {} }))); assert.deepEqual(race.map(row => row.status).sort(), [200, 409]);
    let [row] = await jobs(ticket); assert.equal(row.manualRetryCount, 1); await worker.runOnce();
    for (const count of [2, 3]) { assert.equal((await request(route, { method: 'POST', body: {} })).status, 200); await worker.runOnce(); [row] = await jobs(ticket); assert.equal(row.state, 'FAILED'); assert.equal(row.manualRetryCount, count); }
    assert.equal((await request(route, { method: 'POST', body: {} })).status, 409);
    [row] = await jobs(ticket); assert.equal(row.attemptCount, 4); assert.equal((await jobs(ticket)).length, 1);
    for (const key of ['_id', 'messageId', 'recipient', 'eventId', 'eventType', 'eventSequence']) assert.equal(String(row[key]), String(original[key])); assert.deepEqual(row.snapshot, original.snapshot);
    assert.deepEqual((await request(`/api/tickets/${ticket.id}`)).body.data, ticket); assert.deepEqual(await request(`/api/tickets/${ticket.id}/history`), historyBefore);
    const dto = (await request(`/api/tickets/${ticket.id}/customer-notifications`)).body.data.notifications[0]; assert.equal(dto.canRetry, false);
    assert.equal(capture.messages.length, 0); evidence('independent-retry.json', { anonymousAndOtherRoomRejected: true, recipientChangeRejected: 400, wrongEventRejected: 409, simultaneousRetryStatuses: race.map(row => row.status).sort(), manualRetries: 3, attemptCount: row.attemptCount, fourthManualRetry: 409, immutableEventRecipientMessageIdSnapshot: true, businessTicketAndHistoryUnchanged: true, capturedMessages: 0, persistedJobFields: Object.keys(row).sort() });
});

test('independent replay fingerprint includes publish-and-close choice and closure summary', { timeout: 15000 }, async () => {
    const body = input('', { publishAndClose: true, closureSummary: 'סיכום סגירה סינתטי ראשון' });
    const created = await request('/api/tickets', { method: 'POST', body }); assert.equal(created.status, 201); assert.equal(created.body.data.status, 'CLOSED');
    for (const replacement of [{ ...body, closureSummary: 'סיכום סגירה סינתטי שונה' }, { ...body, publishAndClose: false, closureSummary: undefined }]) {
        const replay = await request('/api/tickets', { method: 'POST', body: replacement }); assert.equal(replay.status, 409, JSON.stringify(replay)); assert.equal(replay.body.error.code, 'TICKET_CREATION_RETRY_MISMATCH');
    }
    assert.equal((await jobs(created.body.data)).length, 2); evidence('independent-replay.json', { modifiedClosureSummary: 409, modifiedPublishAndClose: 409, stableInquiryId: created.body.data.id, notificationIntents: 2 });
});
