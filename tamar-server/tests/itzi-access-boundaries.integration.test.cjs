'use strict';
const assert = require('node:assert/strict');
const { test, before, beforeEach, after } = require('node:test');
const { connectTestDatabase, clearTestCollections, dropAndDisconnectTestDatabase } = require('./helpers/testDatabase.js');
const { application, createFixture, request, ingest, configure, detail, id } = require('../../e2e/itzi/windows-fixture.cjs');
const { Intake, Category } = require('../src/modules/itzi/models.js');
const Ticket = require('../src/modules/tickets/models/Ticket.js');
let runtime;
before(async () => { await connectTestDatabase(); runtime = await application(); });
beforeEach(clearTestCollections);
after(async () => { await new Promise(resolve => runtime.server.close(resolve)); await dropAndDisconnectTestDatabase(); });
test('direct API access: unauthorized roles cannot read lists/counts/drafts/categories or mutate selected item states and approval', async () => {
    const f = await createFixture(runtime); assert.equal((await configure(runtime, f)).status, 200);
    const receipts = []; for (let index = 0; index < 3; index++) receipts.push((await ingest(runtime, f)).body);
    const current = await detail(runtime, f, receipts[0]); assert.equal(current.status, 200);
    const board = `/api/itzi/rooms/${id(f.rooms[0])}`;
    const original = await Intake.find({}).sort({ _id: 1 }).lean();
    for (const actor of ['ordinary', 'destinationManager']) {
        const token = f.users[actor].token;
        const operations = [
            [board + '/availability', {}], [board + '/items?page=1&limit=100&search=' + encodeURIComponent('לקוח'), {}],
            [board + '/categories', {}], [board + '/categories', { method: 'POST', body: { name: 'Forbidden category' } }],
            [`/api/itzi/intake-requests/${current.data.id}`, {}],
            [`/api/itzi/intake-requests/${current.data.id}`, { method: 'PATCH', body: { expectedVersion: current.data.version, routingVersion: current.data.routingVersion, reviewDraft: { description: 'Unauthorized edit' } } }],
            [`/api/itzi/intake-requests/${current.data.id}/approve`, { method: 'POST', body: { expectedVersion: current.data.version, routingVersion: current.data.routingVersion } }]
        ];
        for (const [path, options] of operations) {
            const result = await request(runtime, path, { token, ...options });
            assert.ok([403, 404].includes(result.status), actor + ': ' + JSON.stringify(result.body));
            assert.equal(result.body.data, undefined); assert.equal(result.body.items, undefined); assert.equal(result.body.counts, undefined);
            assert.equal(JSON.stringify(result.body).includes('0012345'), false);
        }
        // Shared bulk UI issues versioned per-item mutations. Exercise each
        // unauthorized member of the selected set against the actual API.
        const bulk = await Promise.all(receipts.map(item => request(runtime, board + '/items/' + item.intakeRequestId + '/state', {
            token, method: 'PATCH', headers: { 'If-Match': '"0"' }, body: { isPinned: true }
        })));
        assert.ok(bulk.every(result => [403, 404].includes(result.status)));
    }
    assert.deepEqual(await Intake.find({}).sort({ _id: 1 }).lean(), original);
    assert.equal(await Category.countDocuments({}), 0); assert.equal(await Ticket.countDocuments({}), 0);
    for (const actor of ['manager', 'environmentAdmin', 'subAdmin', 'super']) {
        const allowed = await request(runtime, board + '/items', { token: f.users[actor].token });
        assert.equal(allowed.status, 200); assert.equal(allowed.data.pagination.totalItems, 3);
    }
});
