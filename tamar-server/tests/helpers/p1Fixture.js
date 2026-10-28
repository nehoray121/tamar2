const { definitions } = require('../../src/infrastructure/database/modelFactory.js');
const { loadModelCatalog } = require('../../src/infrastructure/database/topology.js');
const { createServer } = require('node:http');
const { io: connectSocket } = require('socket.io-client');
const createApp = require('../../src/app.js');
const createServiceContainer = require('../../src/infrastructure/bootstrap/createServiceContainer.js');
const { initializeSocket, closeSocket } = require('../../src/infrastructure/socket/initializeSocket.js');
const { createTestConfig, createVerifier, initializeAuthKeys, signToken } = require('./authFixture.js');
const ticketCustomerFields = require('./ticketCustomerFields.js');
const logger = { info() {}, warn() {}, error() {}, debug() {} };
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function createP1Fixture() {
    await initializeAuthKeys();
    await require('../../src/modules/sla/slaSchemas.js').ensureSlaStorage();
    const config = createTestConfig();
    const services = createServiceContainer({ config, logger });
    services.auth.accessTokenVerifier = createVerifier(config.auth);
    loadModelCatalog();
    const model = (name) => {
        const entry = definitions.get(name);
        if (!entry) throw new Error(`Missing explicit test model binding: ${name}`);
        return entry.exported;
    };
    const system = await model('System').create({ key: 'p1-system', name: 'P1 Synthetic System' });
    const environment = await model('Environment').create({ systemId: system._id, key: 'p1-env', name: 'P1 Environment' });
    const sub = await model('SubEnvironment').create({ systemId: system._id, environmentId: environment._id, key: 'p1-sub', name: 'P1 SubEnvironment' });
    const rooms = [];
    for (const key of ['a', 'b']) rooms.push(await model('Room').create({ systemId: system._id, environmentId: environment._id, subEnvironmentId: sub._id, key: `p1-${key}`, name: `P1 Room ${key}` }));
    const user = async (number) => {
        const canonicalNumber = services.auth.personalNumberService.normalize(number);
        const record = await services.userRepository.create({ displayName: `P1 User ${number}`, isActive: true, personalNumber: canonicalNumber, externalIdentity: { provider: config.auth.providerKey, subject: `p1-${number}` } });
        return { id: String(record._id), token: await signToken({ subject: `p1-${number}`, personalNumber: number }) };
    };
    const admin = await user('980000001');
    const target = await user('980000002');
    const scope = (role, room = rooms[1]) => ({
        systemId: String(system._id),
        ...(role === 'SUPER_ADMIN' ? { scopeType: 'SYSTEM', scopeId: String(system._id) }
            : { environmentId: String(environment._id), ...(role === 'ENVIRONMENT_ADMIN' ? { scopeType: 'ENVIRONMENT', scopeId: String(environment._id) }
                : { subEnvironmentId: String(sub._id), ...(role === 'SYSTEM_ADMIN' ? { scopeType: 'SUB_ENVIRONMENT', scopeId: String(sub._id) }
                    : { scopeType: 'ROOM', scopeId: String(room._id), roomId: String(room._id) }) }) })
    });
    await model('OrganizationMembership').create({ userId: admin.id, role: 'SUPER_ADMIN', ...scope('SUPER_ADMIN'), assignedBy: admin.id });
    const server = createServer(createApp({ config, logger, services }));
    const io = initializeSocket({ httpServer: server, config, logger, services });
    services.realtimePublisher.setIo(io);
    for (const key of ['realtimePublisher', 'assignmentRealtimePublisher', 'transferRealtimePublisher', 'messageRealtimePublisher', 'boardRealtimePublisher']) services.tickets[key].setIo(io);
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const base = `http://127.0.0.1:${server.address().port}`;
    const sockets = [];
    const api = async (actor, url, method = 'GET', body, version) => {
        const response = await fetch(base + url, { method, headers: { Authorization: `Bearer ${actor.token}`, 'Content-Type': 'application/json', ...(version === undefined ? {} : { 'If-Match': String(version) }) }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
        return { status: response.status, body: await response.json() };
    };
    const connect = async (actor = target) => {
        const socket = connectSocket(base, { transports: ['websocket'], auth: { accessToken: actor.token }, reconnection: false, timeout: 2000, extraHeaders: { Origin: config.clientOrigins[0] } });
        sockets.push(socket);
        const events = [];
        socket.onAny((event, payload) => events.push({ event, ticketId: payload?.ticketId }));
        const error = await new Promise((resolve) => { socket.once('connect', () => resolve(null)); socket.once('connect_error', resolve); });
        return { socket, events, error };
    };
    const grant = (role, room, actor = target) => api(admin, `/api/users/${actor.id}/memberships`, 'POST', { role, scope: scope(role, room) });
    const revoke = (membership, actor = target) => api(admin, `/api/users/${actor.id}/memberships/${membership.id}`, 'DELETE', { reason: 'Synthetic P1 revocation' });
    const emit = async (room = rooms[1]) => {
        const response = await api(admin, '/api/tickets', 'POST', { roomId: String(room._id), subject: 'P1 synthetic event', description: 'Isolated regression', priority: 'LOW', fieldValues: ticketCustomerFields() });
        if (response.status !== 201) throw Error(`Ticket creation failed: ${response.status} ${JSON.stringify(response.body)}`);
        await wait(120);
        return response.body.data.id;
    };
    return { config, services, io, server, base, rooms, system, environment, sub, admin, target, api, connect, grant, revoke, emit, scope, wait,
        close: async () => { sockets.forEach((socket) => socket.close()); await closeSocket(io); if (server.listening) await new Promise((resolve) => server.close(resolve)); }
    };
}

module.exports = { createP1Fixture, logger };
