const assert = require('node:assert/strict');
const test = require('node:test');
const { randomBytes } = require('node:crypto');
// These authorization fixtures use canonical string identifiers, as Phase 11 does.
// Real schema tests below still load the project's installed Mongoose schemas.
const { ROLES } = require('../src/shared/auth/policy/constants.js');
const { sanitizeFieldValues } = require('../src/modules/tickets/domain/fieldValues.js');
const TicketAuthorizationService = require('../src/modules/tickets/services/TicketAuthorizationService.js');
const TicketCapabilityService = require('../src/modules/tickets/services/TicketCapabilityService.js');
const TicketRealtimePublisher = require('../src/modules/tickets/services/TicketRealtimePublisher.js');

const ids = () => ({
    systemId: randomBytes(12).toString('hex'),
    environmentId: randomBytes(12).toString('hex'),
    subEnvironmentId: randomBytes(12).toString('hex'),
    currentRoomId: randomBytes(12).toString('hex')
});
const membership = (role, ticket) => ({
    role,
    systemId: ticket.systemId,
    environmentId: ticket.environmentId,
    subEnvironmentId: ticket.subEnvironmentId,
    roomId: ticket.currentRoomId
});
// Effective access is already resolved by the shared scope resolver. Membership
// labels alone are NOT authority to enter a room (current Phase 11 contract).
const access = (memberships, overrides = {}) => ({
    isActive: true,
    memberships,
    roomIds: [...new Set(memberships.map(item => String(item.roomId)))],
    managedRoomIds: [...new Set(memberships.filter(item => item.role !== ROLES.ROOM_USER).map(item => String(item.roomId)))],
    ...overrides
});

test('fieldValues accepts bounded JSON-safe plain objects and returns a prototype-safe copy', () => {
    const result = sanitizeFieldValues({ text: 'safe', nested: { list: [1, true, null] } });
    assert.equal(Object.getPrototypeOf(result), null);
    assert.deepEqual(JSON.parse(JSON.stringify(result)), { text: 'safe', nested: { list: [1, true, null] } });
});
test('fieldValues rejects a root array', () => assert.throws(() => sanitizeFieldValues([]), (error) => error.code === 'INVALID_FIELD_VALUES'));
test('fieldValues rejects non-finite numbers', () => assert.throws(() => sanitizeFieldValues({ value: Infinity }), (error) => error.code === 'INVALID_FIELD_VALUES'));
test('fieldValues rejects dangerous dollar and dotted keys', () => {
    for (const value of [{ $where: 'x' }, { 'a.b': 1 }]) assert.throws(() => sanitizeFieldValues(value), (error) => error.code === 'INVALID_FIELD_VALUES');
});
test('fieldValues rejects prototype-pollution keys parsed from JSON', () => {
    assert.throws(() => sanitizeFieldValues(JSON.parse('{"__proto__":{"polluted":true}}')), (error) => error.code === 'INVALID_FIELD_VALUES');
});
test('fieldValues rejects excessive depth, key count and serialized size', () => {
    assert.throws(() => sanitizeFieldValues({ a: { b: { c: { d: { e: 1 } } } } }));
    assert.throws(() => sanitizeFieldValues(Object.fromEntries(Array.from({ length: 101 }, (_, index) => [`k${index}`, index]))));
    assert.throws(() => sanitizeFieldValues({ large: 'x'.repeat(66 * 1024) }));
});

test('Ticket schema is strict, version-key free and defines the required Phase 4 indexes', () => {
    const Ticket = require('../src/modules/tickets/models/Ticket.js');
    assert.equal(Ticket.schema.options.strict, 'throw');
    assert.equal(Ticket.schema.options.versionKey, false);
    const names = new Set(Ticket.schema.indexes().map(([, options]) => options.name));
    for (const name of [
        'uniq_ticket_number', 'uniq_ticket_sequence_per_system', 'ticket_current_room_status_updated',
        'ticket_visible_room_status_updated', 'ticket_creator_status_updated', 'ticket_assignee_status_updated',
        'ticket_system_status_created', 'ticket_environment_status_updated',
        'ticket_sub_environment_status_updated', 'ticket_status_closed'
    ]) assert.ok(names.has(name), name);
});
test('TicketSequence and TicketHistory expose the required indexes', () => {
    const TicketHistory = require('../src/modules/tickets/models/TicketHistory.js');
    const TicketSequence = require('../src/modules/tickets/models/TicketSequence.js');
    assert.ok(TicketSequence.schema.indexes().some(([, options]) => options.name === 'uniq_ticket_sequence_system' && options.unique));
    const historyNames = new Set(TicketHistory.schema.indexes().map(([, options]) => options.name));
    for (const name of ['ticket_history_chronology', 'ticket_history_version', 'ticket_history_actor', 'ticket_history_event']) assert.ok(historyNames.has(name));
});

test('authorization follows resolved room access, not membership labels alone', () => {
    const ticket = ids();
    const service = new TicketAuthorizationService({ scopeResolver: null });
    for (const role of Object.values(ROLES)) {
        assert.equal(service.canView(access([membership(role, ticket)]), ticket), true, role);
    }
    for (const role of [ROLES.ROOM_USER, ROLES.ROOM_MANAGER, ROLES.SYSTEM_ADMIN, ROLES.ENVIRONMENT_ADMIN]) {
        assert.equal(service.canView(access([membership(role, ticket)], { roomIds: [] }), ticket), false, role);
    }
    assert.equal(service.canView(access([{ ...membership(ROLES.ROOM_USER, ticket), roomId: randomBytes(12).toString('hex') }]), ticket), false);
});
test('all active current-room members may edit OPEN tickets, matching Phase 11', () => {
    const ticket = { ...ids(), status: 'OPEN', activeTransferId: null };
    const service = new TicketAuthorizationService({ scopeResolver: null });
    for (const role of Object.values(ROLES)) {
        const actor = access([membership(role, ticket)]);
        assert.equal(service.canEdit(actor, ticket), true, role);
        assert.equal(service.canClose(actor, ticket), true, role);
        assert.equal(service.canTransfer(actor, ticket), true, role);
        assert.equal(service.canEdit(actor, { ...ticket, status: 'CLOSED' }), false, role);
    }
});
test('current capabilities keep closed workflow read-only without removing chat or explicit reopen', () => {
    const ticket = { ...ids(), status: 'OPEN', activeTransferId: null };
    const authorizationService = new TicketAuthorizationService({ scopeResolver: null });
    const capabilities = new TicketCapabilityService({ authorizationService });
    const roomUser = capabilities.forTicket(access([membership(ROLES.ROOM_USER, ticket)]), ticket);
    for (const key of ['canView', 'canEdit', 'canClose', 'canTransfer', 'canWriteChat']) assert.equal(roomUser[key], true, key);
    for (const key of ['canReopen', 'canAssign', 'canAcceptTransfer', 'canCancelTransfer', 'canChangeCategory', 'canChangePin']) assert.equal(roomUser[key], false, key);
    const manager = capabilities.forTicket(access([membership(ROLES.ROOM_MANAGER, ticket)]), ticket);
    assert.equal(manager.canAssign, true);
    const closed = capabilities.forTicket(access([membership(ROLES.ROOM_MANAGER, ticket)]), { ...ticket, status: 'CLOSED' });
    assert.equal(closed.isReadOnly, true);
    assert.equal(closed.readOnlyReason, 'TICKET_CLOSED');
    for (const key of ['canEdit', 'canClose', 'canAssign', 'canTransfer', 'canAcceptTransfer', 'canCancelTransfer']) assert.equal(closed[key], false, key);
    assert.equal(closed.canReopen, true);
    assert.equal(closed.canWriteChat, true);
});
test('inactive access cannot view, edit, close, transfer, assign, reopen or chat', () => {
    const ticket = { ...ids(), status: 'OPEN' };
    const service = new TicketAuthorizationService({ scopeResolver: null });
    for (const role of Object.values(ROLES)) {
        const actor = access([membership(role, ticket)], { isActive: false });
        for (const action of ['canView', 'canEdit', 'canClose', 'canTransfer', 'canAssign', 'canWriteChat']) assert.equal(Boolean(service[action](actor, ticket)), false, role + ':' + action);
        assert.equal(service.canReopen(actor, { ...ticket, status: 'CLOSED' }), false, role);
    }
});
test('resolved access to another room cannot mutate this room through a stale membership', () => {
    const ticket = { ...ids(), status: 'OPEN' }, other = randomBytes(12).toString('hex');
    const service = new TicketAuthorizationService({ scopeResolver: null });
    for (const role of [ROLES.ROOM_USER, ROLES.ROOM_MANAGER, ROLES.SYSTEM_ADMIN, ROLES.ENVIRONMENT_ADMIN]) {
        const actor = access([membership(role, ticket)], { roomIds: [other], managedRoomIds: [other] });
        for (const action of ['canView', 'canEdit', 'canClose', 'canAssign', 'canTransfer', 'canWriteChat']) assert.equal(Boolean(service[action](actor, ticket)), false, role + ':' + action);
    }
});
test('system administrator membership never grants access to another system', () => {
    const ticket = { ...ids(), status: 'OPEN' };
    const service = new TicketAuthorizationService({ scopeResolver: null });
    const actor = access([{ ...membership(ROLES.SUPER_ADMIN, ticket), systemId: randomBytes(12).toString('hex') }], { roomIds: [], managedRoomIds: [] });
    for (const action of ['canView', 'canEdit', 'canClose', 'canAssign', 'canTransfer', 'canWriteChat']) assert.equal(Boolean(service[action](actor, ticket)), false, action);
});
test('previous-room visibility is read-only for workflow operations', () => {
    const ticket = { ...ids(), status: 'OPEN' }, previous = randomBytes(12).toString('hex');
    ticket.visibleRoomIds = [previous, ticket.currentRoomId];
    const actor = access([{ ...membership(ROLES.ROOM_USER, ticket), roomId: previous }]);
    const service = new TicketAuthorizationService({ scopeResolver: null });
    assert.equal(service.canView(actor, ticket), true);
    for (const action of ['canEdit', 'canClose', 'canAssign', 'canTransfer']) assert.equal(Boolean(service[action](actor, ticket)), false, action);
    const view = new TicketCapabilityService({ authorizationService: service }).forTicket(actor, ticket);
    assert.equal(view.isReadOnly, true);
    assert.equal(view.readOnlyReason, 'PREVIOUS_ROOM_READ_ONLY');
});
test('ordinary room users cannot gain assignment authority without a managed room', () => {
    const ticket = { ...ids(), status: 'OPEN' };
    const service = new TicketAuthorizationService({ scopeResolver: null });
    assert.equal(service.canAssign(access([membership(ROLES.ROOM_USER, ticket)]), ticket), false);
    assert.equal(service.canAssign(access([membership(ROLES.ROOM_MANAGER, ticket)]), ticket), true);
    assert.equal(service.canAssign(access([membership(ROLES.ROOM_MANAGER, ticket)]), { ...ticket, activeTransferId: 'pending' }), false);
});
test('realtime publisher emits only bounded routing-safe ticket fields to the exact room union', () => {
    const emitted = [], calls = [];
    const io = { to: (rooms) => {
        const targets = Array.isArray(rooms) ? rooms.slice() : [rooms];
        calls.push(targets);
        return { emit: (event, payload) => emitted.push({ rooms: targets, event, payload }) };
    } };
    const publisher = new TicketRealtimePublisher({ logger: { warn() {} } });
    publisher.setIo(io);
    const ticket = {
        _id: 'ticket', ticketNumber: 'SYS-00000001', ...ids(), status: 'OPEN', version: 2,
        updatedAt: new Date(), description: 'private-field-value', fieldValues: { confidential: true }
    };
    ticket.visibleRoomIds = [ticket.currentRoomId, 'previous-room', 'previous-room'];
    publisher.publish('ticket:updated', ticket);
    assert.doesNotMatch(JSON.stringify(emitted), /private-field-value|confidential|description|fieldValues/);
    assert.equal(calls.length, 1, 'One room-union target avoids duplicate broadcasts.');
    const expected = [
        `system:${ticket.systemId}`, `environment:${ticket.environmentId}`,
        `subEnvironment:${ticket.subEnvironmentId}`, `room:${ticket.currentRoomId}`, 'room:previous-room'
    ];
    assert.deepEqual([...calls[0]].sort(), expected.sort());
    assert.equal(new Set(calls[0]).size, calls[0].length);
    assert.deepEqual(emitted.map(entry => entry.event), ['ticket:updated', 'dashboard:invalidate']);
    const keys = [
        'eventType', 'ticketId', 'ticketNumber', 'systemId', 'environmentId', 'subEnvironmentId',
        'currentRoomId', 'visibleRoomIds', 'status', 'version', 'updatedAt'
    ].sort();
    assert.deepEqual(Object.keys(emitted[0].payload).sort(), keys);
    assert.deepEqual(Object.keys(emitted[1].payload).sort(), [...keys, 'reason'].sort());
    assert.equal(emitted[1].payload.reason, 'ticket:updated');
});
