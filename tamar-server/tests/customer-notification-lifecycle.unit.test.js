const test = require('node:test');
const assert = require('node:assert/strict');
const TicketService = require('../src/modules/tickets/services/TicketService.js');
const { sanitizeFieldValues } = require('../src/modules/tickets/domain/fieldValues.js');
const { parseCreateTicket, parseNotificationRetry } = require('../src/modules/tickets/validation/ticketValidation.js');
const { validateTypedValues } = require('../src/modules/tickets/domain/typedFieldValidation.js');

function fixture({ failNotification = false, canClose = true, canManage = true, canView = true } = {}) {
    let state = { ticket: null, events: [], notifications: [], sequence: 0 };
    const session = { inTransaction: () => true };
    const realtime = [];
    const service = new TicketService({
        transactionRunner: { async run(work) {
            const before = structuredClone(state);
            try { return await work(session); } catch (error) { state = before; throw error; }
        } },
        authorizationService: {
            resolveAccess: async () => ({}), canCreate: () => true, canView: () => canView,
            canClose: () => canClose, canReopen: () => true, actorRoleContext: () => 'ROOM_MANAGER',
            hasManagementAuthority: () => canManage
        },
        organization: { integrityService: { resolveRoom: async () => ({
            system: { _id: 'system', key: 'SYN' }, environment: { _id: 'origin' },
            subEnvironment: { _id: 'sub' }, room: { _id: 'room' }
        }) } },
        creationAssignmentService: { prepare: async (_actor, payload) => state.ticket?.creationRequestKey === payload.clientRequestId
            ? { previous: structuredClone(state.ticket) } : { requestKey: payload.clientRequestId } },
        sequenceRepository: { allocate: async () => ++state.sequence },
        ticketRepository: {
            create: async payload => {
                state.ticket = { ...payload, _id: 'canonical', storageEnvironmentId: 'origin' };
                return { ...state.ticket, toObject: () => structuredClone(state.ticket) };
            },
            findById: async () => structuredClone(state.ticket),
            close: async (_id, version, changes) => {
                if (state.ticket.version !== version) return null;
                state.ticket = { ...state.ticket, ...changes, version: version + 1 };
                return structuredClone(state.ticket);
            },
            reopen: async (_id, version) => {
                state.ticket = { ...state.ticket, status: 'OPEN', closedAt: null, closedBy: null, closureSummary: null, version: version + 1 };
                return structuredClone(state.ticket);
            }
        },
        historyRepository: { withTicketActors: async tickets => tickets, append: async (payload, options) => {
            assert.equal(options.session, session);
            const event = { ...payload, _id: `event-${state.events.length + 1}` };
            state.events.push(event); return event;
        } },
        customerNotifications: {
            enqueue: async ({ session: passed, ticket, ...event }) => {
                assert.equal(passed, session);
                if (failNotification) throw new Error('outbox persistence failed');
                state.notifications.push({ ...event, ticketId: ticket._id, recipient: require('../src/modules/customerNotifications/emailAddress.js').recipientEmail(ticket.fieldValues.customerId, '@example.test') });
            },
            listForTicket: async () => [{ id: 'failed', state: 'FAILED', retryable: true }, { id: 'accepted', state: 'ACCEPTED', retryable: false }],
            retry: async options => { assert.equal(options.session, session); }
        },
        realtimePublisher: { publish: (...event) => realtime.push(event) },
        assigneeSummaryService: { forTicket: async () => [] },
        capabilityService: { forTicket: () => ({}) }
    });
    return { service, state: () => state, realtime };
}
const payload = extra => ({ roomId: 'room', subject: 'Synthetic', description: 'INTERNAL', priority: 'MEDIUM',
    clientRequestId: 'stable-request', fieldValues: { customerId: '00012345', phone: '0500000000', customerName: 'יעל בדיקה', customerEmail: 'customer@example.test' }, ...extra });

test('creation captures one opening event in the same transaction; replay produces no second event', async () => {
    const f = fixture();
    const first = await f.service.create('operator', payload());
    const replay = await f.service.create('operator', payload());
    assert.equal(first.id, replay.id);
    assert.equal(first.status, 'OPEN');
    assert.deepEqual(f.state().notifications.map(n => [n.eventType, n.eventSequence, n.recipient]), [['OPENED', 1, '00012345@example.test']]);
    assert.equal(f.state().sequence, 1);
});

test('publish and close uses one ticket, normal history and two ordered transactional intents', async () => {
    const f = fixture();
    const result = await f.service.create('operator', payload({ publishAndClose: true, closureSummary: 'Internal resolution' }));
    assert.equal(result.status, 'CLOSED');
    assert.equal(result.version, 2);
    assert.equal(f.state().sequence, 1);
    assert.deepEqual(f.state().events.map(e => e.eventType), ['TICKET_CREATED', 'TICKET_CLOSED']);
    assert.deepEqual(f.state().notifications.map(n => [n.ticketId, n.eventType, n.eventSequence]), [['canonical', 'OPENED', 1], ['canonical', 'CLOSED', 2]]);
    assert.ok(f.realtime.some(([event]) => event === 'ticket:closed'));
    await f.service.create('operator', payload({ publishAndClose: true, closureSummary: 'Internal resolution' }));
    assert.equal(f.state().notifications.length, 2);
});

test('normal closure permissions apply to publish and close and rollback creation with all intents', async () => {
    const f = fixture({ canClose: false });
    await assert.rejects(f.service.create('operator', payload({ publishAndClose: true, closureSummary: 'Internal resolution' })), { code: 'TICKET_CLOSE_FORBIDDEN' });
    assert.equal(f.state().ticket, null);
    assert.equal(f.state().notifications.length, 0);
    assert.equal(f.realtime.length, 0);
});

test('outbox failure rolls back ticket, history and sequence and publishes no success event', async () => {
    const f = fixture({ failNotification: true });
    await assert.rejects(f.service.create('operator', payload()), /outbox persistence failed/);
    assert.deepEqual(f.state(), { ticket: null, events: [], notifications: [], sequence: 0 });
    assert.equal(f.realtime.length, 0);
});

test('repeated close is rejected, reopen emits no creation mail, and later close has a new event identity', async () => {
    const f = fixture();
    await f.service.create('operator', payload());
    await f.service.close('operator', 'canonical', 1, 'First closure');
    await assert.rejects(f.service.close('operator', 'canonical', 1, 'First closure'), { code: 'TICKET_ALREADY_CLOSED' });
    await f.service.reopen('operator', 'canonical', 2);
    assert.equal(f.state().notifications.length, 2);
    await f.service.close('operator', 'canonical', 3, 'Later closure');
    assert.deepEqual(f.state().notifications.map(n => [n.eventType, n.eventSequence]), [['OPENED', 1], ['CLOSED', 2], ['CLOSED', 4]]);
});

test('notification status/retry require current authorized inquiry access and retry management authority', async () => {
    const denied = fixture({ canView: false }); await denied.service.create('operator', payload());
    await assert.rejects(denied.service.notificationStatus('stranger', 'canonical'), { code: 'TICKET_NOT_FOUND' });
    await assert.rejects(denied.service.retryNotification('stranger', 'canonical', 'failed'), { code: 'TICKET_NOT_FOUND' });
    const reader = fixture({ canManage: false }); await reader.service.create('operator', payload());
    assert.ok((await reader.service.notificationStatus('operator', 'canonical')).notifications.every(n => !n.canRetry));
    await assert.rejects(reader.service.retryNotification('operator', 'canonical', 'failed'), { code: 'CUSTOMER_NOTIFICATION_RETRY_FORBIDDEN' });
    const manager = fixture(); await manager.service.create('operator', payload());
    assert.deepEqual((await manager.service.retryNotification('operator', 'canonical', 'failed')).notifications.map(n => n.canRetry), [true, false]);
});

test('API discards manual recipients and preserves unrelated fields', () => {
    for (const email of ['a@b\r\nBcc:c@d', 'a@b,c@d', 'a@b;c@d', 'Person <a@b>', 'a..b@example.test', null, 42]) {
        assert.equal(sanitizeFieldValues({ customerEmail: email }).customerEmail, undefined);
    }
    assert.equal(sanitizeFieldValues({ customerEmail: ' a@internal ', customerId: '00123' }).customerEmail, undefined);
    assert.equal(sanitizeFieldValues({ customerEmail: '' }).customerEmail, undefined);
    assert.equal(sanitizeFieldValues({ customerId: '00123' }).customerId, '00123');
});

test('create parser validates publish-close summary and retry parser accepts only stable notification identifiers', () => {
    const parse = body => { let error; const request = { body }; parseCreateTicket(request, {}, e => { error = e; }); return { error, input: request.ticketInput }; };
    const valid = { ...payload(), roomId: '0123456789abcdef01234567' };
    assert.ok(parse({ ...valid, publishAndClose: true }).error);
    assert.ok(parse({ ...valid, publishAndClose: true, closureSummary: 'x' }).error);
    assert.ok(parse({ ...valid, closureSummary: 'summary' }).error);
    assert.equal(parse({ ...valid, publishAndClose: true, closureSummary: 'summary' }).input.publishAndClose, true);
    let error; const request = { params: { notificationId: `customer-email:${'a'.repeat(64)}` }, body: {} };
    parseNotificationRetry(request, {}, e => { error = e; }); assert.equal(error, undefined);
    parseNotificationRetry({ ...request, body: { recipient: 'someone@else' } }, {}, e => { error = e; }); assert.ok(error);
});

test('configured required treatment applies to publish and close without inventing a new room field', () => {
    const fields = [{ id: 'treatment', type: 'select', required: true, options: ['טופל במקום'] }];
    assert.throws(() => validateTypedValues(fields, {}, undefined, { publishAndClose: true }), { code: 'INVALID_TYPED_FIELD_VALUE' });
    const multiline = `טופל במקום\n${'בדיקה חוזרת '.repeat(350)}\nהסתיים`;
    assert.equal(validateTypedValues(fields, { treatment: multiline }, undefined, { publishAndClose: true }).treatment, multiline);
    assert.equal(validateTypedValues(fields, { treatment: 'טופל במקום' }, undefined, { publishAndClose: true }).treatment, 'טופל במקום');
    assert.deepEqual(validateTypedValues([], {}, undefined, { publishAndClose: true }), {});
});
