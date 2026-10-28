const assert = require('node:assert/strict');
const { after, before, beforeEach, test } = require('node:test');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const requireCandidate = require('node:module').createRequire(path.join(process.env.TAMAR_E2E_APP_ROOT, 'tamar-server/tests/current-audit.test.cjs'));
const mongoose = requireCandidate('mongoose');
mongoose.set('autoCreate', false);
mongoose.set('autoIndex', false);
const { connectTestDatabase, clearTestCollections, dropAndDisconnectTestDatabase,
    assertTestIsolation, TEST_DATABASE_NAME, TEST_MONGODB_URI } = requireCandidate('./helpers/testDatabase.js');
const { connectionFor } = requireCandidate('../src/infrastructure/database/modelFactory.js');
const createApp = requireCandidate('../src/app.js');
const createServiceContainer = requireCandidate('../src/infrastructure/bootstrap/createServiceContainer.js');
const User = requireCandidate('../src/modules/users/models/User.js');
const AccessRequest = requireCandidate('../src/modules/accessRequests/models/AccessRequest.js');
const OrganizationMembership = requireCandidate('../src/modules/memberships/models/OrganizationMembership.js');
const { initializeSocket, closeSocket } = requireCandidate('../src/infrastructure/socket/initializeSocket.js');
const { ROLES, SCOPE_TYPES, ACCESS_REQUEST_TYPES } = requireCandidate('../src/shared/auth/policy/constants.js');
const { createAuthConfig, createTestConfig, createVerifier, initializeAuthKeys, signToken } = requireCandidate('./helpers/authFixture.js');

// Controlled fault tests use their own owned replica, separate from the running
// acceptance application. Runtime collections keep the exact approved names.
const synthetic = (suffix) => `00${String(suffix).padStart(7, '0')}`;
const truth = (value, message) => assert.equal(Boolean(value), true, message);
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
    const user = await services.userRepository.create({ externalIdentity: { provider: auth.provider, subject }, personalNumber: number, displayName: auth.displayName, ...extra });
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
const rawUser = (id) => User.collection.findOne({ _id: new mongoose.Types.ObjectId(String(id)) });
const noIdentityDisclosure = (value, number) => {
    const serialized = JSON.stringify(value, (_key, item) => item instanceof Error ? { message: item.message } : item);
    truth(!serialized.includes(number), 'Full synthetic identity must remain absent from this boundary');
    truth(!serialized.includes('personalNumberLookupHash'), 'Legacy lookup field must remain absent from this boundary');
};
before(async () => {
    assertTestIsolation();
    localSessionDirectory = await fs.mkdtemp(path.join(os.tmpdir(), 'plaintext-qa-sessions-'));
    process.env.LOCALAPPDATA = localSessionDirectory;
    await initializeAuthKeys();
    config = createTestConfig(createAuthConfig({ personalNumberPattern: /^(?:[0-9]{7}|[0-9]{9})$/u }));
    config.mongodbUri = TEST_MONGODB_URI;
    config.mongodbDatabase = TEST_DATABASE_NAME;
    services = createServiceContainer({ config, logger });
    services.auth.accessTokenVerifier = createVerifier(config.auth);
    services.realtimePublisher.setIo({ to: (rooms) => ({ emit: (event, payload) => events.push({ rooms, event, payload }) }), refreshUserAccess: async () => {} });
    await connectTestDatabase();
    assert.equal(mongoose.connection.db.databaseName, 'tamar_management');
    ownsDatabase = true;
    server = await new Promise((resolve) => {
        const instance = createApp({ config, services, logger }).listen(0, '127.0.0.1', () => resolve(instance));
    });
    baseUrl = `http://127.0.0.1:${server.address().port}`;
    socketServer = initializeSocket({ httpServer: server, config, logger, services });
    services.realtimePublisher.setIo(socketServer);
});
beforeEach(async () => {
    assert.equal(ownsDatabase, true, 'QA must establish ownership before clearing any data');
    await clearTestCollections();
    services.auth.requestThrottle.entries.clear();
    events.length = 0;
    logs.length = 0;
});
after(async () => {
    if (socketServer) await closeSocket(socketServer);
    if (server?.listening) await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
    if (mongoose.connection.readyState) {
        assertTestIsolation();
        if (ownsDatabase) await dropAndDisconnectTestDatabase();
        else await mongoose.disconnect();
    }
    if (previousLocalAppData === undefined) delete process.env.LOCALAPPDATA;
    else process.env.LOCALAPPDATA = previousLocalAppData;
    if (localSessionDirectory) {
        const resolved = path.resolve(localSessionDirectory);
        truth(path.dirname(resolved) === path.resolve(os.tmpdir()) && path.basename(resolved).startsWith('plaintext-qa-sessions-'), 'Only the owned disposable local-session directory may be removed');
        await fs.rm(resolved, { recursive: true, force: true });
    }
});

test('current audit: user insert is visible inside failed membership transaction, rolls back, then retry creates exactly one', async () => {
    const graph = await graphWithAdmin();
    const number = synthetic(201);
    const original = services.membershipService.assignRole;
    let sawInsertedUser = false;
    services.membershipService.assignRole = async (_input, options) => {
        sawInsertedUser = await User.countDocuments({ personalNumber: number }).session(options.session) === 1;
        throw new Error('Controlled membership failure after user insertion');
    };
    try {
        const failed = await request('/api/users', { token: graph.admin.token, method: 'POST', body: createInput(graph, number) });
        assert.equal(failed.status, 500);
    } finally { services.membershipService.assignRole = original; }
    truth(sawInsertedUser, 'Fault must occur after the real user insert within its transaction');
    assert.equal(await User.countDocuments({ personalNumber: number }), 0);
    assert.equal(await OrganizationMembership.countDocuments({ role: ROLES.ROOM_USER }), 0);
    const retried = await request('/api/users', { token: graph.admin.token, method: 'POST', body: createInput(graph, number) });
    assert.equal(retried.status, 201);
    assert.equal(await User.countDocuments({ personalNumber: number }), 1);
    assert.equal(await OrganizationMembership.countDocuments({ userId: retried.body.data.id }), 1);
    noIdentityDisclosure(logs, number);
});

test('current audit: failed access approval retains pending source and safe retry provisions once', async () => {
    const graph = await graphWithAdmin();
    const number = synthetic(202);
    const pending = await services.accessRequestService.createAccessRequest({
        requesterIdentitySnapshot: identity('current-rollback', number), requestType: ACCESS_REQUEST_TYPES.INITIAL_ACCESS,
        requestedRole: ROLES.ROOM_USER, requestedScopeType: graph.scope.scopeType, requestedScopeId: graph.scope.scopeId,
        systemId: graph.scope.systemId, environmentId: graph.scope.environmentId,
        subEnvironmentId: graph.scope.subEnvironmentId, roomId: graph.scope.roomId
    });
    const args = { requestId: pending._id, reviewerUserId: graph.admin.user._id, approvedRole: ROLES.ROOM_USER, approvedScope: graph.scope };
    const original = services.membershipRepository.create;
    services.membershipRepository.create = async () => { throw new Error('Controlled approval membership failure'); };
    try { await assert.rejects(services.accessRequestService.approveAccessRequest(args), /Controlled approval membership failure/); }
    finally { services.membershipRepository.create = original; }
    assert.equal(await User.countDocuments({ personalNumber: number }), 0);
    assert.equal((await AccessRequest.collection.findOne({ _id: pending._id })).status, 'PENDING');
    await services.accessRequestService.approveAccessRequest(args);
    const user = await User.collection.findOne({ personalNumber: number });
    assert.equal(await User.countDocuments({ personalNumber: number }), 1);
    assert.equal(await OrganizationMembership.countDocuments({ userId: user._id }), 1);
    const completed = await AccessRequest.collection.findOne({ _id: pending._id });
    assert.equal(completed.status, 'APPROVED');
    noIdentityDisclosure(completed, number);
});

test('current audit: expired and wrong-target signed deletion confirmations preserve all related records', async () => {
    const graph = await graphWithAdmin();
    const first = await services.userManagementService.create(graph.admin.user._id, createInput(graph, synthetic(203)));
    const second = await services.userManagementService.create(graph.admin.user._id, createInput(graph, synthetic(204)));
    const UserDeletionService = requireCandidate('../src/modules/users/services/UserDeletionService.js');
    const deletion = new UserDeletionService(services.userManagementService);
    const state = await deletion.state(graph.admin.user._id, first.id);
    // Generate a genuine signature with an already-expired timestamp. No wall-clock changes or waits.
    const expiredPayload = Buffer.from(JSON.stringify({ actor: String(graph.admin.user._id), target: first.id,
        fingerprint: state.fingerprint, expires: Date.now() - 1 })).toString('base64url');
    const expired = `${expiredPayload}.${deletion.sign(expiredPayload)}`;
    const valid = (await deletion.preview(graph.admin.user._id, first.id)).confirmationToken;
    const snapshot = async () => JSON.stringify({ users: await User.collection.find({}).sort({ _id: 1 }).toArray(),
        memberships: await OrganizationMembership.collection.find({}).sort({ _id: 1 }).toArray(),
        requests: await AccessRequest.collection.find({}).toArray(),
        revocations: await connectionFor('users').collection('userLifecycle').find({ recordKind: 'IDENTITY_REVOCATION' }).toArray() });
    const before = await snapshot();
    for (const [id, confirmationToken] of [[first.id, expired], [second.id, valid], [first.id, `${valid}x`]]) {
        const rejected = await request(`/api/users/${id}`, { token: graph.admin.token, method: 'DELETE', body: { confirmationToken } });
        assert.equal(rejected.status, 409);
        assert.equal(rejected.body.error.code, 'USER_DELETE_STALE_CONFIRMATION');
        truth(await snapshot() === before, 'Rejected confirmation must leave all records unchanged');
    }
    const validDelete = await request(`/api/users/${first.id}`, { token: graph.admin.token, method: 'DELETE', body: { confirmationToken: valid } });
    assert.equal(validDelete.status, 200);
    assert.equal(await rawUser(first.id), null);
});

test('current audit: signed numeric and malformed identity claims fail at HTTP without linking accounts', async () => {
    const graph = await graphWithAdmin();
    const count = await User.countDocuments({});
    for (const value of [1234567, {}, ['0012345'], '123\n456', 'ABC-123']) {
        const token = await signToken({ subject: 'current-invalid-claim', personalNumber: value });
        const result = await request('/api/auth/me', { token });
        assert.equal(result.status, 401);
        assert.equal(result.body.error.code, 'IDENTITY_CLAIMS_INVALID');
        assert.equal(await User.countDocuments({}), count);
    }
    assert.equal((await request('/api/auth/me', { token: graph.admin.token })).body.data.status, 'AUTHORIZED');
});
