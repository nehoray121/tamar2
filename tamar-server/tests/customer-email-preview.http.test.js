'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createFixture } = require('../../e2e/customer-email-design/api-fixture.cjs');
const { createCustomerEmailPreview } = require('../src/modules/customerNotifications/customerEmailPreview.js');
const CustomerNotificationWorker = require('../src/modules/customerNotifications/CustomerNotificationWorker.js');
const CustomerNotificationService = require('../src/modules/customerNotifications/CustomerNotificationService.js');
const mongoose = require('mongoose');

test('real HTTP/JWT/settings authorization renders a synthetic preview without sending mail or writing records', async t => {
    const f = await createFixture(); t.after(() => f.close());
    t.mock.method(CustomerNotificationWorker.prototype, 'dispatch', () => { f.counts.smtp++; throw Error('Delivery forbidden'); });
    t.mock.method(CustomerNotificationService.prototype, 'enqueue', () => { f.counts.jobs++; throw Error('Outbox forbidden'); });
    t.mock.method(mongoose.Query.prototype, 'exec', () => { throw Error('Mongo query forbidden'); });
    t.mock.method(mongoose.Model, 'create', () => { f.counts.writes++; throw Error('Mongo create forbidden'); });
    const request = (query = '?type=OPENED', token = f.tokens.manager, options = {}) => fetch(`${f.baseUrl}/api/settings/rooms/${f.roomId}/customer-email-preview${query}`, {
        ...options, headers: token ? { Authorization: `Bearer ${token}` } : {} });
    for (const type of ['OPENED', 'CLOSED']) {
        const response = await request(`?type=${type}`);
        assert.equal(response.status, 200);
        assert.equal(response.headers.get('cache-control'), 'no-store');
        assert.deepEqual((await response.json()).data, createCustomerEmailPreview(type, { from: 'notifications@example.test' }));
    }
    assert.equal((await request('?type=OPENED', f.tokens.superAdmin)).status, 200);
    for (const token of ['', 'not-a-jwt']) assert.equal((await request('?type=OPENED', token)).status, 401);
    for (const role of ['reader', 'foreign', 'inactive', 'unbound', 'noMembership']) {
        const response = await request('?type=OPENED', f.tokens[role]);
        assert.equal(response.status, 403, role);
        assert.ok(!(await response.text()).includes('<html'));
    }
    for (const query of ['', '?type=OTHER', '?type=OPENED&type=CLOSED', '?type=OPENED&recipient=real@example.com', '?type=OPENED&html=%3Cscript%3E']) {
        assert.equal((await request(query)).status, 400, query);
    }
    assert.equal((await fetch(`${f.baseUrl}/api/settings/rooms/${f.foreignRoomId}/customer-email-preview?type=OPENED`, { headers: { Authorization: `Bearer ${f.tokens.manager}` } })).status, 403);
    assert.equal((await request('?type=OPENED', f.tokens.manager, { method: 'POST' })).status, 404);
    assert.deepEqual(f.counts, { writes: 0, ticketReads: 0, jobs: 0, smtp: 0, settingsReads: 0 });
    assert.equal(f.services.tickets.customerNotifications.config.mode, 'disabled');
});
