const assert = require('node:assert/strict');
const { test, before, beforeEach, after } = require('./helpers/activeItziContract.cjs').forFile(__filename);
const { connectTestDatabase, clearTestCollections, dropAndDisconnectTestDatabase } = require('./helpers/testDatabase.js');
const { application, createFixture, request, person, configure, ingest, configPath, id } = require('../../e2e/itzi/windows-fixture.cjs');
const Ticket = require('../src/modules/tickets/models/Ticket.js');
const Room = require('../src/modules/organization/models/Room.js');
const Setting = require('../src/modules/settings/models/OrganizationSetting.js');
const { Link } = require('../src/modules/itzi/models.js');
let runtime;
const ok = (response, status = 200) => assert.equal(response.status, status, JSON.stringify(response.body));
const route = (f, ticket) => `/api/itzi/clients/${f.client.id}/manual-inquiries/${ticket.id}/binding`;
const personal = (f, token) => request(runtime, '/api/integrations/itzi/v2/me/inquiries', { credential: f.credential, personToken: token });
const manual = f => runtime.services.tickets.ticketService.create(f.users.super.id, { roomId: id(f.rooms[0]), subject: 'INTERNAL SUBJECT', description: 'PRIVATE TECHNICIAN NOTES', priority: 'MEDIUM', fieldValues: require('./helpers/ticketCustomerFields.js')() });
const input = (ticket, overrides = {}) => ({ expectedVersion: 0, expectedTicketVersion: ticket.version, publicSubject: 'Public reviewed title', publicDescription: 'Approved requester-facing summary only', ...overrides });
before(async () => { await connectTestDatabase(); runtime = await application(); });
beforeEach(clearTestCollections);
after(async () => { if (runtime?.server) await new Promise(resolve => runtime.server.close(resolve)); await dropAndDisconnectTestDatabase(); });

test('F12: explicit signed-person manual binding discloses only approved public text to that person, without customer string matching', async () => {
    const f = await createFixture(runtime), tokenA = await person('manual-a'), tokenB = await person('manual-b');
    const ticket = await manual(f);
    let list = await personal(f, tokenA); ok(list); assert.equal(list.body.items.length, 0);
    const denied = await request(runtime, route(f, ticket), { token: f.users.manager.token, personToken: tokenA, method: 'PUT', body: input(ticket) });
    assert.equal(denied.status, 403);
    const noProof = await request(runtime, route(f, ticket), { token: f.users.super.token, method: 'PUT', body: input(ticket) });
    assert.equal(noProof.status, 401);
    const spoof = await request(runtime, route(f, ticket), { token: f.users.super.token, personToken: tokenA, method: 'PUT', body: input(ticket, { subject: 'manual-b' }) });
    assert.equal(spoof.status, 400);
    const linked = await request(runtime, route(f, ticket), { token: f.users.super.token, personToken: tokenA, method: 'PUT', body: input(ticket) }); ok(linked);
    assert.equal(linked.data.version, 1); assert.equal(linked.data.ticketVersion, ticket.version + 1);
    list = await personal(f, tokenA); ok(list); assert.equal(list.body.items.length, 1);
    assert.equal(list.body.items[0].source, 'MANUAL'); assert.equal(list.body.items[0].id, ticket.id);
    assert.equal(list.body.items[0].subject, 'Public reviewed title'); assert.equal(list.body.items[0].description, 'Approved requester-facing summary only');
    assert.equal(JSON.stringify(list.body).includes('PRIVATE TECHNICIAN'), false); assert.equal(list.body.items[0].fieldValues, undefined);
    const foreign = await personal(f, tokenB); ok(foreign); assert.equal(foreign.body.items.length, 0);
    const directForeign = await request(runtime, `/api/integrations/itzi/v2/me/inquiries/${ticket.id}`, { credential: f.credential, personToken: tokenB }); assert.equal(directForeign.status, 404);
    const reassignment = await request(runtime, route(f, ticket), { token: f.users.super.token, personToken: tokenB, method: 'PUT', body: input(ticket, { expectedVersion: 1, expectedTicketVersion: linked.data.ticketVersion }) });
    assert.equal(reassignment.status, 409);
    const secondTicket = await manual(f);
    ok(await request(runtime, route(f, secondTicket), { token: f.users.super.token, personToken: tokenA, method: 'PUT', body: input(secondTicket) }));
    assert.equal(await Link.countDocuments({ source: 'MANUAL' }), 2, 'partial intake uniqueness permits distinct manual links');
    assert.equal((await Ticket.findById(ticket.id).lean()).description, 'PRIVATE TECHNICIAN NOTES');
});

test('F06 F12: manual public link revocation and stale Ticket CAS preserve original ticket data', async () => {
    const f = await createFixture(runtime), tokenA = await person('manual-revoke');
    const ticket = await manual(f);
    const linked = await request(runtime, route(f, ticket), { token: f.users.super.token, personToken: tokenA, method: 'PUT', body: input(ticket) }); ok(linked);
    const stale = await request(runtime, `${route(f, ticket)}/revoke`, { token: f.users.super.token, method: 'POST', body: { expectedVersion: 1, expectedTicketVersion: ticket.version } });
    assert.equal(stale.status, 409);
    const revoked = await request(runtime, `${route(f, ticket)}/revoke`, { token: f.users.super.token, method: 'POST', body: { expectedVersion: 1, expectedTicketVersion: linked.data.ticketVersion } }); ok(revoked);
    assert.equal(revoked.data.isPublic, false); assert.equal(revoked.data.version, 2);
    const list = await personal(f, tokenA); ok(list); assert.equal(list.body.items.length, 0);
    const record = await Ticket.findById(ticket.id).lean();
    assert.equal(record.status, 'OPEN'); assert.equal(record.priority, 'MEDIUM'); assert.equal(record.ticketNumber, ticket.ticketNumber);
    assert.equal(await Link.countDocuments({ ticketId: ticket.id }), 1);
});

test('B11 C04: computed readiness detects deactivated lineage and missing protected fields without falsely routing incoming reports', async () => {
    const f = await createFixture(runtime); ok(await configure(runtime, f));
    const routeBefore = await request(runtime, configPath(f), { token: f.users.super.token }); ok(routeBefore); assert.equal(routeBefore.data.readiness, 'READY');
    await Room.updateOne({ _id: f.rooms[0]._id, environmentId: f.environment._id }, { $set: { isActive: false } });
    const inactive = await request(runtime, configPath(f), { token: f.users.super.token }); ok(inactive); assert.equal(inactive.data.readiness, 'NEEDS_REPAIR'); assert.equal(inactive.data.version, routeBefore.data.version);
    const pending = await ingest(runtime, f); ok(pending, 201); assert.equal(pending.body.routeStatus, 'NEEDS_CONFIGURATION');
    await Room.updateOne({ _id: f.rooms[0]._id, environmentId: f.environment._id }, { $set: { isActive: true } });
    const original = await Setting.findOne({ roomId: f.rooms[0]._id }).lean();
    // Simulate an inconsistent restored snapshot, bypassing the guarded API.
    await Setting.updateOne({ _id: original._id, roomId: f.rooms[0]._id }, { $set: { 'value.fields': original.value.fields.slice(1) } });
    const broken = await request(runtime, configPath(f), { token: f.users.super.token }); ok(broken); assert.equal(broken.data.readiness, 'NEEDS_REPAIR');
    const unresolved = await ingest(runtime, f); ok(unresolved, 201); assert.equal(unresolved.body.routeStatus, 'NEEDS_CONFIGURATION');
});
