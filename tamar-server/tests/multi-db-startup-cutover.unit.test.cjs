const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const databaseFile = path.resolve(__dirname, '../src/infrastructure/database/database.js');
const clone = value => value == null ? value : structuredClone(value);
const scalar = value => value instanceof Date ? +value : value;
function matches(record, filter) {
    if (!record) return false;
    return Object.entries(filter).every(([key, expected]) => {
        if (key === '$and') return expected.every(item => matches(record, item));
        if (key === '$or') return expected.some(item => matches(record, item));
        const present = Object.hasOwn(record, key), value = record[key];
        if (!expected || typeof expected !== 'object' || expected instanceof Date) return scalar(value) === scalar(expected);
        return Object.entries(expected).every(([operator, operand]) => {
            if (operator === '$exists') return present === operand;
            if (operator === '$eq') return scalar(value) === scalar(operand);
            if (operator === '$ne') return scalar(value) !== scalar(operand);
            if (operator === '$lte') return present && scalar(value) <= scalar(operand);
            if (operator === '$lt') return present && scalar(value) < scalar(operand);
            if (operator === '$gt') return present && scalar(value) > scalar(operand);
            if (operator === '$in') return operand.some(item => scalar(item) === scalar(value));
            throw Error('Unimplemented test-boundary operator: ' + operator);
        });
    });
}
const readyMarker = extra => ({ _id: 'migration:owner', recordKind: 'MIGRATION', runId: 'review-migration',
    phase: 'CUTOVER_READY', targetWritesAccepted: false, leaseUntil: new Date(0), ...extra });

function startupFixture(initialMarker, { raceBeforeAcceptance } = {}) {
    let marker = clone(initialMarker), raced = false;
    const calls = [], writes = [], logs = [];
    const apply = (filter, update) => {
        calls.push('runtime.update');
        const accepting = update.$set?.targetWritesAccepted === true;
        if (accepting && raceBeforeAcceptance && !raced) {
            raced = true; marker = raceBeforeAcceptance(clone(marker));
        }
        const matched = matches(marker, filter);
        writes.push({ filter: clone(filter), update: clone(update), matched, before: clone(marker), accepting });
        if (matched) {
            Object.assign(marker, clone(update.$set || {}));
            for (const key of Object.keys(update.$unset || {})) delete marker[key];
        }
        return matched;
    };
    const runtime = {
        async findOne(filter) { calls.push('runtime.read'); return matches(marker, filter) ? clone(marker) : null; },
        async updateOne(filter, update) {
            const matched = apply(filter, update);
            return { acknowledged: true, matchedCount: Number(matched), modifiedCount: Number(matched) };
        },
        async findOneAndUpdate(filter, update) { return apply(filter, update) ? clone(marker) : null; }
    };
    const users = { async findOne() { calls.push('users.validate'); return null; } };
    const mongoose = {
        connection: { readyState: 1, on() {}, db: { admin: () => ({ command: async () => ({ ok: 1 }) }) } },
        set() {}, async connect() { calls.push('connect'); }, async disconnect() { calls.push('disconnect'); }
    };
    const factory = {
        async prepareTopology() { calls.push('topology.prepare'); },
        connectionFor(scope) {
            if (scope === 'management') return { collection(name) { assert.equal(name, 'runtime'); return runtime; } };
            assert.equal(scope, 'users');
            return { db: { collection(name) { assert.equal(name, 'users'); return users; } } };
        }
    };
    const module = { exports: {} };
    vm.runInNewContext(fs.readFileSync(databaseFile, 'utf8'), {
        module, exports: module.exports, Date,
        require(name) {
            if (name === 'mongoose') return mongoose;
            if (name === './requiredIndexes.js') return { async ensureRequiredIndexes() { calls.push('indexes.ensure'); } };
            if (name === './modelFactory.js') return factory;
            throw Error('Unexpected startup dependency: ' + name);
        }
    }, { filename: databaseFile });
    const logger = Object.fromEntries(['info', 'warn', 'error'].map(level => [level, event => logs.push({ level, event })]));
    return { calls, writes, logs, marker: () => clone(marker),
        start: () => module.exports.connectToDatabase({ mongodbDatabase: 'tamar_management', mongodbUri: 'synthetic://no-network' }, logger) };
}

function noStartupWork(fixture) {
    assert.equal(fixture.calls.includes('topology.prepare'), false, 'migration rejection must precede topology DDL');
    assert.equal(fixture.calls.includes('indexes.ensure'), false);
    assert.equal(fixture.logs.some(row => row.event === 'mongodb.ready'), false);
}
const migrationFailure = error => /^MIGRATION_[A-Z_]+$/.test(error.code || '');

test('startup refuses every non-ready migration phase before topology DDL', async () => {
    for (const phase of ['PREPARING', 'COPYING', 'COPIED', 'VERIFIED', 'ROLLED_BACK']) {
        const fixture = startupFixture(readyMarker({ phase }));
        await assert.rejects(fixture.start(), migrationFailure, phase);
        noStartupWork(fixture);
        assert.equal(fixture.writes.length, 0, 'refused startup must not mutate the migration marker');
    }
});

test('startup refuses an active CLI lease even when cutover readiness was already recorded', async () => {
    for (const targetWritesAccepted of [false, true]) {
        const fixture = startupFixture(readyMarker({ owner: 'active-cli', leaseUntil: new Date(Date.now() + 60000), targetWritesAccepted }));
        const before = fixture.marker();
        await assert.rejects(fixture.start(), migrationFailure);
        noStartupWork(fixture);
        assert.equal(fixture.writes.filter(row => row.matched).length, 0, 'a failed CAS may probe the lease but must not mutate its marker');
        assert.deepEqual(fixture.marker(), before);
    }
});

test('startup atomically rejects a CLI lease acquired after its readiness read', async () => {
    const fixture = startupFixture(readyMarker(), { raceBeforeAcceptance: marker => ({ ...marker,
        owner: 'racing-cli', leaseUntil: new Date(Date.now() + 60000) }) });
    await assert.rejects(fixture.start(), migrationFailure);
    noStartupWork(fixture);
    assert.equal(fixture.marker().targetWritesAccepted, false);
    assert.equal(fixture.writes.filter(row => row.accepting && row.matched).length, 0);
});

test('startup atomically rejects a migration phase changed after its readiness read', async () => {
    const fixture = startupFixture(readyMarker(), { raceBeforeAcceptance: marker => ({ ...marker, phase: 'VERIFIED' }) });
    await assert.rejects(fixture.start(), migrationFailure);
    noStartupWork(fixture);
    assert.equal(fixture.marker().phase, 'VERIFIED');
    assert.equal(fixture.marker().targetWritesAccepted, false);
});

test('acceptance CAS compares phase, expected acceptance state, and absent or expired CLI lease', async () => {
    for (const lease of [{}, { owner: 'expired-cli', leaseUntil: new Date(0) }]) {
        const marker = readyMarker(lease);
        if (!Object.hasOwn(lease, 'leaseUntil')) delete marker.leaseUntil;
        const fixture = startupFixture(marker);
        await fixture.start();
        assert.equal(fixture.marker().targetWritesAccepted, true);
        assert.ok(fixture.marker().targetWritesAcceptedAt instanceof Date);
        const claim = fixture.writes.find(row => row.accepting);
        assert.ok(claim?.matched, 'startup records one guarded first write acceptance');
        assert.equal(matches({ ...marker, phase: 'COPYING' }, claim.filter), false, 'CAS must require CUTOVER_READY');
        assert.equal(matches({ ...marker, targetWritesAccepted: true }, claim.filter), false, 'CAS must compare the previously observed acceptance state');
        assert.equal(matches({ ...marker, owner: 'new-cli', leaseUntil: new Date(Date.now() + 60000) }, claim.filter), false, 'CAS must exclude a concurrently acquired active CLI lease');
        assert.ok(fixture.calls.indexOf('runtime.update') < fixture.calls.indexOf('topology.prepare'));
        assert.equal(fixture.logs.some(row => row.event === 'mongodb.ready'), true);
    }
});

test('a competing application acceptance cannot overwrite the first accepted timestamp', async () => {
    const firstAcceptedAt = new Date('2026-10-06T10:00:00Z');
    const fixture = startupFixture(readyMarker(), { raceBeforeAcceptance: marker => ({ ...marker,
        targetWritesAccepted: true, targetWritesAcceptedAt: firstAcceptedAt }) });
    // Either reject a stale CAS or safely re-read the completed application claim.
    try { await fixture.start(); } catch (error) { assert.ok(migrationFailure(error), error.message); }
    assert.equal(+fixture.marker().targetWritesAcceptedAt, +firstAcceptedAt);
    assert.equal(fixture.writes.filter(row => row.accepting && row.matched).length, 0);
});

test('restarting an accepted migrated target preserves its first accepted timestamp', async () => {
    const firstAcceptedAt = new Date('2026-10-06T10:00:00Z');
    const fixture = startupFixture(readyMarker({ targetWritesAccepted: true, targetWritesAcceptedAt: firstAcceptedAt }));
    await fixture.start();
    await fixture.start();
    assert.equal(+fixture.marker().targetWritesAcceptedAt, +firstAcceptedAt);
    assert.equal(fixture.marker().targetWritesAccepted, true);
    assert.equal(fixture.calls.filter(name => name === 'topology.prepare').length, 2);
});

test('fresh isolated topology without a migration marker still starts normally', async () => {
    const fixture = startupFixture(null);
    await fixture.start();
    assert.equal(fixture.marker(), null);
    assert.equal(fixture.writes.length, 0);
    assert.ok(fixture.calls.indexOf('runtime.read') < fixture.calls.indexOf('topology.prepare'));
    assert.equal(fixture.logs.some(row => row.event === 'mongodb.ready'), true);
});
