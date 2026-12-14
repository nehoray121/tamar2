'use strict';
const assert = require('node:assert/strict');
const { before, after, beforeEach, test } = require('node:test');
const db = require('./helpers/testDatabase.js'), api = require('../../e2e/itzi/windows-fixture.cjs');
const { Client, Link } = require('../src/modules/itzi/models.js');
const Ticket = require('../src/modules/tickets/models/Ticket.js'), History = require('../src/modules/tickets/models/TicketHistory.js');
const User = require('../src/modules/users/models/User.js');
const prefix = '/api/integrations/itzi/v2';
let runtime;
const ok = (r, status = 200) => { assert.equal(r.status, status, JSON.stringify(r.body)); return r.data || r.body; };
before(async () => { await db.connectTestDatabase(); runtime = await api.application(); });
beforeEach(async () => {
    await db.clearTestCollections();
    Object.assign(runtime.services.itziService.config, { supportV22Enabled: true, windowsOperations: false });
});
after(async () => { await new Promise(r => runtime.server.close(r)); await db.dropAndDisconnectTestDatabase(); });
async function fixture() {
    const f = await api.createFixture(runtime, { foreign: true });
    ok(await api.request(runtime, '/api/itzi/clients/' + f.client.id + '/scopes', { token: f.users.super.token, method: 'PUT', body: {
        expectedVersion: f.client.version, scopes: ['intake:read', 'intake:write', 'catalog:read', 'inquiries:read', 'inquiries:close']
    } }));
    ok(await api.configure(runtime, f)); return f;
}
async function inquiry(f) {
    const payload = api.body(f, { requester: { claimedPersonalNumber: '000NOTUSER', displayName: 'External requester', phone: '0501234567' } });
    const receipt = ok(await api.ingest(runtime, f, payload), 201);
    const review = ok(await api.detail(runtime, f, receipt));
    const approved = ok(await api.approval(runtime, f, review));
    return ok(await api.request(runtime, prefix + '/inquiries/' + approved.linkedInquiryId));
}
const close = (item, body = { expectedVersion: item.version, closureSummary: 'Resolved through authorized ITZ connection' }) => api.request(runtime,
    prefix + '/inquiries/' + item.id + '/close', { method: 'POST', body });
test('v2.2 defaults off; v2.1 intake and receipt stay available and have unchanged response shape', async () => {
    const f = await fixture(); runtime.services.itziService.config.supportV22Enabled = false;
    for (const path of ['/catalog', '/inquiries', '/inquiries/' + 'a'.repeat(24)]) assert.equal((await api.request(runtime, prefix + path)).status, 404);
    const payload = api.body(f), receipt = ok(await api.ingest(runtime, f, payload), 201);
    assert.deepEqual(Object.keys(receipt).sort(), ['intakeRequestId','externalRequestId','status','routeStatus','receivedAt','linkedInquiryId','linkedInquiryNumber'].sort());
    assert.equal(ok(await api.ingest(runtime, f, payload)).intakeRequestId, receipt.intakeRequestId);
    assert.equal(ok(await api.request(runtime, prefix + '/intake-requests/' + receipt.intakeRequestId)).intakeRequestId, receipt.intakeRequestId);
});
test('v2.2 catalog returns only operational authorized environments/rooms, OU keeps leading zeros', async () => {
    const f = await fixture();
    const catalog = ok(await api.request(runtime, prefix + '/catalog?limit=100'));
    assert.equal(catalog.contractVersion, '2.2'); assert.equal(catalog.environments.length, 2); assert.equal(catalog.rooms.length, 4);
    assert.ok(catalog.rooms.every(room => f.graphs.slice(0, 2).some(g => api.id(g.environment) === room.environmentId)));
    for (const room of catalog.rooms) {
        assert.equal(room.roomId, room.id);
        assert.equal(room.ou, catalog.environments.find(environment => environment.id === room.environmentId).ou);
    }
    assert.equal(JSON.stringify(catalog).includes(f.graphs[2].environment.name), false);
    assert.equal((await api.request(runtime, prefix + '/catalog?ou=' + f.graphs[2].environment.ou)).status, 403);
    assert.equal((await api.request(runtime, prefix + '/catalog?ou=12x')).status, 422);
    assert.equal((await api.request(runtime, prefix + '/catalog?clientId=' + f.client.id)).status, 400);
});
test('enabling Operations alongside Support preserves its unversioned catalog URL and filtered v2.2 response', async () => {
    const f = await fixture();
    const location = prefix + '/catalog?limit=1&ou=' + f.environment.ou;
    const before = ok(await api.request(runtime, location));
    assert.equal(before.contractVersion, '2.2');
    assert.equal(before.rooms.length, 1);
    assert.deepEqual(Object.keys(before).sort(), ['contractVersion', 'environments', 'pagination', 'rooms']);
    runtime.services.itziService.config.windowsOperations = true;
    assert.deepEqual(ok(await api.request(runtime, location)), before);
    const short = ok(await api.request(runtime, prefix + '/catalog'));
    assert.equal(short.contractVersion, '2.2');
    const blocked = await api.request(runtime, prefix + '/rooms/' + api.id(f.rooms[0]) + '/inquiries');
    assert.equal(blocked.status, 404);
    assert.equal(blocked.body.code, 'NOT_IMPLEMENTED');
    assert.equal((await api.request(runtime, '/api/auth/me', { token: f.users.manager.token })).status, 200);
});
test('v2.2 Windows proof binds full query; missing proof, bearer and forged fields never grant access', async () => {
    await fixture();
    for (const path of ['/catalog', '/inquiries']) {
        assert.equal((await api.request(runtime, prefix + path, { skipWindows: true })).status, 401);
        assert.equal((await api.request(runtime, prefix + path, { headers: { Authorization: 'Bearer fake' } })).status, 401);
    }
    const headers = api.proof(runtime, prefix + '/catalog?limit=1');
    assert.equal((await api.request(runtime, prefix + '/catalog?limit=2', { skipWindows: true, headers })).status, 401);
});
test('v2.2 each permission is independent; close requires read, and old client scopes are never auto-granted', async () => {
    const f = await api.createFixture(runtime);
    for (const path of ['/catalog', '/inquiries']) assert.equal((await api.request(runtime, prefix + path)).status, 403);
    const bad = await api.request(runtime, '/api/itzi/clients/' + f.client.id + '/scopes', { token: f.users.super.token, method: 'PUT', body: { expectedVersion: f.client.version, scopes: ['inquiries:close'] } });
    assert.equal(bad.status, 400);
    await Client.updateOne({ _id: f.client.id }, { $set: { scopes: ['catalog:read'] } });
    ok(await api.request(runtime, prefix + '/catalog')); assert.equal((await api.request(runtime, prefix + '/inquiries')).status, 403);
});
test('v2.2 owned inquiry list/detail/close require no Tamar requester; public DTO conceals internal data', async () => {
    const f = await fixture(), users = await User.countDocuments({}), item = await inquiry(f);
    assert.equal(await User.countDocuments({}), users);
    assert.equal(await User.countDocuments({ personalNumber: '000NOTUSER' }), 0);
    const list = ok(await api.request(runtime, prefix + '/inquiries?status=OPEN&search=' + item.ticketNumber));
    assert.deepEqual(list.items.map(row => row.id), [item.id]); assert.equal(item.canClose, true);
    for (const field of ['rawPayload', 'fieldValues', 'identityKey', 'integrationClientId', 'closureSummary']) assert.equal(Object.hasOwn(item, field), false);
    assert.equal((await api.request(runtime, prefix + '/inquiries/' + 'a'.repeat(24))).status, 404);
});
test('v2.2 two concurrent identical closes commit one closure/history and exact replay remains safe', async () => {
    const f = await fixture(), item = await inquiry(f);
    const results = await Promise.all([close(item), close(item)]); results.forEach(r => ok(r));
    assert.equal(results[0].body.version, results[1].body.version);
    ok(await close(item));
    const ticket = await Ticket.findById(item.id).lean(), events = await History.find({ ticketId: item.id, eventType: 'TICKET_CLOSED' }).lean();
    assert.equal(ticket.status, 'CLOSED'); assert.equal(ticket.closedBy, null); assert.equal(ticket.closedByExternal.actorKind, 'CONNECTION');
    assert.equal(String(ticket.closedByExternal.integrationClientId), f.client.id); assert.match(ticket.closedByExternal.identityKey, /^[a-f0-9]{64}$/);
    assert.equal(events.length, 1); assert.equal(events[0].actorRoleContext, 'EXTERNAL_CONNECTION'); assert.equal(events[0].metadata.source, 'ITZI_CONNECTION_CLOSE');
    assert.equal((await close(item, { expectedVersion: item.version, closureSummary: 'Different retry payload' })).status, 409);
    ok(await api.request(runtime, '/api/tickets/' + item.id + '/reopen', { token: f.users.manager.token, method: 'POST', body: {}, headers: { 'If-Match': `"${ticket.version}"` } }));
    assert.equal((await close(item)).status, 409); assert.equal((await Ticket.findById(item.id).lean()).status, 'OPEN');
});
test('v2.2 foreign client, manual ticket, revoked scope and revoked OU cannot read/close or replay a receipt', async () => {
    const f = await fixture(), item = await inquiry(f);
    const manual = ok(await api.request(runtime, '/api/tickets', { token: f.users.manager.token, method: 'POST', body: {
        roomId: api.id(f.rooms[0]), subject: 'Manual unowned inquiry', description: 'Must never be exposed to an integration client', priority: 'LOW',
        fieldValues: { customerId: '00012345', customerName: 'Synthetic', phone: '0501234567' }
    } }), 201);
    assert.equal((await api.request(runtime, prefix + '/inquiries/' + manual.id)).status, 404);
    assert.equal((await close(manual)).status, 404);
    assert.equal((await Ticket.findById(manual.id).lean()).status, 'OPEN');
    assert.equal((await close(item, { expectedVersion: item.version, closureSummary: 'Forged authority', clientId: f.client.id })).status, 400);
    assert.equal((await api.request(runtime, prefix + '/inquiries/' + item.id + '/close', { skipWindows: true, method: 'POST', body: { expectedVersion: item.version, closureSummary: 'No proof' } })).status, 401);
    const second = await runtime.services.itziService.registerClient(f.users.super.id, { name: 'Other client', environmentIds: [api.id(f.environment)], scopes: ['inquiries:read', 'inquiries:close'] });
    runtime.windows.clientId = second.client.id;
    assert.deepEqual(ok(await api.request(runtime, prefix + '/inquiries')).items, []);
    assert.equal((await api.request(runtime, prefix + '/inquiries/' + item.id)).status, 404); assert.equal((await close(item)).status, 404);
    runtime.windows.clientId = f.client.id; ok(await close(item));
    await Client.updateOne({ _id: f.client.id }, { $pull: { scopes: 'inquiries:close' } }); assert.equal((await close(item)).status, 403);
    await Client.updateOne({ _id: f.client.id }, { $set: { scopes: ['inquiries:read', 'inquiries:close'], environmentIds: [f.graphs[1].environment._id] } });
    assert.equal((await close(item)).status, 404); assert.equal((await api.request(runtime, prefix + '/inquiries/' + item.id)).status, 404);
    assert.equal(await History.countDocuments({ ticketId: item.id, eventType: 'TICKET_CLOSED' }), 1);
});
test('v2.2 transferred-out inquiry disappears when current OU is outside connection scope; pending transfer blocks closure', async () => {
    const f = await fixture(), item = await inquiry(f);
    const transfer = ok(await api.request(runtime, '/api/tickets/' + item.id + '/transfers', { token: f.users.manager.token, method: 'POST',
        body: { destinationRoomId: api.id(f.graphs[1].rooms[0]), reason: 'Synthetic transfer' }, headers: { 'If-Match': `"${item.version}"` } }), 201);
    const current = await Ticket.findById(item.id).lean();
    assert.equal((await close({ ...item, version: current.version })).status, 409);
    ok(await api.request(runtime, '/api/ticket-transfers/' + (transfer.id || transfer.transfer?.id) + '/accept', { token: f.users.super.token, method: 'POST', body: {}, headers: { 'If-Match': `"${current.version}"` } }));
    await Client.updateOne({ _id: f.client.id }, { $set: { environmentIds: [f.environment._id] } });
    assert.equal((await api.request(runtime, prefix + '/inquiries/' + item.id)).status, 404);
    assert.deepEqual(ok(await api.request(runtime, prefix + '/inquiries')).items, []);
});

test('v2.2 inactive rooms cannot close; a failed history write rolls back status and receipt', async () => {
    const f = await fixture(), item = await inquiry(f);
    const Room = require('../src/modules/organization/models/Room.js');
    await Room.updateOne({ _id: f.rooms[0]._id }, { $set: { isActive: false } });
    assert.equal(ok(await api.request(runtime, prefix + '/inquiries/' + item.id)).canClose, false);
    assert.equal((await close(item)).status, 403);
    const catalog = ok(await api.request(runtime, prefix + '/catalog'));
    assert.equal(catalog.rooms.some(room => room.id === api.id(f.rooms[0])), false);
    await Room.updateOne({ _id: f.rooms[0]._id }, { $set: { isActive: true } });
    const repository = runtime.services.itziService.ticketService.historyRepository, original = repository.append;
    repository.append = async () => { throw Error('Synthetic history failure'); };
    try { assert.equal((await close(item)).status, 500); } finally { repository.append = original; }
    assert.equal((await Ticket.findById(item.id).lean()).status, 'OPEN');
    assert.equal((await Link.findOne({ ticketId: item.id }).lean()).lastConnectionClose, undefined);
    assert.equal(await History.countDocuments({ ticketId: item.id, eventType: 'TICKET_CLOSED' }), 0);
    ok(await close(item));
});

test('v2.2 actual lost HTTP response after commit recovers by exact retry without another closure', async () => {
    const f = await fixture(), item = await inquiry(f), http = require('node:http');
    let committed;
    const relay = http.createServer((incoming, outgoing) => {
        const upstream = http.request(new URL(incoming.url, runtime.baseUrl), { method: incoming.method, headers: incoming.headers }, response => {
            const chunks = []; response.on('data', chunk => chunks.push(chunk));
            response.on('end', () => { committed = { status: response.statusCode, body: JSON.parse(Buffer.concat(chunks)) }; outgoing.socket.destroy(); });
        });
        upstream.on('error', error => outgoing.destroy(error)); incoming.pipe(upstream);
    });
    await new Promise(resolve => relay.listen(0, '127.0.0.1', resolve));
    try {
        await assert.rejects(api.request({ ...runtime, baseUrl: 'http://127.0.0.1:' + relay.address().port }, prefix + '/inquiries/' + item.id + '/close', {
            method: 'POST', body: { expectedVersion: item.version, closureSummary: 'Resolved through authorized ITZ connection' }
        }), /fetch failed|socket|network/i);
        assert.equal(committed.status, 200);
        assert.deepEqual(ok(await close(item)), committed.body);
        assert.equal(await History.countDocuments({ ticketId: item.id, eventType: 'TICKET_CLOSED' }), 1);
    } finally { relay.closeAllConnections(); await new Promise(resolve => relay.close(resolve)); }
});
