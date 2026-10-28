'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
const mongoose = require('mongoose');
const factory = require('../src/infrastructure/database/modelFactory.js');
const { environmentDatabaseName } = require('../src/infrastructure/database/topology.js');
const { isForeignTransferRoom } = require('../src/modules/tickets/services/ticketReferenceContext.js');
const TicketService = require('../src/modules/tickets/services/TicketService.js');

test('exceptional foreign-room classification returns only a boolean and clips physical reads to exact metadata', async () => {
    const source = new mongoose.Types.ObjectId(); const foreign = new mongoose.Types.ObjectId(); const room = new mongoose.Types.ObjectId(); const env = new mongoose.Types.ObjectId();
    const row = { _id: env, systemId: foreign, databaseName: environmentDatabaseName(env), connectionKey: 'primary', schemaVersion: 1 };
    const session = {}; const reads = []; let found = true; let closed = 0;
    const original = factory.connectionFor;
    factory.connectionFor = kind => {
        assert.equal(kind, 'management');
        return { db: { collection(name) {
            assert.equal(name, 'organizationRegistry'); return { find(filter, options) {
                assert.equal(filter.systemId.$ne.toString(), source.toString()); assert.equal(filter.provisioningState, 'READY'); assert.equal(options.session, session);
                return { sort() { return this; }, batchSize() { return this; }, async *[Symbol.asyncIterator]() { yield row; }, async close() { closed++; } };
            } };
        } }, getClient() { return { db(name) {
            assert.equal(name, environmentDatabaseName(env)); return { collection(collection) {
                assert.equal(collection, 'organizationNodes'); return { async findOne(filter, options) {
                    reads.push(filter); assert.equal(options.session, session); assert.deepEqual(options.projection, { _id: 1, systemId: 1 });
                    assert.ok(options.timeoutMS > 0 && options.timeoutMS <= 2000); return found ? { _id: room, systemId: foreign } : null;
                } };
            } };
        } }; } };
    };
    try {
        assert.equal(await isForeignTransferRoom(room, source, { session }), true);
        found = false; assert.equal(await isForeignTransferRoom(room, source, { session }), false);
        assert.equal(reads.length, 2); assert.equal(reads[0]._id.toString(), room.toString()); assert.equal(reads[0].recordKind, 'ROOM');
        row.databaseName = 'unrelated_database';
        await assert.rejects(isForeignTransferRoom(room, source, { session }), error => error.statusCode === 503);
        assert.equal(reads.length, 2); assert.equal(closed, 3);
    } finally { factory.connectionFor = original; }
});

test('creation denial distinguishes unroutable room from an inactive authorized hierarchy', async () => {
    let code = 'ROOM_NOT_FOUND';
    const service = new TicketService({ organization: { integrityService: { async resolveRoom() { throw { code }; } } } });
    await assert.rejects(service.operationalRoomLineage('room', null, { missingForbidden: true }), error => error.statusCode === 403 && error.code === 'TICKET_CREATE_FORBIDDEN');
    code = 'ORGANIZATION_SCOPE_INACTIVE';
    await assert.rejects(service.operationalRoomLineage('room', null, { missingForbidden: true }), error => error.statusCode === 400 && error.code === 'TICKET_SCOPE_INACTIVE');
});
