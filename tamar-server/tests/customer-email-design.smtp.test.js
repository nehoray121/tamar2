'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createCapture } = require('../../e2e/customer-email-notifications/smtp-capture.cjs');
const { decodeMessage, normalizeLines } = require('../../e2e/customer-email-design/mime.cjs');
const TicketService = require('../src/modules/tickets/services/TicketService.js');
const NotificationService = require('../src/modules/customerNotifications/CustomerNotificationService.js');
const Worker = require('../src/modules/customerNotifications/CustomerNotificationWorker.js');
const { readCustomerEmailConfig } = require('../src/modules/customerNotifications/config.js');
const { renderCustomerEmail } = require('../src/modules/customerNotifications/customerEmailTemplates.js');

// Repository adapter for component integration when Mongo is unavailable. This
// tests real lifecycle/service/worker/SMTP/MIME, not Mongo transaction durability.
const matches = (row, filter) => Object.entries(filter).every(([key, value]) => {
    if (key === '$or') return value.some(item => matches(row, item));
    if (key === '$expr') return row.attemptCount < row.maxAttempts;
    if (value && typeof value === 'object' && !(value instanceof Date)) return Object.entries(value).every(([op, operand]) =>
        op === '$in' ? operand.includes(row[key]) : op === '$lt' ? row[key] < operand : op === '$lte' ? row[key] <= operand : false);
    return row[key] === value;
});
function fixture(config) {
    let ticket, sequence = 0;
    const events = [], records = new Map(), session = { inTransaction: () => true };
    const update = (filter, changes, options = {}) => {
        let row = [...records.values()].find(item => matches(item, filter));
        if (!row && options.upsert) { row = structuredClone(changes.$setOnInsert); records.set(row._id, row); }
        if (!row) return null;
        Object.assign(row, changes.$set || {});
        for (const [key, value] of Object.entries(changes.$inc || {})) row[key] += value;
        return structuredClone(row);
    };
    const Model = { exists: async filter => [...records.values()].some(row => matches(row, filter)),
        updateOne: async (filter, changes, options) => ({ modifiedCount: update(filter, changes, options) ? 1 : 0 }),
        findOneAndUpdate: (filter, changes, options) => ({ lean: async () => update(filter, changes, options) }) };
    const notifications = new NotificationService({ config }); notifications.model = async () => Model;
    const service = new TicketService({
        transactionRunner: { run: work => work(session) },
        authorizationService: { resolveAccess: async () => ({}), canCreate: () => true, canView: () => true,
            canClose: () => true, actorRoleContext: () => 'ROOM_MANAGER' },
        organization: { integrityService: { resolveRoom: async () => ({ system: { _id: 'system', key: 'TAMAR' },
            environment: { _id: 'origin' }, subEnvironment: { _id: 'sub' }, room: { _id: 'room' } }) } },
        creationAssignmentService: { prepare: async (_actor, payload) => ticket?.creationRequestKey === payload.clientRequestId
            ? { previous: structuredClone(ticket) } : { requestKey: payload.clientRequestId } },
        sequenceRepository: { allocate: async () => ++sequence },
        ticketRepository: {
            create: async payload => { ticket = { ...payload, _id: '000000000000000000000301', storageEnvironmentId: 'origin' }; return { ...ticket, toObject: () => structuredClone(ticket) }; },
            findById: async () => structuredClone(ticket),
            close: async (_id, version, changes) => { if (ticket.version !== version) return null; ticket = { ...ticket, ...changes, version: version + 1 }; return structuredClone(ticket); }
        },
        historyRepository: { withTicketActors: async tickets => tickets, append: async payload => { const event = { ...payload, _id: `event-${events.length + 1}` }; events.push(event); return event; } },
        customerNotifications: notifications, realtimePublisher: { publish() {} },
        assigneeSummaryService: { forTicket: async () => [] }, capabilityService: { forTicket: () => ({}) }
    });
    return { service, notifications, Model, records };
}

test('synthetic create, close and replay through real services/worker produce exact v2 MIME over loopback SMTP', async t => {
    const capture = await createCapture(); t.after(() => capture.close());
    const config = readCustomerEmailConfig({ NODE_ENV: 'test', TAMAR_EMAIL_DOMAIN: '@example.test', CUSTOMER_EMAIL_MODE: 'capture', SMTP_HOST: '127.0.0.1',
        SMTP_PORT: String(capture.port), SMTP_TLS_MODE: 'plain', SMTP_FROM: 'notifications@example.test' });
    const worker = new Worker({ config, loadCustomerId: async job => job.ticketId === 'legacy-ticket' ? '000Legacy' : null }); t.after(() => worker.stop());
    const f = fixture(config);
    const body = { roomId: 'room', subject: 'Synthetic inquiry', description: 'PRIVATE_DESCRIPTION', priority: 'MEDIUM',
        clientRequestId: 'synthetic-design-check', fieldValues: { customerName: 'לקוח לדוגמה', customerId: ' 00Ab123456 ', phone: '0501234567' } };
    const opened = await f.service.create('operator', body);
    await f.service.create('operator', body);
    assert.equal(f.records.size, 1);
    const opening = [...f.records.values()][0]; assert.equal(opening.templateVersion, 2);
    await worker.process(f.Model, opening);
    await f.service.close('operator', opened.id, opened.version, 'PRIVATE_CLOSURE_SUMMARY');
    await assert.rejects(f.service.close('operator', opened.id, opened.version, 'PRIVATE_CLOSURE_SUMMARY'), { code: 'TICKET_ALREADY_CLOSED' });
    assert.equal(f.records.size, 2);
    const closure = [...f.records.values()][1]; await worker.process(f.Model, closure);
    await worker.process(f.Model, opening); await worker.process(f.Model, closure);
    assert.equal(capture.messages.length, 2);
    const evidence = [];
    for (const [index, job] of [...f.records.values()].entries()) {
        assert.equal(job.state, 'ACCEPTED'); assert.equal(job.attemptCount, 1);
        const expected = renderCustomerEmail({ eventType: job.eventType, snapshot: job.snapshot, templateVersion: job.templateVersion });
        const message = capture.messages[index], decoded = decodeMessage(message.raw);
        assert.equal(message.recipient, '00Ab123456@example.test');
        assert.ok(message.raw.replace(/\r\n[ \t]+/g, ' ').includes(`Message-ID: ${job.messageId}`));
        assert.equal(decoded.subject, expected.subject);
        assert.equal(normalizeLines(decoded.html), normalizeLines(expected.html));
        assert.equal(normalizeLines(decoded.text), normalizeLines(expected.text));
        assert.doesNotMatch(decoded.html + decoded.text, /PRIVATE_/);
        evidence.push({ eventType: job.eventType, templateVersion: job.templateVersion, subject: decoded.subject,
            exactHtml: true, exactText: true, stableMessageId: true, attempts: job.attemptCount, recipient: message.recipient });
        if (process.env.TAMAR_EMAIL_DESIGN_OUTPUT) fs.writeFileSync(path.join(process.env.TAMAR_EMAIL_DESIGN_OUTPUT, `captured-${job.eventType.toLowerCase()}.eml`), message.raw);
    }
    // Delayed legacy job uses the original version even after v2 became default.
    const legacy = { ...structuredClone(opening), _id: 'legacy-job', ticketId: 'legacy-ticket', templateVersion: 1,
        state: 'QUEUED', attemptCount: 0, nextAttemptAt: new Date(), messageId: '<legacy@customer-notifications.invalid>' };
    f.records.set(legacy._id, legacy); await worker.process(f.Model, legacy);
    assert.equal(capture.messages.length, 3);
    const old = renderCustomerEmail({ eventType: legacy.eventType, snapshot: legacy.snapshot, templateVersion: 1 });
    assert.equal(capture.messages[2].recipient, '000Legacy@example.test');
    const oldDecoded = decodeMessage(capture.messages[2].raw);
    assert.equal(normalizeLines(oldDecoded.html), normalizeLines(old.html));
    assert.equal(normalizeLines(oldDecoded.text), normalizeLines(old.text));
    if (process.env.TAMAR_EMAIL_DESIGN_OUTPUT) fs.writeFileSync(path.join(process.env.TAMAR_EMAIL_DESIGN_OUTPUT, 'smtp-results.json'), JSON.stringify({
        passed: true, realSmtpCapture: true, loopbackOnly: true, realTicketService: true, realNotificationService: true, realWorker: true,
        persistence: 'synthetic in-memory repository; this component test does not verify MongoDB transaction durability',
        duplicateCreateAndClosePreserved: true, legacyV1Captured: true, messages: evidence, externalEmailSent: false
    }, null, 2));
});
