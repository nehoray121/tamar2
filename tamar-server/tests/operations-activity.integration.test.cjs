'use strict';
const assert = require('node:assert/strict');
const { before, beforeEach, after, test } = require('./helpers/activeItziContract.cjs').forFile(__filename);
const { randomUUID } = require('node:crypto');
const { connectTestDatabase, clearTestCollections, dropAndDisconnectTestDatabase } = require('./helpers/testDatabase.js');
const fapi = require('../../e2e/itzi/fixture.cjs');
const { id } = fapi;
const factory = require('../src/infrastructure/database/modelFactory.js');
const OperationsActivityService = require('../src/modules/itzi/operations/OperationsActivityService.js');
const Ticket = require('../src/modules/tickets/models/Ticket.js');
const Room = require('../src/modules/organization/models/Room.js');
const { View, Presence, Activity } = require('../src/modules/itzi/operations/operationsActivityModels.js');
const { Intake, Client, Link } = require('../src/modules/itzi/models.js');
let runtime, access, activity, now, events;
const ok = (result, status = 200) => { assert.equal(result.status, status, JSON.stringify(result.body)); return result.data || result.body; };
const call = (url, params) => fapi.request(runtime, url, params);
const code = expected => error => error.code === expected;
before(async () => { await connectTestDatabase(); runtime = await fapi.application(); access = runtime.services.itziOperations.access; });
beforeEach(async () => {
    await activity?.stop(); await clearTestCollections(); now = Date.now(); events = [];
    activity = new OperationsActivityService({ access, config: runtime.config.itzi, clock: () => new Date(now), onChanged: resource => events.push(resource.resourceId) });
});
after(async () => { await activity?.stop(); await runtime?.services.itziOperations.activity.stop(); if (runtime?.server?.listening) await new Promise(resolve => runtime.server.close(resolve)); await dropAndDisconnectTestDatabase(); });
async function fixture() {
    const f = await fapi.createFixture(runtime);
    f.client = ok(await call(`/api/itzi/clients/${f.client.id}/scopes`, { token: f.users.super.token, method: 'PUT', body: { expectedVersion: f.client.version, scopes: [...f.client.scopes, 'professional:activity'] } })).client;
    ok(await fapi.configure(runtime, f));
    f.person = await fapi.person('professional-' + f.sequence, { displayName: 'איש מקצוע א', extraClaims: { scope: 'itzi:professional', itzi_environment_ids: f.graphs.map(graph => id(graph.environment)) } });
    f.person2 = await fapi.person('professional2-' + f.sequence, { displayName: 'איש מקצוע ב', extraClaims: { scope: 'itzi:professional', itzi_environment_ids: f.graphs.map(graph => id(graph.environment)) } });
    f.context = await access.authenticate(f.credential, 'professional:activity', f.person);
    f.context2 = await access.authenticate(f.credential, 'professional:activity', f.person2);
    f.customer = await fapi.person('customer-' + f.sequence);
    f.pending = ok(await fapi.ingest(runtime, f, fapi.body(f), f.customer), 201); return f;
}
const open = (f, context = f.context, sessionId = randomUUID()) => activity.open(context, 'intake', f.pending.intakeRequestId, { sessionId, sequence: 1 });
const summary = f => activity.detail(f.users.super.id, 'intake', f.pending.intakeRequestId);
async function approved(f) { const detail = ok(await fapi.detail(runtime, f, f.pending)); return ok(await fapi.approval(runtime, f, detail)); }
test('verified opening is unique per person across devices; sequence, leave and expiry are terminal', async () => {
    const f = await fixture();
    assert.equal((await summary(f)).available, false);
    assert.equal(await View.countDocuments({}), 0, 'internal reads do not count opens');
    const sid = randomUUID(), [a, retry] = await Promise.all([open(f, f.context, sid), open(f, f.context, sid)]);
    assert.equal(a.sessionId, retry.sessionId); assert.equal(await Presence.countDocuments({}), 1);
    const b = await open(f), c = await open(f, f.context2);
    assert.equal((await summary(f)).activeCount, 2); assert.equal((await summary(f)).totalUniqueProfessionals, 2);
    await activity.state(f.context, 'intake', f.pending.intakeRequestId, b.sessionId, { sequence: 2, state: 'WORKING', workingReason: 'EXPLICIT_TREATMENT_MODE' });
    assert.equal((await summary(f)).professionals.find(row => row.displayName === 'איש מקצוע א').state, 'WORKING');
    await activity.leave(f.context, 'intake', f.pending.intakeRequestId, a.sessionId, { sequence: 2 });
    assert.equal((await summary(f)).activeCount, 2, 'other tab remains active');
    await assert.rejects(activity.heartbeat(f.context, 'intake', f.pending.intakeRequestId, a.sessionId, { sequence: 3 }), code('PRESENCE_SESSION_ENDED'));
    await assert.rejects(activity.state(f.context, 'intake', f.pending.intakeRequestId, b.sessionId, { sequence: 1, state: 'VIEWING' }), code('ACTIVITY_SEQUENCE_CONFLICT'));
    await assert.rejects(activity.heartbeat(f.context2, 'intake', f.pending.intakeRequestId, b.sessionId, { sequence: 3 }), code('PRESENCE_SESSION_NOT_FOUND'));
    await activity.leave(f.context, 'intake', f.pending.intakeRequestId, b.sessionId, { sequence: 3 });
    assert.equal((await summary(f)).activeCount, 1);
    const version = (await summary(f)).version; now += 61000;
    await activity.tick();
    assert.equal((await summary(f)).activeCount, 0); assert.equal((await summary(f)).totalUniqueProfessionals, 2);
    assert.equal((await summary(f)).version, version + 1);
    await assert.rejects(activity.heartbeat(f.context2, 'intake', f.pending.intakeRequestId, c.sessionId, { sequence: 2 }), code('PRESENCE_SESSION_ENDED'));
    await new Promise(resolve => setTimeout(resolve, 250)); assert(events.includes(`intake:${f.pending.intakeRequestId}`));
});
test('pending approval uses identical activity resource and never mutates Ticket, source or business history', async () => {
    const f = await fixture(), session = await open(f), accepted = await approved(f);
    const ticketBefore = await Ticket.findById(accepted.linkedInquiryId).lean(), sourceBefore = await Intake.findById(f.pending.intakeRequestId).lean();
    const detail = await activity.detail(f.users.manager.id, 'inquiry', accepted.linkedInquiryId);
    assert.equal(detail.resourceId, `intake:${f.pending.intakeRequestId}`); assert.equal(detail.totalUniqueProfessionals, 1);
    const version = detail.version;
    await activity.heartbeat(f.context, 'inquiry', accepted.linkedInquiryId, session.sessionId, { sequence: 2 });
    assert.equal((await summary(f)).version, version, 'heartbeat does not cause repeated UI invalidation');
    await activity.state(f.context, 'inquiry', accepted.linkedInquiryId, session.sessionId, { sequence: 3, state: 'WORKING', workingReason: 'EXPLICIT_TREATMENT_MODE' });
    assert.deepEqual(await Ticket.findById(accepted.linkedInquiryId).lean(), ticketBefore);
    assert.deepEqual(await Intake.findById(f.pending.intakeRequestId).lean(), sourceBefore);
    assert.equal(await Activity.countDocuments({}), 1); assert.equal(await View.countDocuments({}), 1);
    const batch = await activity.summaries(f.users.manager.id, [{ type: 'inquiry', id: accepted.linkedInquiryId }, { type: 'intake', id: f.pending.intakeRequestId }]);
    assert.equal(batch.items.length, 2); assert.equal(JSON.stringify(batch).includes('displayName'), false); assert.equal(JSON.stringify(batch).includes('identityKey'), false);
});
test('professional identity/scopes and current permission are required; revocation terminates background presence', async () => {
    const f = await fixture();
    await assert.rejects(access.authenticate(f.credential, 'professional:activity', f.customer), code('INVALID_ITZI_USER_TOKEN'));
    const restricted = await fapi.person('restricted-' + f.sequence, { extraClaims: { scope: 'itzi:professional', name: 'Restricted', itzi_environment_ids: [id(f.graphs[1].environment)] } });
    const restrictedContext = await access.authenticate(f.credential, 'professional:activity', restricted);
    await assert.rejects(open(f, restrictedContext), error => [403, 404].includes(error.statusCode));
    await open(f);
    await Client.updateOne({ _id: f.client.id }, { $addToSet: { revokedIdentityKeys: f.context.professionalIdentity.key }, $inc: { version: 1 } });
    await activity.tick(); assert.equal((await summary(f)).activeCount, 0);
    assert.equal(await Presence.countDocuments({ status: 'REVOKED' }), 1);
    await assert.rejects(open(f), code('ITZI_CLIENT_ACCESS_CHANGED'));
    assert.equal((await summary(f)).totalUniqueProfessionals, 1);
});
test('inactive operational hierarchy expires active professional sessions while preserving cumulative reads', async () => {
    const f = await fixture(); await open(f); await approved(f);
    await Room.updateOne({ _id: f.rooms[0]._id }, { $set: { isActive: false } });
    await activity.tick();
    assert.equal(await Presence.countDocuments({ status: 'REVOKED' }), 1);
    assert.equal((await Activity.findOne({}).lean()).activeCount, 0); assert.equal(await View.countDocuments({}), 1);
    await assert.rejects(open(f), code('OPERATIONS_SCOPE_INACTIVE'));
});
test('legacy self identity DTO remains unchanged and trusted name/env claims cannot be supplied in request body', async () => {
    const f = await fixture();
    const identity = await access.verifier.verify(f.customer, f.context.client);
    assert.deepEqual(Object.keys(identity).sort(), ['issuer', 'key', 'provider', 'subject']);
    for (const extraClaims of [{ scope: 'itzi:professional', name: 'Missing environments' }, { scope: 'itzi:professional', name: '', itzi_environment_ids: [id(f.environment)] }, { scope: 'itzi:professional', name: 'Wrong environment', itzi_environment_ids: ['123'] }]) {
        await assert.rejects(access.authenticate(f.credential, 'professional:activity', await fapi.person('bad', { extraClaims, omitDisplayName: true })), code('INVALID_ITZI_USER_TOKEN'));
    }
    await assert.rejects(activity.open(f.context, 'intake', f.pending.intakeRequestId, { sessionId: randomUUID(), sequence: 1, name: 'forged', role: 'admin' }), code('UNKNOWN_ITZI_FIELD'));
    assert.equal(await View.countDocuments({}), 0);
});
test('real HTTP presence, batch summary and person scope enforcement use the documented envelopes', async () => {
    const f = await fixture(), prefix = `/api/integrations/itzi/v2/professional/intake-requests/${f.pending.intakeRequestId}/presence/sessions`;
    const sid = randomUUID(), options = { credential: f.credential, personToken: f.person, method: 'POST' };
    const opened = ok(await call(prefix, { ...options, body: { sessionId: sid, sequence: 1 } }), 201);
    assert.equal(opened.status, 'ACTIVE'); assert.equal(opened.state, 'VIEWING'); assert.equal(opened.heartbeatSeconds, 15);
    ok(await call(`${prefix}/${sid}/state`, { ...options, body: { sequence: 2, state: 'WORKING', workingReason: 'EXPLICIT_TREATMENT_MODE' } }));
    const batch = ok(await call('/api/itzi/operations/activity/summaries', { token: f.users.manager.token, method: 'POST', body: { targets: [{ type: 'intake', id: f.pending.intakeRequestId }] } }));
    assert.equal(batch.items[0].activeCount, 1); assert.equal(batch.items[0].totalUniqueProfessionals, 1); assert.equal(JSON.stringify(batch).includes('professionals'), false);
    const detail = ok(await call(`/api/itzi/operations/intake/${f.pending.intakeRequestId}/activity`, { token: f.users.manager.token }));
    assert.equal(detail.professionals[0].displayName, 'איש מקצוע א'); assert.equal(detail.professionals[0].state, 'WORKING');
    assert.equal((await call(`${prefix}/${sid}/heartbeat`, { ...options, body: { sequence: 1 } })).status, 409);
    assert.equal((await call(prefix, { ...options, personToken: f.customer, body: { sessionId: randomUUID(), sequence: 1 } })).status, 401);
    const denied = await call('/api/itzi/operations/activity/summaries', { token: f.users.destinationManager.token, method: 'POST', body: { targets: [{ type: 'intake', id: f.pending.intakeRequestId }] } });
    assert.deepEqual(ok(denied).items, []);
    ok(await call(`${prefix}/${sid}/leave`, { ...options, body: { sequence: 3 } }));
    assert.equal((await call(`${prefix}/${sid}/heartbeat`, { ...options, body: { sequence: 4 } })).status, 409);
});
test('manual binding revocation hides metadata and terminates live sessions using immutable original storage', async () => {
    const f = await fixture();
    const ticket = ok(await call('/api/tickets', { token: f.users.manager.token, method: 'POST', body: { roomId: id(f.rooms[0]), subject: 'Synthetic manual presence', description: 'Synthetic presence test description', priority: 'LOW', fieldValues: { customerId: '0000123', customerName: 'Synthetic test', phone: '0501234567' } } }), 201);
    assert.equal((await activity.detail(f.users.manager.id, 'inquiry', ticket.id)).linked, false);
    const binding = ok(await call(`/api/itzi/clients/${f.client.id}/manual-inquiries/${ticket.id}/binding`, { token: f.users.super.token, personToken: f.customer, method: 'PUT', body: { expectedVersion: 0, expectedTicketVersion: ticket.version, publicSubject: 'Public presence test', publicDescription: 'Synthetic public description' } }));
    await activity.open(f.context, 'inquiry', ticket.id, { sessionId: randomUUID(), sequence: 1 });
    assert.equal((await activity.detail(f.users.manager.id, 'inquiry', ticket.id)).resourceId, `manual:${ticket.id}`);
    ok(await call(`/api/itzi/clients/${f.client.id}/manual-inquiries/${ticket.id}/binding/revoke`, { token: f.users.super.token, method: 'POST', body: { expectedVersion: binding.version, expectedTicketVersion: binding.ticketVersion } }));
    await activity.tick();
    assert.equal((await activity.detail(f.users.manager.id, 'inquiry', ticket.id)).linked, false);
    assert.equal(await Presence.countDocuments({ status: 'REVOKED' }), 1); assert.equal(await View.countDocuments({ resourceId: `manual:${ticket.id}` }), 1);
});
test('transfer rechecks both current and origin environment grants; cumulative history stays in original shard', async () => {
    const f = await fixture(), accepted = await approved(f);
    const originOnly = await fapi.person('origin-only-' + f.sequence, { displayName: 'Origin professional', extraClaims: { scope: 'itzi:professional', itzi_environment_ids: [id(f.environment)] } });
    const context = await access.authenticate(f.credential, 'professional:activity', originOnly);
    await activity.open(context, 'inquiry', accepted.linkedInquiryId, { sessionId: randomUUID(), sequence: 1 });
    const ticket = await Ticket.findById(accepted.linkedInquiryId).lean();
    ok(await call(`/api/tickets/${ticket._id}/transfers`, { token: f.users.super.token, method: 'POST', headers: { 'If-Match': String(ticket.version) }, body: { destinationRoomId: id(f.graphs[1].rooms[0]), reason: 'Synthetic Operations permission transfer' } }), 201);
    await activity.tick();
    assert.equal((await activity.detail(f.users.super.id, 'inquiry', accepted.linkedInquiryId)).activeCount, 0);
    await assert.rejects(activity.open(context, 'inquiry', accepted.linkedInquiryId, { sessionId: randomUUID(), sequence: 1 }), error => [403, 404].includes(error.statusCode));
    const rows = await View.find({}).lean(); assert.equal(rows.length, 1); assert.equal(id(rows[0].environmentId), id(f.environment));
    await activity.open(f.context, 'inquiry', accepted.linkedInquiryId, { sessionId: randomUUID(), sequence: 1 });
    assert.equal((await activity.detail(f.users.super.id, 'inquiry', accepted.linkedInquiryId)).totalUniqueProfessionals, 2);
});
test('credential rotation does not change person identity or cumulative totals; lease is capped at signed token expiry', async () => {
    const f = await fixture(); await open(f);
    const rotated = ok(await call(`/api/itzi/clients/${f.client.id}/rotate`, { token: f.users.super.token, method: 'POST', body: { expectedVersion: f.client.version } }));
    const context = await access.authenticate(rotated.credential, 'professional:activity', f.person);
    await open(f, context); assert.equal((await summary(f)).totalUniqueProfessionals, 1); assert.equal((await summary(f)).activeCount, 1);
    const token = await fapi.person('short-professional-' + f.sequence, { expiresIn: '30s', displayName: 'Short lived', extraClaims: { scope: 'itzi:professional', itzi_environment_ids: [id(f.environment)] } });
    const short = await access.authenticate(rotated.credential, 'professional:activity', token), session = await open(f, short);
    assert.equal(new Date(session.expiresAt).getTime(), new Date(short.professionalIdentity.expiresAt).getTime());
    now = new Date(session.expiresAt).getTime() + 1; await activity.tick();
    assert.equal(await Presence.countDocuments({ sessionId: session.sessionId, status: 'EXPIRED' }), 1);
});
test('identity authority reconfiguration or removal ends stored sessions and never reports ghost live activity', async () => {
    const f = await fixture(); await open(f);
    const original = runtime.config.itzi.identity;
    try {
        runtime.config.itzi.identity = { ...original, audience: 'api://changed-test-authority' };
        await activity.tick(); assert.equal(await Presence.countDocuments({ status: 'REVOKED' }), 1);
        runtime.config.itzi.identity = original;
        await open(f);
        runtime.config.itzi.identity = null;
        await activity.tick();
        const result = await summary(f); assert.equal(result.available, false); assert.equal(result.activeCount, null);
        assert.equal(await Presence.countDocuments({ status: 'ACTIVE' }), 0); assert.equal(await View.countDocuments({}), 1);
    } finally { runtime.config.itzi.identity = original; }
});
