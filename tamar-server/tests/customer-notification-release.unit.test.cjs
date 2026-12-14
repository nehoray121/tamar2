'use strict';
// Real inquiry and notification services with a controlled model and mail mock.
const test = require('node:test');
const assert = require('node:assert/strict');
const TicketService = require('../src/modules/tickets/services/TicketService.js');
const NotificationService = require('../src/modules/customerNotifications/CustomerNotificationService.js');
const Worker = require('../src/modules/customerNotifications/CustomerNotificationWorker.js');
const { DEFAULTS } = require('../src/modules/customerNotifications/config.js');
const id = value => value.toString(16).padStart(24, '0');
const defer = () => { let resolve; const promise = new Promise(done => { resolve = done; }); return { promise, resolve }; };
const matches = (row, filter) => Object.entries(filter).every(([key, value]) => {
    if (key === '$or') return value.some(part => matches(row, part));
    if (key === '$expr') return row.attemptCount < row.maxAttempts;
    if (value && typeof value === 'object' && !(value instanceof Date)) return Object.entries(value).every(([op, operand]) =>
        op === '$in' ? operand.includes(row[key]) : op === '$lt' ? row[key] < operand : op === '$lte' ? row[key] <= operand : false);
    return row[key] === value;
});
function fixture(mode = 'disabled', sendEmail = async () => true) {
    let now = new Date('2026-10-12T11:00:00Z');
    const config = { ...DEFAULTS, mode };
    let state = { tickets: new Map(), records: new Map(), history: [], sequence: 0, realtime: [] };
    const session = { inTransaction: () => true };
    const update = (filter, changes, options = {}) => {
        let row = [...state.records.values()].find(item => matches(item, filter));
        if (!row && options.upsert) { row = structuredClone(changes.$setOnInsert); state.records.set(row._id, row); }
        if (!row) return null;
        Object.assign(row, changes.$set || {});
        for (const [key, value] of Object.entries(changes.$inc || {})) row[key] += value;
        return structuredClone(row);
    };
    const query = (filter, one) => ({ session() { return this; }, sort() { return this; }, limit() { return this; },
        async lean() { const rows = [...state.records.values()].filter(row => matches(row, filter)); return structuredClone(one ? rows[0] || null : rows); } });
    const Model = {
        exists: async filter => [...state.records.values()].some(row => matches(row, filter)),
        updateOne: async (filter, changes, options) => ({ modifiedCount: update(filter, changes, options) ? 1 : 0 }),
        updateMany: async (filter, changes) => { const rows = [...state.records.values()].filter(row => matches(row, filter)); for (const row of rows) update({ _id: row._id }, changes); return { modifiedCount: rows.length }; },
        findOneAndUpdate: (filter, changes, options) => ({ lean: async () => update(filter, changes, options) }),
        findOne: filter => query(filter, true), find: filter => query(filter, false)
    };
    const notifications = new NotificationService({ config, clock: () => now,
        loadSettings: async () => ({ defaultEmailDomain: 'example.test', fromAddress: 'synthetic@example.test', replyTo: 'reply@example.test' })
    }); notifications.model = async () => Model;
    const tickets = new TicketService({
        transactionRunner: { async run(work) { const before = structuredClone(state); try { return await work(session); } catch (error) { state = before; throw error; } } },
        authorizationService: { resolveAccess: async () => ({}), canCreate: () => true, canView: () => true, canClose: () => true, actorRoleContext: () => 'ROOM_MANAGER' },
        organization: { integrityService: { resolveRoom: async () => ({ system: { _id: id(1), key: 'SYN' }, environment: { _id: id(2) }, subEnvironment: { _id: id(3) }, room: { _id: id(4) } }) } },
        creationAssignmentService: { prepare: async (_actor, payload) => {
            const previous = [...state.tickets.values()].find(row => row.creationRequestKey === payload.clientRequestId);
            return previous ? { previous: structuredClone(previous) } : { requestKey: payload.clientRequestId };
        } },
        sequenceRepository: { allocate: async () => ++state.sequence },
        ticketRepository: {
            create: async payload => { const row = { ...payload, _id: id(100 + state.sequence), storageEnvironmentId: id(2) }; state.tickets.set(row._id, row); return { ...row, toObject: () => structuredClone(row) }; },
            findById: async ticketId => structuredClone(state.tickets.get(ticketId)),
            close: async (ticketId, version, changes) => {
                const row = state.tickets.get(ticketId); if (row.version !== version) return null;
                Object.assign(row, changes, { version: version + 1 }); return structuredClone(row);
            }
        },
        historyRepository: { withTicketActors: async tickets => tickets, append: async (payload, options) => { assert.equal(options.session, session); const event = { ...payload, _id: id(1000 + state.history.length) }; state.history.push(event); return event; } },
        customerNotifications: notifications, realtimePublisher: { publish: (...event) => state.realtime.push(event) },
        assigneeSummaryService: { forTicket: async () => [] }, capabilityService: { forTicket: () => ({}) }
    });
    const worker = new Worker({ config, clock: () => now, sendEmail });
    const create = key => tickets.create(id(8), { roomId: id(4), subject: 'Synthetic inquiry', description: 'PRIVATE', priority: 'MEDIUM', clientRequestId: key,
        fieldValues: { customerId: '00012345', phone: '0501234567', customerName: 'לקוח בדיקה', customerEmail: 'synthetic-customer@example.test' } });
    const rows = ticketId => [...state.records.values()].filter(row => row.ticketId === ticketId);
    return { config, Model, notifications, tickets, worker, create, rows, state: () => state, advance: ms => { now = new Date(now.getTime() + ms); } };
}

test('default-disabled create and close still commit normal inquiry/history with terminal skipped email intents', async () => {
    let sends = 0; const f = fixture('disabled', async () => { sends++; });
    assert.equal(f.config.mode, 'disabled');
    const opened = await f.create('disabled-lifecycle');
    const closed = await f.tickets.close(id(8), opened.id, opened.version, 'Synthetic closure');
    assert.equal(closed.status, 'CLOSED'); assert.equal(closed.version, 2);
    const rows = f.rows(opened.id);
    assert.deepEqual(rows.map(row => [row.eventType, row.state, row.skipReason]), [['OPENED', 'SKIPPED', 'DELIVERY_DISABLED'], ['CLOSED', 'SKIPPED', 'DELIVERY_DISABLED']]);
    for (const row of rows) await f.worker.process(f.Model, row);
    assert.equal(sends, 0); assert.deepEqual(f.state().history.map(event => event.eventType), ['TICKET_CREATED', 'TICKET_CLOSED']);
    assert.equal((await f.notifications.listForTicket({ ticket: f.state().tickets.get(opened.id) })).length, 2);
});

test('UNKNOWN cannot be retried and later distinct lifecycle emails still run', async () => {
    let sends = 0;
    const f = fixture('external', async () => { if (++sends === 1) throw new Error('ambiguous'); return true; });
    const opened = await f.create('ambiguous-opening'); await f.worker.process(f.Model, f.rows(opened.id)[0]);
    assert.equal(f.rows(opened.id)[0].state, 'UNKNOWN');
    const closed = await f.tickets.close(id(8), opened.id, opened.version, 'Safe close despite mail uncertainty');
    assert.equal(closed.status, 'CLOSED');
    const closure = f.rows(opened.id)[1]; assert.equal(closure.state, 'QUEUED');
    assert.equal(await f.worker.process(f.Model, closure), 1);
    assert.equal(closure.attemptCount, 1); assert.equal(closure.state, 'ACCEPTED');
    const other = await f.create('unrelated-opening'); await f.worker.process(f.Model, f.rows(other.id)[0]);
    assert.equal(f.rows(other.id)[0].state, 'ACCEPTED'); assert.equal(sends, 3);
    const ticket = f.state().tickets.get(opened.id), before = structuredClone(f.rows(opened.id)[0]);
    await assert.rejects(f.notifications.retry({ ticket, notificationId: before._id }), { statusCode: 409, code: 'CUSTOMER_EMAIL_RETRY_NOT_ALLOWED' });
    assert.deepEqual(f.rows(opened.id)[0], before); assert.equal(f.notifications.toDto(before).retryable, false);
    const status = await f.notifications.listForTicket({ ticket });
    assert.deepEqual(status.map(row => row.state), ['UNKNOWN', 'ACCEPTED']);
});

test('known transient failures are retried with bounded backoff and sanitized attempt records', async () => {
    const audit = [];
    const f = fixture('external');
    const temporary = { state: 'RETRY', code: 'SMTP_TEMPORARY_REJECTION', responseCode: 451, response: 'PRIVATE relay text' };
    const worker = new Worker({ config: f.config, clock: () => now, sendEmail: async () => temporary,
        logger: { info: (event, data) => audit.push({ event, ...data }) } });
    let now = new Date('2026-10-12T11:00:00Z');
    const opened = await f.create('retry-bound');
    const [row] = f.rows(opened.id);
    for (let attempt = 1; attempt <= 3; attempt++) {
        assert.equal(await worker.process(f.Model, row), 1);
        assert.equal(row.attemptCount, attempt);
        assert.equal(row.lastResponseCode, 451);
        assert.equal(row.state, attempt < 3 ? 'RETRY' : 'FAILED');
        if (attempt < 3) {
            assert.equal(await worker.process(f.Model, row), 0);
            now = row.nextAttemptAt;
        }
    }
    assert.equal(await worker.process(f.Model, row), 0);
    const attempts = audit.filter(line => line.event === 'customer_email.attempt.completed');
    assert.deepEqual(attempts.map(line => line.state), ['RETRY', 'RETRY', 'FAILED']);
    assert.equal(new Set(attempts.map(line => line.requestId)).size, 3);
    assert.ok(attempts.every(line => line.ticketId === opened.id && line.startedAt && line.completedAt && Number.isFinite(line.durationMs)));
    assert.doesNotMatch(JSON.stringify(audit), /example\.test|PRIVATE/);
});

test('expired-lease recovery fences a late provider acceptance and never automatically resends UNKNOWN', async () => {
    const entered = defer(), release = defer(); let sends = 0;
    const f = fixture('external', async () => { sends++; entered.resolve(); await release.promise; return true; });
    const opened = await f.create('late-acceptance'); const original = f.rows(opened.id)[0];
    const delivery = f.worker.process(f.Model, original); await entered.promise;
    assert.equal(f.rows(opened.id)[0].state, 'IN_FLIGHT'); f.advance(f.config.leaseMs + 1);
    await f.worker.recover(f.Model, new Date('2026-10-12T11:10:00Z'));
    release.resolve(); await delivery;
    const row = f.rows(opened.id)[0]; assert.equal(row.state, 'UNKNOWN'); assert.equal(row.lastErrorCode, 'EMAIL_INTEGRATION_LEASE_EXPIRED'); assert.equal(row.attemptCount, 1);
    assert.equal(await f.worker.process(f.Model, row), 0); assert.equal(sends, 1);
    assert.equal(row.messageId, original.messageId); assert.equal(row.recipient, original.recipient);
});

test('outbound payload uses existing HTML and only true confirms delivery; concurrent workers claim one event', async () => {
    const requests = [];
    const f = fixture('external', async payload => { requests.push(payload); return true; });
    const opened = await f.create('payload');
    assert.equal(requests.length, 0);
    const row = f.rows(opened.id)[0];
    const other = new Worker({ config: f.config, sendEmail: async payload => { requests.push(payload); return true; },
        clock: () => new Date('2026-10-12T11:00:00Z') });
    await Promise.all([f.worker.process(f.Model, row), other.process(f.Model, row)]);
    assert.equal(requests.length, 1);
    const { html, subject, ...envelope } = requests[0];
    assert.match(html, /dir="rtl"/);
    assert.match(subject, /\S/);
    assert.equal(html.includes('PRIVATE'), false);
    assert.deepEqual(envelope, { from: 'synthetic@example.test', to: '00012345@example.test', cc: [], bcc: [], replyTo: 'reply@example.test', attachments: [] });
    assert.equal(f.rows(opened.id)[0].state, 'ACCEPTED');
});

test('false and undefined keep the inquiry committed and record no successful send', async () => {
    for (const [sendEmail, expected] of [[async () => false, 'FAILED'], [async () => undefined, 'UNKNOWN']]) {
        const f = fixture('external');
        const worker = new Worker({ config: f.config, sendEmail, clock: () => new Date('2026-10-12T11:00:00Z') });
        const opened = await f.create(expected);
        const closed = await f.tickets.close(id(8), opened.id, opened.version, 'Already committed');
        await worker.process(f.Model, f.rows(opened.id)[0]);
        assert.equal(closed.status, 'CLOSED');
        assert.equal(f.rows(opened.id)[0].state, expected);
        assert.equal(f.rows(opened.id)[0].acceptedAt, null);
    }
});

test('disabled-mode operator retry remains forbidden and cannot silently enable queued customer delivery', async () => {
    let sends = 0; const f = fixture('disabled', async () => { sends++; });
    const opened = await f.create('disabled-retry'), row = f.rows(opened.id)[0];
    await assert.rejects(f.notifications.retry({ ticket: f.state().tickets.get(opened.id), notificationId: row._id }), { code: 'CUSTOMER_EMAIL_DISABLED_OR_UNCONFIGURED' });
    assert.equal(row.state, 'SKIPPED'); assert.equal(sends, 0);
});
