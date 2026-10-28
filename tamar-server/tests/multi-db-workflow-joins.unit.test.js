'use strict';
const assert = require('node:assert/strict');
const test = require('node:test');
const mongoose = require('mongoose');
const User = require('../src/modules/users/models/User.js');
const State = require('../src/modules/tickets/boards/models/TicketBoardItemState.js');
const Category = require('../src/modules/tickets/boards/models/TicketBoardCategory.js');
const { attachActorSummaries, attachWorkloadSummaries } = require('../src/modules/analytics/centralUserSummaries.js');
const { roomBoardJoins } = require('../src/modules/tickets/boards/repositories/TicketBoardQueryRepository.js');
const { mergeAuditEvents, centralAdministrativeEvents } = require('../src/modules/analytics/administrativeAudit.js');
const oid = () => new mongoose.Types.ObjectId();
const rowsQuery = rows => ({ select() { return this; }, session() { return this; }, lean() { return this; }, maxTimeMS() { return this; }, async exec() { return rows; } });

test('historical actor joins central users once, preserves deleted IDs and does not query unrelated identities', async t => {
    const actor = oid(); const deleted = oid(); let queries = 0;
    t.mock.method(User, 'find', filter => {
        queries++; assert.deepEqual(new Set(filter._id.$in), new Set([String(actor), String(deleted)]));
        return rowsQuery([{ _id: actor, displayName: 'Synthetic actor', email: 'synthetic@example.test' }]);
    });
    const result = await attachActorSummaries([{ actorUserId: actor }, { actorUserId: actor }, { actorUserId: deleted }]);
    assert.equal(queries, 1); assert.equal(result[0].actorUserId.displayName, 'Synthetic actor');
    assert.equal(String(result[2].actorUserId), String(deleted));
});

test('workload join drops inactive/deleted users after global grouping and preserves counts', async t => {
    const active = oid(); const inactive = oid();
    t.mock.method(User, 'find', filter => {
        assert.equal(filter.isActive, true); assert.equal(filter._id.$in.length, 2);
        return rowsQuery([{ _id: active, displayName: 'Active' }]);
    });
    assert.deepEqual(await attachWorkloadSummaries([
        { userId: String(active), total: 4, urgent: 3, slaBreached: 2 },
        { userId: String(inactive), total: 8, urgent: 1, slaBreached: 0 }
    ]), [{ userId: String(active), name: 'Active', total: 4, urgent: 3, slaBreached: 2 }]);
});

test('board origin-store query embeds only authorized room-owned state and retains local ticket join', async t => {
    const roomId = oid(); const categoryId = oid(); const ticketId = oid();
    const state = { _id: oid(), roomId, boardType: 'OPEN', ticketId, categoryId, isPinned: true };
    const category = { _id: categoryId, roomId, boardType: 'OPEN', name: 'Synthetic category' };
    t.mock.method(State, 'find', filter => { assert.deepEqual(filter, { roomId, boardType: 'OPEN', ticketId: { $in: [ticketId] } }); return rowsQuery([state]); });
    t.mock.method(Category, 'find', filter => { assert.equal(String(filter.roomId), String(roomId)); return rowsQuery([category]); });
    const ticketJoin = { $lookup: { from: 'tickets', localField: 'ticketId', foreignField: '_id', as: '_ticket' } };
    const result = await roomBoardJoins([
        { $lookup: { from: 'userBoardState', let: { itemId: '$_id' }, as: '_boardStates' } },
        { $lookup: { from: 'boardCategories', as: '_boardCategories' } }, ticketJoin
    ], { roomId, boardType: 'OPEN', itemIds: [ticketId] });
    assert.deepEqual(result[0].$set._boardStates.$filter.input, { $literal: [state] });
    assert.deepEqual(result[0].$set._boardStates.$filter.cond, { $eq: ['$$state.ticketId', '$_id'] });
    assert.deepEqual(result[1].$set._boardCategories.$filter.input, { $literal: [category] });
    assert.deepEqual(result[2], ticketJoin);
    await assert.rejects(roomBoardJoins([]), /Authorized room board.*context/);
});

test('audit combines central and local histories without duplicating business events or dropping same-ID distinct kinds', async () => {
    const oldTicket = { _id: 'same-id', createdAt: new Date('2026-01-01'), eventType: 'CREATED' };
    const newCentral = { _id: 'same-id', createdAt: new Date('2026-01-02'), _auditSource: 'CENTRAL', eventType: 'ENVIRONMENT_CREATED' };
    assert.deepEqual(mergeAuditEvents([oldTicket, oldTicket], [newCentral, newCentral]), [newCentral, oldTicket]);
    assert.deepEqual(mergeAuditEvents([oldTicket], [newCentral], 1), [newCentral]);
    assert.deepEqual(await centralAdministrativeEvents({ global: false, isActive: true, systemIds: ['000000000000000000000001'] }), []);
});
