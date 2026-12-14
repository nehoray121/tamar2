'use strict';
const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const { test, before, after } = require('node:test');
const { MongoClient, ObjectId } = require('mongodb');
const db = require('./helpers/testDatabase.js');
const api = require('../../e2e/itzi/windows-fixture.cjs');
const { indexes } = require('../scripts/ticket-query-indexes.js');
const { decodeCursor, encodeCursor, readCursorPage } = require('../src/modules/tickets/domain/ticketPagination.js');
const { ticketSearch } = require('../src/modules/tickets/domain/ticketSearch.js');
let client, collection, runtime;
before(async () => {
    const owner = db.assertTestIsolation();
    await db.connectTestDatabase(); runtime = await api.application();
    client = new MongoClient(owner.uri); await client.connect();
    collection = client.db('remaining_audit_query_benchmark').collection('tickets');
});
after(async () => { await new Promise(r => runtime.server.close(r)); await client.close(); await db.dropAndDisconnectTestDatabase(); });
test('AUD-009 explain and latency before/after on 20,001 synthetic rows; keyset and explicit number search', async () => {
    const room = new ObjectId(), count = 20001, date = Date.parse('2026-01-01T00:00:00Z');
    const docs = Array.from({ length: count }, (_, i) => ({ _id: new ObjectId(), currentRoomId: room, status: 'OPEN', activeTransferId: null,
        ticketNumber: `AUD-${String(i).padStart(8, '0')}`, subject: 'Synthetic query fixture', description: i % 1000 === 0 ? 'unique needle' : 'No matching text',
        createdAt: new Date(date + Math.floor(i / 3) * 1000), updatedAt: new Date(date + i * 1000) }));
    await collection.insertMany(docs);
    await collection.createIndex({ currentRoomId: 1, status: 1, updatedAt: -1 }, { name: 'ticket_current_room_status_updated' });
    await collection.createIndex({ ticketNumber: 1 }, { name: 'uniq_ticket_number', unique: true });
    const filter = { currentRoomId: room, status: 'OPEN', activeTransferId: null }, sort = { createdAt: -1, _id: -1 };
    const query = { paginationMode: 'cursor', page: 1, limit: 25, sortBy: 'createdAt', sortDirection: 'desc', roomId: String(room) };
    const ordered = await collection.find(filter).sort(sort).toArray();
    const cursor = encodeCursor(query, ordered[17499]), afterFilter = decodeCursor({ ...query, after: cursor });
    const definitions = {
        first: [filter, 0], deepOffset: [filter, 17500], deepCursor: [{ $and: [filter, afterFilter] }, 0],
        substring: [{ ...filter, ...ticketSearch('unique needle') }, 0],
        exactNumber: [{ ...filter, ...ticketSearch('AUD-00019999', 'number') }, 0],
        prefixNumber: [{ ...filter, ...ticketSearch('AUD-000199', 'numberPrefix') }, 0]
    };
    const summarize = async (optimized = false) => {
        const result = {};
        for (const [name, [match, skip]] of Object.entries(definitions)) {
            const plans = [];
            const find = (query, limit) => collection.find(query).sort(sort).skip(skip).limit(limit);
            const execute = (record = false) => {
                const read = async (query, limit) => {
                    if (record) plans.push(await find(query, limit).explain('executionStats'));
                    return find(query, limit).toArray();
                };
                return optimized && name === 'deepCursor'
                    ? readCursorPage(filter, afterFilter, 25, read)
                    : read(match, 25);
            };
            await execute(true);
            const times = []; let rows;
            for (let i = 0; i < 21; i++) { const start = performance.now(); rows = await execute(); if (i) times.push(performance.now() - start); }
            times.sort((a, b) => a - b);
            const countStat = key => plans.reduce((sum, plan) => sum + plan.executionStats[key], 0);
            const winning = plans.map(plan => plan.queryPlanner.winningPlan);
            result[name] = { keysExamined: countStat('totalKeysExamined'), docsExamined: countStat('totalDocsExamined'),
                returned: countStat('nReturned'), blockingSort: /"stage":"SORT"/.test(JSON.stringify(winning)),
                p50Ms: times[10], p95Ms: times[18], responseBytes: Buffer.byteLength(JSON.stringify(rows)), ids: rows.map(r => String(r._id)), plan: winning };
        }
        return result;
    };
    const beforeResult = await summarize();
    for (const index of indexes) await collection.createIndex(index.key, { name: index.name });
    const afterResult = await summarize(true);
    for (const name of Object.keys(definitions)) assert.deepEqual(afterResult[name].ids, beforeResult[name].ids, name + ' changed results');
    assert.equal(beforeResult.first.blockingSort, true);
    assert.equal(afterResult.first.blockingSort, false);
    assert.ok(afterResult.first.docsExamined <= 30);
    assert.ok(afterResult.deepCursor.docsExamined <= 30);
    assert.deepEqual(afterResult.deepCursor.ids, afterResult.deepOffset.ids);
    assert.ok(afterResult.exactNumber.docsExamined <= 1);
    const stats = await client.db(collection.dbName).command({ collStats: collection.collectionName });
    const report = { dataset: { count, syntheticOnly: true, lifecycleCoverage: false }, samplesPerQuery: 20, concurrency: 1,
        mongoVersion: (await client.db('admin').command({ buildInfo: 1 })).version, before: beforeResult, after: afterResult,
        indexSizes: stats.indexSizes, productionTouched: false };
    fs.writeFileSync(path.join(process.env.TAMAR_ITZI_TEST_OUTPUT, 'remaining-query-performance.json'), JSON.stringify(report, null, 2));
});

test('Cursor page preserves order and bounded scans across synthetic room sizes', async () => {
    const results = [];
    for (const count of [1000, 10000, 20000, 100000]) {
        const room = new ObjectId();
        for (let offset = 0; offset < count; offset += 5000) {
            await collection.insertMany(Array.from({ length: Math.min(5000, count - offset) }, (_, index) => ({
                currentRoomId: room, status: 'OPEN', activeTransferId: null,
                ticketNumber: `REPAIR-${count}-${offset + index}`, createdAt: new Date(Math.floor((offset + index) / 3) * 1000)
            })));
        }
        const filter = { currentRoomId: room, status: 'OPEN', activeTransferId: null };
        for (const [direction, order] of [['asc', 1], ['desc', -1]]) {
            const sort = { createdAt: order, _id: order };
            const offset = Math.floor(count * 0.85);
            const expected = await collection.find(filter).sort(sort).skip(offset - 1).limit(26).toArray();
            const query = { paginationMode: 'cursor', page: 1, sortBy: 'createdAt', sortDirection: direction };
            const after = decodeCursor({ ...query, after: encodeCursor(query, expected[0]) });
            let examined = 0;
            const page = await readCursorPage(filter, after, 25, async (match, amount) => {
                const find = () => collection.find(match).sort(sort).limit(amount);
                examined += (await find().explain('executionStats')).executionStats.totalDocsExamined;
                return find().toArray();
            });
            assert.deepEqual(page.map(row => row._id), expected.slice(1).map(row => row._id));
            assert.ok(examined <= 30, `${count}, ${direction}: ${examined} documents examined`);
            results.push({ count, direction, examined });
        }
    }
    fs.writeFileSync(path.join(process.env.TAMAR_ITZI_TEST_OUTPUT, 'cursor-tiers.json'), JSON.stringify(results, null, 2));
});
test('AUD-009 real authenticated API: cursor pages are disjoint, match offset and preserve access/search restrictions', async () => {
    const f = await api.createFixture(runtime, { roomFields: 'none' });
    const ok = r => { assert.equal(r.status, 200, JSON.stringify(r.body)); return r.data; };
    for (let i = 0; i < 8; i++) {
        const r = await api.request(runtime, '/api/tickets', { token: f.users.manager.token, method: 'POST', body: {
            roomId: api.id(f.rooms[0]), subject: `Cursor fixture ${i}`, description: 'Query-only synthetic acceptance', priority: 'LOW',
            fieldValues: { customerId: '00012345', customerName: 'Synthetic', phone: '0501234567' }
        } }); assert.equal(r.status, 201, JSON.stringify(r.body));
    }
    const base = '/api/tickets?roomId=' + api.id(f.rooms[0]) + '&sortBy=createdAt&limit=3';
    const get = suffix => api.request(runtime, base + suffix, { token: f.users.manager.token });
    const first = ok(await get('&paginationMode=cursor'));
    const second = ok(await get('&paginationMode=cursor&after=' + first.pagination.nextCursor));
    assert.equal(first.pagination.hasNextPage, true);
    assert.deepEqual(second.items.map(r => r.id), ok(await get('&page=2')).items.map(r => r.id));
    assert.equal(new Set([...first.items, ...second.items].map(r => r.id)).size, 6);
    const exact = ok(await get('&searchMode=number&search=' + first.items[0].ticketNumber));
    assert.deepEqual(exact.items.map(r => r.id), [first.items[0].id]);
    assert.equal((await get('&paginationMode=cursor&after=invalid')).status, 400);
    assert.equal((await get('&paginationMode=cursor&search=other&after=' + first.pagination.nextCursor)).status, 400);
    assert.equal((await api.request(runtime, '/api/tickets?paginationMode=cursor&sortBy=closedAt', { token: f.users.manager.token })).status, 400, 'nullable sort must not silently truncate cursor pages');
    const outside = ok(await api.request(runtime, base + '&paginationMode=cursor', { token: f.users.destinationManager.token }));
    assert.deepEqual(outside.items, []);
});
