const test = require('node:test');
const { before, beforeEach, after } = test;
const assert = require('node:assert/strict');
const { createHmac, randomUUID } = require('node:crypto');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const mongoose = require('mongoose');
const { readReplicaStatus } = require('../src/infrastructure/database/readReplicaStatus.js');
const User = require('../src/modules/users/models/User.js');
const UserRepository = require('../src/modules/users/repositories/UserRepository.js');
const PersonalNumberService = require('../src/shared/auth/PersonalNumberService.js');
const { runPersonalNumberMigration, LEGACY_INDEX_NAME } = require('../src/infrastructure/database/migrations/personalNumberMigration.js');
const { assertTestIsolation, connectTestDatabase, clearTestCollections,
    dropAndDisconnectTestDatabase, TEST_DATABASE_NAME } = require('./helpers/testDatabase.js');

// Current User/Repository tests use tamar_users in the approved topology. Every
// historical backfill case uses this separately owned synthetic source instead.
const DATABASE = `plaintext_migration_${process.pid}_${randomUUID().replace(/-/g, '').slice(0, 12)}`;
let ownsDatabase = false;
let legacyConnection;
let legacyMode = false;
const rawUsers = () => legacyMode ? legacyConnection.db.collection('users') : User.collection;
const createLegacyIndexes = () => legacyConnection.db.collection('users')
    .createIndexes(User.schema.indexes().map(([key, options]) => ({ key, ...options })));
const KEY = 'synthetic-migration-proof-key-not-a-deployment-secret';
const number = (suffix) => `00${String(suffix).padStart(7, '0')}`;
const hash = (value) => createHmac('sha256', KEY).update(value).digest('hex');
const personalNumbers = new PersonalNumberService({ pattern: /^(?:[0-9]{7}|[0-9]{9})$/u });
const repository = new UserRepository();
const migration = (options = {}) => runPersonalNumberMigration({
    connection: legacyConnection,
    normalizePersonalNumber: (value) => personalNumbers.normalize(value),
    legacyHmacKey: KEY,
    ...options
});
const legacy = (suffix, { bound = true } = {}) => ({
    _id: new mongoose.Types.ObjectId(), displayName: `Synthetic legacy ${suffix}`,
    ...(bound ? { externalIdentity: { provider: 'synthetic', subject: `subject-${suffix}` } } : {}),
    personalNumberLookupHash: hash(number(suffix)), personalNumberLast4: number(suffix).slice(-4), isActive: true
});
const sourceFor = (user, suffix) => ({ userId: String(user._id), personalNumber: number(suffix), externalIdentity: user.externalIdentity });
const assertSanitized = (summary, values) => {
    const serialized = JSON.stringify(summary);
    for (const value of values) assert.equal(serialized.includes(value), false, 'Migration summary excludes identifiers and secrets');
};

before(async () => {
    const owner = assertTestIsolation();
    assert.equal(process.env.NODE_ENV, 'test');
    const uri = process.env.TEST_MONGODB_URI;
    assert.ok(uri, 'An explicit owned disposable MongoDB URI is required');
    const parsed = new URL(uri);
    assert.ok(['127.0.0.1', 'localhost'].includes(parsed.hostname));
    assert.ok(parsed.port && parsed.port !== '27017', 'Refusing the normal MongoDB instance');
    await connectTestDatabase();
    assert.equal((await readReplicaStatus(mongoose.connection.db.admin())).setName, owner.replicaSet);
    assert.equal(mongoose.connection.db.databaseName, TEST_DATABASE_NAME);
    const existing = await mongoose.connection.db.admin().listDatabases({ nameOnly: true, filter: { name: DATABASE } });
    assert.equal(existing.databases.length, 0, 'Test database must not already exist');
    ownsDatabase = true;
    legacyConnection = mongoose.connection.useDb(DATABASE, { useCache: true });
});
beforeEach(async (context) => {
    assert.equal(ownsDatabase, true);
    await clearTestCollections();
    assert.equal(legacyConnection.name, DATABASE);
    await legacyConnection.dropDatabase();
    for (const name of ['users', 'accessRequests', 'deletedUserIdentities']) await legacyConnection.db.createCollection(name);
    await createLegacyIndexes();
    legacyMode = !/^(?:canonical String|canonical and provider|binding races)/.test(context.name);
});
after(async () => {
    if (mongoose.connection.readyState) {
        assertTestIsolation();
        assert.equal(legacyConnection.name, DATABASE);
        if (ownsDatabase) await legacyConnection.dropDatabase();
        await dropAndDisconnectTestDatabase();
    }
});

test('canonical String survives a round trip and generic projections and JSON omit it', async () => {
    const user = await repository.create({ personalNumber: number(1), displayName: 'Synthetic canonical' });
    const raw = await rawUsers().findOne({ _id: user._id });
    assert.equal(typeof raw.personalNumber, 'string');
    assert.ok(raw.personalNumber === number(1), 'Leading zeros survive');
    assert.equal(raw.personalNumberLookupHash, undefined);
    assert.equal(raw.personalNumberLast4, undefined);
    assert.equal((await User.findById(user._id).lean()).personalNumber, undefined);
    assert.equal(user.toJSON().personalNumber, undefined);
    assert.ok(String((await repository.findByPersonalNumber(number(1)))._id) === String(user._id));
    await assert.rejects(() => User.create({ personalNumber: 1, displayName: 'Numeric rejection' }), (error) => error.name === 'ValidationError');
    await assert.rejects(() => repository.findByPersonalNumber(1), (error) => error.code === 'VALIDATION_ERROR');
    await assert.rejects(() => User.create({ displayName: 'Missing rejection' }), (error) => error.name === 'ValidationError');
    await assert.rejects(() => User.create({ displayName: 'False legacy marker', personalNumberMigrationState: 'legacy_missing' }), (error) => error.name === 'ValidationError');
});

test('canonical and provider/subject indexes reject duplicates without case normalization', async () => {
    const first = await repository.create({ personalNumber: number(2), displayName: 'First', externalIdentity: { provider: 'synthetic', subject: 'unique' } });
    await assert.rejects(() => repository.create({ personalNumber: number(2), displayName: 'Duplicate' }), (error) => error.code === 11000);
    await assert.rejects(() => repository.create({ personalNumber: number(3), displayName: 'External duplicate', externalIdentity: { provider: 'synthetic', subject: 'unique' } }), (error) => error.code === 11000);
    await repository.create({ personalNumber: 'Synthetic-A', displayName: 'Case preserved' });
    assert.equal(await repository.findByPersonalNumber('synthetic-a'), null);
    assert.ok(await repository.findByPersonalNumber('Synthetic-A'));
    await assert.rejects(() => repository.findOrCreateFromIdentitySnapshot({ personalNumber: number(2), provider: 'other', subject: 'unique' }), (error) => error.code === 'IDENTITY_BINDING_CONFLICT');
    assert.ok(String((await repository.findById(first._id))._id) === String(first._id));
});

test('binding races return the same canonical User and cannot change its identity', async () => {
    const user = await repository.create({ personalNumber: number(6), displayName: 'Unbound' });
    const auth = { personalNumber: number(6), provider: 'synthetic', subject: 'same-binding' };
    const bindings = await Promise.all([repository.bindExternalIdentity(user._id, auth), repository.bindExternalIdentity(user._id, auth)]);
    assert.ok(bindings.every((bound) => String(bound._id) === String(user._id)));
    await assert.rejects(() => repository.bindExternalIdentity(user._id, { ...auth, personalNumber: number(7) }), (error) => error.code === 'IDENTITY_BINDING_CONFLICT');
    await assert.rejects(() => repository.bindExternalIdentity(user._id, { ...auth, provider: 'other' }), (error) => error.code === 'IDENTITY_BINDING_CONFLICT');
});

test('migration dry-run, missing-source rejection, trusted import, deterministic rerun and final index removal', async () => {
    const first = legacy(10);
    const second = legacy(11, { bound: false });
    await rawUsers().insertMany([first, second]);
    await rawUsers().createIndex({ personalNumberLookupHash: 1 }, { name: LEGACY_INDEX_NAME, unique: true, partialFilterExpression: { personalNumberLookupHash: { $type: 'string' } } });
    const partialSource = [sourceFor(first, 10)];
    const dry = await migration({ source: partialSource });
    assert.equal(dry.status, 'blocked');
    assert.equal(dry.counts.sourceRows, 1);
    assert.equal(dry.counts.destinationUsers, 2);
    assert.equal(dry.counts.backfillPlanned, 1);
    assert.equal(dry.counts.missingAfter, 1);
    assert.equal(await rawUsers().countDocuments({ personalNumber: { $exists: true } }), 0);
    assertSanitized(dry, [number(10), number(11), KEY, first.personalNumberLookupHash]);
    const partial = await migration({ source: partialSource, dryRun: false });
    assert.equal(partial.status, 'blocked');
    assert.equal(await rawUsers().countDocuments({ personalNumber: { $exists: true } }), 0);
    assert.equal(partial.complete, false);
    assert.equal((await rawUsers().findOne({ _id: second._id })).personalNumberMigrationState, undefined);
    assert.equal((await migration({ finalize: true, dryRun: false })).status, 'blocked');
    const source = [sourceFor(first, 10), sourceFor(second, 11)];
    const completed = await migration({ source, dryRun: false, finalize: true });
    assert.equal(completed.complete, true);
    assert.equal(completed.finalized, true);
    assert.ok(completed.indexesAfter.includes('uniq_user_personal_number'));
    assert.equal(completed.indexesAfter.includes(LEGACY_INDEX_NAME), false);
    const rerun = await migration({ source, dryRun: false, finalize: true });
    assert.equal(rerun.counts.writesApplied, 0);
    assert.equal(rerun.counts.sourceAlreadyCanonical, 2);
    assert.equal(await rawUsers().countDocuments({ personalNumberLookupHash: { $exists: true } }), 0);
    await createLegacyIndexes();
    assert.equal((await rawUsers().listIndexes().toArray()).some((index) => index.name === LEGACY_INDEX_NAME), false);
});

test('migration detects raw numeric records before Mongoose can cast them', async () => {
    await rawUsers().insertOne({ _id: new mongoose.Types.ObjectId(), displayName: 'Raw invalid', personalNumber: 42 });
    const summary = await migration({ dryRun: false });
    assert.equal(summary.status, 'blocked');
    assert.equal(summary.counts.invalidDestinationRecords, 1);
    assert.equal(summary.counts.writesPlanned, 0);
});

test('migration reports duplicate destination and source collisions without values and never overwrites canonical', async () => {
    const canonical = { _id: new mongoose.Types.ObjectId(), personalNumber: number(20), displayName: 'Canonical' };
    await rawUsers().insertOne(canonical);
    const old = legacy(21);
    await rawUsers().insertOne(old);
    const collision = await migration({ source: [{ ...sourceFor(old, 20) }], dryRun: false });
    assert.equal(collision.status, 'blocked');
    assert.equal(collision.counts.collisionGroups, 1);
    assertSanitized(collision, [number(20), number(21)]);
    const mismatch = await migration({ source: [{ userId: String(canonical._id), personalNumber: number(22) }] });
    assert.ok(mismatch.diagnostics.some((item) => item.code === 'CANONICAL_NUMBER_MISMATCH'));
    await rawUsers().dropIndex('uniq_user_personal_number');
    await rawUsers().insertOne({ displayName: 'Raw duplicate', personalNumber: number(20) });
    const duplicate = await migration();
    assert.equal(duplicate.counts.duplicateNumberGroups, 1);
    assert.equal(duplicate.status, 'blocked');
});

test('migration requires identity proof and refuses source type coercion and unidentified missing records', async () => {
    const old = legacy(30);
    await rawUsers().insertOne(old);
    const wrongBinding = await migration({ source: [{ ...sourceFor(old, 30), externalIdentity: { provider: 'other', subject: 'wrong' } }] });
    assert.ok(wrongBinding.diagnostics.some((item) => item.code === 'SOURCE_IDENTITY_PROOF_FAILED'));
    const wrongValue = await migration({ source: [sourceFor(old, 31)] });
    assert.equal(wrongValue.status, 'blocked');
    const noProof = await migration({ source: [{ userId: String(old._id), personalNumber: number(30) }], legacyHmacKey: undefined });
    assert.equal(noProof.status, 'blocked');
    const numericInput = await migration({ source: [{ userId: String(old._id), personalNumber: 30 }] });
    assert.equal(numericInput.counts.invalidSourceRows, 1);
    await rawUsers().insertOne({ displayName: 'No legacy proof' });
    assert.ok((await migration()).diagnostics.some((item) => item.code === 'UNIDENTIFIED_LEGACY_RECORD'));
});

test('migration protects another unresolved legacy reservation and requires its verification key for backfills', async () => {
    const reserved = legacy(35, { bound: false });
    const externalOnly = {
        _id: new mongoose.Types.ObjectId(), displayName: 'Trusted external legacy',
        externalIdentity: { provider: 'synthetic', subject: 'external-only' }
    };
    await rawUsers().insertMany([reserved, externalOnly]);
    const source = [sourceFor(externalOnly, 35)];
    const withoutKey = await migration({ source, legacyHmacKey: undefined, dryRun: false });
    assert.equal(withoutKey.status, 'blocked');
    assert.ok(withoutKey.diagnostics.some((item) => item.code === 'MIGRATION_LEGACY_KEY_REQUIRED'));
    const collision = await migration({ source, dryRun: false });
    assert.equal(collision.status, 'blocked');
    assert.equal(collision.counts.collisionGroups, 1);
    const issue = collision.diagnostics.find((item) => item.code === 'SOURCE_LEGACY_NUMBER_COLLISION');
    assert.ok(issue);
    assert.deepEqual(new Set(issue.userIds), new Set([String(externalOnly._id), String(reserved._id)]));
    assert.equal(await rawUsers().countDocuments({ personalNumber: { $exists: true } }), 0);
    assertSanitized(collision, [number(35), KEY, reserved.personalNumberLookupHash]);
    assert.equal((await migration({ source: [sourceFor(externalOnly, 36)] })).status, 'blocked');

    await rawUsers().deleteMany({ _id: { $in: [reserved._id, externalOnly._id] } });
    // Canonical metadata cleanup requires no old secret.
    const canonical = { _id: new mongoose.Types.ObjectId(), displayName: 'Canonical cleanup', personalNumber: number(37), personalNumberLast4: number(37).slice(-4) };
    await rawUsers().insertOne(canonical);
    const cleanup = await migration({ source: [{ userId: String(canonical._id), personalNumber: number(37) }], legacyHmacKey: undefined, dryRun: false });
    assert.equal(cleanup.status, 'applied');
    assert.equal((await rawUsers().findOne({ _id: canonical._id })).personalNumberLast4, undefined);
});

test('provided transaction can be rolled back and finalization refuses an uncommitted transaction', async () => {
    const old = legacy(40);
    await rawUsers().insertOne(old);
    const session = await mongoose.startSession();
    session.startTransaction();
    try {
        const summary = await migration({ source: [sourceFor(old, 40)], dryRun: false, session });
        assert.equal(summary.complete, true);
        await assert.rejects(() => migration({ source: [sourceFor(old, 40)], dryRun: false, session, finalize: true }), (error) => error.code === 'MIGRATION_FINALIZE_REQUIRES_COMMITTED_SESSION');
        await session.abortTransaction();
    } finally { await session.endSession(); }
    assert.equal((await rawUsers().findOne({ _id: old._id })).personalNumber, undefined);
});

test('CLI defaults to dry run, requires explicit apply database and emits only sanitized summaries', async () => {
    const old = legacy(50);
    await rawUsers().insertOne(old);
    const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'tamar-synthetic-migration-source-'));
    const filename = path.join(directory, 'source.json');
    await fs.writeFile(filename, JSON.stringify({ version: 1, source: 'synthetic integration test', users: [sourceFor(old, 50)] }));
    const args = [path.resolve(__dirname, '../scripts/migrate-personal-numbers.js'), `--database=${DATABASE}`, `--source=${filename}`, '--local-format', '--hmac-key-env=SYNTHETIC_MIGRATION_KEY'];
    const env = { ...process.env, PERSONAL_NUMBER_MIGRATION_URI: process.env.TEST_MONGODB_URI, SYNTHETIC_MIGRATION_KEY: KEY };
    try {
        const dry = spawnSync(process.execPath, args, { encoding: 'utf8', env });
        assert.equal(dry.status, 0);
        const drySummary = JSON.parse(dry.stdout.trim());
        assert.equal(drySummary.status, 'dry-run');
        assert.equal(drySummary.counts.backfillPlanned, 1);
        assertSanitized(drySummary, [number(50), KEY, process.env.TEST_MONGODB_URI]);
        const denied = spawnSync(process.execPath, [...args, '--apply'], { encoding: 'utf8', env });
        assert.equal(denied.status, 1);
        assert.equal(JSON.parse(denied.stderr.trim()).code, 'MIGRATION_DATABASE_CONFIRMATION_REQUIRED');
        assert.equal((await rawUsers().findOne({ _id: old._id })).personalNumber, undefined);
        const applied = spawnSync(process.execPath, [...args, '--apply', `--confirm-database=${DATABASE}`], { encoding: 'utf8', env });
        assert.equal(applied.status, 0);
        const appliedSummary = JSON.parse(applied.stdout.trim());
        assert.equal(appliedSummary.complete, true);
        assert.equal(appliedSummary.counts.writesApplied, 1);
        assertSanitized(appliedSummary, [number(50), KEY, process.env.TEST_MONGODB_URI]);
    } finally {
        await fs.unlink(filename);
        await fs.rmdir(directory);
    }
});

test('finalization cleans old request copies and cutoffs, preserves external revocations and unrelated indexes', async () => {
    const user = legacy(60);
    await rawUsers().insertOne(user);
    const requests = legacyConnection.db.collection('accessRequests');
    const revocations = legacyConnection.db.collection('deletedUserIdentities');
    const request = { _id: new mongoose.Types.ObjectId(), status: 'PENDING', requesterUserId: null,
        requesterKey: 'old-request-key', requestedRole: 'ROOM_USER', requestedScopeType: 'ROOM', requestedScopeId: new mongoose.Types.ObjectId(),
        requesterIdentitySnapshot: { provider: 'synthetic', subject: 'new-requester', personalNumberLookupHash: hash(number(61)), personalNumberLast4: '0061' } };
    await requests.insertMany([request, { _id: new mongoose.Types.ObjectId(), status: 'REJECTED', requesterKey: 'old-history',
        requesterIdentitySnapshot: { provider: 'synthetic', subject: 'history', personalNumber: number(62), personalNumberLookupHash: hash(number(62)) } }]);
    await revocations.insertMany([{ _id: hash(number(60)), revokedBefore: new Date() }, { _id: `external:${'a'.repeat(64)}`, revokedBefore: new Date() }]);
    await rawUsers().createIndex({ displayName: 1 }, { name: 'unrelated_name_index' });
    await rawUsers().createIndex({ personalNumberLookupHash: 1 }, { name: LEGACY_INDEX_NAME });
    const source = [sourceFor(user, 60)];
    assert.equal((await migration({ source, dryRun: false, finalize: true })).status, 'blocked');
    assert.equal((await rawUsers().findOne({ _id: user._id })).personalNumber, undefined);
    const requestSource = [{ requestId: String(request._id), personalNumber: number(61), externalIdentity: { provider: 'synthetic', subject: 'new-requester' } }];
    const applied = await migration({ source, requestSource, dryRun: false, finalize: true });
    assert.equal(applied.finalized, true);
    assert.equal(applied.counts.requestCleanupPlanned, 2);
    assert.equal(applied.counts.obsoleteRevocationsPlanned, 1);
    const pending = await requests.findOne({ _id: request._id });
    assert.equal(pending.requesterIdentitySnapshot.personalNumber, number(61));
    assert.equal(pending.requesterIdentitySnapshot.personalNumberLookupHash, undefined);
    assert.equal((await requests.findOne({ status: 'REJECTED' })).requesterIdentitySnapshot.personalNumber, undefined);
    assert.equal(await revocations.countDocuments({}), 1);
    assert.ok(applied.indexesAfter.includes('unrelated_name_index'));
    assert.equal(applied.indexesAfter.includes(LEGACY_INDEX_NAME), false);
    assert.equal((await migration({ source, requestSource, dryRun: false, finalize: true })).counts.writesApplied, 0);
});
