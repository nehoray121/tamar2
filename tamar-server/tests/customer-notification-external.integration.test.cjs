const { before, after, test } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const db = require('./helpers/testDatabase.js');
const { application, createFixture, request, id } = require('../../e2e/itzi/fixture.cjs');
const { modelForEnvironment, withDatabaseContext } = require('../src/infrastructure/database/modelFactory.js');
const CustomerNotificationWorker = require('../src/modules/customerNotifications/CustomerNotificationWorker.js');
const { DEFAULTS } = require('../src/modules/customerNotifications/config.js');

let runtime, fixture;
before(async () => {
    await db.connectTestDatabase();
    runtime = await application();
    fixture = await createFixture(runtime, { roomFields: 'none' });
});
after(async () => {
    if (runtime?.server.listening) await new Promise(resolve => runtime.server.close(resolve));
    await db.dropAndDisconnectTestDatabase();
});

test('managed mail settings feed a deduplicated, post-commit opening and closure with a mocked provider', async () => {
    const admin = fixture.users.super.token;
    const settingsPath = '/api/environments/' + id(fixture.environment) + '/email-settings';
    const settings = await request(runtime, settingsPath, {
        token: admin, method: 'PUT', headers: { 'If-Match': '0' },
        body: { defaultEmailDomain: 'IAF.idf.il', fromAddress: 'notifications@example.test', replyTo: 'reply@example.test' }
    });
    assert.equal(settings.status, 200);
    assert.equal(settings.data.fromAddress, 'notifications@example.test');
    const input = { clientRequestId: randomUUID(), roomId: id(fixture.rooms[0]), priority: 'LOW',
        subject: 'Synthetic inquiry', description: 'Private description fixture',
        fieldValues: { customerId: '00012345', customerName: 'לקוח <בדיקה>', phone: '0501234567' } };
    const calls = [];
    let clockOffsetMs = 0;
    const makeWorker = () => new CustomerNotificationWorker({ clock: () => new Date(Date.now() + clockOffsetMs), sendEmail: async message => {
        calls.push(message);
        return calls.length === 1;
    } });
    const workers = [makeWorker(), makeWorker()];
    try {
        const opened = await request(runtime, '/api/tickets', { token: admin, method: 'POST', body: input });
        const replay = await request(runtime, '/api/tickets', { token: admin, method: 'POST', body: input });
        assert.equal(opened.status, 201);
        assert.equal(replay.data.id, opened.data.id);
        const closed = await request(runtime, '/api/tickets/' + opened.data.id + '/close', {
            token: admin, method: 'POST', headers: { 'If-Match': String(opened.data.version) },
            body: { closureSummary: 'Private closure fixture' }
        });
        assert.equal(closed.status, 200);
        assert.equal(closed.data.status, 'CLOSED');
        assert.equal(calls.length, 0);
        await Promise.all(workers.map(worker => worker.runOnce()));
        // A competing worker can defer CLOSED while OPENED is still in flight.
        clockOffsetMs += Math.max(1000, DEFAULTS.pollMs * 2);
        for (const worker of workers) await worker.runOnce();
        const rows = await withDatabaseContext({ systemTask: 'CUSTOMER_EMAIL_WORKER' }, async () => {
            const Model = await modelForEnvironment('CustomerNotification', fixture.environment._id);
            return Model.find({ recordKind: 'CUSTOMER_EMAIL', ticketId: opened.data.id }).sort({ eventSequence: 1 }).lean();
        });
        assert.deepEqual(rows.map(row => [row.eventType, row.state, row.attemptCount]), [['OPENED', 'ACCEPTED', 1], ['CLOSED', 'FAILED', 1]]);
        assert.equal(calls.length, 2);
        for (const message of calls) {
            assert.equal(message.from, 'notifications@example.test');
            assert.equal(message.to, '00012345@IAF.idf.il');
            assert.equal(message.replyTo, 'reply@example.test');
            assert.deepEqual([message.cc, message.bcc, message.attachments], [[], [], []]);
            assert.match(message.html, /&lt;בדיקה&gt;/);
            assert.doesNotMatch(message.html, /Private description fixture|Private closure fixture/);
        }
        assert.equal((await request(runtime, '/api/tickets/' + opened.data.id, { token: admin })).data.status, 'CLOSED');
    } finally {
        await Promise.all(workers.map(worker => worker.stop()));
    }
});
