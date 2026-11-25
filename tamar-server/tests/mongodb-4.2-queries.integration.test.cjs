'use strict';
const assert = require('node:assert/strict');
const { before, after, test } = require('node:test');
const { MongoClient, ObjectId, Int32, Double, Long, Decimal128 } = require('mongodb');
const { assertTestIsolation, TEST_MONGODB_URI } = require('./helpers/testDatabase.js');
const { plan } = require('../src/infrastructure/database/distributedAggregate.js');
const { dashboardMetricExpressions } = require('../src/modules/analytics/dashboardMetrics.js');
const { sourceStages } = require('../src/modules/analytics/dashboardSource.js');
const { dashboardCategoryPipeline } = require('../src/modules/analytics/AnalyticsService.js');
const { metricPipeline } = require('../src/modules/sla/slaAnalytics.js');
const TicketBoardQueryService = require('../src/modules/tickets/boards/services/TicketBoardQueryService.js');

let client, db, version;
before(async () => {
    const owner = assertTestIsolation();
    client = new MongoClient(TEST_MONGODB_URI);
    await client.connect();
    const admin = client.db('admin');
    const primary = await admin.command({ isMaster: 1 });
    assert.equal(primary.setName, owner.replicaSet);
    assert.equal(primary.ismaster, true);
    version = (await admin.command({ buildInfo: 1 })).version;
    db = client.db('tamar_query_test_' + new ObjectId().toHexString());
});
after(async () => {
    try { if (db) await db.dropDatabase(); }
    finally { await client?.close(); }
});

test('4.2.0 rejects each original query form at parse time', async t => {
    if (version !== '4.2.0') return t.skip('Original server parser is only asserted on 4.2.0');
    const coll = db.collection('originalForms');
    await coll.insertOne({ date: new Date(), items: [1] });
    for (const [operator, expression] of [
        ['$dateTrunc', { $dateTrunc: { date: '$date', unit: 'day', timezone: 'Asia/Jerusalem' } }],
        ['$isNumber', { $isNumber: 1 }], ['$first', { $first: '$items' }]
    ]) {
        await assert.rejects(coll.aggregate([{ $set: { result: expression } }]).toArray(),
            err => err.code === 168 && err.message.includes(operator));
    }
    await assert.rejects(coll.aggregate([{ $lookup: { from: 'links', localField: '_id',
        foreignField: 'ticketId', pipeline: [{ $match: { source: 'ITZI' } }], as: 'origin' } }]).toArray(),
    err => err.code === 9 && /\$lookup/.test(err.message));
});

test('openedToday measures both Jerusalem DST transition days from midnight to midnight', async () => {
    for (const [collName, start, end] of [
        ['spring', '2024-03-28T22:00:00Z', '2024-03-29T21:00:00Z'],
        ['autumn', '2024-10-26T21:00:00Z', '2024-10-27T22:00:00Z']
    ]) {
        const coll = db.collection(collName);
        const startMs = Date.parse(start), endMs = Date.parse(end);
        await coll.insertMany([startMs - 1, startMs, endMs - 1, endMs].map((ms, i) => ({ _id: i, createdAt: new Date(ms) }))
            .concat([{ _id: 4, createdAt: null }, { _id: 5 }]));
        const now = new Date(startMs + 12 * 3600000);
        const found = await coll.aggregate([{ $match: { $expr: dashboardMetricExpressions(now).openedToday } },
            { $sort: { _id: 1 } }, { $project: { _id: 1 } }]).toArray();
        assert.deepEqual(found, [{ _id: 1 }, { _id: 2 }]);
    }
});

test('origin classification, source-filtered SLA and dynamic grouping keep scoped BSON values', async () => {
    const rows = db.collection('analytics'), room = new ObjectId(), foreignRoom = new ObjectId();
    const due = new Date('2024-06-01T10:00:00Z'), now = new Date(due.getTime() + 1);
    const rowsToInsert = [undefined, null, [], '', false, 0, [' x ', 'y']].map((value, i) => ({
        _id: new ObjectId(), i, currentRoomId: room, status: 'OPEN', sla: { enabled: true, dueAt: due },
        fieldValues: value === undefined ? {} : { custom: value }
    }));
    const outside = { ...rowsToInsert[0], _id: new ObjectId(), currentRoomId: foreignRoom };
    await rows.insertMany([...rowsToInsert, outside]);
    const links = db.collection('integrationTicketLinks');
    await links.createIndex({ ticketId: 1 }, { unique: true });
    await links.insertMany([{ ticketId: rowsToInsert[0]._id, source: 'ITZI', isPublic: false },
        { ticketId: rowsToInsert[1]._id, source: 'MANUAL', isPublic: true }, { ticketId: outside._id, source: 'ITZI' }]);
    const scope = { currentRoomId: room };
    for (const [source, expected] of [['ITZI', [0]], ['TAMAR', [1, 2, 3, 4, 5, 6]]]) {
        const result = await rows.aggregate([{ $match: scope }, ...sourceStages(source), { $sort: { i: 1 } }]).toArray();
        assert.deepEqual(result.map(row => row.i), expected);
        assert.ok(result.every(row => row.__dashboardSource === source && !Object.hasOwn(row, '__dashboardOrigin')));
        const [metrics] = await rows.aggregate(metricPipeline(scope, { source }, now)).toArray();
        assert.deepEqual(metrics.breached, [{ count: expected.length }]);
    }
    const categories = await rows.aggregate([{ $match: scope },
        ...dashboardCategoryPipeline('custom', { id: '$_id' })]).toArray();
    assert.deepEqual(Object.fromEntries(categories.map(row => [row._id, row.total])),
        { 'ללא ערך': 4, false: 1, 0: 1, x: 1, y: 1 });
});

test('distributed average counts all four numeric BSON types and ignores other types', async () => {
    const coll = db.collection('numbers');
    const values = [new Int32(0), new Double(1.5), Long.fromNumber(4), Decimal128.fromString('2.5'),
        null, false, '', '3', [], [1], new Date(0), new ObjectId()];
    await coll.insertMany([...values.map(v => ({ v })), {}]);
    const query = plan([{ $group: { _id: null, average: { $avg: '$v' } } }]);
    const [row] = await coll.aggregate(query.pipeline).toArray();
    assert.equal(row.__merge_count_average, 4);
    assert.equal(Number(row.__merge_sum_average.toString()), 8);
    assert.equal(Number(row.average.toString()), 2);
    const nonNumeric = await coll.aggregate([{ $match: { v: null } }, ...query.pipeline]).toArray();
    assert.deepEqual(query.merge([nonNumeric]), [{ _id: null, average: null }]);
});

test('room setting versions round-trip dollar-prefixed option labels through create, update, copy and lean projections', async t => {
    const mongoose = require('mongoose');
    const Settings = require('../src/modules/settings/models/OrganizationSetting.js');
    const conn = await mongoose.createConnection(TEST_MONGODB_URI, {
        dbName: db.databaseName, autoIndex: false, autoCreate: false
    }).asPromise();
    t.after(() => conn.close());
    const Model = conn.model('Settings420', Settings.schema.clone(), 'settings');
    const identity = { scopeType: 'ROOM', scopeId: new ObjectId(), namespace: 'room-settings',
        systemId: new ObjectId(), environmentId: new ObjectId(), subEnvironmentId: new ObjectId(),
        roomId: new ObjectId(), updatedBy: new ObjectId() };
    const value = { fields: [{ id: 'child', dependencyMap: { '$price': ['one'], '__tamarKey_$price': ['two'], 'a.b': [] } }],
        flags: [false, 0, null, '', []], priorId: new ObjectId(), priorDate: new Date('2023-01-01T00:00Z') };
    const created = await Model.create({ ...identity, value });
    assert.deepEqual(created.value, value);
    assert.deepEqual((await Model.findById(created._id)).toObject().value, value);
    assert.deepEqual((await Model.findById(created._id).select('scopeId value').lean()).value, value);
    const raw = await Model.collection.findOne({ _id: created._id });
    assert.equal(raw.valueKeyEncoding, 1);
    assert.ok(!Object.hasOwn(raw.value.fields[0].dependencyMap, '$price'));
    const legacy = { ...identity, _id: new ObjectId(), scopeId: new ObjectId(), version: 9, value };
    await Model.collection.insertOne(legacy);
    const old = await Model.findById(legacy._id).lean();
    assert.deepEqual(old.value, value);
    const changed = { ...old.value, title: 'updated' };
    if (version === '4.2.0') await assert.rejects(Model.collection.updateOne({ _id: legacy._id }, { $set: { value: changed } }),
        err => err.code === 52 && err.message.includes('$price'));
    const filter = { _id: legacy._id, version: 9 };
    const update = { $set: { value: changed }, $inc: { version: 1 } };
    const saved = await Model.findOneAndUpdate(filter, update, { new: true, runValidators: true });
    assert.deepEqual(saved.value, changed);
    assert.equal(saved.version, 10);
    assert.equal(await Model.findOneAndUpdate(filter, update), null);
    // This is the partial managed-field path used by the IT-Zi visibility upgrade.
    await Model.updateOne({ _id: legacy._id, version: 10 }, {
        $set: { 'value.fields.0.showInNewInquiry': true }, $inc: { version: 1 }
    });
    const [copy] = await Model.find({ _id: legacy._id }).select('scopeId value version').lean();
    assert.deepEqual(copy.value.fields[0].dependencyMap, value.fields[0].dependencyMap);
    assert.equal(copy.value.fields[0].showInNewInquiry, true);
    assert.equal(copy.version, 11);
    assert.deepEqual((await Model.create({ ...identity, scopeId: new ObjectId(), value: copy.value })).value, copy.value);
    const ordinary = { fields: [], enabled: false, limit: 0 };
    const simple = await Model.findOneAndUpdate({ _id: legacy._id }, { $set: { value: ordinary } }, { new: true }).lean();
    assert.deepEqual(simple.value, ordinary);
    assert.ok(!Object.hasOwn(simple, 'valueKeyEncoding'));

    const { SlaPolicy, SlaEvent } = require('../src/modules/sla/slaSchemas.js');
    const core = require('../src/modules/sla/slaCore.js');
    const Policy = conn.model('Policy420', SlaPolicy.schema.clone(), 'slaPolicies');
    const Event = conn.model('SlaEvent420', SlaEvent.schema.clone(), 'events');
    const child = { ...value.fields[0], name: 'Child', parentId: 'parent', type: 'select', options: ['one', 'two'] };
    const options = child.options.map(option => ({ value: option, duration: { value: 1, unit: 'hours' } }));
    const policy = core.normalizePolicy({ mode: 'select', fieldId: child.id, options }, { fields: [child] });
    await Policy.findOneAndUpdate({ _id: identity.roomId }, {
        $setOnInsert: { roomId: identity.roomId, version: 0, policy: { mode: 'disabled' } }, $inc: { fence: 1 }
    }, { upsert: true });
    await Policy.updateOne({ _id: identity.roomId, version: 0 }, { $set: { policy, version: 1 } });
    const active = await Policy.findById(identity.roomId).lean();
    assert.deepEqual(active.policy, policy);
    assert.ok(!Object.hasOwn(active, 'policyKeyEncoding'));
    const now = new Date('2024-03-29T00:30Z');
    const snapshot = core.takeSnapshot({ createdAt: now, fieldValues: { parent: '$price', child: 'one' } }, active.policy, now);
    assert.deepEqual(snapshot.dueAt, new Date(now.getTime() + 3600000));
    const event = { _id: 'policy420', kind: 'POLICY_CHANGED', roomId: identity.roomId,
        ticketId: null, processedAt: now, details: { after: policy } };
    await Event.create(event);
    const [history] = await Event.find({ _id: event._id }).lean();
    assert.deepEqual(history.details, event.details);
    assert.ok(!Object.hasOwn(history, 'detailsKeyEncoding'));
});

test('open and external board queries keep room isolation, search, pin ordering, pages and unmatched states', async () => {
    const boards = new TicketBoardQueryService({}), room = new ObjectId(), outside = new ObjectId();
    const tickets = db.collection('tickets'), ticketIds = Array.from({ length: 5 }, () => new ObjectId());
    const date = new Date('2024-06-01T10:00:00Z');
    await tickets.insertMany(ticketIds.map((_id, i) => ({ _id, status: 'OPEN',
        currentRoomId: i === 3 ? outside : room, subject: i === 4 ? 'other' : 'needle',
        priority: 'HIGH', updatedAt: date })));
    const category = new ObjectId();
    await db.collection(boards.categoryLookup().$lookup.from).insertOne({ _id: category, roomId: room, boardType: 'OPEN' });
    await db.collection(boards.stateLookup(room, 'OPEN', '_id', 'ticketId').$lookup.from).insertMany([
        { ticketId: ticketIds[1], roomId: room, boardType: 'OPEN', categoryId: category, isPinned: true, pinnedAt: date },
        { ticketId: ticketIds[2], roomId: outside, boardType: 'OPEN', isPinned: true, pinnedAt: date }
    ]);
    const query = { search: 'NEEDLE', sortBy: 'updatedAt', sortDirection: 'asc', limit: 2, page: 1 };
    const [first] = await tickets.aggregate(boards.ticketPipeline(room, 'OPEN', query)).toArray();
    assert.deepEqual(first.total, [{ count: 3 }]);
    assert.deepEqual(first.items.map(row => row._id), [ticketIds[1], ticketIds[0]]);
    assert.deepEqual(first.items[0]._boardCategory._id, category);
    assert.ok(!Object.hasOwn(first.items[1], '_boardState') && !Object.hasOwn(first.items[1], '_boardCategory'));
    const [second] = await tickets.aggregate(boards.ticketPipeline(room, 'OPEN', { ...query, page: 2 })).toArray();
    assert.deepEqual(second.items.map(row => row._id), [ticketIds[2]]);
    assert.ok(!Object.hasOwn(second.items[0], '_boardState'));
    const transfers = db.collection('transfers');
    await transfers.insertMany([ticketIds[0], new ObjectId()].map(ticketId => ({ ticketId, sourceRoomId: room })));
    const [sent] = await transfers.aggregate(boards.transferPipeline(room, 'EXTERNAL_SENT', { ...query, priority: 'HIGH' })).toArray();
    assert.deepEqual(sent.total, [{ count: 1 }]);
    assert.deepEqual(sent.items[0]._ticket._id, ticketIds[0]);
});
