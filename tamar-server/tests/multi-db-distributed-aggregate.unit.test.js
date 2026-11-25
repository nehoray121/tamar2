'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { plan, distributedAggregate } = require('../src/infrastructure/database/distributedAggregate.js');

test('distributed facets preserve global sorted page and total across origin stores', () => {
    const query = plan([{ $match: { status: 'OPEN' } }, { $sort: { updatedAt: -1, _id: 1 } },
        { $facet: { items: [{ $skip: 2 }, { $limit: 2 }, { $project: { _id: 1, value: 1 } }], total: [{ $count: 'count' }] } }]);
    assert.deepEqual(query.pipeline[2].$facet.items, [{ $limit: 4 }]);
    const result = query.merge([
        [{ items: [{ _id: 'a', updatedAt: 9, value: 'a' }, { _id: 'c', updatedAt: 7, value: 'c' }, { _id: 'e', updatedAt: 5, value: 'e' }], total: [{ count: 3 }] }],
        [{ items: [{ _id: 'b', updatedAt: 8, value: 'b' }, { _id: 'd', updatedAt: 6, value: 'd' }], total: [{ count: 2 }] }]
    ]);
    assert.deepEqual(result, [{ items: [{ _id: 'c', value: 'c' }, { _id: 'd', value: 'd' }], total: [{ count: 5 }] }]);
});

test('distributed means use numeric sample weights and grouped counters are globally summed', () => {
    const query = plan([{ $group: { _id: '$userId', total: { $sum: 1 }, hours: { $avg: '$hours' } } }, { $sort: { total: -1 } }]);
    const partial = query.pipeline[0].$group;
    assert.deepEqual(partial.__merge_count_hours, {
        $sum: { $cond: [{ $in: [{ $type: '$hours' }, ['double', 'int', 'long', 'decimal']] }, 1, 0] }
    });
    assert.deepEqual(query.merge([
        [{ _id: 'same', total: 3, hours: 5, __merge_sum_hours: 10, __merge_count_hours: 2 }],
        [{ _id: 'same', total: 1, hours: 20, __merge_sum_hours: 20, __merge_count_hours: 1 },
            { _id: 'other', total: 1, hours: null, __merge_sum_hours: 0, __merge_count_hours: 0 }]
    ]), [{ _id: 'same', total: 4, hours: 10 }, { _id: 'other', total: 1, hours: null }]);
});

test('latest event selects the globally newest revision and strips internal merge fields', () => {
    const query = plan([{ $sort: { versionAfter: -1, _id: -1 } },
        { $group: { _id: '$ticketId', reopenedAt: { $first: '$createdAt' }, versionAfter: { $first: '$versionAfter' } } }]);
    const rows = query.merge([
        [{ _id: 'ticket', reopenedAt: 'old', versionAfter: 2, __merge_first: { k0: 2, k1: 'a' }, __merge_last: { k0: 2, k1: 'a' } }],
        [{ _id: 'ticket', reopenedAt: 'new', versionAfter: 8, __merge_first: { k0: 8, k1: 'b' }, __merge_last: { k0: 8, k1: 'b' } }]
    ]);
    assert.deepEqual(rows, [{ _id: 'ticket', reopenedAt: 'new', versionAfter: 8 }]);
});

test('empty authorized storage set has zero facet counts and cannot query a fallback database', async () => {
    assert.deepEqual(await distributedAggregate({ models: [], pipeline: [{ $facet: {
        items: [{ $limit: 20 }], count: [{ $count: 'count' }]
    } }] }), [{ items: [], count: [] }]);
    await assert.rejects(distributedAggregate({ pipeline: [] }), /Authorized physical models/);
});

test('one transaction serializes partition operations and forwards its exact session', async () => {
    const session = { id: 'same-client-session' }; let inFlight = 0; let maxInFlight = 0; const seen = [];
    const models = [1, 2, 3].map(number => ({ aggregate(pipeline) {
        assert.deepEqual(pipeline, [{ $count: 'count' }]);
        return { option() { return this; }, session(value) { assert.equal(value, session); return this; }, async exec() {
            inFlight++; maxInFlight = Math.max(maxInFlight, inFlight);
            await new Promise(resolve => setImmediate(resolve)); seen.push(number); inFlight--; return [{ count: number }];
        } };
    } }));
    assert.deepEqual(await distributedAggregate({ models, pipeline: [{ $count: 'count' }], session }), [{ count: 6 }]);
    assert.equal(maxInFlight, 1); assert.deepEqual(seen, [1, 2, 3]);
});

test('unsupported global reduction fails explicitly rather than returning partial facet totals', () => {
    assert.throws(() => plan([{ $group: { _id: null, percentile: { $median: '$duration' } } }]), /Unsupported distributed accumulator/);
    assert.throws(() => plan([{ $skip: 20 }]), /bounded limit/);
});

test('deep page consumes large sorted partition windows without applying the output BSON bound to skipped payloads', () => {
    const query = plan([{ $sort: { rank: 1 } }, { $skip: 400 }, { $limit: 1 }]);
    const description = 'x'.repeat(20000);
    const left = Array.from({ length: 401 }, (_, index) => ({ _id: `a${index}`, rank: index * 2, description }));
    const right = Array.from({ length: 401 }, (_, index) => ({ _id: `b${index}`, rank: index * 2 + 1, description }));
    const result = query.merge([left, right]);
    assert.equal(result.length, 1); assert.equal(result[0].rank, 400); assert.equal(result[0].description.length, 20000);
});

test('minimum and maximum ignore null-only partitions like Mongo accumulators', () => {
    const query = plan([{ $group: { _id: '$key', minimum: { $min: '$value' }, maximum: { $max: '$value' } } }]);
    assert.deepEqual(query.merge([[{ _id: 'key', minimum: null, maximum: null }],
        [{ _id: 'key', minimum: 5, maximum: 9 }], [{ _id: 'key', minimum: null, maximum: null }]]),
    [{ _id: 'key', minimum: 5, maximum: 9 }]);
});
