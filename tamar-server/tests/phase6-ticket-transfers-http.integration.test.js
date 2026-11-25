const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { createDefaultRoomSettings } = require('../src/modules/settings/services/defaultRoomSettings.js');
const ticketCustomerFields = require('./helpers/ticketCustomerFields.js');
const { after, before, beforeEach, test } = require('node:test');
const createApp = require('../src/app.js');
const { ROLES, SCOPE_TYPES } = require('../src/shared/auth/policy/constants.js');
const createServiceContainer = require('../src/infrastructure/bootstrap/createServiceContainer.js');
const {
    clearTestCollections, connectTestDatabase, dropAndDisconnectTestDatabase
} = require('./helpers/testDatabase.js');
const {
    createTestConfig, createVerifier, initializeAuthKeys, signToken
} = require('./helpers/authFixture.js');

const logger = { info() {}, warn() {}, error() {}, debug() {} };
let config;
let services;
let server;
let baseUrl;
let counter = 0;
const requestJson = async (path, { token, method = 'GET', body, headers = {} } = {}) => {
    const response = await fetch(`${baseUrl}${path}`, {
        method,
        headers: {
            ...(token ? { Authorization: `Bearer ${token}` } : {}),
            ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
            ...headers
        },
        ...(body !== undefined ? { body: JSON.stringify(body) } : {})
    });
    return { response, body: await response.json() };
};
const addMembership = (user, role, graph) => {
    const environmentOnly = role === ROLES.ENVIRONMENT_ADMIN;
    return services.membershipRepository.create({
        userId: user._id, role,
        scopeType: environmentOnly ? SCOPE_TYPES.ENVIRONMENT : SCOPE_TYPES.ROOM,
        scopeId: environmentOnly ? graph.environment._id : graph.room._id,
        systemId: graph.system._id, environmentId: graph.environment._id,
        ...(!environmentOnly && { subEnvironmentId: graph.subEnvironment._id, roomId: graph.room._id }),
        isActive: true, assignedBy: user._id
    });
};
const createIdentity = async (name, role, graph) => {
    counter += 1;
    const subject = `phase6-http-${counter}`;
    const personalNumber = `8${String(counter).padStart(6, '0')}`;
    const canonicalNumber = services.auth.personalNumberService.normalize(personalNumber);
    const user = await services.userRepository.create({
        externalIdentity: { provider: config.auth.providerKey, subject },
        personalNumber: canonicalNumber,
        displayName: name,
        email: `${subject}@example.test`,
        isActive: true
    });
    await addMembership(user, role, graph);
    return { user, token: await signToken({ subject, personalNumber, displayName: name }) };
};
const fixture = async ({ crossEnvironment = false } = {}) => {
    counter += 1;
    const management = services.organization.managementService;
    const system = await management.createSystem({ key: `P6HTTP${counter}`, name: 'HTTP System' });
    const environment = await management.createEnvironment({
        systemId: system._id, key: `p6-http-env-${counter}`, name: 'Environment'
    });
    const subEnvironment = await management.createSubEnvironment({
        systemId: system._id, environmentId: environment._id,
        key: `p6-http-sub-${counter}`, name: 'SubEnvironment'
    });
    const sourceRoom = await management.createRoom({
        systemId: system._id, environmentId: environment._id, subEnvironmentId: subEnvironment._id,
        key: `p6-http-source-${counter}`, name: 'Source Room'
    });
    const destinationEnvironment = crossEnvironment ? await management.createEnvironment({
        systemId: system._id, key: `p6-http-remote-${counter}`, name: 'Remote Environment'
    }) : environment;
    const destinationSub = crossEnvironment ? await management.createSubEnvironment({
        systemId: system._id, environmentId: destinationEnvironment._id,
        key: `p6-http-remote-sub-${counter}`, name: 'Remote SubEnvironment'
    }) : subEnvironment;
    const destinationRoom = await management.createRoom({
        systemId: system._id, environmentId: destinationEnvironment._id, subEnvironmentId: destinationSub._id,
        key: `p6-http-destination-${counter}`, name: 'Destination Room'
    });
    const sourceGraph = { system, environment, subEnvironment, room: sourceRoom };
    const destinationGraph = { system, environment: destinationEnvironment, subEnvironment: destinationSub, room: destinationRoom };
    const source = await createIdentity('HTTP Source Manager', ROLES.ROOM_MANAGER, sourceGraph);
    const destination = await createIdentity('HTTP Destination Manager', ROLES.ROOM_MANAGER, destinationGraph);
    const created = await requestJson('/api/tickets', {
        token: source.token,
        method: 'POST',
        body: {
            roomId: String(sourceRoom._id), subject: 'HTTP transfer ticket',
            description: 'Transfer endpoint coverage', priority: 'MEDIUM', fieldValues: ticketCustomerFields()
        }
    });
    assert.equal(created.response.status, 201, JSON.stringify(created.body));
    return { sourceGraph, destinationGraph, source, destination, ticket: created.body.data };
};

before(async () => {
    await initializeAuthKeys();
    await connectTestDatabase();
    config = createTestConfig();
    services = createServiceContainer({ config, logger });
    services.auth.accessTokenVerifier = createVerifier(config.auth);
    server = createApp({ config, logger, services }).listen(0, '127.0.0.1');
    await new Promise((resolve) => server.once('listening', resolve));
    baseUrl = `http://127.0.0.1:${server.address().port}`;
});
beforeEach(clearTestCollections);
after(async () => {
    await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
    await dropAndDisconnectTestDatabase();
});

test('all Transfer endpoints require an authenticated active membership', async () => {
    const id = '507f1f77bcf86cd799439011';
    for (const [method, path, body] of [
        ['POST', `/api/tickets/${id}/transfers`, { destinationRoomId: id, reason: 'Valid reason' }],
        ['GET', `/api/tickets/${id}/transfers`],
        ['GET', `/api/tickets/${id}/transfer-targets`],
        ['GET', `/api/tickets/${id}/transfer-targets/${id}/settings`],
        ['GET', '/api/ticket-transfers'],
        ['GET', `/api/ticket-transfers/${id}`],
        ['POST', `/api/ticket-transfers/${id}/accept`, {}],
        ['POST', `/api/ticket-transfers/${id}/cancel`, { reason: 'Valid reason' }]
    ]) {
        const result = await requestJson(path, { method, body });
        assert.equal(result.response.status, 401, `${method} ${path}`);
        assert.equal(result.body.error.code, 'AUTHENTICATION_REQUIRED');
    }
});

test('existing transfer exposes a scoped form and saves answers atomically with reversible source data', async () => {
    const { sourceGraph, destinationGraph, source, destination } = await fixture({ crossEnvironment: true });
    const sender = await createIdentity('Source-only Room User', ROLES.ROOM_USER, sourceGraph);
    const sourceId = String(sourceGraph.room._id);
    const destinationId = String(destinationGraph.room._id);
    const settings = createDefaultRoomSettings(destinationId);
    settings.fields = [
        { id: 'shared', name: 'Destination route', type: 'select', options: ['urgent', 'normal'], defaultValue: 'normal', required: true },
        { id: 'details', name: 'Route details', type: 'select', options: ['equipment'], parentId: 'shared',
            dependencyMap: { urgent: ['equipment'], normal: [] }, required: true },
        { id: 'reportedAt', name: 'Reported at', type: 'time', defaultValue: '09:30', required: true },
        { id: 'treatment', name: 'Treatment', type: 'select', options: ['reviewed'], required: true },
        { id: 'hiddenTarget', name: 'Hidden target field', type: 'text', visible: false }
    ];
    await services.settingsService.save(destination.user._id, destinationId, 0, settings);
    const input = ticketCustomerFields({ shared: 'Source text', originalOnly: 'Source-only answer' });
    const create = (roomId, token, fieldValues) => requestJson('/api/tickets', {
        method: 'POST', token, body: { roomId, subject: 'Transfer form coverage', description: 'Original description', priority: 'LOW', fieldValues }
    });
    const original = await create(sourceId, source.token, input);
    assert.equal(original.response.status, 201, JSON.stringify(original.body));
    const ticket = original.body.data;
    const foreign = await create(destinationId, destination.token,
        ticketCustomerFields({ shared: 'normal', reportedAt: '09:30' }));
    assert.equal(foreign.response.status, 201, JSON.stringify(foreign.body));
    const targetPath = (roomId, id = ticket.id) => `/api/tickets/${id}/transfer-targets/${roomId}/settings`;
    const form = await requestJson(targetPath(destinationId), { token: sender.token });
    assert.equal(form.response.status, 200, JSON.stringify(form.body));
    assert.equal(form.response.headers.get('cache-control'), 'no-store');
    assert.equal(form.body.data.value.roomId, destinationId);
    assert.deepEqual(form.body.data.value.fields.map(field => field.id), ['shared', 'details', 'reportedAt', 'treatment']);
    assert.equal(form.body.data.value.fields[2].defaultValue, '09:30');
    assert.equal(form.body.data.value.general.duplicateWarning, undefined);
    assert.equal(form.body.data.capabilities, undefined);
    assert.equal((await requestJson(targetPath(sourceId), { token: sender.token })).response.status, 409);
    assert.equal((await requestJson(targetPath(destinationId), { token: destination.token })).response.status, 404);
    assert.equal((await requestJson(targetPath(sourceId, foreign.body.data.id), { token: sender.token })).response.status, 404);
    assert.equal((await requestJson(`/api/tickets/${foreign.body.data.id}`, { token: sender.token })).response.status, 404);
    assert.ok([403, 404].includes((await requestJson(`/api/settings/rooms/${destinationId}`, { token: sender.token })).response.status));

    const send = (fieldValues, version = ticket.version) => requestJson(`/api/tickets/${ticket.id}/transfers`, {
        method: 'POST', token: sender.token, headers: { 'If-Match': String(version) },
        body: { destinationRoomId: destinationId, reason: 'Destination form test', fieldValues }
    });
    const answers = ticketCustomerFields({ shared: 'urgent', details: 'equipment', reportedAt: '09:30', treatment: 'reviewed' });
    for (const invalid of [{ ...answers, details: '' }, { ...answers, reportedAt: '25:00' }, { ...answers, hiddenTarget: 'denied' }]) {
        assert.equal((await send(invalid)).response.status, 400);
    }
    const attempts = await Promise.all([send(answers), send(answers)]);
    assert.deepEqual(attempts.map(result => result.response.status).sort(), [201, 409]);
    const { ticket: pending, transfer } = attempts.find(result => result.response.status === 201).body.data;
    assert.deepEqual(pending.fieldValues, { ...input, ...answers });
    assert.equal(pending.description, ticket.description);
    assert.equal(pending.priority, ticket.priority);
    assert.equal((await requestJson(targetPath(destinationId), { token: sender.token })).response.status, 409);

    const resolve = (id, action, version, body = {}) => requestJson(`/api/ticket-transfers/${id}/${action}`, {
        method: 'POST', token: destination.token, headers: { 'If-Match': String(version) }, body
    });
    const cancelled = await resolve(transfer.id, 'cancel', pending.version, { reason: 'Return to source' });
    assert.equal(cancelled.response.status, 200, JSON.stringify(cancelled.body));
    assert.equal(cancelled.body.data.ticket.currentRoomId, sourceId);
    assert.deepEqual(cancelled.body.data.ticket.fieldValues, input);

    const reSent = await send(answers, cancelled.body.data.ticket.version);
    assert.equal(reSent.response.status, 201, JSON.stringify(reSent.body));
    const accepted = await resolve(reSent.body.data.transfer.id, 'accept', reSent.body.data.ticket.version);
    assert.equal(accepted.response.status, 200, JSON.stringify(accepted.body));
    assert.deepEqual(accepted.body.data.ticket.fieldValues, { ...input, ...answers });
    const history = await requestJson(`/api/tickets/${ticket.id}/history`, { token: sender.token });
    assert.equal(history.response.status, 200);
    const lastSend = history.body.data.items.find(row => row.versionAfter === reSent.body.data.ticket.version
        && row.changes?.fieldValues);
    assert.deepEqual(lastSend?.changes.fieldValues.before, input);
});

test('new inquiry uses authorized destination settings and queues the ticket over HTTP', async () => {
    const { source, destination, sourceGraph, destinationGraph } = await fixture({ crossEnvironment: true });
    const roomId = String(sourceGraph.room._id);
    const destinationRoomId = String(destinationGraph.room._id);
    const settingsPath = id => `/api/settings/rooms/${id}`;
    const sourceSettings = createDefaultRoomSettings(roomId);
    sourceSettings.fields = [{ id: 'sourceOnly', name: 'Source category', type: 'text', required: true }];
    const targetSettings = createDefaultRoomSettings(destinationRoomId);
    targetSettings.fields = [
        { id: 'route', name: 'Route', type: 'select', options: ['urgent', 'normal'], required: true },
        { id: 'reason', name: 'Reason', type: 'select', options: ['equipment'], required: true, parentId: 'route',
            dependencyMap: { urgent: ['equipment'], normal: [] } },
        { id: 'reportedAt', name: 'Reported at', type: 'time', required: true },
        { id: 'hiddenTarget', name: 'Hidden target field', type: 'text', visible: false }
    ];
    for (const [id, value, token] of [[roomId, sourceSettings, source.token], [destinationRoomId, targetSettings, destination.token]]) {
        const saved = await requestJson(settingsPath(id), { method: 'PUT', token, headers: { 'If-Match': '0' }, body: { value } });
        assert.equal(saved.response.status, 200, JSON.stringify(saved.body));
    }
    const sender = await createIdentity('HTTP Room User', ROLES.ROOM_USER, sourceGraph);
    const environmentAdmin = await createIdentity('HTTP Environment Admin', ROLES.ENVIRONMENT_ADMIN, sourceGraph);
    const catalogPath = '/api/tickets/creation-targets';
    const formPath = id => `${catalogPath}/${id}/settings?roomId=${roomId}`;
    const { managementService: management, roomRepository } = services.organization;
    const inactive = await management.createRoom({
        systemId: destinationGraph.system._id, environmentId: destinationGraph.environment._id,
        subEnvironmentId: destinationGraph.subEnvironment._id, key: 'inactive-choice', name: 'Inactive choice'
    });
    await roomRepository.updateById(inactive._id, { isActive: false });
    const dormantEnv = await management.createEnvironment({
        systemId: sourceGraph.system._id, key: 'disabled-environment', name: 'Inactive environment'
    });
    await services.organization.environmentRepository.updateById(dormantEnv._id, { isActive: false });
    const catalog = await requestJson(`${catalogPath}?roomId=${roomId}`, { token: sender.token });
    assert.equal(catalog.response.status, 200, JSON.stringify(catalog.body));
    assert.equal(catalog.response.headers.get('cache-control'), 'no-store');
    const adminCatalog = await requestJson(`${catalogPath}?roomId=${roomId}`, { token: environmentAdmin.token });
    assert.equal(adminCatalog.response.status, 200, JSON.stringify(adminCatalog.body));
    assert.deepEqual(adminCatalog.body.data, catalog.body.data);
    assert.deepEqual(new Set(catalog.body.data.rooms.map(room => room.id)), new Set([roomId, destinationRoomId]));
    assert.ok(catalog.body.data.environments.some(row => row.id === String(destinationGraph.environment._id)));
    assert.ok(catalog.body.data.subEnvironments.some(row => row.id === String(destinationGraph.subEnvironment._id)));
    assert.ok(!catalog.body.data.environments.some(row => row.id === String(dormantEnv._id)));
    const deniedCatalog = await requestJson(`${catalogPath}?roomId=${destinationRoomId}`, { token: sender.token });
    assert.equal(deniedCatalog.response.status, 403);
    assert.equal((await requestJson(`${catalogPath}?roomId=${roomId}`)).response.status, 401);

    const fetched = await requestJson(formPath(destinationRoomId), { token: sender.token });
    assert.equal(fetched.response.status, 200, JSON.stringify(fetched.body));
    assert.deepEqual(Object.keys(fetched.body.data.value).sort(), ['fields', 'general', 'roomId']);
    assert.deepEqual(fetched.body.data.value.fields.map(field => field.id), ['route', 'reason', 'reportedAt']);
    assert.equal(Object.hasOwn(fetched.body.data.value.general, 'automaticAssignmentEnabled'), false);
    assert.equal(Object.hasOwn(fetched.body.data, 'capabilities'), false);
    assert.equal((await requestJson(formPath(inactive._id), { token: sender.token })).response.status, 409);

    const otherTicket = await requestJson('/api/tickets', { token: destination.token, method: 'POST', body: {
        roomId: destinationRoomId, subject: 'Existing private ticket', description: 'Private ticket content', priority: 'LOW',
        fieldValues: { ...ticketCustomerFields(), route: 'normal', reportedAt: '09:30' }
    } });
    assert.equal(otherTicket.response.status, 201, JSON.stringify(otherTicket.body));
    const assertDestinationStillPrivate = async () => {
        for (const [path, options] of [
            [settingsPath(destinationRoomId), {}],
            [settingsPath(destinationRoomId), { method: 'PUT', headers: { 'If-Match': '1' }, body: { value: targetSettings } }],
            [`/api/tickets/${otherTicket.body.data.id}`, {}],
            [`/api/tickets/${otherTicket.body.data.id}/assignable-users`, {}]
        ]) {
            const denied = await requestJson(path, { token: sender.token, ...options });
            assert.ok([403, 404].includes(denied.response.status), JSON.stringify(denied.body));
        }
    };
    await assertDestinationStillPrivate();
    const input = {
        roomId, destinationRoomId, clientRequestId: randomUUID(), subject: 'Different room configuration',
        description: 'Ticket created through the public API', priority: 'HIGH',
        fieldValues: { ...ticketCustomerFields(), route: 'urgent', reason: 'equipment', reportedAt: '09:30' }
    };
    const create = (fieldValues, target = destinationRoomId) => requestJson('/api/tickets', {
        token: sender.token, method: 'POST', body: { ...input, destinationRoomId: target, fieldValues }
    });
    for (const [target, status] of [[String(inactive._id), 409], ['f'.repeat(24), 404]]) {
        const unavailable = await create(input.fieldValues, target);
        assert.equal(unavailable.response.status, status, JSON.stringify(unavailable.body));
    }
    for (const invalid of [
        { ...input.fieldValues, sourceOnly: 'foreign' },
        { ...input.fieldValues, hiddenTarget: 'outside creation' },
        { ...input.fieldValues, reason: '' },
        { ...input.fieldValues, route: 'unknown' },
        { ...input.fieldValues, reportedAt: '25:55' }
    ]) {
        const rejected = await create(invalid);
        assert.equal(rejected.response.status, 400, JSON.stringify(rejected.body));
        assert.ok(rejected.body.error.fieldErrors);
    }

    const created = await create(input.fieldValues);
    assert.equal(created.response.status, 201, JSON.stringify(created.body));
    const ticket = created.body.data;
    assert.equal(ticket.originalRoomId, roomId);
    assert.equal(ticket.currentRoomId, destinationRoomId);
    assert.equal(Object.hasOwn(ticket.fieldValues, 'sourceOnly'), false);
    await assertDestinationStillPrivate();

    const incoming = await requestJson('/api/ticket-transfers?direction=INCOMING', { token: destination.token });
    const entry = incoming.body.data.items.find(item => item.transfer.ticketId === ticket.id);
    assert.ok(entry, JSON.stringify(incoming.body));
    const transfer = entry.transfer;
    const detail = await requestJson(`/api/tickets/${ticket.id}`, { token: destination.token });
    assert.equal(transfer.destinationRoomId, destinationRoomId);
    const accepted = await requestJson(`/api/ticket-transfers/${transfer.id}/accept`, {
        token: destination.token, method: 'POST', headers: { 'If-Match': String(detail.body.data.version) }, body: {}
    });
    assert.equal(accepted.response.status, 200, JSON.stringify(accepted.body));
    assert.equal(accepted.body.data.ticket.currentRoomId, destinationRoomId);
});

test('initiation requires If-Match, strict input and returns pending Transfer with ETag', async () => {
    const data = await fixture();
    const path = `/api/tickets/${data.ticket.id}/transfers`;
    const input = { destinationRoomId: String(data.destinationGraph.room._id), reason: 'HTTP handoff reason' };
    const missing = await requestJson(path, { token: data.source.token, method: 'POST', body: input });
    assert.equal(missing.response.status, 428);
    const protectedField = await requestJson(path, {
        token: data.source.token, method: 'POST', headers: { 'If-Match': '1' },
        body: { ...input, status: 'ACCEPTED' }
    });
    assert.equal(protectedField.response.status, 400);
    const created = await requestJson(path, {
        token: data.source.token, method: 'POST', headers: { 'If-Match': '"1"' }, body: input
    });
    assert.equal(created.response.status, 201);
    assert.equal(created.response.headers.get('etag'), '"2"');
    assert.equal(created.body.data.transfer.status, 'PENDING_ACCEPTANCE');
    assert.equal(created.body.data.transfer.externalState, 'PENDING');
    assert.equal(created.body.data.ticket.currentRoomId, String(data.destinationGraph.room._id));
    assert.equal(created.body.data.ticket.capabilities.canEdit, false);
    assert.equal(created.response.headers.get('cache-control'), 'no-store');
});

test('targets, incoming/outgoing lists, detail and Ticket transfer history use real persisted data', async () => {
    const data = await fixture();
    const targets = await requestJson(`/api/tickets/${data.ticket.id}/transfer-targets`, { token: data.source.token });
    assert.equal(targets.response.status, 200);
    assert.equal(targets.body.data.items.length, 1);
    assert.equal(targets.body.data.items[0].id, String(data.destinationGraph.room._id));
    const initiated = await requestJson(`/api/tickets/${data.ticket.id}/transfers`, {
        token: data.source.token, method: 'POST', headers: { 'If-Match': '1' },
        body: { destinationRoomId: String(data.destinationGraph.room._id), reason: 'HTTP query coverage' }
    });
    const transferId = initiated.body.data.transfer.id;
    const incoming = await requestJson('/api/ticket-transfers?direction=INCOMING', { token: data.destination.token });
    const outgoing = await requestJson('/api/ticket-transfers?direction=OUTGOING', { token: data.source.token });
    const detail = await requestJson(`/api/ticket-transfers/${transferId}`, { token: data.destination.token });
    const history = await requestJson(`/api/tickets/${data.ticket.id}/transfers`, { token: data.source.token });
    assert.equal(incoming.body.data.items.length, 1);
    assert.equal(outgoing.body.data.items.length, 1);
    assert.equal(detail.body.data.transfer.id, transferId);
    assert.equal(detail.body.data.sourceRoom.id, String(data.sourceGraph.room._id));
    assert.equal(history.body.data.items.length, 1);
    assert.equal(history.body.data.items[0].sequence, 1);
});

test('receiving manager accepts with optimistic concurrency and terminal replay is rejected', async () => {
    const data = await fixture();
    const initiated = await requestJson(`/api/tickets/${data.ticket.id}/transfers`, {
        token: data.source.token, method: 'POST', headers: { 'If-Match': '1' },
        body: { destinationRoomId: String(data.destinationGraph.room._id), reason: 'Accept through HTTP' }
    });
    const path = `/api/ticket-transfers/${initiated.body.data.transfer.id}/accept`;
    const stale = await requestJson(path, {
        token: data.destination.token, method: 'POST', headers: { 'If-Match': '1' }, body: {}
    });
    assert.equal(stale.response.status, 409);
    assert.equal(stale.body.error.code, 'VERSION_CONFLICT');
    const accepted = await requestJson(path, {
        token: data.destination.token, method: 'POST', headers: { 'If-Match': '2' }, body: {}
    });
    assert.equal(accepted.response.status, 200);
    assert.equal(accepted.response.headers.get('etag'), '"3"');
    assert.equal(accepted.body.data.transfer.status, 'ACCEPTED');
    assert.equal(accepted.body.data.transfer.externalState, 'PROCESSING');
    assert.equal(accepted.body.data.ticket.activeTransferId, null);
    const replay = await requestJson(path, {
        token: data.destination.token, method: 'POST', headers: { 'If-Match': '3' }, body: {}
    });
    assert.equal(replay.response.status, 409);
    assert.equal(replay.body.error.code, 'TRANSFER_NOT_PENDING');
});

test('receiving manager cancels with a required reason and ownership returns to source', async () => {
    const data = await fixture();
    const initiated = await requestJson(`/api/tickets/${data.ticket.id}/transfers`, {
        token: data.source.token, method: 'POST', headers: { 'If-Match': '1' },
        body: { destinationRoomId: String(data.destinationGraph.room._id), reason: 'Cancellation HTTP setup' }
    });
    const path = `/api/ticket-transfers/${initiated.body.data.transfer.id}/cancel`;
    const invalid = await requestJson(path, {
        token: data.destination.token, method: 'POST', headers: { 'If-Match': '2' }, body: { reason: 'x' }
    });
    assert.equal(invalid.response.status, 400);
    assert.equal(invalid.body.error.code, 'INVALID_CANCELLATION_REASON');
    const cancelled = await requestJson(path, {
        token: data.destination.token, method: 'POST', headers: { 'If-Match': '2' },
        body: { reason: 'Destination cannot continue handling' }
    });
    assert.equal(cancelled.response.status, 200);
    assert.equal(cancelled.response.headers.get('etag'), '"3"');
    assert.equal(cancelled.body.data.transfer.status, 'CANCELLED');
    assert.equal(cancelled.body.data.ticket.currentRoomId, String(data.sourceGraph.room._id));
});

test('unknown and unsafe transfer query values are rejected without broad enumeration', async () => {
    const data = await fixture();
    for (const query of [
        'unknown=value', 'direction=SIDEWAYS', 'limit=101',
        'initiatedFrom=2026-07-20T00%3A00%3A00Z&initiatedTo=2026-07-19T00%3A00%3A00Z'
    ]) {
        const result = await requestJson(`/api/ticket-transfers?${query}`, { token: data.source.token });
        assert.equal(result.response.status, 400, query);
    }
});
