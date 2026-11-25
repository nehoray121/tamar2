'use strict';

const { createHash, randomUUID } = require('node:crypto');
const { BSON } = require('mongoose').mongo;
const { readReplicaStatus } = require('../readReplicaStatus.js');
const { LEGACY_COLLECTIONS, canonical, digest, idKey, fail, createMapper } = require('./mapping.js');

const VERSION = 1;
const phases = new Set(['dry-run', 'prepare', 'copy', 'verify', 'cutover', 'rollback']);
const collectionOrder = [...LEGACY_COLLECTIONS].sort();
// One target topology has one migration owner. A different run cannot race to
// adopt a second checkpoint document in the same target databases.
const stateId = () => 'migration:owner';
const targetKey = entry => `${entry.database}.${entry.collection}`;
const safeIssue = error => ({ code: /^MIGRATION_[A-Z_]+$/.test(error.code || '') ? error.code : 'MIGRATION_UNSUPPORTED_RECORD', collection: error.collection, idDigest: error.idDigest });

async function acquireMigrationLease(collection, runId) {
    const owner = randomUUID(); const now = new Date();
    const state = await collection.findOneAndUpdate({ _id: stateId(), runId,
        $or: [{ leaseUntil: { $exists: false } }, { leaseUntil: { $lte: now } }] },
    { $set: { owner, leaseUntil: new Date(+now + 120000), updatedAt: now } }, { returnDocument: 'after' });
    if (!state) throw fail('MIGRATION_ALREADY_RUNNING');
    let renewal = Promise.resolve(); let lost = null;
    const timer = setInterval(() => {
        renewal = renewal.then(async () => {
            if (lost) return;
            const result = await collection.updateOne({ _id: state._id, runId, owner },
                { $set: { leaseUntil: new Date(Date.now() + 120000), updatedAt: new Date() } });
            if (result.matchedCount !== 1) throw fail('MIGRATION_LEASE_LOST');
        }).catch(error => { lost = error; });
    }, 30000);
    timer.unref?.();
    return { owner, state,
        assertOwned() { if (lost) throw lost; },
        async release() {
            clearInterval(timer); await renewal;
            await collection.updateOne({ _id: state._id, runId, owner },
                { $set: { leaseUntil: new Date(0) }, $unset: { owner: '' } });
        }
    };
}

function validateOptions(options) {
    const phase = options.phase || 'dry-run';
    if (!phases.has(phase)) throw fail('MIGRATION_PHASE_INVALID');
    if (!/^[A-Za-z0-9_-]+$/.test(options.sourceDatabase || '') || ['admin', 'local', 'config', 'tamar_users', 'tamar_management'].includes(options.sourceDatabase) || options.sourceDatabase.startsWith('tamar_env_')) throw fail('MIGRATION_SOURCE_INVALID');
    if (!options.replicaSet || !/^[A-Za-z0-9_-]+$/.test(options.replicaSet)) throw fail('MIGRATION_REPLICA_SET_REQUIRED');
    if (phase !== 'dry-run') {
        if (!/^[A-Za-z0-9_-]{6,100}$/.test(options.runId || '')) throw fail('MIGRATION_RUN_ID_REQUIRED');
        if (options.confirmSource !== options.sourceDatabase) throw fail('MIGRATION_SOURCE_CONFIRMATION_REQUIRED');
        if (!/^[a-f0-9]{64}$/.test(options.confirmTarget || '')) throw fail('MIGRATION_TARGET_CONFIRMATION_REQUIRED');
        if (!options.maintenanceAcknowledged) throw fail('MIGRATION_MAINTENANCE_REQUIRED');
    }
    const batchSize = Number(options.batchSize || 100);
    if (!Number.isInteger(batchSize) || batchSize < 1 || batchSize > 500) throw fail('MIGRATION_BATCH_SIZE_INVALID');
    return { ...options, phase, batchSize };
}

function uniquenessKeys(entry) {
    const row = entry.document;
    const keys = [];
    const add = (name, fields) => keys.push([name, fields]);
    switch (entry.collection) {
    case 'users':
        add('personal-number', [row.personalNumber]);
        if (typeof row.externalIdentity?.provider === 'string' && typeof row.externalIdentity?.subject === 'string') add('external-binding', [row.externalIdentity.provider, row.externalIdentity.subject]);
        break;
    case 'memberships': if (row.isActive) add('active-membership', [row.userId, row.role, row.scopeType, row.scopeId]); break;
    case 'accessRequests': if (row.status === 'PENDING') add('pending-request', [row.requesterKey, row.requestedRole, row.requestedScopeType, row.requestedScopeId]); break;
    case 'organizationRegistry': add('registry-key', [row.recordKind, row.recordKind === 'SYSTEM' ? null : row.systemId, row.key]); break;
    case 'organizationNodes':
        add('node-key', [row.recordKind, row.recordKind === 'ROOM' ? row.subEnvironmentId : row.environmentId, row.key]);
        if (row.creationRequestKey) add('room-creation', [row.creationRequestKey]);
        break;
    case 'settings': add('setting-scope', [row.scopeType, row.scopeId, row.namespace]); break;
    case 'ticketDirectory':
        add('ticket-number', [row.ticketNumber]); add('ticket-sequence', [row.systemId, row.sequenceNumber]);
        if (typeof row.creationRequestKey === 'string') add('ticket-creation', [row.creationRequestKey]);
        break;
    case 'tickets': if (row.creationRequestKey) add('ticket-creation', [row.creationRequestKey]); break;
    case 'ticketMessages': add('message-client-id', [row.ticketId, row.authorUserId, row.clientMessageId]); break;
    case 'events':
        if (row.recordKind === 'ASSIGNMENT' && row.isActive) add('active-assignment', [row.ticketId, row.userId]);
        if (row.recordKind === 'TRANSFER') {
            add('transfer-sequence', [row.ticketId, row.sequence]);
            if (row.status === 'PENDING_ACCEPTANCE') add('pending-transfer', [row.ticketId]);
        }
        break;
    case 'boardCategories': if (row.isActive) add('category-name', [row.roomId, row.boardType, row.normalizedName]); break;
    case 'userBoardState': add('board-item', [row.roomId, row.boardType, row.itemType, row.itemType === 'TICKET' ? row.ticketId : row.transferId]); break;
    case 'runtime': if (row.recordKind === 'TICKET_SEQUENCE') add('system-counter', [row.systemId]); break;
    default: break;
    }
    return keys;
}

async function sourceInventory(source) {
    const actual = await source.listCollections({}, { nameOnly: false }).toArray();
    const application = actual.filter(item => !item.name.startsWith('system.'));
    const issues = application.filter(item => !LEGACY_COLLECTIONS.includes(item.name)).map(item => ({ code: 'MIGRATION_UNSUPPORTED_COLLECTION', collection: item.name }));
    const inventory = [];
    for (const name of collectionOrder) {
        const metadata = application.find(item => item.name === name);
        const hash = createHash('sha256'); let count = 0;
        if (metadata) for await (const row of source.collection(name).find({}).sort({ _id: 1 }).batchSize(100)) { hash.update(canonical(row)); hash.update('\n'); count++; }
        const indexes = metadata ? await source.collection(name).indexes() : [];
        inventory.push({ name, exists: Boolean(metadata), count, sha256: hash.digest('hex'), indexes, options: metadata?.options || {} });
    }
    // Unknown empty namespaces are included and block copy, rather than disappearing.
    for (const item of application.filter(item => !LEGACY_COLLECTIONS.includes(item.name))) inventory.push({ name: item.name, exists: true, count: await source.collection(item.name).countDocuments({}), unsupported: true });
    return { collections: inventory, fingerprint: digest(inventory), issues };
}

async function inspect({ client, topology, options }) {
    const hello = await readReplicaStatus(client.db('admin'));
    if (hello.setName !== options.replicaSet) throw fail('MIGRATION_REPLICA_SET_MISMATCH');
    const source = client.db(options.sourceDatabase);
    const inventory = await sourceInventory(source);
    if (!inventory.collections.some(row => row.exists)) throw fail('MIGRATION_SOURCE_NOT_FOUND');
    const envRows = await source.collection('environments').find({}, { projection: { _id: 1, name: 1 } }).sort({ _id: 1 }).toArray();
    let environments = [];
    const issues = [...inventory.issues];
    let names;
    try { names = require('../environmentDatabaseName.js').allocateEnvironmentDatabaseNames(envRows, topology.environmentDatabaseName); }
    catch { issues.push({ code: 'MIGRATION_ENVIRONMENT_ID_INVALID', collection: 'environments' }); names = new Map(); }
    for (const row of envRows) {
        try { const database = names.get(String(row._id)); if (!database) throw Error('Invalid identity'); environments.push({ id: row._id, database }); }
        catch { issues.push({ code: 'MIGRATION_ENVIRONMENT_ID_INVALID', collection: 'environments', idDigest: digest(row._id) }); }
    }
    const databases = [
        { database: topology.DATABASES.users, scope: 'users', collections: [...topology.COLLECTIONS.users] },
        { database: topology.DATABASES.management, scope: 'management', collections: [...topology.COLLECTIONS.management] },
        ...environments.map(item => ({ database: item.database, scope: 'environment', collections: [...topology.COLLECTIONS.environment] }))
    ];
    const replicaIdentity = { setName: hello.setName, hosts: [...(hello.hosts || [])].sort() };
    const targetFingerprint = digest({ replicaIdentity, databases });
    const map = createMapper({ source, environmentDatabaseName: topology.environmentDatabaseName, usersDatabase: topology.DATABASES.users, managementDatabase: topology.DATABASES.management });
    const counts = {}; const seen = new Set(); const unique = new Set();
    const counters = new Map(); const issued = new Map(); const numbers = new Set();
    for (const collection of collectionOrder) {
        for await (const row of source.collection(collection).find({}).sort({ _id: 1 }).batchSize(options.batchSize)) {
            try {
                const entries = await map(collection, row);
                for (const entry of entries) {
                    if (BSON.calculateObjectSize(entry.document) > 16 * 1024 * 1024) throw fail('MIGRATION_TARGET_DOCUMENT_TOO_LARGE', collection, row._id);
                    const key = targetKey(entry); const identity = `${key}:${idKey(entry.document._id)}`;
                    if (entry.database === topology.DATABASES.management && entry.collection === 'runtime' && entry.document._id === stateId()) throw fail('MIGRATION_RESERVED_COORDINATION_ID_COLLISION', collection, row._id);
                    if (seen.has(identity)) throw fail('MIGRATION_TARGET_ID_COLLISION', collection, row._id);
                    seen.add(identity); counts[key] = (counts[key] || 0) + 1;
                    for (const [name, fields] of uniquenessKeys(entry)) {
                        const uniqueKey = `${key}:${name}:${canonical(fields)}`;
                        if (unique.has(uniqueKey)) throw fail('MIGRATION_UNIQUE_CONSTRAINT_CONFLICT', collection, row._id);
                        unique.add(uniqueKey);
                    }
                }
                if (collection === 'ticketSequences') counters.set(String(row.systemId), row.value);
                if (collection === 'tickets' || collection === 'ticketNumberReservations') {
                    if (!Number.isSafeInteger(row.sequenceNumber) || row.sequenceNumber < 1) throw fail('MIGRATION_NUMBER_INVALID', collection, row._id);
                    issued.set(String(row.systemId), Math.max(issued.get(String(row.systemId)) || 0, row.sequenceNumber));
                    if (collection === 'tickets') numbers.add(row.ticketNumber);
                }
            } catch (error) { issues.push(safeIssue(error)); }
        }
    }
    for (const [system, value] of issued) if (!Number.isSafeInteger(counters.get(system)) || counters.get(system) < value) issues.push({ code: 'MIGRATION_COUNTER_BEHIND_ISSUED_NUMBER', collection: 'ticketSequences', idDigest: digest(system), requiredMinimum: value });
    for await (const row of source.collection('ticketNumberReservations').find({ consumedAt: null, expiresAt: { $gt: new Date() } }).batchSize(options.batchSize)) if (numbers.has(row.ticketNumber)) issues.push({ code: 'MIGRATION_OUTSTANDING_RESERVATION_COLLISION', collection: 'ticketNumberReservations', idDigest: digest(row._id) });
    for (const db of databases) for (const collection of db.collections) counts[`${db.database}.${collection}`] ||= 0;
    return { version: VERSION, status: issues.length ? 'BLOCKED' : 'READY', sourceDatabase: options.sourceDatabase, replicaSet: hello.setName, replicaIdentity,
        sourceFingerprint: inventory.fingerprint, targetFingerprint, sourceCollections: inventory.collections, databases, expectedCounts: counts, issues,
        auxiliary: { sessions: 'Existing local-auth session file is retained outside MongoDB; never exported by migration.', drafts: 'Existing browser storage keys retain user/environment/subenvironment/room identity.', notifications: 'Existing in-memory UI notification bus; no persistent Mongo source discovered.' },
        consistency: 'Requires operator-enforced maintenance/write pause, including workers and source TTL changes. A flag is an acknowledgement, not a lock. Full source fingerprints are checked before and after copy and on resume.' };
}

async function verifyTarget(client, topology, options, plan, { allowMigrationRecord = true } = {}) {
    const source = client.db(options.sourceDatabase);
    const map = createMapper({ source, environmentDatabaseName: topology.environmentDatabaseName, usersDatabase: topology.DATABASES.users, managementDatabase: topology.DATABASES.management });
    const issues = []; const checked = {}; const actualIndexes = {};
    for (const db of plan.databases) {
        const actual = (await client.db(db.database).listCollections({}, { nameOnly: false }).toArray()).filter(item => !item.name.startsWith('system.'));
        const expectedIndexes = typeof topology.getIndexContracts === 'function' ? topology.getIndexContracts(db.scope) : topology.indexContracts?.[db.scope];
        if (canonical(actual.map(item => item.name).sort()) !== canonical([...db.collections].sort())) issues.push({ code: 'MIGRATION_TOPOLOGY_MISMATCH', database: db.database });
        for (const name of db.collections) {
            if (!actual.some(item => item.name === name)) continue;
            const collection = client.db(db.database).collection(name);
            const filter = allowMigrationRecord && db.scope === 'management' && name === 'runtime' ? { _id: { $ne: stateId() } } : {};
            const count = await collection.countDocuments(filter);
            if (count !== plan.expectedCounts[`${db.database}.${name}`]) issues.push({ code: 'MIGRATION_COUNT_MISMATCH', database: db.database, collection: name, expected: plan.expectedCounts[`${db.database}.${name}`], actual: count });
            actualIndexes[`${db.database}.${name}`] = await collection.indexes();
            if (!expectedIndexes) issues.push({ code: 'MIGRATION_INDEX_CONTRACT_UNAVAILABLE', database: db.database, collection: name });
            for (const expected of expectedIndexes?.[name] || []) {
                const found = actualIndexes[`${db.database}.${name}`].find(item => expected.name ? item.name === expected.name : canonical(item.key) === canonical(expected.key));
                if (!found || canonical(found.key) !== canonical(expected.key) || Boolean(found.unique) !== Boolean(expected.unique)
                    || canonical(found.partialFilterExpression || {}) !== canonical(expected.partialFilterExpression || {})
                    || found.expireAfterSeconds !== expected.expireAfterSeconds) issues.push({ code: 'MIGRATION_INDEX_MISMATCH', database: db.database, collection: name, index: expected.name });
            }
            const metadata = actual.find(item => item.name === name);
            if (typeof topology.validatorFor !== 'function' || canonical(metadata.options?.validator || {}) !== canonical(topology.validatorFor(db.scope, name))
                || metadata.options?.validationLevel !== 'strict' || metadata.options?.validationAction !== 'error') issues.push({ code: 'MIGRATION_VALIDATOR_MISMATCH', database: db.database, collection: name });
        }
        if (typeof topology.verifyDatabase === 'function') {
            const verification = await topology.verifyDatabase(client.db(db.database), db.scope);
            if (verification?.status === 'FAIL' || verification?.ok === false) issues.push({ code: 'MIGRATION_INDEX_OR_VALIDATOR_MISMATCH', database: db.database });
        }
    }
    for (const name of collectionOrder) for await (const row of source.collection(name).find({}).sort({ _id: 1 }).batchSize(options.batchSize)) {
        for (const entry of await map(name, row)) {
            const actual = await client.db(entry.database).collection(entry.collection).findOne({ _id: entry.document._id });
            if (!actual || digest(actual) !== digest(entry.document)) issues.push({ code: 'MIGRATION_SEMANTIC_MISMATCH', database: entry.database, collection: entry.collection, idDigest: digest(row._id) });
            checked[targetKey(entry)] = (checked[targetKey(entry)] || 0) + 1;
        }
    }
    const finalSource = await sourceInventory(source);
    if (finalSource.fingerprint !== plan.sourceFingerprint) issues.push({ code: 'MIGRATION_SOURCE_CHANGED' });
    return { status: issues.length ? 'BLOCKED' : 'VERIFIED', checked, actualIndexes, sourceUnchanged: finalSource.fingerprint === plan.sourceFingerprint, issues };
}

async function runMigration({ client, topology, options: input, onProgress = () => {}, stopRequested = () => false }) {
    const options = validateOptions(input);
    const plan = await inspect({ client, topology, options });
    if (options.phase === 'dry-run' || plan.issues.length) return { phase: options.phase, ...plan };
    if (options.confirmTarget !== plan.targetFingerprint) throw fail('MIGRATION_TARGET_FINGERPRINT_MISMATCH');
    const stateCollection = client.db(topology.DATABASES.management).collection('runtime');
    let existing = await stateCollection.findOne({ _id: stateId(options.runId), recordKind: 'MIGRATION' });
    if (existing && existing.runId !== options.runId) throw fail('MIGRATION_TARGET_OWNED_BY_ANOTHER_RUN');
    if (existing && (existing.sourceFingerprint !== plan.sourceFingerprint || existing.targetFingerprint !== plan.targetFingerprint || existing.sourceDatabase !== options.sourceDatabase)) throw fail('MIGRATION_RESUME_SOURCE_CHANGED');
    if (existing?.owner && existing.leaseUntil > new Date()) throw fail('MIGRATION_ALREADY_RUNNING');
    if (existing?.targetWritesAccepted && options.phase === 'rollback') throw fail('MIGRATION_LOSSLESS_ROLLBACK_UNAVAILABLE');
    if (existing?.targetWritesAccepted && ['prepare', 'copy', 'cutover'].includes(options.phase)) throw fail('MIGRATION_TARGET_WRITES_ALREADY_ACCEPTED');
    if (!existing && options.phase !== 'prepare') throw fail('MIGRATION_PREPARATION_REQUIRED');
    if (options.phase === 'prepare') {
        for (const db of plan.databases) {
            const collections = await client.db(db.database).listCollections({}, { nameOnly: true }).toArray();
            if (collections.length && !existing) throw fail('MIGRATION_UNRELATED_TARGET_EXISTS', db.database);
            if (collections.some(item => !db.collections.includes(item.name) && !item.name.startsWith('system.'))) throw fail('MIGRATION_UNRELATED_TARGET_EXISTS', db.database);
        }
        // A claimed operation permits resuming a partially prepared topology;
        // unknown existing data is never adopted by a new run.
        if (!existing) {
            await stateCollection.insertOne({ _id: stateId(options.runId), recordKind: 'MIGRATION', schemaVersion: VERSION, runId: options.runId,
                sourceDatabase: options.sourceDatabase, sourceFingerprint: plan.sourceFingerprint, targetFingerprint: plan.targetFingerprint,
                replicaSet: options.replicaSet, phase: 'PREPARING', createdAt: new Date(), updatedAt: new Date(), checkpoints: {}, targetWritesAccepted: false });
        }
    }
    // Every phase shares the same atomic lease, including verification and
    // readiness receipts. Re-read state while claiming to avoid stale checkpoints
    // or a concurrent phase overwriting a completed command's receipt.
    const lease = await acquireMigrationLease(stateCollection, options.runId);
    existing = lease.state;
    const owned = { _id: existing._id, runId: options.runId, owner: lease.owner };
    const updateOwned = async update => {
        lease.assertOwned();
        const result = await stateCollection.updateOne({ ...owned, targetWritesAccepted: false }, update);
        if (result.matchedCount !== 1) {
            const current = await stateCollection.findOne({ _id: existing._id });
            if (current?.targetWritesAccepted) throw fail(options.phase === 'rollback' ? 'MIGRATION_LOSSLESS_ROLLBACK_UNAVAILABLE' : 'MIGRATION_TARGET_WRITES_ALREADY_ACCEPTED');
            throw fail('MIGRATION_LEASE_LOST');
        }
        return result;
    };
    try {
    if (existing.targetWritesAccepted && options.phase === 'rollback') throw fail('MIGRATION_LOSSLESS_ROLLBACK_UNAVAILABLE');
    if (existing.targetWritesAccepted && ['prepare', 'copy', 'cutover'].includes(options.phase)) throw fail('MIGRATION_TARGET_WRITES_ALREADY_ACCEPTED');
    if (options.phase === 'prepare') {
        for (const db of plan.databases) await topology.prepareDatabase(client.db(db.database), db.scope);
        lease.assertOwned();
        if (['PREPARING', 'PREPARED'].includes(existing.phase)) await updateOwned({ $set: { phase: 'PREPARED', updatedAt: new Date() } });
        return { ...plan, phase: 'prepare', status: existing && !['PREPARING', 'PREPARED'].includes(existing.phase) ? existing.phase : 'PREPARED', runId: options.runId };
    }
    if (['CUTOVER_READY', 'ROLLED_BACK'].includes(existing.phase) && options.phase === 'copy') throw fail('MIGRATION_COPY_AFTER_CUTOVER_FORBIDDEN');
    if (options.phase === 'copy') {
        if (existing.phase === 'PREPARING') throw fail('MIGRATION_PREPARATION_REQUIRED');
        const source = client.db(options.sourceDatabase);
        const map = createMapper({ source, environmentDatabaseName: topology.environmentDatabaseName, usersDatabase: topology.DATABASES.users, managementDatabase: topology.DATABASES.management });
        const now = new Date();
        const claim = await updateOwned({ $set: { phase: 'COPYING', updatedAt: now } });
        if (claim.matchedCount !== 1) throw fail('MIGRATION_ALREADY_RUNNING');
        let copied = 0; let interrupted = false;
        try {
            for (const name of collectionOrder) {
                let position = 0; let batch = [];
                const committed = existing.checkpoints?.[name]?.rows || 0;
                const flush = async () => {
                    if (!batch.length) return;
                    lease.assertOwned();
                    const session = client.startSession();
                    try {
                        await session.withTransaction(async () => {
                            for (const entry of batch.flatMap(item => item.entries)) {
                                const collection = client.db(entry.database).collection(entry.collection);
                                const found = await collection.findOne({ _id: entry.document._id }, { session });
                                if (found) { if (digest(found) !== digest(entry.document)) throw fail('MIGRATION_TARGET_DATA_CONFLICT', entry.collection, entry.document._id); }
                                else await collection.insertOne(entry.document, { session });
                            }
                            const checkpoint = await stateCollection.updateOne({ ...owned, targetWritesAccepted: false }, { $set: { [`checkpoints.${name}`]: { rows: position, lastId: batch.at(-1).id }, leaseUntil: new Date(Date.now() + 120000), updatedAt: new Date() } }, { session });
                            if (checkpoint.matchedCount !== 1) throw fail('MIGRATION_LEASE_LOST');
                        }, { readConcern: { level: 'snapshot' }, writeConcern: { w: 'majority' }, maxCommitTimeMS: 10000 });
                    } finally { await session.endSession(); }
                    copied += batch.length; batch = [];
                    await onProgress({ event: 'migration.batch', at: new Date().toISOString(), collection: name, committedRows: position, copiedThisInvocation: copied });
                };
                for await (const row of source.collection(name).find({}).sort({ _id: 1 }).batchSize(options.batchSize)) {
                    position++;
                    if (position <= committed) continue;
                    if (stopRequested() || (options.stopAfterBatches && copied >= options.stopAfterBatches * options.batchSize)) { interrupted = true; break; }
                    batch.push({ id: row._id, entries: await map(name, row) });
                    if (batch.length >= options.batchSize) await flush();
                }
                if (!interrupted) await flush();
                if (interrupted) break;
            }
            const sourceAfter = await sourceInventory(source);
            if (sourceAfter.fingerprint !== plan.sourceFingerprint) throw fail('MIGRATION_SOURCE_CHANGED');
            lease.assertOwned();
            await updateOwned({ $set: { phase: interrupted ? 'INTERRUPTED' : 'COPIED', updatedAt: new Date() } });
            return { ...plan, phase: 'copy', status: interrupted ? 'INTERRUPTED' : 'COPIED', copiedThisInvocation: copied, sourceUnchanged: true };
        } catch (error) {
            await stateCollection.updateOne({ ...owned, targetWritesAccepted: false }, { $set: { phase: 'FAILED', lastError: safeIssue(error), updatedAt: new Date() } });
            throw error;
        }
    }
    const verification = await verifyTarget(client, topology, options, plan);
    lease.assertOwned();
    if (verification.status !== 'VERIFIED') return { ...plan, phase: options.phase, status: 'BLOCKED', verification };
    if (options.phase === 'verify') {
        if (!existing.targetWritesAccepted) await updateOwned({ $set: { phase: 'VERIFIED', verifiedAt: new Date(), updatedAt: new Date() } });
        return { ...plan, phase: 'verify', status: 'VERIFIED', verification };
    }
    if (options.phase === 'cutover') {
        if (!options.approveCutover) throw fail('MIGRATION_CUTOVER_APPROVAL_REQUIRED');
        await updateOwned({ $set: { phase: 'CUTOVER_READY', cutoverReadyAt: new Date(), updatedAt: new Date() } });
        return { ...plan, phase: 'cutover', status: 'CUTOVER_READY', verification, switchedApplication: false, instructions: 'Receipt only. Start target-configured application separately after explicit operator approval; source remains unchanged.' };
    }
    if (options.phase === 'rollback') {
        if (existing.targetWritesAccepted) throw fail('MIGRATION_LOSSLESS_ROLLBACK_UNAVAILABLE');
        await updateOwned({ $set: { phase: 'ROLLED_BACK', updatedAt: new Date() } });
        return { ...plan, phase: 'rollback', status: 'ROLLED_BACK', verification, sourceRetained: true, targetRetained: true, switchedApplication: false,
            instructions: 'No application switch or data deletion performed. Pre-write source remains usable. Target writes require a separately implemented and verified reverse reconciliation; blind switchback is forbidden.' };
    }
    throw fail('MIGRATION_PHASE_INVALID');
    } finally { await lease.release(); }
}

module.exports = { VERSION, validateOptions, sourceInventory, inspect, verifyTarget, runMigration, uniquenessKeys, acquireMigrationLease };
