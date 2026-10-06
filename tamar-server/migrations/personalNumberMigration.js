const { createHmac, timingSafeEqual } = require('node:crypto');
const { ObjectId } = require('mongoose').Types;
const { buildRelatedCleanup } = require('./relatedIdentityCleanup.js');
const EXTERNAL_INDEX = { key: { 'externalIdentity.provider': 1, 'externalIdentity.subject': 1 }, options: { name: 'uniq_user_external_identity', unique: true, partialFilterExpression: { 'externalIdentity.provider': { $type: 'string' }, 'externalIdentity.subject': { $type: 'string' } } } };

const CANONICAL_INDEX = Object.freeze({
    key: { personalNumber: 1 },
    options: { name: 'uniq_user_personal_number', unique: true, partialFilterExpression: { personalNumber: { $type: 'string' } } }
});
const LEGACY_INDEX_NAME = 'uniq_user_personal_number_lookup';
const has = (object, key) => Object.prototype.hasOwnProperty.call(object, key);
const identifier = (value) => String(value);
const isCanonicalString = (value) => typeof value === 'string' && value.length > 0 && value.length <= 128 && !/[\u0000-\u001F\u007F]/u.test(value);
const hasBinding = (user) => typeof user.externalIdentity?.provider === 'string' && Boolean(user.externalIdentity.provider)
    && typeof user.externalIdentity?.subject === 'string' && Boolean(user.externalIdentity.subject);
const hasLegacyProof = (user) => typeof user.personalNumberLookupHash === 'string' && /^[a-f0-9]{64}$/.test(user.personalNumberLookupHash);
const failure = (code) => Object.assign(new Error('Personal-number migration could not complete; inspect sanitized diagnostics'), { code });
const verifyLegacy = (user, value, key) => {
    if (!key || !hasLegacyProof(user)) return false;
    const expected = Buffer.from(user.personalNumberLookupHash, 'hex');
    const actual = createHmac('sha256', key).update(value, 'utf8').digest();
    return expected.length === actual.length && timingSafeEqual(expected, actual);
};
const diagnostic = (code, userIds = [], sourceRows = []) => ({ code, userIds, sourceRows });

// The plan contains private update values. Only its summary may be logged or
// exported as evidence; runPersonalNumberMigration returns the summary alone.
const buildMigrationPlan = (users, source, { normalizePersonalNumber, legacyHmacKey } = {}) => {
    if (!Array.isArray(source) || typeof normalizePersonalNumber !== 'function') throw failure('MIGRATION_INPUT_INVALID');
    const diagnostics = [];
    const usersById = new Map(users.map((user) => [identifier(user._id), user]));
    const canonicalOwners = new Map();
    const externalOwners = new Map();
    const legacyOwners = new Map();
    const invalidUsers = [];
    for (const user of users) {
        if (hasBinding(user)) {
            const key = JSON.stringify([user.externalIdentity.provider, user.externalIdentity.subject]);
            if (externalOwners.has(key)) diagnostics.push(diagnostic('DUPLICATE_EXTERNAL_IDENTITY', [externalOwners.get(key), identifier(user._id)]));
            externalOwners.set(key, identifier(user._id));
        }
        if (!has(user, 'personalNumber')) {
            if (hasLegacyProof(user)) {
                const owners = legacyOwners.get(user.personalNumberLookupHash) || [];
                owners.push(identifier(user._id));
                legacyOwners.set(user.personalNumberLookupHash, owners);
            }
            continue;
        }
        if (!isCanonicalString(user.personalNumber)) {
            invalidUsers.push(identifier(user._id));
            continue;
        }
        const owners = canonicalOwners.get(user.personalNumber) || [];
        owners.push(identifier(user._id));
        canonicalOwners.set(user.personalNumber, owners);
    }
    if (invalidUsers.length) diagnostics.push(diagnostic('INVALID_DESTINATION_STRING', invalidUsers));
    let duplicateNumberGroups = 0;
    for (const owners of canonicalOwners.values()) {
        if (owners.length > 1) {
            duplicateNumberGroups += 1;
            diagnostics.push(diagnostic('DUPLICATE_DESTINATION_NUMBER', owners));
        }
    }
    const inputByUser = new Map();
    const sourceOwners = new Map();
    let invalidSourceRows = 0;
    source.forEach((entry, index) => {
        const row = index + 1;
        if (!entry || typeof entry !== 'object' || typeof entry.userId !== 'string' || !/^[a-fA-F0-9]{24}$/.test(entry.userId)
            || typeof entry.personalNumber !== 'string') {
            invalidSourceRows += 1;
            diagnostics.push(diagnostic('INVALID_SOURCE_ROW', [], [row]));
            return;
        }
        const userId = new ObjectId(entry.userId).toHexString();
        if (!usersById.has(userId)) {
            invalidSourceRows += 1;
            diagnostics.push(diagnostic('SOURCE_USER_NOT_FOUND', [userId], [row]));
            return;
        }
        let personalNumber;
        try { personalNumber = normalizePersonalNumber(entry.personalNumber); } catch {
            invalidSourceRows += 1;
            diagnostics.push(diagnostic('INVALID_SOURCE_FORMAT', [userId], [row]));
            return;
        }
        if (!isCanonicalString(personalNumber) || personalNumber !== entry.personalNumber) {
            invalidSourceRows += 1;
            diagnostics.push(diagnostic('INVALID_SOURCE_FORMAT', [userId], [row]));
            return;
        }
        if (inputByUser.has(userId)) {
            invalidSourceRows += 1;
            diagnostics.push(diagnostic('DUPLICATE_SOURCE_USER', [userId], [inputByUser.get(userId).row, row]));
            return;
        }
        inputByUser.set(userId, { ...entry, personalNumber, row });
        const owners = sourceOwners.get(personalNumber) || [];
        owners.push(userId);
        sourceOwners.set(personalNumber, owners);
    });
    let collisionGroups = 0;
    for (const [number, owners] of sourceOwners) {
        const combined = [...new Set([...owners, ...(canonicalOwners.get(number) || [])])];
        if (combined.length > 1) {
            collisionGroups += 1;
            diagnostics.push(diagnostic('SOURCE_NUMBER_COLLISION', combined));
        }
        if (legacyHmacKey && legacyOwners.size) {
            const incomingHash = createHmac('sha256', legacyHmacKey).update(number, 'utf8').digest('hex');
            const reservedOwners = legacyOwners.get(incomingHash) || [];
            const allOwners = [...new Set([...owners, ...reservedOwners])];
            if (reservedOwners.length && allOwners.length > 1) {
                collisionGroups += 1;
                diagnostics.push(diagnostic('SOURCE_LEGACY_NUMBER_COLLISION', allOwners));
            }
        }
    }
    // A trusted external binding proves which record an import targets, but
    // cannot prove that its number is free among another unresolved hash-only
    // record. The legacy key is therefore required for any new backfill while
    // such reservations remain. Canonical-only cleanup never needs this key.
    if (!legacyHmacKey && legacyOwners.size) {
        const pendingBackfills = [...inputByUser].filter(([userId]) => !has(usersById.get(userId), 'personalNumber'));
        if (pendingBackfills.length) diagnostics.push(diagnostic('MIGRATION_LEGACY_KEY_REQUIRED',
            pendingBackfills.map(([userId]) => userId), pendingBackfills.map(([, entry]) => entry.row)));
    }
    const operations = [];
    const missingUserIds = [];
    let backfillPlanned = 0;
    let cleanupPlanned = 0;
    let sourceAlreadyCanonical = 0;
    for (const user of users) {
        const userId = identifier(user._id);
        const entry = inputByUser.get(userId);
        const update = {};
        const canonical = isCanonicalString(user.personalNumber);
        if (canonical) {
            if (entry && entry.personalNumber !== user.personalNumber) diagnostics.push(diagnostic('CANONICAL_NUMBER_MISMATCH', [userId], [entry.row]));
            else if (entry) sourceAlreadyCanonical += 1;
        } else if (!has(user, 'personalNumber') && entry) {
            const externalProof = hasBinding(user) && entry.externalIdentity?.provider === user.externalIdentity.provider
                && entry.externalIdentity?.subject === user.externalIdentity.subject;
            const hashProof = verifyLegacy(user, entry.personalNumber, legacyHmacKey);
            const suppliedBindingConflicts = hasBinding(user) && entry.externalIdentity && !externalProof;
            const suppliedHashConflicts = Boolean(legacyHmacKey) && hasLegacyProof(user) && !hashProof;
            if ((!externalProof && !hashProof) || suppliedBindingConflicts || suppliedHashConflicts) {
                diagnostics.push(diagnostic('SOURCE_IDENTITY_PROOF_FAILED', [userId], [entry.row]));
                missingUserIds.push(userId);
                continue;
            }
            update.$set = { personalNumber: entry.personalNumber };
            backfillPlanned += 1;
        }
        if (canonical || update.$set?.personalNumber) {
            const obsolete = ['personalNumberLookupHash', 'personalNumberLast4', 'personalNumberMigrationState'].filter((key) => has(user, key));
            if (obsolete.length) {
                update.$unset = Object.fromEntries(obsolete.map((key) => [key, '']));
                cleanupPlanned += 1;
            }
        } else if (!has(user, 'personalNumber')) {
            missingUserIds.push(userId);
            if (!hasBinding(user) && !hasLegacyProof(user)) diagnostics.push(diagnostic('UNIDENTIFIED_LEGACY_RECORD', [userId]));
        }
        if (Object.keys(update).length) {
            const filter = { _id: user._id };
            for (const key of ['personalNumber', 'personalNumberLookupHash', 'personalNumberLast4', 'personalNumberMigrationState', 'externalIdentity', 'updatedAt']) {
                filter[key] = has(user, key) ? user[key] : { $exists: false };
            }
            operations.push({ filter, update });
        }
    }
    if (missingUserIds.length) diagnostics.push(diagnostic('MISSING_PERSONAL_NUMBERS', missingUserIds));
    const missingBefore = users.filter((user) => !has(user, 'personalNumber')).length;
    return {
        operations,
        summary: {
            version: 1,
            status: diagnostics.length ? 'blocked' : 'ready',
            counts: {
                sourceRows: source.length, sourceMatchedUsers: inputByUser.size, sourceAlreadyCanonical,
                destinationUsers: users.length, canonicalBefore: [...canonicalOwners.values()].reduce((sum, owners) => sum + owners.length, 0),
                missingBefore, backfillPlanned, cleanupPlanned,
                missingAfter: missingUserIds.length, invalidSourceRows, invalidDestinationRecords: invalidUsers.length,
                duplicateNumberGroups, collisionGroups, writesPlanned: operations.length
            },
            missingUserIds, diagnostics,
            complete: !diagnostics.length && !missingUserIds.length
        }
    };
};

const readIndexes = async (collection) => {
    try { return await collection.listIndexes().toArray(); } catch (error) {
        if (error?.code === 26) return [];
        throw failure('MIGRATION_INDEX_READ_FAILED');
    }
};
const runPersonalNumberMigration = async ({ connection, source = [], requestSource = [], normalizePersonalNumber, legacyHmacKey, dryRun = true, session, useTransaction = true, finalize = false }) => {
    if (!connection?.db) throw failure('MIGRATION_CONNECTION_REQUIRED');
    if (finalize && session?.inTransaction()) throw failure('MIGRATION_FINALIZE_REQUIRES_COMMITTED_SESSION');
    const collection = connection.db.collection('users');
    const readPlan = async (activeSession) => {
        const users = await collection.find({}, { session: activeSession }).toArray();
        const plan = buildMigrationPlan(users, source, { normalizePersonalNumber, legacyHmacKey });
        const requests = await connection.db.collection('accessRequests').find({}, { session: activeSession }).toArray();
        const revocations = await connection.db.collection('deletedUserIdentities').find({}, { session: activeSession }).toArray();
        const related = buildRelatedCleanup({ users, requests, revocations, userPlan: plan, requestSource, normalizePersonalNumber, legacyHmacKey });
        plan.operations.push(...related.operations);
        plan.summary.diagnostics.push(...related.diagnostics);
        plan.summary.counts = { ...plan.summary.counts, ...related.counts, writesPlanned: plan.operations.length };
        if (plan.summary.diagnostics.length) { plan.summary.status = 'blocked'; plan.summary.complete = false; }
        return plan;
    };
    const initial = await readPlan(session);
    const indexesBefore = await readIndexes(collection);
    const base = { ...initial.summary, dryRun, transactionRequested: useTransaction, finalized: false, indexesBefore: indexesBefore.map((index) => index.name) };
    if (initial.summary.status === 'blocked') return base;
    if (finalize && !initial.summary.complete) {
        return { ...base, status: 'blocked', diagnostics: [...base.diagnostics, diagnostic('FINALIZATION_REQUIRES_ALL_USERS_CANONICAL')] };
    }
    if (dryRun) return { ...base, status: 'dry-run', finalizePlanned: finalize };
    try {
        // Index creation is deliberately outside transactions and never drops
        // an existing index. MongoDB itself enforces concurrent uniqueness.
        await collection.createIndex(CANONICAL_INDEX.key, CANONICAL_INDEX.options);
        await collection.createIndex(EXTERNAL_INDEX.key, EXTERNAL_INDEX.options);
    } catch { throw failure('MIGRATION_CANONICAL_INDEX_FAILED'); }
    let result;
    const execute = async (activeSession) => {
        const plan = await readPlan(activeSession);
        if (plan.summary.status === 'blocked' || (finalize && !plan.summary.complete)) throw failure('MIGRATION_PREFLIGHT_CHANGED');
        let writesApplied = 0;
        for (const operation of plan.operations) {
            const target = operation.collection ? connection.db.collection(operation.collection) : collection;
            const write = operation.remove
                ? await target.deleteOne(operation.filter, { session: activeSession })
                : await target.updateOne(operation.filter, operation.update, { session: activeSession });
            if ((operation.remove ? write.deletedCount : write.matchedCount) !== 1) throw failure('MIGRATION_CONCURRENT_CHANGE');
            writesApplied += operation.remove ? write.deletedCount : write.modifiedCount;
        }
        const after = await readPlan(activeSession);
        if (after.summary.status === 'blocked') throw failure('MIGRATION_POSTCHECK_FAILED');
        result = { ...base, ...plan.summary, status: 'applied', counts: { ...plan.summary.counts, writesApplied, canonicalAfter: after.summary.counts.canonicalBefore, missingAfter: after.summary.counts.missingBefore }, missingUserIds: after.summary.missingUserIds, complete: after.summary.complete };
    };
    const ownSession = !session && useTransaction ? await connection.startSession() : null;
    const activeSession = session || ownSession;
    try {
        if (useTransaction && !activeSession.inTransaction()) await activeSession.withTransaction(() => execute(activeSession));
        else await execute(activeSession);
        if (finalize) {
            if (activeSession?.inTransaction()) throw failure('MIGRATION_FINALIZE_REQUIRES_COMMITTED_SESSION');
            // A second fresh check protects finalization against newly imported
            // legacy records. Run this phase under the deployment write freeze.
            const verified = await readPlan();
            if (!verified.summary.complete || verified.summary.counts.writesPlanned) throw failure('MIGRATION_FINALIZATION_INCOMPLETE');
            if ((await readIndexes(collection)).some((index) => index.name === LEGACY_INDEX_NAME)) await collection.dropIndex(LEGACY_INDEX_NAME);
            result.finalized = true;
        }
        const indexes = await readIndexes(collection);
        for (const expected of [CANONICAL_INDEX, EXTERNAL_INDEX]) {
            const actual = indexes.find(index => index.name === expected.options.name);
            if (!actual?.unique || JSON.stringify(actual.key) !== JSON.stringify(expected.key)
                || JSON.stringify(actual.partialFilterExpression) !== JSON.stringify(expected.options.partialFilterExpression)) throw failure('MIGRATION_INDEX_VERIFICATION_FAILED');
        }
        if (finalize && indexes.some(index => index.name === LEGACY_INDEX_NAME)) throw failure('MIGRATION_INDEX_VERIFICATION_FAILED');
        result.indexesAfter = indexes.map(index => index.name);
        return result;
    } catch (error) {
        if (typeof error?.code === 'string' && error.code.startsWith('MIGRATION_')) throw error;
        throw failure('MIGRATION_WRITE_FAILED');
    } finally {
        if (ownSession) await ownSession.endSession();
    }
};

module.exports = { CANONICAL_INDEX, LEGACY_INDEX_NAME, buildMigrationPlan, runPersonalNumberMigration };
