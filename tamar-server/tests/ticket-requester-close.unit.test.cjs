'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const TicketService = require('../src/modules/tickets/services/TicketService.js');
const SlaService = require('../src/modules/sla/SlaService.js');
const Ticket = require('../src/modules/tickets/models/Ticket.js');
const TicketHistory = require('../src/modules/tickets/models/TicketHistory.js');
const TicketRepository = require('../src/modules/tickets/repositories/TicketRepository.js');
const { toTicketDto, toHistoryDto } = require('../src/modules/tickets/services/ticketDto.js');
const { normalizeExternalClosureActor } = require('../src/modules/tickets/domain/ticketClosureActor.js');

const oid = n => n.toString(16).padStart(24, '0');
const actor = () => ({ source: 'ITZI', integrationClientId: oid(90), identityKey: 'a'.repeat(64), linkId: oid(91) });
const ticket = () => ({ _id: oid(1), systemId: oid(2), environmentId: oid(3), subEnvironmentId: oid(4),
    originalRoomId: oid(5), currentRoomId: oid(5), visibleRoomIds: [oid(5)], sequenceNumber: 1,
    ticketNumber: 'SYN-00000001', subject: 'Synthetic closure', description: 'Private ticket description',
    priority: 'LOW', fieldValues: {}, status: 'OPEN', createdBy: oid(6), activeTransferId: null, version: 7,
    sla: { enabled: true, policyVersion: 2, dueAt: new Date('2099-01-01T00:00:00Z'), nextCheckAt: new Date('2098-12-31T00:00:00Z') } });

function fixture({ failAt, casMiss = false, canView = true, canClose = true } = {}) {
    const session = { inTransaction: () => true };
    let state = { ticket: ticket(), history: [], slaEvents: [], notifications: [] };
    const realtime = [];
    const slaService = new SlaService({});
    slaService.record = async (value, kind, actorId, supplied, details, now) => {
        assert.equal(supplied, session);
        state.slaEvents.push({ ticketId: value._id, version: value.version, kind, actorId, details, now });
    };
    const service = new TicketService({
        transactionRunner: { async run(work) { const before = structuredClone(state);
            try { return await work(session); } catch (error) { state = before; throw error; } } },
        authorizationService: { resolveAccess: async () => ({ staff: true }), canView: () => canView,
            canClose: () => canClose, actorRoleContext: () => 'ROOM_MANAGER' },
        ticketRepository: { findById: async () => structuredClone(state.ticket), close: async (_id, version, values, options) => {
            assert.equal(options.session, session); if (casMiss || version !== state.ticket.version) return null;
            state.ticket = { ...state.ticket, ...values, version: version + 1 }; return structuredClone(state.ticket);
        } },
        historyRepository: { withTicketActors: async tickets => tickets, append: async (value, options) => {
            assert.equal(options.session, session); if (failAt === 'history') throw new Error('synthetic history failure');
            const event = { ...value, _id: oid(100 + state.history.length) }; state.history.push(event); return event;
        } },
        customerNotifications: { enqueue: async value => {
            assert.equal(value.session, session); if (failAt === 'outbox') throw new Error('synthetic outbox failure');
            state.notifications.push({ eventId: value.eventId, eventType: value.eventType, eventSequence: value.eventSequence });
        } },
        slaService, realtimePublisher: { publish: (...args) => realtime.push(args) },
        assigneeSummaryService: { forTicket: async () => [] }, capabilityService: { forTicket: () => ({}) }
    });
    const args = overrides => ({ ticket: structuredClone(state.ticket), expectedVersion: 7, closureSummary: 'Resolved by requester',
        actorUserId: null, actorRoleContext: 'EXTERNAL_REQUESTER', externalActor: actor(), ...overrides });
    return { service, session, args, state: () => state, realtime,
        close: overrides => service.transactionRunner.run(s => service.closeAuthorizedWithinTransaction(args(overrides), s)) };
}

test('verified requester shared closure uses genuine external attribution, SLA and one transactional outbox event', async () => {
    const f = fixture(); const result = await f.close();
    assert.equal(result.ticket.status, 'CLOSED'); assert.equal(result.ticket.version, 8);
    assert.equal(result.ticket.closedBy, null); assert.deepEqual(result.ticket.closedByExternal, actor());
    assert.equal(result.ticket.sla.outcome, 'met'); assert.equal(result.ticket.sla.nextCheckAt, null);
    assert.equal(f.state().history.length, 1); const event = f.state().history[0];
    assert.equal(event.eventType, 'TICKET_CLOSED'); assert.equal(event.actorUserId, null);
    assert.equal(event.actorRoleContext, 'EXTERNAL_REQUESTER'); assert.deepEqual(event.externalActor, actor());
    assert.deepEqual(event.metadata, { source: 'ITZI_SELF_CLOSE' });
    assert.equal(f.state().slaEvents[0].actorId, null);
    assert.deepEqual(f.state().slaEvents[0].details.externalActor, actor());
    assert.equal(f.state().slaEvents[0].details.source, 'ITZI_SELF_CLOSE');
    assert.deepEqual(f.state().notifications, [{ eventId: event._id, eventType: 'CLOSED', eventSequence: 8 }]);
    assert.equal(f.realtime.length, 0, 'the transaction owner publishes only after commit');
});

test('ordinary staff close retains staff authorization, local attribution and ordinary history', async () => {
    const f = fixture(); const result = await f.service.close(oid(6), oid(1), 7, 'Staff closure');
    assert.equal(result.closure.closedBy, oid(6)); assert.equal(f.state().ticket.closedByExternal, null);
    assert.equal(f.state().history[0].actorUserId, oid(6)); assert.equal(f.state().history[0].externalActor, undefined);
    assert.equal(f.state().slaEvents[0].actorId, oid(6)); assert.equal(f.state().slaEvents[0].details.source, undefined);
    assert.deepEqual(f.realtime.map(item => item[0]), ['ticket:closed', 'ticket:history:created']);
    for (const [options, code] of [[{ canView: false }, 'TICKET_NOT_FOUND'], [{ canClose: false }, 'TICKET_CLOSE_FORBIDDEN']]) {
        const denied = fixture(options); const before = structuredClone(denied.state());
        await assert.rejects(denied.service.close(oid(6), oid(1), 7, 'Staff closure'), { code });
        assert.deepEqual(denied.state(), before);
    }
});

test('shared closure enforces OPEN, version and transfer guards before emitting any writes', async () => {
    for (const [changes, code] of [[{ status: 'CLOSED' }, 'TICKET_ALREADY_CLOSED'], [{ status: 'INVALID' }, 'TICKET_CLOSE_BLOCKED'],
        [{ version: 8 }, 'VERSION_CONFLICT'], [{ activeTransferId: oid(8) }, 'TICKET_CLOSE_BLOCKED']]) {
        const f = fixture(); const before = structuredClone(f.state());
        await assert.rejects(f.close({ ticket: { ...ticket(), ...changes } }), { code });
        assert.deepEqual(f.state(), before);
    }
});

test('shared closure validates session, numeric version and existing normalized summary contract', async () => {
    const f = fixture();
    await assert.rejects(f.service.closeAuthorizedWithinTransaction(f.args(), null), /transaction session/);
    for (const expectedVersion of ['7', 0, -1, 1.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1]) {
        await assert.rejects(f.close({ expectedVersion }), { code: 'VALIDATION_ERROR' });
    }
    for (const closureSummary of [null, 42, '', '  ', 'ab', 'x'.repeat(5001), 'bad\u0000summary', 'bad\nsummary']) {
        await assert.rejects(f.close({ closureSummary }), { code: 'VALIDATION_ERROR' });
    }
    assert.equal(f.state().history.length, 0);
    const result = await f.close({ closureSummary: '  Resolved  ' });
    assert.equal(result.ticket.closureSummary, 'Resolved');
});

test('external attribution rejects staff impersonation, missing binding, unknown claims and malformed pointers', async () => {
    for (const override of [{ actorUserId: oid(6) }, { actorRoleContext: 'SUPER_ADMIN' }, { externalActor: null },
        { externalActor: { ...actor(), rawJwt: 'secret' } }, { externalActor: { ...actor(), identityKey: 'a'.repeat(64) + '\n' } },
        { externalActor: { ...actor(), source: 'TAMAR' } }, { externalActor: { ...actor(), linkId: 'invalid' } }]) {
        const f = fixture(); const before = structuredClone(f.state());
        await assert.rejects(f.close(override), { code: 'INVALID_TICKET_CLOSURE_ACTOR' }); assert.deepEqual(f.state(), before);
    }
    assert.deepEqual(normalizeExternalClosureActor({ ...actor(), linkId: new mongoose.Types.ObjectId(oid(91)) }), actor());
});

test('history, outbox and CAS failures abort the shared transaction including the SLA event', async () => {
    for (const options of [{ failAt: 'history' }, { failAt: 'outbox' }, { casMiss: true }]) {
        const f = fixture(options); const before = structuredClone(f.state());
        await assert.rejects(f.close()); assert.deepEqual(f.state(), before); assert.deepEqual(f.realtime, []);
    }
});

test('Ticket schema requires exactly one local or external closure actor and keeps legacy staff records valid', async () => {
    const closure = { ...ticket(), status: 'CLOSED', closedAt: new Date(), closureSummary: 'Valid closure' };
    await new Ticket({ ...closure, closedBy: oid(6) }).validate();
    await new Ticket({ ...closure, closedBy: null, closedByExternal: actor() }).validate();
    await assert.rejects(new Ticket({ ...closure, closedBy: null }).validate());
    await assert.rejects(new Ticket({ ...closure, closedBy: oid(6), closedByExternal: actor() }).validate());
    await assert.rejects(new Ticket({ ...ticket(), closedByExternal: actor() }).validate());
});

test('immutable TicketHistory permits null staff ID only with typed external closure provenance', async () => {
    const f = fixture(); await f.close(); const record = f.state().history[0];
    await new TicketHistory(record).validate();
    for (const changes of [{ actorUserId: oid(6) }, { eventType: 'TICKET_CREATED' }, { actorRoleContext: 'SUPER_ADMIN' },
        { metadata: {} }, { externalActor: undefined }]) await assert.rejects(new TicketHistory({ ...record, ...changes }).validate());
    await new TicketHistory({ ...record, actorUserId: oid(6), actorRoleContext: 'ROOM_MANAGER', externalActor: undefined, metadata: {} }).validate();
});

test('staff DTO labels external requester without disclosing identity key or protected link identifiers', async () => {
    const f = fixture(); await f.close(); const dto = toTicketDto(f.state().ticket, {});
    const history = toHistoryDto(f.state().history[0]);
    assert.equal(dto.closure.closedBy, null); assert.equal(dto.closure.actor.kind, 'EXTERNAL_REQUESTER');
    assert.equal(history.actor.userId, null); assert.equal(history.actor.kind, 'EXTERNAL_REQUESTER');
    assert.equal(history.actor.displayName, null, 'role alone does not identify the person by name');
    for (const secret of [actor().identityKey, actor().linkId, actor().integrationClientId]) {
        assert.ok(!JSON.stringify([dto, history]).includes(secret));
    }
});

test('real repository reopen command clears both actor forms in the same versioned update', async t => {
    const captured = []; t.mock.method(Ticket, 'findOneAndUpdate', (filter, update, options) => {
        captured.push({ filter, update, options }); return { lean: () => ({ exec: async () => ({ ...ticket(), version: 9 }) }) };
    });
    const repository = new TicketRepository(); repository.lockWorkload = async () => {};
    const session = {}; await repository.reopen(oid(1), 8, { session });
    assert.deepEqual(captured[0].filter, { _id: oid(1), status: 'CLOSED', version: 8, activeTransferId: null });
    assert.equal(captured[0].update.$set.closedBy, null); assert.equal(captured[0].update.$set.closedByExternal, null);
    assert.equal(captured[0].update.$inc.version, 1); assert.equal(captured[0].options.session, session);
});
