'use strict';

const assert = require('node:assert/strict');
const { after, before, test } = require('node:test');
const { randomUUID } = require('node:crypto');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const path = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');
const db = require('./helpers/testDatabase.js');
const { application, createFixture, id, request } = require('../../e2e/itzi/fixture.cjs');
const { createCapture } = require('../../e2e/customer-email-notifications/smtp-capture.cjs');
const { modelForEnvironment, withDatabaseContext } = require('../src/infrastructure/database/modelFactory.js');
const Worker = require('../src/modules/customerNotifications/CustomerNotificationWorker.js');
const { sendSmtpEmail } = require('../src/modules/customerNotifications/integrations/smtpTransport.cjs');
const { DEFAULTS } = require('../src/modules/customerNotifications/config.js');

let runtime, fixture, relay;
const config = { ...DEFAULTS, deliveryTimeoutMs: 1500, leaseMs: 4000 };
const smtpEnvironment = () => ({ NODE_ENV: 'test', CUSTOMER_EMAIL_MODE: 'capture', SMTP_HOST: '127.0.0.1',
    SMTP_PORT: String(relay.port), SMTP_TLS_MODE: 'plain', SMTP_SOCKET_TIMEOUT_MS: '1000' });
const api = (route, options = {}) => request(runtime, route, { personalNumber: fixture.users.super.personalNumber, ...options });
const edit = (ticket, description) => api('/api/tickets/' + ticket.id, {
    method: 'PATCH', headers: { 'If-Match': String(ticket.version) }, body: { description }
});
const close = ticket => api('/api/tickets/' + ticket.id + '/close', {
    method: 'POST', headers: { 'If-Match': String(ticket.version) }, body: { closureSummary: 'Synthetic closure summary' }
});
const create = async () => {
    const body = { clientRequestId: randomUUID(), roomId: id(fixture.rooms[0]), priority: 'LOW',
        subject: 'Synthetic lifecycle inquiry', description: 'Private synthetic description',
        fieldValues: { customerId: '00012345', customerName: 'לקוח מעבדה', phone: '0500000000' } };
    const first = await api('/api/tickets', { method: 'POST', body });
    const replay = await api('/api/tickets', { method: 'POST', body });
    assert.equal(first.status, 201, JSON.stringify(first.body?.error));
    assert.equal(replay.data.id, first.data.id);
    return first.data;
};
const rows = ticket => withDatabaseContext({ systemTask: 'CUSTOMER_EMAIL_WORKER' }, async () => {
    const Model = await modelForEnvironment('CustomerNotification', fixture.environment._id);
    return Model.find({ recordKind: 'CUSTOMER_EMAIL', ticketId: ticket.id }).sort({ eventSequence: 1 }).lean();
});
const worker = (offset = 0) => new Worker({ config, clock: () => new Date(Date.now() + offset),
    sendEmail: (message, meta) => sendSmtpEmail(message, { ...meta, source: smtpEnvironment() }) });

before(async () => {
    await db.connectTestDatabase();
    const original = process.env.CUSTOMER_EMAIL_NOTIFY_ON_UPDATE;
    process.env.CUSTOMER_EMAIL_NOTIFY_ON_UPDATE = 'true';
    try { runtime = await application({ authMode: 'personal_number' }); }
    finally {
        if (original === undefined) delete process.env.CUSTOMER_EMAIL_NOTIFY_ON_UPDATE;
        else process.env.CUSTOMER_EMAIL_NOTIFY_ON_UPDATE = original;
    }
    fixture = await createFixture(runtime, { roomFields: 'none', legacyActorTokens: false });
    relay = await createCapture();
    const settings = await api('/api/environments/' + id(fixture.environment) + '/email-settings', {
        method: 'PUT', headers: { 'If-Match': '0' },
        body: { defaultEmailDomain: 'IAF.idf.il', fromAddress: 'notifier@example.test', replyTo: 'reply@example.test' }
    });
    assert.equal(settings.status, 200, JSON.stringify(settings.body?.error));
});
after(async () => {
    await relay?.close();
    if (runtime?.server.listening) {
        const closing = new Promise(resolve => runtime.server.close(resolve));
        runtime.server.closeAllConnections();
        await closing;
    }
    await db.dropAndDisconnectTestDatabase();
});

test('HTTP create, update and close share a durable outbox and show accurate relay status', async () => {
    const ticket = await create();
    const updated = await edit(ticket, 'Edited confidential fixture');
    assert.equal(updated.status, 200, JSON.stringify(updated.body?.error));
    const closed = await close(updated.data);
    assert.equal(closed.status, 200, JSON.stringify(closed.body?.error));
    assert.equal(closed.data.status, 'CLOSED');
    assert.deepEqual((await rows(ticket)).map(row => row.eventType), ['OPENED', 'UPDATED', 'CLOSED']);
    relay.state.mode = 'temporary';
    await worker().runOnce();
    const [retry] = await rows(ticket);
    assert.equal(retry.state, 'RETRY');
    assert.equal(retry.lastResponseCode, 450);
    assert.equal(relay.messages.length, 0);
    relay.state.mode = 'accept';
    const offset = config.retryBaseMs * 2;
    await Promise.all([worker(offset).runOnce(), worker(offset).runOnce()]);
    await worker(offset * 2).runOnce();
    const notifications = await rows(ticket);
    assert.deepEqual(notifications.map(row => [row.eventType, row.state, row.attemptCount, row.lastResponseCode]),
        [['OPENED', 'ACCEPTED', 2, 250], ['UPDATED', 'ACCEPTED', 1, 250], ['CLOSED', 'ACCEPTED', 1, 250]]);
    assert.equal(relay.messages.length, 3);
    assert.deepEqual(relay.messages.map(message => message.raw.replace(/\r\n[ \t]+/g, ' ').match(/^Message-ID:\s*(<[^>]+>)/m)?.[1]),
        notifications.map(notification => notification.messageId));
    const status = await api('/api/tickets/' + ticket.id + '/customer-notifications');
    assert.equal(status.status, 200);
    assert.ok(status.data.notifications.every(notification => notification.state === 'ACCEPTED'));
});

test('worker crash after DATA never replays an ambiguous message and queued work survives', async t => {
    const ticket = await create();
    const unaffected = await create();
    relay.state.mode = 'data-timeout';
    const initialCount = relay.messages.length;
    const childSource = `
        const db = require('./tests/helpers/testDatabase.js');
        const Worker = require('./src/modules/customerNotifications/CustomerNotificationWorker.js');
        const { DEFAULTS } = require('./src/modules/customerNotifications/config.js');
        db.connectTestDatabase().then(() => new Worker({ config: { ...DEFAULTS, concurrency: 1, batchSize: 1,
            deliveryTimeoutMs: 12000, leaseMs: 15000 } }).runOnce()).catch(error => { console.error(error.code); process.exitCode = 1; });
    `;
    const child = spawn(process.execPath, ['-e', childSource], {
        cwd: path.join(__dirname, '..'), windowsHide: true, stdio: 'ignore',
        env: { ...process.env, ...smtpEnvironment(), SMTP_SOCKET_TIMEOUT_MS: '10000' }
    });
    const exited = once(child, 'exit');
    t.after(async () => { if (child.exitCode === null && child.signalCode === null) child.kill(); await exited; });
    const limit = Date.now() + 10000;
    while (relay.messages.length === initialCount && Date.now() < limit && child.exitCode === null) await delay(20);
    assert.equal(relay.messages.length, initialCount + 1);
    const [claimed] = await rows(ticket);
    assert.equal(claimed.state, 'IN_FLIGHT');
    assert.equal((await rows(unaffected))[0].state, 'QUEUED');
    child.kill();
    await exited;
    relay.state.mode = 'accept';
    await worker(20000).runOnce();
    assert.equal((await rows(ticket))[0].state, 'UNKNOWN');
    assert.equal((await rows(unaffected))[0].state, 'ACCEPTED');
    assert.equal(relay.messages.length, initialCount + 2);
    const status = await api('/api/tickets/' + ticket.id + '/customer-notifications');
    assert.equal(status.data.notifications[0].canRetry, false);
});
