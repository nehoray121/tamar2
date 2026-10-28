'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { ObjectId } = require('mongoose').mongo;
const { createMapper } = require('../src/infrastructure/database/migrations/mapping.js');
const oid = () => new ObjectId();
function fixture() {
    const systems = [{ _id: oid() }, { _id: oid() }];
    const environments = [0, 0, 1].map(system => ({ _id: oid(), systemId: systems[system]._id }));
    const subEnvironments = environments.map(environment => ({ _id: oid(), environmentId: environment._id, systemId: environment.systemId }));
    const rooms = subEnvironments.map(sub => ({ _id: oid(), systemId: sub.systemId, environmentId: sub.environmentId, subEnvironmentId: sub._id }));
    const tickets = [{ _id: oid(), systemId: systems[0]._id, environmentId: environments[0]._id,
        subEnvironmentId: subEnvironments[0]._id, originalRoomId: rooms[0]._id, currentRoomId: rooms[0]._id,
        visibleRoomIds: [rooms[0]._id], activeAssigneeIds: [], activeTransferId: null, ticketNumber: 'QA-1', sequenceNumber: 1, version: 1 }];
    const category = { _id: oid(), roomId: rooms[0]._id, boardType: 'OPEN' };
    const state = { _id: oid(), ...rooms[0], _id: oid(), roomId: rooms[0]._id, ticketId: tickets[0]._id, categoryId: category._id, boardType: 'OPEN', itemType: 'TICKET' };
    const data = { systems, environments, subEnvironments, rooms, tickets, ticketAssignments: [], ticketTransfers: [], ticketBoardCategories: [category] };
    const matches = (row, filter) => Object.entries(filter).every(([field, value]) => String(row[field]) === String(value));
    const source = { collection(name) { return {
        async findOne(filter) { return (data[name] || []).find(row => matches(row, filter)) || null; },
        find(filter) {
            const rows = (data[name] || []).filter(row => matches(row, filter));
            return { sort() { return this; }, batchSize() { return this; }, async toArray() { return rows; },
                async *[Symbol.asyncIterator]() { yield* rows; } };
        }
    }; } };
    return { data, state, category, map: createMapper({ source, environmentDatabaseName: require('../src/infrastructure/database/environmentDatabaseName.js').environmentDatabaseName }) };
}

test('migrated shared board state carries the same discriminator as the target reader', async () => {
    const value = fixture(); const [mapped] = await value.map('ticketBoardItemStates', value.state);
    assert.equal(mapped.collection, 'userBoardState'); assert.equal(mapped.document.recordKind, 'ROOM_BOARD_ITEM');
    assert.equal(String(mapped.document._id), String(value.state._id));
});

test('migration rejects a ticket whose original room belongs to another System', async () => {
    const value = fixture(), ticket = value.data.tickets[0], foreign = value.data.rooms[2];
    ticket.originalRoomId = foreign._id; ticket.visibleRoomIds = [ticket.currentRoomId, foreign._id];
    await assert.rejects(value.map('tickets', ticket), error => /^MIGRATION_.*LINEAGE/.test(error.code));
});

test('migration rejects visibility references into another System', async () => {
    const value = fixture(), ticket = value.data.tickets[0];
    ticket.visibleRoomIds.push(value.data.rooms[2]._id);
    await assert.rejects(value.map('tickets', ticket), error => /^MIGRATION_.*LINEAGE/.test(error.code));
});

test('migration rejects a category from a different room despite a valid category identity', async () => {
    const value = fixture(); value.category.roomId = value.data.rooms[1]._id;
    await assert.rejects(value.map('ticketBoardItemStates', value.state), error => error.code.startsWith('MIGRATION_'));
});

test('migration rejects a transfer state referencing another canonical ticket', async () => {
    const value = fixture(); const transfer = { _id: oid(), ticketId: oid() };
    value.data.ticketTransfers.push(transfer); value.state.transferId = transfer._id;
    value.state.categoryId = null; value.state.boardType = 'EXTERNAL_SENT'; value.state.itemType = 'TRANSFER';
    await assert.rejects(value.map('ticketBoardItemStates', value.state), error => error.code.startsWith('MIGRATION_'));
});
