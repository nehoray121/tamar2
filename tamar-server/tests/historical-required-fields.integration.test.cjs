// Tamar historical field compatibility v1
const assert = require('node:assert/strict');
const { before, after, beforeEach, test } = require('node:test');
const db = require('./helpers/testDatabase.js');
const api = require('../../e2e/itzi/windows-fixture.cjs');
const Ticket = require('../src/modules/tickets/models/Ticket.js');
const { Intake } = require('../src/modules/itzi/models.js');
let runtime;
before(async () => { await db.connectTestDatabase(); runtime = await api.application(); });
beforeEach(db.clearTestCollections);
after(async () => { if (runtime?.server) await new Promise(resolve => runtime.server.close(resolve)); await db.dropAndDisconnectTestDatabase(); });
const ok = (response, status = 200) => { assert.equal(response.status, status, JSON.stringify(response.body)); return response.data || response.body; };
const definition = (id, required = false, extra = {}) => ({ id, name: id, type: 'text', required, active: true, visible: true, showInNewInquiry: true, showInDetails: true, ...extra });
const customers = { customerId: '00123', customerName: 'Synthetic Customer', phone: '0012345678' };
const tickets = () => runtime.services.tickets.ticketService;
async function settings(f, fields, room = f.rooms[0]) {
    const service = runtime.services.settingsService, current = await service.get(f.users.super.id, api.id(room));
    return service.save(f.users.super.id, api.id(room), current.version, { ...current.value, fields });
}
const create = (f, values = {}) => tickets().create(f.users.super.id, { roomId: api.id(f.rooms[0]), subject: 'Historical fields test', description: 'Synthetic fixture only', priority: 'LOW', fieldValues: { ...customers, ...values } });

test('new create validates current requiredness; old ticket edits, assignment, transfer, acceptance and close remain operational', async () => {
    const f = await api.createFixture(runtime, { roomFields: 'none' });
    await settings(f, [definition('original', true), definition('optional')]);
    await assert.rejects(() => create(f), { code: 'INVALID_TYPED_FIELD_VALUE' });
    let ticket = await create(f, { original: 'value', optional: '', oldId: 'preserved' });
    const createdAt = ticket.createdAt, policy = ticket.fieldValidationPolicy;
    assert.deepEqual(policy.required, [{ id: 'original' }]);
    await settings(f, [definition('original'), definition('optional', true), definition('added', true, { type: 'time' })]);
    await assert.rejects(() => create(f, { original: 'value', optional: 'filled' }), { code: 'INVALID_TYPED_FIELD_VALUE' });
    ticket = await tickets().update(f.users.super.id, ticket.id, ticket.version, { fieldValues: { optional: '' }, subject: 'Edited after settings change' });
    assert.equal(ticket.fieldValues.original, 'value'); assert.equal(ticket.fieldValues.oldId, 'preserved'); assert.equal(ticket.fieldValues.added, undefined);
    await assert.rejects(() => tickets().update(f.users.super.id, ticket.id, ticket.version, { fieldValues: { original: '' } }), { code: 'INVALID_TYPED_FIELD_VALUE' });
    ticket = await runtime.services.tickets.assignmentService.replace(f.users.super.id, ticket.id, ticket.version, [f.users.ordinary.id]);
    await settings(f, [definition('destinationRequired', true)], f.rooms[1]);
    const sent = await runtime.services.tickets.transferService.initiate(f.users.super.id, ticket.id, ticket.version, { destinationRoomId: api.id(f.rooms[1]), reason: 'Historical workflow test' });
    const received = await runtime.services.tickets.transferService.accept(f.users.destinationManager.id, sent.transfer.id, sent.ticket.version);
    ticket = await tickets().update(f.users.destinationManager.id, ticket.id, received.ticket.version, { description: 'Updated in destination' });
    ticket = await tickets().close(f.users.destinationManager.id, ticket.id, ticket.version, 'Resolved synthetic ticket');
    assert.equal(ticket.status, 'CLOSED'); assert.equal(ticket.fieldValues.oldId, 'preserved');
    assert.deepEqual(ticket.fieldValidationPolicy, policy); assert.equal(String(ticket.createdAt), String(createdAt));
    const closed = await Ticket.findById(ticket.id).lean();
    await settings(f, [definition('newAfterClosure', true)], f.rooms[1]);
    assert.deepEqual(await Ticket.findById(ticket.id).lean(), closed);
});
test('option/type/dependency edits never erase stored values and explicit replacements use current rules', async () => {
    const f = await api.createFixture(runtime, { roomFields: 'none' });
    await settings(f, [definition('choice', false, { type: 'select', options: ['A', 'B'] }),
        definition('child', false, { type: 'select', options: ['X'], parentId: 'choice', dependencyMap: { A: ['X'] } }), definition('changedType')]);
    let ticket = await create(f, { choice: 'A', child: 'X', changedType: 'old text' });
    await settings(f, [definition('choice', false, { type: 'select', options: ['B'] }),
        definition('child', false, { type: 'select', options: ['Y'], parentId: 'choice', dependencyMap: { B: ['Y'] } }), definition('changedType', false, { type: 'time' })]);
    ticket = await tickets().update(f.users.super.id, ticket.id, ticket.version, { subject: 'Keep every old value' });
    assert.equal(ticket.fieldValues.choice, 'A'); assert.equal(ticket.fieldValues.child, 'X'); assert.equal(ticket.fieldValues.changedType, 'old text');
    await assert.rejects(() => tickets().update(f.users.super.id, ticket.id, ticket.version, { fieldValues: { choice: 'B' } }), { code: 'INVALID_TYPED_FIELD_VALUE' });
    ticket = await tickets().update(f.users.super.id, ticket.id, ticket.version, { fieldValues: { choice: 'B', child: 'Y', changedType: '12:34' } });
    assert.equal(ticket.fieldValues.customerId, customers.customerId); assert.equal(ticket.fieldValues.changedType, '12:34');
});
test('legacy records without a snapshot remain editable without backfill or creation date changes', async () => {
    const f = await api.createFixture(runtime, { roomFields: 'none' });
    const current = await create(f, { old: null });
    // Fixture only: reproduce a record that predates the feature. Production is never migrated.
    const model = await require('../src/infrastructure/database/modelFactory.js').modelForEnvironment('Ticket', f.environment._id);
    await model.collection.updateOne({ _id: new (require('mongoose').Types.ObjectId)(current.id) }, { $unset: { fieldValidationPolicy: '' } });
    await settings(f, [definition('new', true), definition('newCheckboxes', true, { type: 'checkboxes', options: ['A'] })]);
    const updated = await tickets().update(f.users.super.id, current.id, current.version, { fieldValues: { new: '' }, description: 'Legacy edit' });
    assert.equal(updated.fieldValidationPolicy, null); assert.equal(updated.fieldValues.old, null); assert.equal(String(updated.createdAt), String(current.createdAt));
});
test('server permissions, policy forgery, null input and optimistic concurrency cannot be bypassed', async () => {
    const f = await api.createFixture(runtime, { roomFields: 'none' });
    const ticket = await create(f, { saved: 'keep' });
    const path = '/api/tickets/' + ticket.id;
    assert.ok([403, 404].includes((await api.request(runtime, path, { token: f.users.destinationManager.token, method: 'PATCH', body: { subject: 'Unauthorized edit' }, headers: { 'If-Match': String(ticket.version) } })).status));
    for (const body of [{ fieldValidationPolicy: { version: 1, required: [] } }, { fieldValues: null }]) {
        assert.equal((await api.request(runtime, path, { token: f.users.super.token, method: 'PATCH', body, headers: { 'If-Match': String(ticket.version) } })).status, 400);
    }
    await assert.rejects(() => runtime.services.settingsService.save(f.users.ordinary.id, api.id(f.rooms[0]), 0, { fields: [] }), { code: 'SETTINGS_UPDATE_FORBIDDEN' });
    for (const value of [null, { fields: null }, { fields: [null] }]) {
        const response = await api.request(runtime, '/api/settings/rooms/' + api.id(f.rooms[0]), { token: f.users.super.token, method: 'PUT', body: { value }, headers: { 'If-Match': '0' } });
        assert.equal(response.status, 400); assert.equal(response.body.error.code, 'INVALID_FIELD_DEFINITIONS');
    }
    const results = await Promise.allSettled([
        tickets().update(f.users.super.id, ticket.id, ticket.version, { fieldValues: { added: 'one' } }),
        tickets().update(f.users.super.id, ticket.id, ticket.version, { fieldValues: { added: 'two' } }),
        settings(f, [definition('newRequired', true)])
    ]);
    assert.equal(results.slice(0, 2).filter(r => r.status === 'fulfilled').length, 1);
    assert.equal(results.slice(0, 2).find(r => r.status === 'rejected').reason.code, 'VERSION_CONFLICT');
    assert.equal(results[2].status, 'fulfilled');
    const stored = await Ticket.findById(ticket.id).lean();
    assert.equal(stored.fieldValues.saved, 'keep'); assert.equal(stored.version, ticket.version + 1); assert.deepEqual(stored.fieldValidationPolicy.required, []);
});
test('creation racing a settings change persists rules from the same settings version that validated its values', async () => {
    const f = await api.createFixture(runtime, { roomFields: 'none' });
    const old = await settings(f, [definition('first', true)]);
    const results = await Promise.allSettled([create(f, { first: 'ok' }), settings(f, [definition('first', true), definition('later', true)])]);
    assert.equal(results[1].status, 'fulfilled');
    if (results[0].status === 'fulfilled') {
        assert.equal(results[0].value.fieldValidationPolicy.settingsVersion, old.version);
        assert.deepEqual(results[0].value.fieldValidationPolicy.required, [{ id: 'first' }]);
    } else assert.equal(results[0].reason.code, 'INVALID_TYPED_FIELD_VALUE');
});
test('ITZ pending approval uses current rules, preserves raw payload and duplicate protection, and never requires a registered requester', async () => {
    const f = await api.createFixture(runtime); ok(await api.configure(runtime, f));
    const payload = api.body(f), receipt = ok(await api.ingest(runtime, f, payload), 201);
    const pending = ok(await api.detail(runtime, f, receipt));
    const before = await runtime.services.settingsService.get(f.users.super.id, api.id(f.rooms[0]));
    await settings(f, [...before.value.fields, definition('requiredAtApproval', true)]);
    assert.equal((await api.approval(runtime, f, pending)).status, 400);
    const stillPending = await Intake.findById(receipt.intakeRequestId).lean();
    assert.equal(stillPending.status, 'PENDING'); assert.deepEqual(stillPending.rawPayload, payload);
    const approved = ok(await api.approval(runtime, f, pending, { reviewDraft: { fieldValues: { requiredAtApproval: 'reviewed' } } }));
    let ticket = await tickets().get(f.users.super.id, approved.linkedInquiryId);
    assert.ok(ticket.fieldValidationPolicy.required.some(rule => rule.id === 'requiredAtApproval'));
    assert.equal(ticket.fieldValues.customerId, payload.requester.claimedPersonalNumber);
    assert.equal(await require('../src/modules/users/models/User.js').countDocuments({ personalNumber: payload.requester.claimedPersonalNumber }), 0);
    assert.equal(ok(await api.approval(runtime, f, pending)).linkedInquiryId, ticket.id);
    assert.equal(ok(await api.ingest(runtime, f, payload)).intakeRequestId, receipt.intakeRequestId);
    await settings(f, [...before.value.fields, definition('requiredAtApproval', true), definition('later', true)]);
    ticket = await tickets().update(f.users.super.id, ticket.id, ticket.version, { subject: 'ITZ still editable' });
    ticket = await tickets().close(f.users.super.id, ticket.id, ticket.version, 'Resolved ITZ fixture');
    assert.equal(ticket.status, 'CLOSED'); assert.equal(ticket.fieldValues.later, undefined);
});
