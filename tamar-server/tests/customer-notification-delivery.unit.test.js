'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { ObjectId } = require('mongoose').mongo;
const { normalizeCustomerEmail, maskEmail } = require('../src/modules/customerNotifications/emailAddress.js');
const { readCustomerEmailConfig } = require('../src/modules/customerNotifications/config.js');
const { classifySmtpError } = require('../src/modules/customerNotifications/SmtpTransport.js');
const CustomerNotificationService = require('../src/modules/customerNotifications/CustomerNotificationService.js');
const { notificationIdentity } = CustomerNotificationService;
const CustomerNotificationWorker = require('../src/modules/customerNotifications/CustomerNotificationWorker.js');
const { backoffMs } = CustomerNotificationWorker;
const topology = require('../src/infrastructure/database/topology.js');
const config = readCustomerEmailConfig({ NODE_ENV: 'test', TAMAR_EMAIL_DOMAIN: '@example.test', CUSTOMER_EMAIL_MODE: 'capture', SMTP_HOST: '127.0.0.1', SMTP_TLS_MODE: 'plain', SMTP_FROM: 'relay@example.test' });
const ticket = () => ({ _id: new ObjectId(), storageEnvironmentId: new ObjectId(), systemId: new ObjectId(), environmentId: new ObjectId(), currentRoomId: new ObjectId(),
    ticketNumber: 'SYNTHETIC-42', fieldValues: { customerEmail: 'customer@example.test', customerName: 'לקוח בדיקה', customerId: 's001234', other: 'internal-secret' }, description: 'internal description', closureSummary: 'internal summary' });
test('email validator permits one practical address and preserves local case', () => {
    for (const value of [undefined, '', '   ']) assert.equal(normalizeCustomerEmail(value), '');
    assert.equal(normalizeCustomerEmail(' Case.Test+tag@INTERNAL '), 'Case.Test+tag@INTERNAL');
    assert.equal(normalizeCustomerEmail('a@organization.example'), 'a@organization.example');
    for (const value of [null, 1, {}, 'a@example.test\r\nBcc:bad@example.test', '\ta@example.test', 'A <a@example.test>', 'a@example.test,b@example.test', 'a@example.test;b@example.test', 'a..b@example.test', '.a@example.test', 'a@-example.test', 'a@ex..test', 'א@example.test', `${'x'.repeat(65)}@example.test`]) assert.equal(normalizeCustomerEmail(value), null, String(value));
    assert.equal(maskEmail('synthetic@example.test'), 's***@e***');
});
test('safe disabled default and server-only relay options', () => {
    assert.equal(readCustomerEmailConfig({ NODE_ENV: 'test' }).mode, 'disabled');
    assert.equal(readCustomerEmailConfig({ TAMAR_EMAIL_DOMAIN: '@example.test', CUSTOMER_EMAIL_MODE: 'smtp' }).configurationError, 'SMTP_CONFIGURATION_INVALID');
    assert.throws(() => readCustomerEmailConfig({ TAMAR_EMAIL_DOMAIN: '@example.test', CUSTOMER_EMAIL_MODE: 'smtp', SMTP_TLS_MODE: 'plain' }), /requires TLS/);
    assert.throws(() => readCustomerEmailConfig({ NODE_ENV: 'production', CUSTOMER_EMAIL_MODE: 'capture', SMTP_HOST: '127.0.0.1' }), /outside production/);
    assert.throws(() => readCustomerEmailConfig({ TAMAR_EMAIL_DOMAIN: '@example.test', CUSTOMER_EMAIL_MODE: 'capture', SMTP_HOST: 'remote.example' }), /loopback/);
    assert.throws(() => readCustomerEmailConfig({ TAMAR_EMAIL_DOMAIN: '@example.test', CUSTOMER_EMAIL_LEASE_MS: '2000' }), /must exceed/);
    assert.equal(readCustomerEmailConfig({ TAMAR_EMAIL_DOMAIN: '@example.test', CUSTOMER_EMAIL_MODE: 'smtp', SMTP_HOST: 'relay.internal', SMTP_FROM: 'noreply@internal' }).configurationError, null);
    assert.equal(readCustomerEmailConfig({ TAMAR_EMAIL_DOMAIN: '@example.test', CUSTOMER_EMAIL_MODE: 'smtp', SMTP_HOST: 'relay.internal', SMTP_FROM: 'noreply@internal', SMTP_USER: 'user' }).configurationError, 'SMTP_CONFIGURATION_INVALID');
});
test('transport diagnostics distinguish explicit rejection, unknown acknowledgement and pre-send failure without raw response', () => {
    const raw = { responseCode: 450, response: 'private recipient and password', code: 'EENVELOPE' };
    assert.deepEqual(classifySmtpError(raw, true), { code: 'SMTP_TEMPORARY_REJECTION', permanent: false, responseCode: 450 });
    assert.equal(classifySmtpError({ responseCode: 550 }, true).permanent, true);
    assert.equal(classifySmtpError({ code: 'EAUTH' }).code, 'SMTP_AUTHENTICATION_FAILED');
    assert.equal(classifySmtpError({ code: 'ETIMEDOUT' }, true).unknown, true);
    assert.equal(classifySmtpError({ code: 'ECONNRESET' }, true).unknown, true);
    assert.equal(classifySmtpError({ code: 'ETIMEDOUT' }, false).permanent, false);
    assert.equal(classifySmtpError({ code: 'SELF_SIGNED_CERT_IN_CHAIN' }).permanent, true);
    assert.equal(JSON.stringify(classifySmtpError(raw)).includes('private'), false);
});
test('stable business transition identity permits future legitimate closure', () => {
    const input = { ticketId: new ObjectId(), eventType: 'CLOSED', eventSequence: 2 };
    assert.deepEqual(notificationIdentity(input), notificationIdentity({ ...input }));
    assert.notEqual(notificationIdentity(input).id, notificationIdentity({ ...input, eventSequence: 4 }).id);
    assert.notEqual(notificationIdentity(input).messageId, notificationIdentity({ ...input, eventType: 'OPENED' }).messageId);
});
test('atomic enqueue requires session and snapshots only customer-safe fields', async () => {
    const service = new CustomerNotificationService({ config });
    const writes = [];
    service.model = async () => ({ async updateOne(...args) { writes.push(args); } });
    const input = { ticket: ticket(), eventType: 'CLOSED', eventId: new ObjectId(), eventSequence: 2, eventAt: new Date('2026-10-10T12:00:00Z') };
    await assert.rejects(service.enqueue(input), { code: 'CUSTOMER_EMAIL_TRANSACTION_REQUIRED' });
    const session = { inTransaction: () => true };
    await service.enqueue({ ...input, session });
    const document = writes[0][1].$setOnInsert;
    assert.equal(writes[0][2].session, session);
    assert.equal(document.recipient, 's001234@example.test');
    assert.equal(document.snapshot.customerName, 'לקוח בדיקה');
    assert.equal(document.snapshot.eventAt.toISOString(), '2026-10-10T12:00:00.000Z');
    assert.equal(document.state, 'QUEUED');
    assert.equal(JSON.stringify(document).includes('internal-secret'), false);
    assert.equal(JSON.stringify(document).includes('internal summary'), false);
    input.ticket.fieldValues.customerEmail = 'later@example.test';
    assert.equal(document.recipient, 's001234@example.test');
});
test('disabled and missing-recipient events are terminal skipped records', async () => {
    const service = new CustomerNotificationService({ config: { ...config, mode: 'disabled' } });
    const documents = [];
    service.model = async () => ({ async updateOne(filter, update) { documents.push(update.$setOnInsert); } });
    const value = ticket();
    const base = { ticket: value, eventType: 'OPENED', eventId: new ObjectId(), eventSequence: 1, eventAt: new Date(), session: { inTransaction: () => true } };
    await service.enqueue(base);
    assert.equal(documents[0].state, 'SKIPPED'); assert.equal(documents[0].skipReason, 'DELIVERY_DISABLED');
    delete value.fieldValues.customerId;
    await service.enqueue(base);
    assert.equal(documents[1].skipReason, 'MISSING_RECIPIENT'); assert.equal(documents[1].nextAttemptAt, null);
});
test('status masks addresses and never exposes raw payload or message content', () => {
    const service = new CustomerNotificationService({ config });
    const source = { _id: 'notification', recipient: 'customer@example.test', state: 'FAILED', manualRetryCount: 0, deliveryMode: 'capture', snapshot: { secret: 'internal' }, messageId: 'hidden', leaseOwner: 'hidden' };
    const dto = service.toDto(source);
    assert.equal(dto.recipient, undefined); assert.equal(dto.recipientMasked, 'c***@e***');
    assert.equal(dto.snapshot, undefined); assert.equal(dto.leaseOwner, undefined); assert.equal(dto.retryable, true);
    for (const state of ['ACCEPTED', 'UNKNOWN', 'SKIPPED', 'QUEUED']) assert.equal(service.toDto({ ...source, state }).retryable, false);
    assert.equal(service.toDto({ ...source, manualRetryCount: 3 }).retryable, false);
    assert.equal(service.toDto(source, { includeRecipient: true }).recipient, source.recipient);
});
test('fresh topology has the expected collections and typed durable outbox constraints', () => {
    assert.deepEqual(Object.values(topology.COLLECTIONS).map(rows => rows.length), [5, 8, 16]);
    const validator = topology.validatorFor('environment', 'runtime');
    assert.deepEqual(validator.$jsonSchema.properties.recordKind.enum, ['SLA_WORKER', 'CUSTOMER_EMAIL']);
    assert.equal(validator.$jsonSchema.oneOf[1].additionalProperties, false);
    const indexes = topology.getIndexContracts('environment').runtime;
    assert.ok(indexes.some(row => row.name === 'customer_email_dedup_v1' && row.unique));
    assert.ok(indexes.some(row => row.name === 'customer_email_single_flight_v1' && row.unique));
    assert.ok(indexes.every(row => row.expireAfterSeconds === undefined));
    assert.ok(indexes.every(row => row.partialFilterExpression.recordKind === 'CUSTOMER_EMAIL'));
});
test('lease recovery quarantines uncertain attempts and never requeues them', async () => {
    const worker = new CustomerNotificationWorker({ config, transport: {} });
    let write;
    await worker.recover({ async updateMany(...args) { write = args; } }, new Date());
    assert.equal(write[0].state, 'IN_FLIGHT'); assert.equal(write[1].$set.state, 'UNKNOWN');
    assert.equal(write[1].$set.nextAttemptAt, null);
});
test('bounded exponential retry and database acknowledgement failure do not trigger resend', async () => {
    assert.equal(backoffMs(1, config), 30000); assert.equal(backoffMs(10, config), config.retryMaxMs);
    let sends = 0, writes = 0;
    const worker = new CustomerNotificationWorker({ config, loadCustomerId: async () => 's001234', transport: { async send() { sends++; } } });
    worker.claim = async () => ({ _id: 'synthetic', deliveryMode: 'capture', attemptCount: 1, maxAttempts: 3,
        eventType: 'OPENED', templateVersion: 1, snapshot: { ticketNumber: 'SYNTHETIC-42', status: 'OPEN', eventAt: new Date() } });
    await assert.rejects(worker.process({ async updateOne() { writes++; throw new Error('lost database acknowledgement'); } }, {}));
    assert.equal(sends, 1); assert.equal(writes, 1);
});
test('unknown SMTP result is terminal while explicit transient errors retry only within budget', async () => {
    for (const [error, attemptCount, expectedState] of [
        [{ code: 'SMTP_OUTCOME_UNKNOWN', unknown: true }, 1, 'UNKNOWN'],
        [{ code: 'SMTP_TEMPORARY_REJECTION', permanent: false, responseCode: 450 }, 1, 'RETRY'],
        [{ code: 'SMTP_TEMPORARY_REJECTION', permanent: false, responseCode: 450 }, 3, 'FAILED'],
        [{ code: 'SMTP_PERMANENT_REJECTION', permanent: true, responseCode: 550 }, 1, 'FAILED']
    ]) {
        const worker = new CustomerNotificationWorker({ config, loadCustomerId: async () => 's001234', transport: { async send() { throw error; } } });
        worker.claim = async () => ({ _id: 'synthetic', deliveryMode: 'capture', attemptCount, maxAttempts: 3,
            eventType: 'OPENED', templateVersion: 1, snapshot: { ticketNumber: 'SYNTHETIC-42', status: 'OPEN', eventAt: new Date() } });
        let write;
        await worker.process({ async updateOne(filter, update) { write = update.$set; return { modifiedCount: 1 }; } }, {});
        assert.equal(write.state, expectedState);
        assert.equal(write.nextAttemptAt instanceof Date, expectedState === 'RETRY');
    }
});
test('blocked earlier event rotates pending work rather than starving unrelated inquiries', async () => {
    const worker = new CustomerNotificationWorker({ config, transport: {} });
    let write;
    const result = await worker.claim({ async exists() { return { _id: 'earlier-unknown' }; }, async updateOne(filter, update) { write = update.$set; } }, { _id: 'pending', ticketId: new ObjectId(), eventSequence: 2, eventType: 'CLOSED' });
    assert.equal(result, null); assert.ok(write.nextAttemptAt.getTime() > Date.now());
});
test('worker bounds concurrency across inquiries and serializes each lifecycle group', async () => {
    const factory = require('../src/infrastructure/database/modelFactory.js');
    const workerPath = require.resolve('../src/modules/customerNotifications/CustomerNotificationWorker.js');
    const originalModule = require.cache[workerPath];
    const original = { withDatabaseContext: factory.withDatabaseContext, registryRows: factory.registryRows, modelForEnvironment: factory.modelForEnvironment };
    const candidates = [
        { _id: 'a-close', ticketId: 'a', eventSequence: 2, eventType: 'CLOSED' },
        { _id: 'b-open', ticketId: 'b', eventSequence: 1, eventType: 'OPENED' },
        { _id: 'a-open', ticketId: 'a', eventSequence: 1, eventType: 'OPENED' },
        { _id: 'c-open', ticketId: 'c', eventSequence: 1, eventType: 'OPENED' },
        { _id: 'b-close', ticketId: 'b', eventSequence: 2, eventType: 'CLOSED' }
    ];
    const query = { sort() { return this; }, limit() { return this; }, maxTimeMS() { return this; }, async lean() { return candidates; } };
    try {
        factory.withDatabaseContext = async (context, work) => work();
        factory.registryRows = async () => [{ _id: 'synthetic-environment' }];
        factory.modelForEnvironment = async () => ({ find() { return query; } });
        delete require.cache[workerPath];
        const IsolatedWorker = require(workerPath);
        const worker = new IsolatedWorker({ config: { ...config, concurrency: 2 }, transport: {} });
        worker.recover = async () => {};
        const activeTickets = new Set(), observed = [];
        let peak = 0;
        worker.process = async (Model, candidate) => {
            assert.equal(activeTickets.has(candidate.ticketId), false, 'one active attempt per inquiry');
            activeTickets.add(candidate.ticketId); peak = Math.max(peak, activeTickets.size);
            observed.push(candidate._id);
            await new Promise(resolve => setTimeout(resolve, 3));
            activeTickets.delete(candidate.ticketId); return 1;
        };
        const result = await worker.runOnce();
        assert.equal(result.processed, 5); assert.equal(peak, 2);
        assert.ok(observed.indexOf('a-open') < observed.indexOf('a-close'));
        assert.ok(observed.indexOf('b-open') < observed.indexOf('b-close'));
    } finally {
        Object.assign(factory, original); require.cache[workerPath] = originalModule;
    }
});

test('server validates the suffix and derives a mailbox without converting or folding the identifier', () => {
    const { recipientEmail } = require('../src/modules/customerNotifications/emailAddress.js');
    for (const domain of ['', 'missing-at', '@bad..host', '@bad host', '@x@host']) {
        assert.throws(() => readCustomerEmailConfig({ NODE_ENV: 'production', TAMAR_EMAIL_DOMAIN: domain }), /TAMAR_EMAIL_DOMAIN/);
    }
    for (const domain of ['@ONE.test', '@another.test']) {
        const config = readCustomerEmailConfig({ NODE_ENV: 'development', CUSTOMER_EMAIL_MODE: 'disabled', TAMAR_EMAIL_DOMAIN: domain });
        assert.equal(config.mode, 'smtp');
        assert.equal(recipientEmail(' 00aBc12345 ', config.domain), '00aBc12345' + domain);
        for (const invalid of [null, 123, '12345678901', 'a@evil', '']) assert.equal(recipientEmail(invalid, domain), null);
        assert.equal(recipientEmail('a123', domain, /^[0-9]+$/u), null);
    }
    assert.throws(() => readCustomerEmailConfig({ NODE_ENV: 'test', CUSTOMER_EMAIL_MODE: 'smtp' }), /loopback capture/);
});

test('on-behalf IT-Zi intake retains the claimed customer personal number and its leading zeros', () => {
    const { validatePayload } = require('../src/modules/itzi/validation.js');
    const { sourceValues } = require('../src/modules/itzi/ItziService.js');
    const id = '12345678-1234-4123-8123-123456789abc';
    const body = { schemaVersion: 2, ou: '01', reportedAt: '2026-11-17T00:00:00Z', externalRequestId: id, subject: 'Example', description: 'Example',
        priority: 'LOW', submission: { mode: 'ON_BEHALF', deviceRelationship: 'UNKNOWN', diagnosticsSource: 'NOT_COLLECTED' },
        requester: { claimedPersonalNumber: ' 00aB123456 ', displayName: 'Customer' } };
    assert.equal(sourceValues(validatePayload(body, id)).customerId, '00aB123456');
    body.requester.claimedPersonalNumber = '12345678901';
    assert.throws(() => validatePayload(body, id), { code: 'INVALID_ITZI_FIELD' });
    assert.doesNotThrow(() => validatePayload(body, id, { legacyReplay: true }));
});
