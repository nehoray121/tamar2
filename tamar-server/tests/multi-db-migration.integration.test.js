'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const mongoose = require('mongoose');
const { readReplicaStatus } = require('../src/infrastructure/database/readReplicaStatus.js');
const { spawnSync } = require('node:child_process');
const { MongoClient, ObjectId } = require('mongoose').mongo;
const topology = require('../src/infrastructure/database/topology.js');
const { LEGACY_COLLECTIONS, digest } = require('../src/infrastructure/database/migrations/mapping.js');
const { runMigration, sourceInventory } = require('../src/infrastructure/database/migrations/engine.js');

// This suite has no 27017/default-database fallback. The caller supplies the
// supervisor's ownership manifest for a newly isolated synthetic replica set.
const manifestFile = process.env.TAMAR_MIGRATION_TEST_OWNER;
const enabled = Boolean(manifestFile);
let client, manifest, sourceName, sourceHash, plan, services;
const logger = { info() {}, warn() {}, error() {}, debug() {} };
const actor = (userId, work) => require('../src/infrastructure/database/modelFactory.js').withActorDatabaseContext(userId, work);
const id = n => new ObjectId(n.toString(16).padStart(24, '0'));
const instant = new Date('2025-01-01T08:00:00.000Z');
const results = [];
const options = (phase = 'dry-run') => ({ phase, sourceDatabase: sourceName, replicaSet: manifest.replicaSet, runId: 'synthetic-migration-rehearsal', confirmSource: sourceName,
    confirmTarget: plan?.targetFingerprint, maintenanceAcknowledged: true, batchSize: 2 });

function syntheticDocuments() {
    const docs = Object.fromEntries(LEGACY_COLLECTIONS.map(name => [name, []]));
    docs.systems = [1, 2].map(n => ({ _id: id(n), key: `system-${n}`, name: `System ${n}`, isActive: true, createdAt: instant, updatedAt: instant, __v: 1 }));
    docs.environments = [10, 20, 30].map((n, i) => ({ _id: id(n), systemId: id(i === 2 ? 2 : 1), key: `env-${n}`, name: `Environment ${n}`, isActive: n !== 30, createdAt: instant, updatedAt: instant, __v: 2 }));
    for (const env of docs.environments) for (const offset of [1, 3]) {
        const n = Number.parseInt(String(env._id), 16);
        const sub = { _id: id(n + offset), systemId: env.systemId, environmentId: env._id, key: `sub-${offset}`, name: `Sub ${offset}`, isActive: true, createdAt: instant, updatedAt: instant, __v: 0 };
        docs.subEnvironments.push(sub);
        docs.rooms.push({ _id: id(n + offset + 1), systemId: env.systemId, environmentId: env._id, subEnvironmentId: sub._id, key: 'room', name: 'Synthetic room', isActive: true, workloadRevision: 0, createdAt: instant, updatedAt: instant, __v: 0 });
    }
    docs.users = [100, 101].map(n => ({ _id: id(n), personalNumber: n === 100 ? '0012345' : '0012346', displayName: `Synthetic ${n}`, isActive: true, externalIdentity: { provider: 'synthetic', subject: `subject-${n}` }, createdAt: instant, updatedAt: instant, __v: 4 }));
    docs.organizationMemberships = [12, 22].map((roomId, i) => ({ _id: id(110 + i), userId: id(100), systemId: id(1), environmentId: id(roomId - 2), subEnvironmentId: id(roomId - 1), roomId: id(roomId), scopeType: 'ROOM', scopeId: id(roomId), role: 'ROOM_USER', isActive: true, assignedBy: id(101), createdAt: instant, updatedAt: instant, __v: 0 }));
    docs.organizationMemberships.push(...[1, 2].map((systemId, index) => ({ _id: id(112 + index), userId: id(101), systemId: id(systemId), scopeType: 'SYSTEM', scopeId: id(systemId), role: 'SUPER_ADMIN', isActive: true, assignedBy: id(101), createdAt: instant, updatedAt: instant, __v: 0 })));
    docs.accessRequests = [{ _id: id(115), requestType: 'INITIAL_ACCESS', requesterUserId: null, requesterIdentitySnapshot: { provider: 'synthetic', subject: 'subject-pending', personalNumber: '0012347', displayName: 'Pending synthetic' }, requesterKey: 'external:["synthetic","subject-pending"]', requestedRole: 'ROOM_USER', requestedScopeType: 'ROOM', requestedScopeId: id(14), systemId: id(1), environmentId: id(10), subEnvironmentId: id(13), roomId: id(14), status: 'PENDING', assignedApproverIds: [id(101)], createdAt: instant, updatedAt: instant, __v: 0 },
        { _id: id(116), requestType: 'ADDITIONAL_ACCESS', requesterUserId: id(777), requesterDeletedAt: instant, requesterIdentitySnapshot: {}, requesterKey: `deleted:${id(777)}`, requestedRole: 'ROOM_USER', requestedScopeType: 'ROOM', requestedScopeId: id(12), systemId: id(1), environmentId: id(10), subEnvironmentId: id(11), roomId: id(12), status: 'REJECTED', reviewedBy: id(101), reviewedAt: instant, reviewComment: 'Retained synthetic history', createdAt: instant, updatedAt: instant, __v: 1 }];
    docs.organizationSettings = [{ _id: id(120), scopeType: 'ROOM', scopeId: id(12), roomId: id(12), systemId: id(1), environmentId: id(10), subEnvironmentId: id(11), namespace: 'room-settings', value: { title: '', isEnabled: false, size: 0, templates: [], fields: [] }, version: 7, updatedBy: id(101), createdAt: instant, updatedAt: instant }];
    docs.tickets = [{ _id: id(200), systemId: id(1), originalRoomId: id(12), currentRoomId: id(22), environmentId: id(20), subEnvironmentId: id(21), visibleRoomIds: [id(12), id(22)],
        sequenceNumber: 7, ticketNumber: 'SYN-7', creationRequestKey: '', subject: 'Synthetic inquiry', description: 'Retained synthetic inquiry', priority: 'MEDIUM', fieldValues: {}, activeAssigneeIds: [], activeTransferId: id(300), version: 9, status: 'OPEN', createdBy: id(100), createdAt: instant, updatedAt: instant },
        { _id: id(201), systemId: id(1), originalRoomId: id(12), currentRoomId: id(12), environmentId: id(10), subEnvironmentId: id(11), visibleRoomIds: [id(12)], sequenceNumber: 8, ticketNumber: 'SYN-8', subject: 'Active assignment', description: 'Current assigned inquiry', priority: 'MEDIUM', fieldValues: {}, activeAssigneeIds: [id(100)], activeTransferId: null, version: 2, status: 'OPEN', createdBy: id(100), createdAt: instant, updatedAt: instant },
        { _id: id(202), systemId: id(2), originalRoomId: id(32), currentRoomId: id(32), environmentId: id(30), subEnvironmentId: id(31), visibleRoomIds: [id(32)], sequenceNumber: 1, ticketNumber: 'SYN2-1', subject: 'Retained closed inquiry', description: 'History in inactive environment', priority: 'MEDIUM', fieldValues: {}, activeAssigneeIds: [], activeTransferId: null, version: 2, status: 'CLOSED', createdBy: id(777), closedBy: id(777), closedAt: instant, closureSummary: 'Synthetic closure', createdAt: instant, updatedAt: instant }];
    docs.ticketAssignments = [{ _id: id(250), ticketId: id(201), ticketNumber: 'SYN-8', systemId: id(1), environmentId: id(10), subEnvironmentId: id(11), roomId: id(12), userId: id(100), assignedBy: id(101), assignedAt: instant, assignmentSource: 'SINGLE', isActive: true, endedAt: null, endedBy: null, endedReason: null, metadata: {}, createdAt: instant, updatedAt: instant },
        { _id: id(251), ticketId: id(200), ticketNumber: 'SYN-7', systemId: id(1), environmentId: id(10), subEnvironmentId: id(11), roomId: id(12), userId: id(777), assignedBy: id(101), assignedAt: instant, assignmentSource: 'SINGLE', isActive: false, endedAt: instant, endedBy: id(101), endedReason: 'USER_DELETED', metadata: {}, createdAt: instant, updatedAt: instant }];
    docs.ticketTransfers = [{ _id: id(300), ticketId: id(200), ticketNumber: 'SYN-7', systemId: id(1), sourceEnvironmentId: id(10), sourceSubEnvironmentId: id(11), sourceRoomId: id(12), destinationEnvironmentId: id(20), destinationSubEnvironmentId: id(21), destinationRoomId: id(22), status: 'PENDING_ACCEPTANCE', initiatedBy: id(101), initiatedAt: instant, transferReason: 'Synthetic transfer', ticketVersionBeforeInitiation: 8, ticketVersionAfterInitiation: 9, sequence: 1, metadata: {}, createdAt: instant, updatedAt: instant }];
    docs.ticketHistory = [{ _id: id(260), ticketId: id(200), ticketNumber: 'SYN-7', systemId: id(1), environmentId: id(10), subEnvironmentId: id(11), roomId: id(12), eventType: 'CREATED', actorUserId: id(777), actorRoleContext: 'ROOM_USER', versionBefore: 0, versionAfter: 1, changedFields: ['subject'], changes: {}, metadata: {}, createdAt: instant }];
    docs.ticketmessages = [{ _id: id(270), ticketId: id(200), ticketNumber: 'SYN-7', systemId: id(1), authorUserId: id(777), clientMessageId: '00000000-0000-4000-8000-000000000270', content: 'Retained message by deleted actor', isEdited: true, editedAt: instant, isDeleted: false, version: 2, createdAt: instant, updatedAt: instant }];
    docs.ticketSequences = [{ _id: id(400), systemId: id(1), value: 9, createdAt: instant, updatedAt: instant }, { _id: id(402), systemId: id(2), value: 1, createdAt: instant, updatedAt: instant }];
    docs.ticketNumberReservations = [{ _id: id(401), userId: id(100), systemId: id(1), roomId: id(12), sequenceNumber: 9, ticketNumber: 'SYN-9', consumedAt: null, expiresAt: new Date('2099-01-01'), createdAt: instant, updatedAt: instant }];
    docs.ticketBoardCategories = [{ _id: id(500), systemId: id(1), environmentId: id(20), subEnvironmentId: id(21), roomId: id(22), boardType: 'OPEN', name: 'Synthetic category', normalizedName: 'synthetic category', isActive: true, version: 2, createdBy: id(101), updatedBy: id(101), createdAt: instant, updatedAt: instant }];
    docs.ticketBoardItemStates = [{ _id: id(501), systemId: id(1), environmentId: id(20), subEnvironmentId: id(21), roomId: id(22), boardType: 'OPEN', itemType: 'TICKET', ticketId: id(200), categoryId: id(500), categoryChangedBy: id(101), categoryChangedAt: instant, isPinned: true, pinnedBy: id(100), pinnedAt: instant, version: 3, createdAt: instant, updatedAt: instant }];
    docs.slaPolicies = [{ _id: id(12), roomId: id(12), version: 2, fence: 3, policy: { mode: 'disabled' }, updatedBy: id(101), createdAt: instant, updatedAt: instant }];
    docs.slaEvents = [{ _id: 'synthetic-sla-stable-key', ticketId: id(200), roomId: id(12), kind: 'CREATED', policyVersion: 2, actorId: id(100), thresholdAt: null, processedAt: instant, details: {} }];
    docs.slaRuntime = [{ _id: 'sla-worker-v1', owner: null, leaseUntil: new Date(0), nextRunAt: instant, processed: 2, backlog: false }];
    docs.userLifecycleLocks = [{ _id: 'accounts', revision: 15 }];
    docs.userDeletionReceipts = [{ _id: id(777), actorUserId: id(101), confirmationDigest: 'synthetic-receipt-integrity', counts: { memberships: 2, activeAssignments: 1 }, deletedAt: instant }];
    docs.deletedUserIdentities = [{ _id: `external:${'a'.repeat(64)}`, revokedBefore: instant }];
    return docs;
}

before(async () => {
    if (!enabled) return;
    manifest = JSON.parse(fs.readFileSync(manifestFile, 'utf8'));
    assert.equal(manifest.emptyApplicationDatabases, true); assert.equal(manifest.normalDatabaseTouched, false);
    assert.match(manifest.replicaSet, /^migration_[a-zA-Z0-9_]+$/);
    assert.equal(new URL(manifest.uri).port, String(manifest.port)); assert.notEqual(manifest.port, 27017);
    client = new MongoClient(manifest.uri, { serverSelectionTimeoutMS: 8000, maxPoolSize: 4 }); await client.connect();
    assert.equal((await readReplicaStatus(client.db('admin'))).setName, manifest.replicaSet);
    sourceName = `migration_legacy_${manifest.runId.replace(/[^A-Za-z0-9]/g, '').toLowerCase()}`;
    const existing = (await client.db('admin').admin().listDatabases()).databases.map(row => row.name).filter(name => !['admin', 'local', 'config'].includes(name));
    assert.deepEqual(existing, [], 'A fresh isolated replica is required; this suite never resets existing data');
    const source = client.db(sourceName);
    topology.loadModelCatalog();
    const legacyModels = { accessRequests: 'AccessRequest', deletedUserIdentities: 'DeletedUserIdentity', environments: 'Environment', organizationMemberships: 'OrganizationMembership', organizationSettings: 'OrganizationSetting', rooms: 'Room', slaEvents: 'TamarSlaEvent', slaPolicies: 'TamarSlaPolicy', slaRuntime: 'TamarSlaRuntime', subEnvironments: 'SubEnvironment', systems: 'System', ticketAssignments: 'TicketAssignment', ticketBoardCategories: 'TicketBoardCategory', ticketBoardItemStates: 'TicketBoardItemState', ticketHistory: 'TicketHistory', ticketmessages: 'TicketMessage', ticketNumberReservations: 'TicketNumberReservation', ticketSequences: 'TicketSequence', tickets: 'Ticket', ticketTransfers: 'TicketTransfer', userDeletionReceipts: 'UserDeletionReceipt', userLifecycleLocks: 'UserLifecycleLock', users: 'User' };
    for (const [name, docs] of Object.entries(syntheticDocuments())) {
        await source.createCollection(name);
        const definition = require('../src/infrastructure/database/modelFactory.js').definitions.get(legacyModels[name]);
        const indexes = definition.schema.indexes().filter(([key]) => !key.databaseName).map(([key, original]) => {
            const { background, partialFilterExpression, ...rest } = original;
            const partial = { ...(partialFilterExpression || {}) }; delete partial.recordKind;
            return { key, ...rest, ...(Object.keys(partial).length ? { partialFilterExpression: partial } : {}) };
        });
        if (indexes.length) await source.collection(name).createIndexes(indexes);
        if (docs.length) await source.collection(name).insertMany(docs);
    }
    sourceHash = (await sourceInventory(source)).fingerprint;
});
after(async () => {
    if (!client) return;
    const unchanged = (await sourceInventory(client.db(sourceName))).fingerprint === sourceHash;
    results.push({ sourceUnchanged: unchanged, rawDatabasesRetained: true, normalDatabaseTouched: false });
    if (process.env.TAMAR_MIGRATION_TEST_RESULTS) fs.writeFileSync(process.env.TAMAR_MIGRATION_TEST_RESULTS, `${JSON.stringify(results, null, 2)}\n`, { flag: 'wx' });
    await mongoose.disconnect();
    await client.close();
});
const isolated = (name, fn) => test(name, { skip: enabled ? false : 'Requires explicit owned disposable replica-set manifest', timeout: 60000 }, async () => {
    try { await fn(); }
    catch (error) { results.push({ test: name, status: 'FAIL', errorCode: error.code || error.name }); throw error; }
});

isolated('real dry-run preserves source and creates no target databases', async () => {
    plan = await runMigration({ client, topology, options: options() });
    assert.equal(plan.status, 'READY', JSON.stringify(plan.issues));
    const cli = spawnSync(process.execPath, [path.resolve(__dirname, '../scripts/migrate-multi-db.js'),
        `--source=${sourceName}`, `--replica-set=${manifest.replicaSet}`,
        ...(process.env.TAMAR_MIGRATION_TEST_RESULTS ? [`--output=${process.env.TAMAR_MIGRATION_TEST_RESULTS}.dry-run.json`] : [])],
    { env: { ...process.env, TAMAR_MIGRATION_URI: manifest.uri }, encoding: 'utf8', timeout: 30000 });
    assert.equal(cli.status, 0, cli.stderr || cli.error?.message);
    const completed = cli.stdout.trim().split(/\r?\n/).map(line => JSON.parse(line)).find(row => row.event === 'multi-db.migration.completed');
    assert.equal(completed.phase, 'dry-run'); assert.equal(completed.status, 'READY'); assert.equal(completed.targetFingerprint, plan.targetFingerprint);
    assert.equal(plan.databases.length, 5);
    assert.equal(Object.keys(plan.expectedCounts).length, topology.COLLECTIONS.users.length + topology.COLLECTIONS.management.length + 3 * topology.COLLECTIONS.environment.length);
    assert.equal((await client.db('admin').admin().listDatabases()).databases.some(row => row.name === 'tamar_users'), false);
    assert.equal((await sourceInventory(client.db(sourceName))).fingerprint, sourceHash);
    results.push({ stage: 'dry-run', status: plan.status, cliDefaultPhaseExitCode: cli.status, sourceFingerprint: plan.sourceFingerprint, targetFingerprint: plan.targetFingerprint, sourceCollectionCounts: plan.sourceCollections.map(row => ({ name: row.name, count: row.count })) });
});

isolated('prepare provisions the planned collections and refuses another run ownership', async () => {
    let releasePreparation; let preparationEntered;
    const blocked = new Promise(resolve => { preparationEntered = resolve; });
    const resume = new Promise(resolve => { releasePreparation = resolve; });
    let holdOnce = true;
    const preparation = runMigration({ client, topology: { ...topology, async prepareDatabase(...args) {
        if (holdOnce) { holdOnce = false; preparationEntered(); await resume; }
        return topology.prepareDatabase(...args);
    } }, options: options('prepare') });
    await Promise.race([blocked, preparation.then(() => { throw new Error('Preparation exited before acquiring the test barrier'); })]);
    try {
        for (const phase of ['prepare', 'copy', 'verify', 'cutover', 'rollback']) {
            await assert.rejects(runMigration({ client, topology, options: options(phase) }), { code: 'MIGRATION_ALREADY_RUNNING' });
        }
    } finally { releasePreparation(); }
    const result = await preparation; assert.equal(result.status, 'PREPARED');
    for (const db of plan.databases) assert.deepEqual((await client.db(db.database).listCollections().toArray()).map(row => row.name).sort(), [...db.collections].sort());
    await assert.rejects(runMigration({ client, topology, options: { ...options('prepare'), runId: 'foreign-run' } }), { code: 'MIGRATION_TARGET_OWNED_BY_ANOTHER_RUN' });
    results.push({ stage: 'prepare', status: result.status, databases: plan.databases });
});

isolated('copy interrupts after a committed batch and resumes without duplicate records', async () => {
    let batches = 0;
    const first = await runMigration({ client, topology, options: options('copy'), onProgress: () => { batches++; }, stopRequested: () => batches >= 1 });
    assert.equal(first.status, 'INTERRUPTED'); assert.ok(first.copiedThisInvocation > 0);
    const checkpoint = await client.db('tamar_management').collection('runtime').findOne({ _id: 'migration:owner' }); assert.equal(checkpoint.phase, 'INTERRUPTED');
    const resumed = await runMigration({ client, topology, options: options('copy') }); assert.equal(resumed.status, 'COPIED');
    results.push({ stage: 'interruption-resume', interrupted: first.status, resumed: resumed.status, committedBeforeStop: first.copiedThisInvocation, copiedOnResume: resumed.copiedThisInvocation });
});

isolated('semantic verification checks actual indexes, placement, historical actors and exact BSON values', async () => {
    const result = await runMigration({ client, topology, options: options('verify') }); assert.equal(result.status, 'VERIFIED', JSON.stringify(result.verification?.issues));
    const storage = client.db(topology.environmentDatabaseName(id(10), 'Environment 10'));
    const ticket = await storage.collection('tickets').findOne({ _id: id(200) });
    assert.equal(String(ticket.currentRoomId), String(id(22))); assert.equal(ticket.currentTransfer.sequence, 1); assert.equal(ticket.activeAssignments.length, 0);
    assert.equal((await storage.collection('tickets').findOne({ _id: id(201) })).activeAssignments.length, 1);
    assert.equal((await client.db(topology.environmentDatabaseName(id(30), 'Environment 30')).collection('tickets').findOne({ _id: id(202) })).status, 'CLOSED');
    assert.equal(await client.db(topology.environmentDatabaseName(id(20), 'Environment 20')).collection('tickets').countDocuments(), 0);
    assert.equal((await storage.collection('ticketMessages').findOne({ _id: id(270) })).version, 2);
    assert.equal((await client.db('tamar_users').collection('users').findOne({ _id: id(100) })).personalNumber, '0012345');
    assert.equal(await client.db('tamar_users').collection('users').countDocuments({ _id: id(777) }), 0);
    assert.equal(await storage.collection('events').countDocuments({ actorUserId: id(777) }), 1);
    assert.deepEqual((await storage.collection('settings').findOne({ _id: id(120) })).value.templates, []);
    results.push({ stage: 'verify', status: result.status, verification: result.verification });
});

isolated('repeated copy is idempotent and target divergence blocks verification without overwriting', async () => {
    const repeated = await runMigration({ client, topology, options: options('copy') }); assert.equal(repeated.copiedThisInvocation, 0);
    const users = client.db('tamar_users').collection('users');
    await users.updateOne({ _id: id(100) }, { $set: { displayName: 'Synthetic changed target' } });
    const result = await runMigration({ client, topology, options: options('verify') }); assert.equal(result.status, 'BLOCKED'); assert.ok(result.verification.issues.some(row => row.code === 'MIGRATION_SEMANTIC_MISMATCH'));
    assert.equal((await users.findOne({ _id: id(100) })).displayName, 'Synthetic changed target');
    await users.updateOne({ _id: id(100) }, { $set: { displayName: 'Synthetic 100' } });
    results.push({ stage: 'idempotency-and-divergence', copiedOnRepeat: repeated.copiedThisInvocation, divergenceStatus: result.status, issues: result.verification.issues });
});

isolated('changed source refuses resume and original source can be reverified after synthetic restoration', async () => {
    const users = client.db(sourceName).collection('users'); await users.updateOne({ _id: id(100) }, { $set: { displayName: 'Synthetic source changed' } });
    await assert.rejects(runMigration({ client, topology, options: options('copy') }), { code: 'MIGRATION_RESUME_SOURCE_CHANGED' });
    await users.updateOne({ _id: id(100) }, { $set: { displayName: 'Synthetic 100' } });
    assert.equal((await sourceInventory(client.db(sourceName))).fingerprint, sourceHash);
    results.push({ stage: 'source-change-guard', rejected: true, restoredSyntheticFixture: true });
});

isolated('pre-write rollback retains both sides and cutover produces only a readiness receipt', async () => {
    const rolled = await runMigration({ client, topology, options: options('rollback') }); assert.equal(rolled.status, 'ROLLED_BACK'); assert.equal(rolled.targetRetained, true); assert.equal(rolled.switchedApplication, false);
    await assert.rejects(runMigration({ client, topology, options: options('cutover') }), { code: 'MIGRATION_CUTOVER_APPROVAL_REQUIRED' });
    const ready = await runMigration({ client, topology, options: { ...options('cutover'), approveCutover: true } }); assert.equal(ready.status, 'CUTOVER_READY'); assert.equal(ready.switchedApplication, false);
    assert.equal((await sourceInventory(client.db(sourceName))).fingerprint, sourceHash);
    results.push({ stage: 'rollback-before-target-writes', beforeWrite: rolled.status, readinessReceipt: ready.status, appSwitchedByCli: false, normalCutoverPerformed: false });
});

isolated('real application services read migrated identity, permissions, empty settings and history then accept the migrated transfer', async () => {
    const { connectToDatabase } = require('../src/infrastructure/database/database.js');
    const { createAuthConfig } = require('./helpers/authFixture.js');
    await connectToDatabase({ mongodbUri: manifest.uri, mongodbDatabase: 'tamar_management' }, logger);
    services = require('../src/infrastructure/bootstrap/createServiceContainer.js')({ logger, config: { auth: createAuthConfig({ providerKey: 'synthetic' }) } });
    const bound = await services.auth.authenticatedIdentityService.resolveUser({ provider: 'synthetic', subject: 'subject-100', personalNumber: '0012345' });
    assert.equal(String(bound._id), String(id(100))); assert.equal(bound.personalNumber, '0012345');
    const access = await actor(id(100), () => services.scopeResolver.resolveEffectiveAccess(id(100)));
    assert.deepEqual([...access.environmentIds].sort(), [String(id(10)), String(id(20))].sort());
    assert.deepEqual([...access.roomIds].sort(), [String(id(12)), String(id(22))].sort());
    const settings = await actor(id(101), () => services.settingsService.get(id(101), id(12)));
    assert.equal(settings.version, 7);
    // The API enriches legacy settings with mandatory layout sections; the raw
    // migrated value is still compared exactly by the earlier BSON verification.
    const { sections, ...legacyValues } = settings.value;
    assert.deepEqual(legacyValues, { title: '', isEnabled: false, size: 0, templates: [], fields: [] });
    assert.deepEqual(sections.map(section => section.id), ['fixed-critical', 'fixed-details', 'fixed-description']);
    const history = await actor(id(101), () => services.tickets.ticketService.history(id(101), id(200), { page: 1, limit: 25, sortDirection: 'asc' }));
    assert.ok(history.items.some(row => row.id === String(id(260))));
    const messages = await actor(id(100), () => services.tickets.messageQueryService.list(id(100), id(200), { limit: 25 }));
    assert.equal(messages.items[0].id, String(id(270))); assert.equal(messages.items[0].content, 'Retained message by deleted actor');
    const archived = await actor(id(101), () => services.tickets.ticketService.get(id(101), id(202)));
    assert.equal(archived.status, 'CLOSED'); assert.equal(archived.closure.summary, 'Synthetic closure');
    await assert.rejects(actor(id(100), () => services.tickets.ticketService.get(id(100), id(202))), error => error.statusCode === 404);
    const pending = await actor(id(101), () => services.tickets.transferQueryService.detail(id(101), id(300)));
    assert.ok(pending);
    const accepted = await actor(id(101), () => services.tickets.transferService.accept(id(101), id(300), 9));
    assert.equal(accepted.ticket.activeTransferId, null);
    const origin = client.db(topology.environmentDatabaseName(id(10), 'Environment 10'));
    const destination = client.db(topology.environmentDatabaseName(id(20), 'Environment 20'));
    assert.equal((await origin.collection('events').findOne({ _id: id(300) })).status, 'ACCEPTED');
    const acceptedCanonical = await origin.collection('tickets').findOne({ _id: id(200) });
    assert.equal(acceptedCanonical.currentTransfer, null);
    assert.equal(acceptedCanonical.creationRequestKey, '');
    const acceptedDirectory = await client.db('tamar_management').collection('ticketDirectory').findOne({ _id: id(200) });
    assert.equal(acceptedDirectory.creationRequestKey, '');
    assert.equal(await destination.collection('tickets').countDocuments({ _id: id(200) }), 0);
    assert.equal(await destination.collection('ticketMessages').countDocuments({ ticketId: id(200) }), 0);
    const board = await actor(id(101), () => services.tickets.boardQueryService.list(id(101), id(22), 'OPEN', {
        page: 1, limit: 10, categoryId: String(id(500)), categoryMode: 'ALL', pinMode: 'PINNED', sortBy: 'updatedAt', sortDirection: 'desc'
    }));
    assert.equal(board.pagination.totalItems, 1); assert.equal(board.items.length, 1);
    results.push({ stage: 'migrated-application-reconciliation', status: 'PASS', identityStringAndBinding: true, multiEnvironmentPermissions: true,
        explicitEmptySettings: true, historicalMessagesAndActors: true, inactiveEnvironmentHistory: true, unrelatedSystemDenied: true,
        migratedTransferAccepted: true, canonicalStorageRetained: true, migratedBoardStateVisible: true,
        scope: 'Real production service container and database startup against the owned synthetic migration target; no HTTP/socket/browser claim' });
});

isolated('migrated target supports create assign chat close and refuses rollback after actual application writes', async () => {
    assert.ok(services, 'Application reconciliation must have initialized the target service container');
    let ticket = await actor(id(101), () => services.tickets.ticketService.create(id(101), {
        roomId: String(id(12)), subject: 'Post-migration critical journey', description: 'Created through the real migrated persistence path', priority: 'MEDIUM',
        fieldValues: { customerId: '0012345', customerName: 'Synthetic customer', phone: '0501234567' }
    }));
    const createdTicketId = ticket.id;
    ticket = await actor(id(101), () => services.tickets.assignmentService.replace(id(101), ticket.id, ticket.version, [String(id(100))]));
    await actor(id(100), () => services.tickets.messageService.create(id(100), ticket.id, { content: 'Assigned user reply after migration', clientMessageId: '00000000-0000-4000-8000-000000000271' }));
    ticket = await actor(id(101), () => services.tickets.ticketService.close(id(101), ticket.id, ticket.version, 'Verified migrated critical journey'));
    assert.equal(ticket.status, 'CLOSED');
    const origin = client.db(topology.environmentDatabaseName(id(10), 'Environment 10'));
    const persisted = await origin.collection('tickets').findOne({ _id: new ObjectId(createdTicketId) });
    assert.equal(persisted.sequenceNumber, 10); assert.equal(persisted.status, 'CLOSED');
    assert.deepEqual(persisted.activeAssigneeIds.map(String), [String(id(100))]);
    assert.equal(await origin.collection('ticketMessages').countDocuments({ ticketId: persisted._id }), 1);
    // Closure intentionally retains the assignment (baseline phase5 contract).
    // Its exact identity/current snapshot must remain equal to the canonical event.
    const retainedAssignments = await origin.collection('events').find({ ticketId: persisted._id, recordKind: 'ASSIGNMENT', isActive: true }).toArray();
    assert.equal(retainedAssignments.length, 1);
    assert.equal(String(retainedAssignments[0].userId), String(id(100)));
    assert.equal(String(retainedAssignments[0].assignedBy), String(id(101)));
    assert.equal(retainedAssignments[0].endedAt, null);
    assert.deepEqual(persisted.activeAssignments, retainedAssignments);
    assert.equal((await client.db('tamar_management').collection('runtime').findOne({ _id: 'migration:owner' })).targetWritesAccepted, true);
    await assert.rejects(runMigration({ client, topology, options: options('rollback') }), { code: 'MIGRATION_LOSSLESS_ROLLBACK_UNAVAILABLE' });
    await assert.rejects(runMigration({ client, topology, options: options('copy') }), { code: 'MIGRATION_TARGET_WRITES_ALREADY_ACCEPTED' });
    assert.equal((await sourceInventory(client.db(sourceName))).fingerprint, sourceHash);
    results.push({ stage: 'migrated-critical-journey-and-write-boundary', status: 'PASS', journey: ['create', 'assign', 'chat', 'close'],
        nextSequence: persisted.sequenceNumber, closureRetainsExactAssignmentSnapshot: true, actualTargetWrites: true, rollbackRejected: true, replayCopyRejected: true,
        sourceUnchanged: true, normalCutoverPerformed: false });
});
