'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { BSON, ObjectId } = require('mongoose').mongo;
const { createMapper, canonical, digest, LEGACY_COLLECTIONS } = require('../src/infrastructure/database/migrations/mapping.js');
const { validateOptions, inspect, acquireMigrationLease } = require('../src/infrastructure/database/migrations/engine.js');
const { parseArguments } = require('../scripts/migrate-multi-db.js');

const id = n => new ObjectId(n.toString(16).padStart(24, '0'));
const copy = value => BSON.EJSON.parse(BSON.EJSON.stringify(value));
const equal = (a, b) => canonical(a) === canonical(b);
const match = (row, filter) => Object.entries(filter).every(([key, value]) => {
    if (value && value.$gt) return row[key] > value.$gt;
    return equal(row[key] ?? null, value);
});

test('all migration commands share one owner lease and cannot release a successor', async () => {
    const state = { _id: 'migration:owner', runId: 'synthetic-lease', phase: 'PREPARED' };
    const collection = {
        async findOneAndUpdate(filter, update) {
            if (state.runId !== filter.runId || state.leaseUntil > new Date()) return null;
            Object.assign(state, update.$set); return { ...state };
        },
        async updateOne(filter, update) {
            if (state.owner !== filter.owner || state.runId !== filter.runId) return { matchedCount: 0 };
            Object.assign(state, update.$set); for (const key of Object.keys(update.$unset || {})) delete state[key];
            return { matchedCount: 1 };
        }
    };
    const first = await acquireMigrationLease(collection, state.runId);
    await assert.rejects(acquireMigrationLease(collection, state.runId), { code: 'MIGRATION_ALREADY_RUNNING' });
    await first.release();
    const second = await acquireMigrationLease(collection, state.runId);
    assert.notEqual(first.owner, second.owner);
    await first.release(); assert.equal(state.owner, second.owner);
    await second.release(); assert.equal(state.owner, undefined);
});
function memorySource(documents) {
    return {
        listCollections: () => ({ toArray: async () => Object.keys(documents).map(name => ({ name, options: {} })) }),
        collection: name => ({
            findOne: async filter => (documents[name] || []).find(row => match(row, filter)) || null,
            indexes: async () => [{ name: '_id_', key: { _id: 1 }, unique: true }],
            countDocuments: async filter => (documents[name] || []).filter(row => match(row, filter)).length,
            find(filter = {}) {
                let rows = (documents[name] || []).filter(row => match(row, filter));
                const cursor = { sort: () => cursor, batchSize: () => cursor, limit: n => { rows = rows.slice(0, n); return cursor; },
                    toArray: async () => rows, async *[Symbol.asyncIterator]() { yield* rows; } };
                return cursor;
            }
        })
    };
}
function fixture() {
    const docs = Object.fromEntries(LEGACY_COLLECTIONS.map(name => [name, []]));
    docs.systems = [{ _id: id(1), key: 'first', name: 'First', isActive: true }, { _id: id(2), key: 'second', name: 'Second', isActive: true }];
    docs.environments = [10, 20, 30].map((n, index) => ({ _id: id(n), systemId: id(index === 2 ? 2 : 1), key: `env-${n}`, name: `Environment ${n}`, isActive: n !== 30 }));
    docs.subEnvironments = docs.environments.map(env => ({ _id: id(Number.parseInt(String(env._id), 16) + 1), environmentId: env._id, systemId: env.systemId, key: 'sub', isActive: true }));
    docs.rooms = docs.subEnvironments.map(sub => ({ _id: id(Number.parseInt(String(sub._id), 16) + 1), environmentId: sub.environmentId, subEnvironmentId: sub._id, systemId: sub.systemId, key: 'room', isActive: true }));
    docs.users = [{ _id: id(100), personalNumber: '0012345', displayName: 'Synthetic', isActive: true, externalIdentity: { provider: 'test', subject: 'synthetic-subject' }, __v: 3 }];
    docs.tickets = [{ _id: id(200), systemId: id(1), originalRoomId: id(12), currentRoomId: id(22), environmentId: id(20), subEnvironmentId: id(21), visibleRoomIds: [id(12), id(22)],
        sequenceNumber: 7, ticketNumber: 'TEST-7', subject: 'Synthetic subject', description: 'Synthetic retained description', activeAssigneeIds: [id(100)], activeTransferId: id(300), version: 9, status: 'OPEN', createdAt: new Date('2025-01-01'), updatedAt: new Date('2025-01-02') }];
    docs.ticketAssignments = [{ _id: id(250), ticketId: id(200), systemId: id(1), userId: id(100), isActive: true, assignedAt: new Date('2025-01-01'), roomId: id(22) }];
    docs.ticketTransfers = [{ _id: id(300), ticketId: id(200), systemId: id(1), sourceRoomId: id(12), destinationRoomId: id(22), status: 'PENDING_ACCEPTANCE', sequence: 1 }];
    docs.ticketSequences = [{ _id: id(400), systemId: id(1), value: 9 }];
    docs.ticketNumberReservations = [{ _id: id(401), systemId: id(1), roomId: id(12), sequenceNumber: 9, ticketNumber: 'TEST-9', consumedAt: null, expiresAt: new Date('2099-01-01') }];
    return docs;
}
const topology = {
    DATABASES: { users: 'tamar_users', management: 'tamar_management' },
    COLLECTIONS: { users: ['users', 'memberships', 'accessRequests', 'userLifecycle'], management: ['organizationRegistry', 'ticketDirectory', 'runtime', 'auditEvents'], environment: ['organizationNodes', 'settings', 'tickets', 'ticketMessages', 'events', 'boardCategories', 'userBoardState', 'slaPolicies', 'runtime'] },
    environmentDatabaseName: require('../src/infrastructure/database/environmentDatabaseName.js').environmentDatabaseName
};
const mapperFor = docs => createMapper({ source: memorySource(docs), environmentDatabaseName: topology.environmentDatabaseName });
const planFor = docs => inspect({ client: { db: name => name === 'admin' ? { command: async () => ({ setName: 'synthetic' }) } : memorySource(docs) }, topology,
    options: validateOptions({ sourceDatabase: 'legacy_synthetic', replicaSet: 'synthetic' }) });

test('default migration is read-only dry-run with explicit source and replica-set identity', () => {
    const parsed = parseArguments(['--source=legacy_synthetic', '--replica-set=synthetic'], { TAMAR_MIGRATION_URI: 'mongodb://127.0.0.1:39991/?replicaSet=synthetic' });
    assert.equal(parsed.options.phase, 'dry-run');
    assert.throws(() => parseArguments(['--source=legacy_synthetic', '--replica-set=synthetic'], {}), { code: 'MIGRATION_EXPLICIT_URI_REQUIRED' });
    assert.throws(() => validateOptions({ sourceDatabase: 'tamar_users', replicaSet: 'synthetic' }), { code: 'MIGRATION_SOURCE_INVALID' });
    assert.throws(() => validateOptions({ sourceDatabase: 'tamar_env_000000000000000000000010', replicaSet: 'synthetic' }), { code: 'MIGRATION_SOURCE_INVALID' });
    assert.throws(() => parseArguments(['--source=a', '--source=b', '--replica-set=synthetic'], { TAMAR_MIGRATION_URI: 'mongodb://localhost' }), { code: 'MIGRATION_ARGUMENT_INVALID' });
});

test('write phases require independent source, target, run and maintenance confirmations', () => {
    const base = { phase: 'prepare', sourceDatabase: 'legacy', replicaSet: 'synthetic', runId: 'test-run', confirmSource: 'legacy', confirmTarget: 'a'.repeat(64), maintenanceAcknowledged: true };
    assert.equal(validateOptions(base).batchSize, 100);
    for (const [field, code] of [['runId', 'MIGRATION_RUN_ID_REQUIRED'], ['confirmSource', 'MIGRATION_SOURCE_CONFIRMATION_REQUIRED'], ['confirmTarget', 'MIGRATION_TARGET_CONFIRMATION_REQUIRED'], ['maintenanceAcknowledged', 'MIGRATION_MAINTENANCE_REQUIRED']]) assert.throws(() => validateOptions({ ...base, [field]: undefined }), { code });
    assert.throws(() => validateOptions({ ...base, batchSize: 501 }), { code: 'MIGRATION_BATCH_SIZE_INVALID' });
});

test('typed semantic hashes preserve BSON identities, timestamps, false/zero/empty/missing distinctions', () => {
    assert.equal(digest({ b: 2, a: 1 }), digest({ a: 1, b: 2 }));
    assert.notEqual(digest({ id: id(1) }), digest({ id: String(id(1)) }));
    for (const value of ['', false, 0, [], null]) assert.notEqual(digest({ value }), digest({}));
    assert.notEqual(digest({ value: new Date(0) }), digest({ value: '1970-01-01T00:00:00.000Z' }));
});

test('cross-environment ticket retains one origin payload and minimal central directory', async () => {
    const docs = fixture(); const before = canonical(docs);
    const [ticket, directory] = await mapperFor(docs)('tickets', docs.tickets[0]);
    assert.equal(ticket.database, topology.environmentDatabaseName(id(10), 'Environment 10'));
    assert.equal(String(ticket.document.storageEnvironmentId), String(id(10)));
    assert.equal(String(ticket.document.environmentId), String(id(20)));
    assert.deepEqual(ticket.document.activeAssignments, docs.ticketAssignments);
    assert.deepEqual(ticket.document.currentTransfer, docs.ticketTransfers[0]);
    assert.equal(directory.database, 'tamar_management');
    assert.equal(directory.collection, 'ticketDirectory');
    assert.equal(String(directory.document.currentEnvironmentId), String(id(20)));
    assert.deepEqual(directory.document.visibleEnvironmentIds.map(String), [id(10), id(20)].map(String));
    assert.equal('description' in directory.document, false); assert.equal('subject' in directory.document, false);
    assert.equal(canonical(docs), before);
});

test('assignment and transfer identities remain canonical typed specialized events including pending state', async () => {
    const docs = fixture(); const map = mapperFor(docs);
    for (const [name, kind] of [['ticketAssignments', 'ASSIGNMENT'], ['ticketTransfers', 'TRANSFER']]) {
        const [row] = await map(name, docs[name][0]);
        assert.equal(row.collection, 'events'); assert.equal(row.document.recordKind, kind);
        assert.equal(row.database, topology.environmentDatabaseName(id(10), 'Environment 10')); assert.equal(String(row.document._id), String(docs[name][0]._id));
    }
});

test('current assignment projection does not invent a new cumulative user-count limit', async () => {
    const docs = fixture();
    docs.ticketAssignments = Array.from({ length: 101 }, (_, index) => ({ _id: id(2000 + index), ticketId: id(200), systemId: id(1), userId: id(3000 + index), isActive: true, assignedAt: new Date('2025-01-01'), roomId: id(22) }));
    docs.tickets[0].activeAssigneeIds = docs.ticketAssignments.map(row => row.userId);
    const [ticket] = await mapperFor(docs)('tickets', docs.tickets[0]);
    assert.equal(ticket.document.activeAssignments.length, 101);
    assert.deepEqual(ticket.document.activeAssigneeIds, docs.tickets[0].activeAssigneeIds);
});

test('SLA business kind, stable deduplication key and null-ticket policy history survive', async () => {
    const docs = fixture(); const map = mapperFor(docs);
    const event = { _id: 'sla-stable-key', ticketId: null, roomId: id(32), kind: 'POLICY_CHANGED', processedAt: new Date(0), details: { value: 0 } };
    const [result] = await map('slaEvents', event);
    assert.equal(result.database, topology.environmentDatabaseName(id(30), 'Environment 30'));
    assert.equal(result.document.recordKind, 'SLA_EVENT'); assert.equal(result.document.kind, 'POLICY_CHANGED'); assert.equal(result.document._id, event._id);
});

test('room-owned shared board state stays with destination room, independently of ticket payload', async () => {
    const docs = fixture(); const [result] = await mapperFor(docs)('ticketBoardItemStates', { _id: id(500), ticketId: id(200), roomId: id(22), environmentId: id(20), systemId: id(1), boardType: 'OPEN', itemType: 'TICKET', categoryId: null, isPinned: false });
    assert.equal(result.database, topology.environmentDatabaseName(id(20), 'Environment 20')); assert.equal(result.collection, 'userBoardState'); assert.equal('userId' in result.document, false);
    assert.equal(result.document.recordKind, 'ROOM_BOARD_ITEM');
});

test('settings preserve explicit empty values and arrays without defaults or normalization', async () => {
    const docs = fixture(); const value = { title: '', enabled: false, width: 0, templates: [], mapping: { empty: '' } };
    const [result] = await mapperFor(docs)('organizationSettings', { _id: id(501), scopeType: 'ROOM', scopeId: id(12), roomId: id(12), environmentId: id(10), systemId: id(1), namespace: 'room-settings', version: 7, value });
    assert.deepEqual(result.document.value, value); assert.equal(result.document.version, 7);
});

test('canonical string identity preserves zero prefixes and stored case, but hash-only source blocks', async () => {
    const docs = fixture(); const map = mapperFor(docs);
    const [user] = await map('users', { ...docs.users[0], personalNumber: '00AbC', personalNumberLookupHash: 'obsolete', personalNumberLast4: '0AbC' });
    assert.equal(user.document.personalNumber, '00AbC'); assert.equal(user.document.__v, 3); assert.equal('personalNumberLookupHash' in user.document, false);
    await assert.rejects(map('users', { _id: id(101), personalNumberLookupHash: 'irreversible', personalNumberLast4: '1234' }), { code: 'MIGRATION_VERIFIED_IDENTITY_BACKFILL_REQUIRED' });
    await assert.rejects(map('users', { _id: id(102), personalNumber: 1234567 }), { code: 'MIGRATION_VERIFIED_IDENTITY_BACKFILL_REQUIRED' });
});

test('pending unprovisioned initial request needs a verified plaintext identity, never a hash-only snapshot', async () => {
    const docs = fixture(); const map = mapperFor(docs);
    const request = { _id: id(103), requestType: 'INITIAL_ACCESS', status: 'PENDING', environmentId: id(10), requesterUserId: null,
        systemId: id(1), subEnvironmentId: id(11), roomId: id(12), requestedScopeType: 'ROOM', requestedScopeId: id(12),
        requesterIdentitySnapshot: { provider: 'test', subject: 'verified-subject', personalNumberLookupHash: 'irreversible' } };
    await assert.rejects(map('accessRequests', request), { code: 'MIGRATION_VERIFIED_IDENTITY_BACKFILL_REQUIRED' });
    const [result] = await map('accessRequests', { ...request, requesterIdentitySnapshot: { ...request.requesterIdentitySnapshot, personalNumber: '0012345' } });
    assert.equal(result.document.requesterIdentitySnapshot.personalNumber, '0012345');
    assert.equal('personalNumberLookupHash' in result.document.requesterIdentitySnapshot, false);
});

test('historical event, board, SLA, reservation and pending request references cannot cross Systems', async () => {
    const docs = fixture(); const map = mapperFor(docs);
    const foreignRoom = id(32);
    for (const [name, row] of [
        ['ticketHistory', { _id: id(800), ticketId: id(200), systemId: id(1), roomId: foreignRoom, environmentId: id(30), subEnvironmentId: id(31) }],
        ['ticketNumberReservations', { _id: id(801), systemId: id(1), roomId: foreignRoom }],
        ['slaEvents', { _id: 'foreign-event', ticketId: id(200), roomId: foreignRoom }],
        ['ticketBoardItemStates', { _id: id(802), ticketId: id(200), roomId: foreignRoom, boardType: 'OPEN' }],
        ['accessRequests', { _id: id(803), status: 'PENDING', systemId: id(1), environmentId: id(30), subEnvironmentId: id(31), requestedScopeType: 'ROOM', requestedScopeId: foreignRoom, roomId: foreignRoom }]
    ]) await assert.rejects(map(name, row), { code: 'MIGRATION_INCONSISTENT_LINEAGE' });
});

test('deletion lifecycle retains minimal receipts and external revocations without reconstructing accounts', async () => {
    const docs = fixture(); const map = mapperFor(docs);
    const [receipt] = await map('userDeletionReceipts', { _id: id(555), actorUserId: id(100), confirmationDigest: 'receipt-signature', counts: { memberships: 3 }, deletedAt: new Date(0) });
    assert.equal(receipt.document.recordKind, 'DELETION_RECEIPT'); assert.equal('personalNumber' in receipt.document, false);
    const [revocation] = await map('deletedUserIdentities', { _id: `external:${'a'.repeat(64)}`, revokedBefore: new Date(0) });
    assert.equal(revocation.document.recordKind, 'IDENTITY_REVOCATION');
    await assert.rejects(map('deletedUserIdentities', { _id: 'personal-number-old-key', revokedBefore: new Date(0) }), { code: 'MIGRATION_UNSUPPORTED_REVOCATION_IDENTITY' });
});

test('complete inventory includes empty sources and inactive environments, with exactly 8 + 9N targets', async () => {
    const plan = await planFor(fixture());
    assert.equal(plan.status, 'READY'); assert.equal(plan.sourceCollections.length, 23);
    assert.equal(plan.databases.length, 5); assert.equal(Object.keys(plan.expectedCounts).length, 35);
    assert.equal(plan.expectedCounts['tamar_management.auditEvents'], 0);
    assert.equal(plan.databases.some(row => row.database === topology.environmentDatabaseName(id(30), 'Environment 30')), true);
});

test('unknown empty source collection blocks migration instead of disappearing from mapping', async () => {
    const docs = fixture(); docs.unknownSessionCollection = [];
    const plan = await planFor(docs);
    assert.equal(plan.status, 'BLOCKED'); assert.ok(plan.issues.some(row => row.code === 'MIGRATION_UNSUPPORTED_COLLECTION'));
    assert.equal(plan.sourceCollections.find(row => row.name === 'unknownSessionCollection').count, 0);
});

test('merged event ID collision blocks rather than renumbering or overwriting', async () => {
    const docs = fixture(); docs.ticketHistory.push({ _id: id(250), ticketId: id(200), systemId: id(1), eventType: 'CREATED' });
    const plan = await planFor(docs); assert.ok(plan.issues.some(row => row.code === 'MIGRATION_TARGET_ID_COLLISION'));
});

test('duplicate canonical account and underflowing system counter are detected before target writes', async () => {
    const docs = fixture(); docs.users.push({ ...docs.users[0], _id: id(101) }); docs.ticketSequences[0].value = 6;
    const plan = await planFor(docs);
    assert.ok(plan.issues.some(row => row.code === 'MIGRATION_UNIQUE_CONSTRAINT_CONFLICT'));
    assert.ok(plan.issues.some(row => row.code === 'MIGRATION_COUNTER_BEHIND_ISSUED_NUMBER'));
});

test('ticket creation replay key remains globally unique across storage Environments', async () => {
    const docs = fixture(); docs.tickets[0].creationRequestKey = 'same-global-replay';
    docs.tickets.push({ ...docs.tickets[0], _id: id(201), originalRoomId: id(22), visibleRoomIds: [id(22)], activeAssigneeIds: [], activeTransferId: null, ticketNumber: 'TEST-8', sequenceNumber: 8 });
    const plan = await planFor(docs);
    assert.ok(plan.issues.some(row => row.code === 'MIGRATION_UNIQUE_CONSTRAINT_CONFLICT'));
});

test('source coordination cannot collide with the migration ownership record', async () => {
    const docs = fixture(); docs.slaRuntime.push({ _id: 'migration:owner', owner: null });
    const plan = await planFor(docs);
    assert.ok(plan.issues.some(row => row.code === 'MIGRATION_RESERVED_COORDINATION_ID_COLLISION'));
});

test('orphan hierarchy and stale current assignment projection cannot acquire a guessed owner', async () => {
    const docs = fixture(); docs.rooms[0].subEnvironmentId = id(999);
    let plan = await planFor(docs); assert.ok(plan.issues.some(row => row.code === 'MIGRATION_ORPHAN_REFERENCE'));
    const next = fixture(); next.tickets[0].activeAssigneeIds = [];
    plan = await planFor(next); assert.ok(plan.issues.some(row => row.code === 'MIGRATION_ASSIGNMENT_PROJECTION_MISMATCH'));
});

module.exports = { fixture, topology, memorySource };
