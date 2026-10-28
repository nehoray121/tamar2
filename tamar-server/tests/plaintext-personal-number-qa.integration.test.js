const assert = require('node:assert/strict');
const { after, before, beforeEach, test } = require('node:test');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { randomUUID, createHmac } = require('node:crypto');
const MIGRATION_KEY = 'synthetic-administrative-import-proof-key';
const legacyPersonalNumberHash = (value) => createHmac('sha256', MIGRATION_KEY).update(value).digest('hex');
const mongoose = require('mongoose');
mongoose.set('autoCreate', false);
mongoose.set('autoIndex', false);
const createApp = require('../src/app.js');
const createServiceContainer = require('../src/infrastructure/bootstrap/createServiceContainer.js');
const User = require('../src/modules/users/models/User.js');
const AccessRequest = require('../src/modules/accessRequests/models/AccessRequest.js');
const OrganizationMembership = require('../src/modules/memberships/models/OrganizationMembership.js');
const { initializeSocket, closeSocket } = require('../src/infrastructure/socket/initializeSocket.js');
const { io: connectSocket } = require('socket.io-client');
const { ROLES, SCOPE_TYPES, ACCESS_REQUEST_TYPES } = require('../src/shared/auth/policy/constants.js');
const { runPersonalNumberMigration } = require('../src/infrastructure/database/migrations/personalNumberMigration.js');
const { createDevelopmentSubject } = require('../scripts/local-auth/identity.js');
const { PersistentLocalSessions } = require('../scripts/local-auth/persistentSessions.js');
const { createSessionRevocationReader } = require('../scripts/local-auth/sessionRevocation.js');
const { createAuthConfig, createTestConfig, createVerifier, initializeAuthKeys, signToken } = require('./helpers/authFixture.js');
const { connectTestDatabase, clearTestCollections, dropAndDisconnectTestDatabase, assertTestIsolation,
    TEST_DATABASE_NAME } = require('./helpers/testDatabase.js');
const { connectionFor } = require('../src/infrastructure/database/modelFactory.js');
const { environmentDatabaseName } = require('../src/infrastructure/database/topology.js');

// Only the legacy migration cases use this separately owned synthetic source.
// Runtime/API cases exercise the exact approved topology on the owned replica.
const DATABASE = `plaintext_qa_${process.pid}_${randomUUID().replace(/-/g, '').slice(0, 12)}`;
const OWNED_URI = process.env.TEST_MONGODB_URI;
const synthetic = (suffix) => `00${String(suffix).padStart(7, '0')}`;
const truth = (value, message) => assert.equal(Boolean(value), true, message);
const has = (value, key) => Object.prototype.hasOwnProperty.call(value, key);
const events = [];
const logs = [];
const logger = Object.fromEntries(['info', 'warn', 'error', 'debug'].map((level) => [level, (...args) => logs.push({ level, args })]));
let config;
let services;
let server;
let socketServer;
let baseUrl;
let localSessionDirectory;
let ownsDatabase = false;
let legacyConnection;
let legacyMode = false;
const previousLocalAppData = process.env.LOCALAPPDATA;

const request = async (path, { token, method = 'GET', body, headers = {} } = {}) => {
    const response = await fetch(`${baseUrl}${path}`, {
        method,
        headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(body === undefined ? {} : { 'Content-Type': 'application/json' }), ...headers },
        ...(body === undefined ? {} : { body: JSON.stringify(body) })
    });
    return { status: response.status, headers: response.headers, body: await response.json() };
};
const identity = (subject, number) => ({ provider: config.auth.providerKey, subject, personalNumber: number, displayName: 'Synthetic QA user', email: 'qa@example.invalid' });
const seedUser = async (subject, number, extra = {}) => {
    const auth = identity(subject, number);
    const value = { externalIdentity: { provider: auth.provider, subject }, personalNumber: number, displayName: auth.displayName, ...extra };
    let user;
    if (legacyMode) {
        user = { _id: new mongoose.Types.ObjectId(), ...value };
        await legacyConnection.db.collection('users').insertOne(user);
    } else user = await services.userRepository.create(value);
    return { user, auth, token: await signToken({ subject, personalNumber: number, displayName: auth.displayName }) };
};
const graphWithAdmin = async () => {
    const management = services.organization.managementService;
    const system = await management.createSystem({ key: 'qa-system', name: 'QA System' });
    const environment = await management.createEnvironment({ systemId: system._id, key: 'qa-environment', name: 'QA Environment' });
    const subEnvironment = await management.createSubEnvironment({ systemId: system._id, environmentId: environment._id, key: 'qa-sub', name: 'QA Sub' });
    const room = await management.createRoom({ systemId: system._id, environmentId: environment._id, subEnvironmentId: subEnvironment._id, key: 'qa-room', name: 'QA Room' });
    const admin = await seedUser('qa-admin', synthetic(1));
    await services.membershipRepository.create({ userId: admin.user._id, role: ROLES.SUPER_ADMIN, scopeType: SCOPE_TYPES.SYSTEM, scopeId: system._id, systemId: system._id, isActive: true });
    const scope = { scopeType: SCOPE_TYPES.ROOM, scopeId: String(room._id), systemId: String(system._id), environmentId: String(environment._id), subEnvironmentId: String(subEnvironment._id), roomId: String(room._id) };
    return { system, environment, subEnvironment, room, admin, scope };
};
const createInput = (graph, number) => ({ personalNumber: number, displayName: 'Synthetic QA target', email: 'target@example.invalid', role: ROLES.ROOM_USER, scope: graph.scope });
const rawUser = (id) => (legacyMode ? legacyConnection.db.collection('users') : User.collection)
    .findOne({ _id: new mongoose.Types.ObjectId(String(id)) });
const noIdentityDisclosure = (value, number) => {
    const serialized = JSON.stringify(value, (_key, item) => item instanceof Error ? { message: item.message } : item);
    truth(!serialized.includes(number), 'Full synthetic identity must remain absent from this boundary');
    truth(!serialized.includes('personalNumberLookupHash'), 'Legacy lookup field must remain absent from this boundary');
};
const migration = (source, options = {}) => runPersonalNumberMigration({ connection: legacyConnection, source,
    normalizePersonalNumber: (value) => services.auth.personalNumberService.normalize(value), legacyHmacKey: MIGRATION_KEY, ...options });
const seedLegacy = async (subject, number, { bound = true } = {}) => {
    const row = { _id: new mongoose.Types.ObjectId(), displayName: 'Synthetic legacy QA', isActive: true,
        personalNumberLookupHash: legacyPersonalNumberHash(number), personalNumberLast4: number.slice(-4),
        ...(bound ? { externalIdentity: { provider: config.auth.providerKey, subject } } : {}) };
    assert.equal(legacyMode, true, 'Hash-only fixtures belong only in the isolated legacy source');
    await legacyConnection.db.collection('users').insertOne(row);
    return row;
};

before(async () => {
    assert.equal(process.env.NODE_ENV, 'test', 'QA requires NODE_ENV=test');
    assertTestIsolation();
    truth(typeof OWNED_URI === 'string' && OWNED_URI.length > 0, 'QA requires an explicit TEST_MONGODB_URI; no default target is allowed');
    let target;
    try { target = new URL(OWNED_URI); } catch { throw new Error('QA requires a valid explicit loopback test URI'); }
    truth(target.protocol === 'mongodb:' && ['127.0.0.1', 'localhost', '[::1]'].includes(target.hostname)
        && /^\d+$/.test(target.port) && Number(target.port) > 0 && Number(target.port) !== 27017,
    'QA requires a loopback MongoDB URI on an explicitly chosen non-default test port');
    truth(DATABASE !== process.env.MONGODB_DATABASE && DATABASE !== 'tamar_test' && /^plaintext_qa_\d+_[a-f0-9]+$/.test(DATABASE), 'QA must own a unique isolated database');
    localSessionDirectory = await fs.mkdtemp(path.join(os.tmpdir(), 'plaintext-qa-sessions-'));
    process.env.LOCALAPPDATA = localSessionDirectory;
    await initializeAuthKeys();
    config = createTestConfig(createAuthConfig({ personalNumberPattern: /^(?:[0-9]{7}|[0-9]{9})$/u }));
    config.mongodbUri = OWNED_URI;
    config.mongodbDatabase = TEST_DATABASE_NAME;
    services = createServiceContainer({ config, logger });
    services.auth.accessTokenVerifier = createVerifier(config.auth);
    services.realtimePublisher.setIo({ to: (rooms) => ({ emit: (event, payload) => events.push({ rooms, event, payload }) }), refreshUserAccess: async () => {} });
    await connectTestDatabase();
    assert.equal(mongoose.connection.db.databaseName, TEST_DATABASE_NAME);
    const existing = await mongoose.connection.db.admin().listDatabases({ nameOnly: true });
    truth(!existing.databases.some((database) => database.name === DATABASE), 'Refusing to clear or adopt a database that existed before this QA run');
    ownsDatabase = true;
    legacyConnection = mongoose.connection.useDb(DATABASE, { useCache: true });
    for (const name of ['users', 'accessRequests', 'deletedUserIdentities']) {
        await legacyConnection.db.createCollection(name);
    }
    await legacyConnection.db.collection('users').createIndexes(User.schema.indexes().map(([key, options]) => ({ key, ...options })));
    server = await new Promise((resolve) => {
        const instance = createApp({ config, services, logger }).listen(0, '127.0.0.1', () => resolve(instance));
    });
    baseUrl = `http://127.0.0.1:${server.address().port}`;
    socketServer = initializeSocket({ httpServer: server, config, logger, services });
    services.realtimePublisher.setIo(socketServer);
});
beforeEach(async (context) => {
    assert.equal(ownsDatabase, true, 'QA must establish ownership before clearing any data');
    assert.equal(mongoose.connection.db.databaseName, TEST_DATABASE_NAME);
    await clearTestCollections();
    assert.equal(legacyConnection.name, DATABASE);
    for (const collection of await legacyConnection.db.collections()) await collection.deleteMany({});
    legacyMode = /^independent QA: (?:incomplete migration|migration blocks|migration transaction|explicit finalization)/.test(context.name);
    services.auth.requestThrottle.entries.clear();
    events.length = 0;
    logs.length = 0;
});
after(async () => {
    if (socketServer) await closeSocket(socketServer);
    if (server?.listening) await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
    if (mongoose.connection.readyState) {
        assertTestIsolation();
        assert.equal(legacyConnection?.name, DATABASE, 'Only the separately owned legacy source may be dropped');
        if (ownsDatabase) await legacyConnection.dropDatabase();
        await dropAndDisconnectTestDatabase();
    }
    if (previousLocalAppData === undefined) delete process.env.LOCALAPPDATA;
    else process.env.LOCALAPPDATA = previousLocalAppData;
    if (localSessionDirectory) {
        const resolved = path.resolve(localSessionDirectory);
        truth(path.dirname(resolved) === path.resolve(os.tmpdir()) && path.basename(resolved).startsWith('plaintext-qa-sessions-'), 'Only the owned disposable local-session directory may be removed');
        await fs.rm(resolved, { recursive: true, force: true });
    }
});

test('permanent deletion disconnects real sockets, ends assignments and leaves history on the old ID after recreation', async () => {
    const graph = await graphWithAdmin();
    const number = synthetic(121);
    const target = await seedUser('qa-delete-socket', number);
    await services.membershipRepository.create({ userId: target.user._id, role: ROLES.ROOM_USER, ...graph.scope, isActive: true, assignedBy: graph.admin.user._id });
    const ticket = await services.tickets.ticketService.create(target.user._id, {
        roomId: graph.scope.roomId, subject: 'Synthetic historical ticket', description: 'Deletion attribution test', priority: 'MEDIUM',
        fieldValues: require('./helpers/ticketCustomerFields.js')()
    });
    await services.tickets.assignmentService.replace(graph.admin.user._id, ticket.id, ticket.version, [String(target.user._id)]);
    const connect = () => new Promise(resolve => {
        const socket = connectSocket(baseUrl, { transports: ['websocket'], auth: { accessToken: target.token }, reconnection: false,
            timeout: 3000, extraHeaders: { Origin: config.clientOrigins[0] } });
        socket.once('connect', () => resolve({ socket }));
        socket.once('connect_error', error => resolve({ socket, error }));
    });
    const first = await connect();
    assert.equal(first.error, undefined);
    try {
        const disconnected = new Promise((resolve, reject) => {
            const timer = setTimeout(() => reject(new Error('Deleted socket retained access')), 5000);
            first.socket.once('disconnect', () => { clearTimeout(timer); resolve(); });
        });
        const preview = await request(`/api/users/${target.user._id}/deletion-preview`, { token: graph.admin.token });
        assert.equal(preview.status, 200);
        const deleted = await request(`/api/users/${target.user._id}`, { token: graph.admin.token, method: 'DELETE', body: { confirmationToken: preview.body.data.confirmationToken } });
        assert.equal(deleted.status, 200);
        await disconnected;
        const db = mongoose.connection.getClient().db(graph.environment.databaseName);
        const persisted = await db.collection('tickets').findOne({ _id: new mongoose.Types.ObjectId(ticket.id) });
        assert.equal(String(persisted.createdBy), String(target.user._id));
        assert.equal(persisted.activeAssigneeIds.length, 0);
        const assignment = await db.collection('events').findOne({ recordKind: 'ASSIGNMENT', userId: target.user._id });
        assert.equal(assignment.isActive, false);
        assert.equal(assignment.endedReason, 'USER_DELETED');
        assert.equal((await request('/api/auth/me', { token: target.token })).status, 401);
        const replay = await request(`/api/users/${target.user._id}`, { token: graph.admin.token, method: 'DELETE', body: { confirmationToken: preview.body.data.confirmationToken } });
        assert.equal(replay.status, 200);
        const recreated = await request('/api/users', { token: graph.admin.token, method: 'POST', body: createInput(graph, number) });
        assert.equal(recreated.status, 201);
        assert.notEqual(recreated.body.data.id, String(target.user._id));
        assert.equal(await db.collection('tickets').countDocuments({ createdBy: new mongoose.Types.ObjectId(recreated.body.data.id) }), 0);
        const summary = await services.userRepository.findSummariesByIds([target.user._id]);
        assert.equal(summary[0].displayName, 'משתמש שנמחק');
        const reconnect = await connect();
        assert.ok(reconnect.error);
        reconnect.socket.close();
        assert.equal((await request('/api/auth/me', { token: target.token })).status, 401);
        noIdentityDisclosure(persisted, number);
    } finally { first.socket.close(); }
});

test('a token signed after deletion cannot revive an old local session through refresh', async () => {
    const { revokeDeletedIdentity, assertIdentitySessionCurrent } = require('../src/shared/auth/DeletedIdentityRevocation.js');
    const IdentityClaimsMapper = require('../src/shared/auth/IdentityClaimsMapper.js');
    const target = await seedUser('qa-refresh-race', synthetic(122));
    await revokeDeletedIdentity(target.user);
    const token = await signToken({ subject: target.auth.subject, personalNumber: target.auth.personalNumber,
        extraClaims: { auth_time: Math.floor(Date.now() / 1000) - 60 } });
    const { claims } = await services.auth.accessTokenVerifier.verify(token);
    const mapper = new IdentityClaimsMapper({ authConfig: { ...config.auth, runtimeMode: 'local-personal-number' }, personalNumberService: services.auth.personalNumberService });
    const auth = mapper.mapVerifiedClaims(claims);
    assert.ok(auth.sessionStartedAt < auth.tokenIssuedAt);
    await assert.rejects(assertIdentitySessionCurrent(auth), error => error.code === 'ACCOUNT_SESSION_REVOKED');
});

test('independent QA: BSON string and leading zeros survive, casts and duplicate numbers are rejected', async () => {
    const number = synthetic(12);
    const { user } = await seedUser('qa-storage', number);
    const stored = await rawUser(user._id);
    truth(typeof stored.personalNumber === 'string' && stored.personalNumber === number, 'Canonical storage must preserve the exact string');
    truth(!has(stored, 'personalNumberLookupHash') && !has(stored, 'personalNumberLast4'), 'Normal creation must not dual-write');
    truth((await services.userRepository.findByPersonalNumber(number))._id.equals(user._id), 'Exact lookup must retain the canonical record ID');
    const bson = await User.collection.aggregate([{ $match: { _id: user._id } }, { $project: { kind: { $type: '$personalNumber' } } }]).toArray();
    assert.equal(bson[0].kind, 'string');
    await assert.rejects(User.create({ personalNumber: 1234567, displayName: 'Synthetic invalid numeric input' }), (error) => error.name === 'ValidationError');
    await assert.rejects(User.updateOne({ _id: user._id }, { $set: { personalNumber: 1234567 } }, { runValidators: true }), (error) => error.name === 'CastError');
    await assert.rejects(services.userRepository.create({ personalNumber: number, displayName: 'Duplicate QA' }), (error) => error.code === 11000);
    truth((await User.findById(user._id).lean()).personalNumber === undefined, 'Ordinary queries must hide the canonical value');
    noIdentityDisclosure(user.toJSON(), number);
});

test('independent QA: canonical storage preserves case and search normalization never mutates storage', async () => {
    const graph = await graphWithAdmin();
    const number = `a${synthetic(13)}`;
    const target = await services.userRepository.create({ personalNumber: number, displayName: 'אלון סינטטי' });
    await services.membershipRepository.create({ userId: target._id, role: ROLES.ROOM_USER, ...graph.scope, isActive: true });
    for (const search of [number.toUpperCase(), `ש${number.slice(1)}`, 'אלון']) {
        const result = await request(`/api/users?search=${encodeURIComponent(search)}`, { token: graph.admin.token });
        assert.equal(result.status, 200);
        truth(result.body.data.items.some((item) => item.id === String(target._id)), 'Approved personal-number and ordinary Hebrew text searches must find the existing ID');
    }
    truth((await rawUser(target._id)).personalNumber === number, 'Search must not rewrite canonical storage');
    const upper = await services.userRepository.create({ personalNumber: `B${synthetic(14)}`, displayName: 'Uppercase preserved' });
    truth((await rawUser(upper._id)).personalNumber.startsWith('B'), 'Repository storage must not lowercase identifiers');
    assert.equal(await services.userRepository.findByPersonalNumber(`b${synthetic(14)}`), null);
});

test('independent QA: management creation, exact search and profile update expose plaintext only through authorized management', async () => {
    const graph = await graphWithAdmin();
    const number = synthetic(21);
    const created = await request('/api/users', { token: graph.admin.token, method: 'POST', body: createInput(graph, number) });
    assert.equal(created.status, 201);
    assert.equal(created.headers.get('cache-control'), 'no-store');
    truth(created.body.data.personalNumber === number, 'Authorized management must explicitly return the exact number');
    const id = created.body.data.id;
    const found = await request(`/api/users?search=${encodeURIComponent(number)}`, { token: graph.admin.token });
    assert.equal(found.headers.get('cache-control'), 'no-store');
    truth(found.body.data.items.length === 1 && found.body.data.items[0].id === id, 'Search must resolve exactly the created record');
    const edited = await request(`/api/users/${id}`, { token: graph.admin.token, method: 'PATCH', headers: { 'If-Match': created.headers.get('etag') }, body: { displayName: 'QA revised profile', email: 'revised@example.invalid' } });
    assert.equal(edited.status, 200);
    assert.equal(edited.headers.get('cache-control'), 'no-store');
    truth((await rawUser(id)).personalNumber === number, 'Profile editing must preserve the personal number');
    assert.equal(await User.countDocuments({ personalNumber: number }), 1);
    const targetToken = await signToken({ subject: 'qa-target-login', personalNumber: number });
    const me = await request('/api/auth/me', { token: targetToken });
    assert.equal(me.status, 200);
    noIdentityDisclosure(me.body, number);
    const denied = await request(`/api/users/${id}`, { token: targetToken });
    assert.equal(denied.status, 403);
    noIdentityDisclosure(denied.body, number);
    const publicResult = await request(`/api/users/${id}`);
    assert.equal(publicResult.status, 401);
    noIdentityDisclosure(publicResult.body, number);
    noIdentityDisclosure(events, number);
    noIdentityDisclosure(logs, number);
});

test('independent QA: invalid format gives field validation and failed membership creation rolls back the account', async () => {
    const graph = await graphWithAdmin();
    for (const value of [1234567, `a${synthetic(31)}`, '12345678', ` ${synthetic(32)} `]) {
        const invalid = await request('/api/users', { token: graph.admin.token, method: 'POST', body: createInput(graph, value) });
        assert.equal(invalid.status, 422);
        assert.equal(invalid.body.error.code, 'USER_PERSONAL_NUMBER_INVALID');
        truth(invalid.body.error.fieldErrors.personalNumber, 'Creation errors must attach to the personal-number field');
    }
    const number = synthetic(33);
    const input = createInput(graph, number);
    input.scope = { ...input.scope, scopeId: String(new mongoose.Types.ObjectId()), roomId: String(new mongoose.Types.ObjectId()) };
    const failed = await request('/api/users', { token: graph.admin.token, method: 'POST', body: input });
    truth(failed.status >= 400, 'An invalid membership must reject creation');
    assert.equal(await User.countDocuments({ personalNumber: number }), 0);
    assert.equal(await OrganizationMembership.countDocuments({ role: ROLES.ROOM_USER }), 0);
    noIdentityDisclosure(logs, number);
});

test('independent QA: provider, subject and record cross-conflicts cannot redirect identities', async () => {
    const first = await seedUser('qa-binding-first', synthetic(41));
    const second = await seedUser('qa-binding-second', synthetic(42));
    const resolver = services.auth.authenticatedIdentityService;
    for (const auth of [
        { ...first.auth, subject: second.auth.subject },
        { ...first.auth, provider: 'other-provider' },
        { ...first.auth, subject: 'new-subject' }
    ]) await assert.rejects(resolver.resolveUser(auth), (error) => error.code === 'IDENTITY_BINDING_CONFLICT');
    assert.equal(await User.countDocuments({}), 2);
    truth((await rawUser(first.user._id)).externalIdentity.subject === first.auth.subject, 'Conflict attempts must preserve the original binding');
    const unbound = await services.userRepository.create({ personalNumber: synthetic(43), displayName: 'QA race account' });
    const races = await Promise.allSettled(['qa-racer-one', 'qa-racer-two'].map((subject) => resolver.resolveUser(identity(subject, synthetic(43)))));
    assert.equal(races.filter((result) => result.status === 'fulfilled').length, 1);
    assert.equal(races.filter((result) => result.status === 'rejected' && result.reason.code === 'IDENTITY_BINDING_CONFLICT').length, 1);
    truth((await rawUser(unbound._id)).personalNumber === synthetic(43), 'Concurrent binding must preserve canonical identity');
});

test('independent QA: incomplete migration blocks all writes and reports missing records without numbers', async () => {
    const number = synthetic(71);
    const resolved = await seedLegacy('qa-migration-resolved', number);
    const missing = await seedLegacy('qa-migration-missing', synthetic(72));
    const source = [{ userId: String(resolved._id), personalNumber: number, externalIdentity: resolved.externalIdentity }];
    const dryRun = await migration(source);
    assert.equal(dryRun.status, 'blocked');
    assert.equal(dryRun.counts.sourceRows, 1);
    assert.equal(dryRun.counts.destinationUsers, 2);
    assert.equal(dryRun.counts.backfillPlanned, 1);
    assert.equal(dryRun.counts.missingAfter, 1);
    noIdentityDisclosure(dryRun, number);
    truth(!has(await rawUser(resolved._id), 'personalNumber'), 'Dry run must not write');
    const applied = await migration(source, { dryRun: false });
    assert.equal(applied.status, 'blocked');
    truth(!has(await rawUser(resolved._id), 'personalNumber'), 'Incomplete import must not write');
    truth(!has(await rawUser(missing._id), 'personalNumberMigrationState'), 'No migration state is written');
    const incomplete = await migration(source, { dryRun: false, finalize: true });
    assert.equal(incomplete.status, 'blocked');
    assert.equal(incomplete.finalized, false);
});

test('independent QA: migration blocks collisions and mismatched proof without logging numbers', async () => {
    const number = synthetic(81);
    await seedUser('qa-canonical-owner', number);
    const legacy = await seedLegacy('qa-conflicting-legacy', synthetic(82));
    const result = await migration([{ userId: String(legacy._id), personalNumber: number, externalIdentity: legacy.externalIdentity }], { dryRun: false });
    assert.equal(result.status, 'blocked');
    truth(result.diagnostics.some((item) => item.code === 'SOURCE_NUMBER_COLLISION'), 'Conflicting canonical ownership must be diagnosed');
    truth(result.diagnostics.some((item) => item.code === 'SOURCE_IDENTITY_PROOF_FAILED'), 'Conflicting legacy full-value proof must be diagnosed');
    truth(!has(await rawUser(legacy._id), 'personalNumber'), 'Blocked migration must leave legacy records unchanged');
    noIdentityDisclosure(result, number);
    const numeric = await migration([{ userId: String(legacy._id), personalNumber: 1234567 }]);
    truth(numeric.diagnostics.some((item) => item.code === 'INVALID_SOURCE_ROW'), 'Numeric import identities must be rejected');
});

test('independent QA: migration transaction rolls back an earlier successful write after a later failure', async () => {
    const rows = [await seedLegacy('qa-rollback-a', synthetic(91)), await seedLegacy('qa-rollback-b', synthetic(92))];
    const source = rows.map((row, index) => ({ userId: String(row._id), personalNumber: synthetic(91 + index), externalIdentity: row.externalIdentity }));
    const realCollection = legacyConnection.db.collection('users');
    let writes = 0;
    const collection = new Proxy(realCollection, { get(target, key) {
        if (key === 'updateOne') return async (...args) => {
            writes += 1;
            if (writes === 2) throw new Error('QA injected second-write failure');
            return target.updateOne(...args);
        };
        const member = target[key];
        return typeof member === 'function' ? member.bind(target) : member;
    } });
    const connection = { db: { collection: (name) => name === 'users' ? collection : legacyConnection.db.collection(name) }, startSession: () => legacyConnection.startSession() };
    await assert.rejects(migration(source, { connection, dryRun: false }), (error) => error.code === 'MIGRATION_WRITE_FAILED');
    for (const row of rows) truth(!has(await rawUser(row._id), 'personalNumber'), 'A failed transaction must not leave a partially migrated record');
});

test('independent QA: explicit finalization verifies the actual plaintext unique index before removing the legacy index', async () => {
    const row = await seedLegacy('qa-finalize', synthetic(95));
    await legacyConnection.db.collection('users').createIndex({ personalNumberLookupHash: 1 }, {
        name: 'uniq_user_personal_number_lookup', unique: true,
        partialFilterExpression: { personalNumberLookupHash: { $type: 'string' } }
    });
    const source = [{ userId: String(row._id), personalNumber: synthetic(95), externalIdentity: row.externalIdentity }];
    const staged = await migration(source, { dryRun: false });
    truth(staged.indexesAfter.includes('uniq_user_personal_number_lookup'), 'Phase A must retain the deployed legacy index');
    const finalized = await migration(source, { dryRun: false, finalize: true });
    assert.equal(finalized.finalized, true);
    const indexes = await legacyConnection.db.collection('users').listIndexes().toArray();
    const canonical = indexes.find((index) => index.name === 'uniq_user_personal_number');
    truth(canonical?.unique && canonical.key.personalNumber === 1 && canonical.partialFilterExpression?.personalNumber?.$type === 'string', 'The real MongoDB index must enforce canonical string uniqueness');
    truth(!indexes.some((index) => index.name === 'uniq_user_personal_number_lookup'), 'Only explicit completed finalization removes the obsolete index');
    truth(indexes.some((index) => index.name === 'uniq_user_external_identity' && index.unique), 'External subject uniqueness must survive finalization');
    const repeated = await migration(source, { dryRun: false, finalize: true });
    assert.equal(repeated.counts.writesApplied, 0);
    assert.equal(repeated.finalized, true);
});

test('independent QA: failed access membership provisioning rolls back its new user and leaves the request pending', async () => {
    const graph = await graphWithAdmin();
    const number = synthetic(96);
    const auth = identity('qa-approval-rollback', number);
    const pending = await services.accessRequestService.createAccessRequest({
        requesterIdentitySnapshot: auth, requestType: ACCESS_REQUEST_TYPES.INITIAL_ACCESS,
        requestedRole: ROLES.ROOM_USER, requestedScopeType: graph.scope.scopeType, requestedScopeId: graph.scope.scopeId,
        systemId: graph.scope.systemId, environmentId: graph.scope.environmentId,
        subEnvironmentId: graph.scope.subEnvironmentId, roomId: graph.scope.roomId
    });
    const original = services.membershipRepository.create;
    services.membershipRepository.create = async () => { throw new Error('QA injected membership failure'); };
    try {
        await assert.rejects(services.accessRequestService.approveAccessRequest({ requestId: pending._id,
            reviewerUserId: graph.admin.user._id, approvedRole: ROLES.ROOM_USER, approvedScope: graph.scope }),
        (error) => error.message === 'QA injected membership failure');
    } finally { services.membershipRepository.create = original; }
    assert.equal(await User.countDocuments({ personalNumber: number }), 0);
    assert.equal(await OrganizationMembership.countDocuments({ role: ROLES.ROOM_USER }), 0);
    const stored = await AccessRequest.collection.findOne({ _id: pending._id });
    assert.equal(stored.status, 'PENDING');
    truth(stored.requesterIdentitySnapshot.personalNumber === number, 'Failed provisioning must retain the verified source for a safe retry');
});

test('independent QA: access approval provisions exact identity, scrubs historical snapshot, and deletion removes it', async () => {
    const graph = await graphWithAdmin();
    const number = synthetic(101);
    const requesterToken = await signToken({ subject: 'qa-access-requester', personalNumber: number });
    const submitted = await request('/api/access-requests', { token: requesterToken, method: 'POST', body: {
        requestType: ACCESS_REQUEST_TYPES.INITIAL_ACCESS, requestedRole: ROLES.ROOM_USER,
        requestedScopeType: graph.scope.scopeType, requestedScopeId: graph.scope.scopeId,
        systemId: graph.scope.systemId, environmentId: graph.scope.environmentId, subEnvironmentId: graph.scope.subEnvironmentId, roomId: graph.scope.roomId
    } });
    assert.equal(submitted.status, 201);
    noIdentityDisclosure(submitted.body, number);
    const requestId = submitted.body.data.id;
    const pending = await AccessRequest.collection.findOne({ _id: new mongoose.Types.ObjectId(requestId) });
    truth(pending.requesterIdentitySnapshot.personalNumber === number, 'Pending initial provisioning needs the verified full string');
    const approved = await request(`/api/access-requests/${requestId}/approve`, { token: graph.admin.token, method: 'POST', body: {
        approvedRole: ROLES.ROOM_USER, approvedScopeType: graph.scope.scopeType, approvedScopeId: graph.scope.scopeId,
        systemId: graph.scope.systemId, environmentId: graph.scope.environmentId, subEnvironmentId: graph.scope.subEnvironmentId, roomId: graph.scope.roomId
    } });
    assert.equal(approved.status, 200);
    noIdentityDisclosure(approved.body, number);
    const id = approved.body.data.requesterUserId;
    const stored = await rawUser(id);
    truth(stored.personalNumber === number && !has(stored, 'personalNumberLookupHash'), 'Provisioning must create the canonical string without a lookup hash');
    const historical = await AccessRequest.collection.findOne({ _id: pending._id });
    truth(!has(historical.requesterIdentitySnapshot, 'personalNumber'), 'Resolved historical requests must not duplicate the canonical number');
    const me = await request('/api/auth/me', { token: requesterToken });
    assert.equal(me.body.data.status, 'AUTHORIZED');
    noIdentityDisclosure(me.body, number);
    const preview = await request(`/api/users/${id}/deletion-preview`, { token: graph.admin.token });
    assert.equal(preview.status, 200);
    noIdentityDisclosure(preview.body, number);
    const removed = await request(`/api/users/${id}`, { token: graph.admin.token, method: 'DELETE', body: { confirmationToken: preview.body.data.confirmationToken } });
    assert.equal(removed.status, 200);
    assert.equal(await rawUser(id), null);
    assert.equal(await OrganizationMembership.countDocuments({ userId: id }), 0);
    const environments = await connectionFor('management').db.collection('organizationRegistry')
        .find({ recordKind: 'ENVIRONMENT' }).toArray();
    const databases = ['tamar_users', 'tamar_management', ...environments.map((row) => row.databaseName)];
    for (const database of databases) {
        for (const collection of await mongoose.connection.getClient().db(database).collections()) {
            const records = await collection.find({}).toArray();
            noIdentityDisclosure(records, number);
        }
    }
    const revoked = await request('/api/auth/me', { token: requesterToken });
    assert.equal(revoked.status, 401);
    assert.equal(revoked.body.error.code, 'ACCOUNT_SESSION_REVOKED');
    noIdentityDisclosure(events, number);
    noIdentityDisclosure(logs, number);
});

test('independent QA: actual deletion revokes local credentials issued before the first external binding', async () => {
    const graph = await graphWithAdmin();
    const number = synthetic(111);
    const created = await request('/api/users', { token: graph.admin.token, method: 'POST', body: createInput(graph, number) });
    assert.equal(created.status, 201);
    const id = created.body.data.id;
    truth(!has(await rawUser(id), 'externalIdentity'), 'The target must still be unbound');
    const sessions = new PersistentLocalSessions();
    const refreshCredential = sessions.create(number);
    const token = await signToken({ subject: createDevelopmentSubject(number), personalNumber: number });
    const reader = createSessionRevocationReader({ MONGODB_URI: OWNED_URI, MONGODB_DATABASE: TEST_DATABASE_NAME,
        SSO_PROVIDER_KEY: config.auth.providerKey, IDENTITY_SIGNING_KEY: config.auth.identitySigningKey });
    const previousMode = process.env.TAMAR_AUTH_MODE;
    const previousProvider = process.env.SSO_PROVIDER_KEY;
    try {
        process.env.TAMAR_AUTH_MODE = 'local-personal-number';
        process.env.SSO_PROVIDER_KEY = config.auth.providerKey;
        const preview = await request(`/api/users/${id}/deletion-preview`, { token: graph.admin.token });
        assert.equal(preview.status, 200);
        const removed = await request(`/api/users/${id}`, { token: graph.admin.token, method: 'DELETE', body: { confirmationToken: preview.body.data.confirmationToken } });
        assert.equal(removed.status, 200);
        assert.equal(await rawUser(id), null);
        assert.equal(sessions.get(refreshCredential), null);
        const revoked = await request('/api/auth/me', { token });
        assert.equal(revoked.status, 401);
        assert.equal(revoked.body.error.code, 'ACCOUNT_SESSION_REVOKED');
        assert.equal(await reader.isRevoked({ personalNumber: number, createdAt: new Date(Date.now() - 10000) }), true);
        const cutoffs = await connectionFor('users').db.collection('userLifecycle').find({ recordKind: 'IDENTITY_REVOCATION' }).toArray();
        truth(cutoffs.length === 1 && cutoffs[0]._id.startsWith('external:'), 'New deletion revocations must use external identity only');
        noIdentityDisclosure(cutoffs, number);
        noIdentityDisclosure(events, number);
        noIdentityDisclosure(logs, number);
    } finally {
        if (previousMode === undefined) delete process.env.TAMAR_AUTH_MODE; else process.env.TAMAR_AUTH_MODE = previousMode;
        if (previousProvider === undefined) delete process.env.SSO_PROVIDER_KEY; else process.env.SSO_PROVIDER_KEY = previousProvider;
        await reader.close();
    }
});
