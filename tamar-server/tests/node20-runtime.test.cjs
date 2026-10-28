'use strict';
const assert = require('node:assert/strict');
const { test, before, after } = require('node:test');
const { createServer } = require('node:http');
const { once } = require('node:events');
const mongoose = require('mongoose');
const { io: client } = require('socket.io-client');
const createApp = require('../src/app.js');
const createServices = require('../src/infrastructure/bootstrap/createServiceContainer.js');
const AccessTokenVerifier = require('../src/shared/auth/AccessTokenVerifier.js');
const { initializeSocket, closeSocket } = require('../src/infrastructure/socket/initializeSocket.js');
const fixture = require('./helpers/authFixture.js');
const { loadEnvironment } = require('../src/config/env.js');
const { readCustomerEmailConfig } = require('../src/modules/customerNotifications/config.js');
const logger = { info() {}, warn() {}, error() {}, debug() {} };
const origin = 'https://frontend.example.test';
const deniedOrigin = 'https://unapproved.example.test';
const userId = new mongoose.Types.ObjectId();
let jwksServer, httpServer, io, config, services, url, jwksRequests = 0;
const closeHttp = server => new Promise(resolve => {
    if (!server?.listening) return resolve();
    server.close(resolve); server.closeAllConnections();
});
const start = async (port = 0) => {
    httpServer = createServer(createApp({ config, logger, services }));
    io = initializeSocket({ httpServer, config, logger, services });
    await new Promise(resolve => httpServer.listen(port, '127.0.0.1', resolve));
    url = `http://127.0.0.1:${httpServer.address().port}`;
};
const connect = (options = {}) => new Promise(resolve => {
    const socket = client(url, { transports: ['websocket'], reconnection: false, timeout: 2000,
        extraHeaders: { Origin: origin }, ...options });
    socket.once('connect', () => resolve({ socket }));
    socket.once('connect_error', error => resolve({ socket, error }));
});
before(async () => {
    assert.equal(process.versions.node, '20.11.1');
    await fixture.initializeAuthKeys();
    jwksServer = createServer((request, response) => {
        jwksRequests++;
        response.writeHead(200, { 'Content-Type': 'application/json' });
        response.end(JSON.stringify(fixture.getAuthKeys().jwks));
    });
    await new Promise(resolve => jwksServer.listen(0, '127.0.0.1', resolve));
    config = fixture.createTestConfig(fixture.createAuthConfig({
        jwksUri: `http://127.0.0.1:${jwksServer.address().port}/jwks`
    }));
    config.clientOrigins = [origin];
    config.customerEmail = readCustomerEmailConfig({});
    services = createServices({ config, logger });
    services.auth.accessTokenVerifier = new AccessTokenVerifier({ authConfig: config.auth });
    // Persistence boundaries only are synthetic. JWT, claims, middleware, CORS,
    // Express and Socket.IO run their production implementation.
    services.auth.authenticatedIdentityService.resolveUser = async () => ({ _id: userId, isActive: true });
    services.auth.authenticatedIdentityService.getAuthenticationState = async () => ({ authenticated: true });
    services.scopeResolver.resolveEffectiveAccess = async () => ({ isActive: true, memberships: [
        { role: 'ROOM_USER', roomId: 'approved-room' }
    ] });
    await start();
});
after(async () => { await closeSocket(io); await closeHttp(httpServer); await closeHttp(jwksServer); });

test('cross-origin HTTP preflight allows only the configured frontend and exposes response metadata', async () => {
    const result = await fetch(`${url}/api/auth/me`, { method: 'OPTIONS', headers: {
        Origin: origin, 'Access-Control-Request-Method': 'GET',
        'Access-Control-Request-Headers': 'authorization,content-type'
    } });
    assert.equal(result.status, 204);
    assert.equal(result.headers.get('access-control-allow-origin'), origin);
    assert.match(result.headers.get('access-control-allow-headers'), /authorization/);
    const denied = await fetch(`${url}/api/health`, { headers: { Origin: deniedOrigin } });
    assert.equal(denied.status, 403);
    assert.equal(denied.headers.get('access-control-allow-origin'), null);
    const allowed = await fetch(`${url}/api/health`, { headers: { Origin: origin } });
    assert.equal(allowed.status, 200);
    assert.match(allowed.headers.get('access-control-expose-headers'), /ETag/);
    assert.match(allowed.headers.get('access-control-expose-headers'), /X-Request-Id/);
});

test('HTTP verifies a signed token through remote JWKS and rejects missing or expired tokens', async () => {
    for (const token of [null, 'invalid.token', await fixture.signToken({ expiresIn: 1 })]) {
        const result = await fetch(`${url}/api/auth/me`, { headers: { Origin: origin,
            ...(token ? { Authorization: `Bearer ${token}` } : {}) } });
        assert.equal(result.status, 401);
    }
    const result = await fetch(`${url}/api/auth/me`, { headers: {
        Origin: origin, Authorization: `Bearer ${await fixture.signToken()}`
    } });
    assert.equal(result.status, 200);
    assert.equal(result.headers.get('cache-control'), 'no-store');
    assert.equal((await result.json()).data.authenticated, true);
    assert.ok(jwksRequests > 0);
});

test('readiness fails closed without a MongoDB connection', async () => {
    assert.equal((await fetch(`${url}/api/health/ready`)).status, 503);
});

test('Socket.IO 4.8.3 accepts signed auth over websocket and polling and limits room access', async () => {
    for (const transport of ['websocket', 'polling']) {
        const result = await connect({ transports: [transport], auth: { accessToken: await fixture.signToken() } });
        try {
            assert.equal(result.error, undefined);
            const serverSocket = io.sockets.sockets.get(result.socket.id);
            assert.ok(serverSocket.rooms.has('room:approved-room'));
            assert.equal(serverSocket.rooms.has('room:other-room'), false);
        } finally { result.socket.close(); }
    }
});

test('Socket.IO rejects disallowed origins, missing/expired tokens, query tokens and disabled users', async () => {
    const token = await fixture.signToken();
    for (const options of [
        { auth: { accessToken: token }, extraHeaders: { Origin: deniedOrigin } },
        { auth: {} }, { auth: { accessToken: 'invalid.token' } },
        { auth: { accessToken: await fixture.signToken({ expiresIn: 1 }) } },
        { auth: { accessToken: token }, query: { token } }
    ]) {
        const result = await connect(options);
        try { assert.ok(result.error); assert.equal(result.socket.connected, false); }
        finally { result.socket.close(); }
    }
    const original = services.auth.authenticatedIdentityService.resolveUser;
    services.auth.authenticatedIdentityService.resolveUser = async () => ({ _id: userId, isActive: false });
    try {
        const result = await connect({ auth: { accessToken: token } });
        try { assert.ok(result.error); } finally { result.socket.close(); }
    } finally { services.auth.authenticatedIdentityService.resolveUser = original; }
});

test('Socket.IO reconnects after backend listener restart and verifies token again', async () => {
    let attempts = 0;
    const token = await fixture.signToken();
    const result = await connect({ reconnection: true, reconnectionDelay: 30, reconnectionDelayMax: 100,
        auth: callback => { attempts++; callback({ accessToken: token }); } });
    try {
        assert.equal(result.error, undefined);
        const port = httpServer.address().port;
        const reconnected = once(result.socket, 'connect', { signal: AbortSignal.timeout(5000) });
        await closeSocket(io); await closeHttp(httpServer);
        await start(port);
        await reconnected;
        assert.ok(attempts >= 2);
        assert.ok(io.sockets.sockets.get(result.socket.id).rooms.has('room:approved-room'));
    } finally { result.socket.close(); }
});

test('SLA and email worker start/stop drain in-flight work; new instances restart cleanly', async () => {
    const SlaWorker = require('../src/modules/sla/SlaWorker.js');
    const EmailWorker = require('../src/modules/customerNotifications/CustomerNotificationWorker.js');
    for (let restart = 0; restart < 2; restart++) {
        let release, completed = false;
        const sla = new SlaWorker({ logger, environmentId: new mongoose.Types.ObjectId() });
        sla.runOnce = () => new Promise(resolve => { release = () => { completed = true; resolve(); }; });
        sla.start(); sla.start();
        const stopping = sla.stop();
        assert.equal(completed, false); release(); await stopping;
        assert.equal(sla.stopped, true);
        let closed = false;
        const email = new EmailWorker({ config: readCustomerEmailConfig({}), logger,
            transport: { close() { closed = true; } } });
        email.cycle = () => new Promise(resolve => { release = resolve; });
        email.start(); email.start();
        const stopped = email.stop(); release(); await stopped;
        assert.equal(email.stopped, true); assert.equal(email.timer, null); assert.equal(closed, true);
    }
});

test('transaction runner propagates the same session across database context and always closes it', async t => {
    const Runner = require('../src/infrastructure/database/MongoTransactionRunner.js');
    const factory = require('../src/infrastructure/database/modelFactory.js');
    let ended = 0;
    const session = { withTransaction: async work => work(), endSession: async () => { ended++; } };
    t.mock.method(mongoose, 'startSession', async () => session);
    assert.equal(await new Runner().run(async actual => {
        assert.equal(actual, session); assert.equal(factory.getDatabaseContext().session, session); return 42;
    }), 42);
    await assert.rejects(new Runner().run(async () => { throw new Error('rollback'); }), /rollback/);
    assert.equal(ended, 2);
});

test('production origins reject wildcard, HTTP and loopback; email is disabled by default', () => {
    const source = { NODE_ENV: 'production', PORT: '4000', CLIENT_ORIGINS: origin,
        MONGODB_URI: 'mongodb://replica.example.test/?replicaSet=rs-test', MONGODB_DATABASE: 'tamar_management',
        LOG_LEVEL: 'error', AUTH_MODE: 'access_token', SSO_ISSUER: 'https://sso.example.test/',
        SSO_AUDIENCE: 'api://test', SSO_JWKS_URI: 'https://sso.example.test/jwks', SSO_PROVIDER_KEY: 'test-sso',
        SSO_ALLOWED_ALGORITHMS: 'RS256', SSO_PERSONAL_NUMBER_CLAIM: 'personal_number', IDENTITY_SIGNING_KEY: 'x'.repeat(32) };
    assert.equal(loadEnvironment({ source, loadDotenv: false }).customerEmail.mode, 'disabled');
    for (const value of ['*', 'http://frontend.example.test', 'https://localhost', 'https://127.0.0.1']) {
        assert.throws(() => loadEnvironment({ source: { ...source, CLIENT_ORIGINS: value }, loadDotenv: false }));
    }
});

test('identifier validation preserves rejection of numeric IDs after Mongoose compatibility change', () => {
    const { assertObjectId } = require('../src/shared/auth/policy/validators.js');
    assert.throws(() => assertObjectId(123, 'scopeId'));
    assert.doesNotThrow(() => assertObjectId(new mongoose.Types.ObjectId(), 'scopeId'));
});

test('actual server entrypoint starts and shuts down under Node 20.11.1 with persistence explicitly stubbed', async () => {
    const { fork } = require('node:child_process');
    const path = require('node:path');
    const probe = createServer();
    await new Promise(resolve => probe.listen(0, '127.0.0.1', resolve));
    const port = probe.address().port;
    await closeHttp(probe);
    const env = { ...process.env, NODE_ENV: 'production', PORT: String(port), CLIENT_ORIGINS: origin,
        MONGODB_URI: 'mongodb://unreachable.example.test/?replicaSet=fixture', MONGODB_DATABASE: 'tamar_management',
        LOG_LEVEL: 'info', AUTH_MODE: 'access_token', TAMAR_AUTH_MODE: 'organizational-sso',
        SSO_ISSUER: 'https://sso.example.test/', SSO_AUDIENCE: 'api://test', SSO_JWKS_URI: 'https://sso.example.test/jwks',
        SSO_PROVIDER_KEY: 'test-sso', SSO_ALLOWED_ALGORITHMS: 'RS256', SSO_PERSONAL_NUMBER_CLAIM: 'personal_number',
        IDENTITY_SIGNING_KEY: 'x'.repeat(32), CUSTOMER_EMAIL_MODE: 'disabled', TAMAR_SLA_WORKER_MODE: 'embedded' };
    delete env.NODE_OPTIONS; delete env.TEST_MONGODB_URI; delete env.TAMAR_TEST_OWNERSHIP;
    const child = fork(path.resolve(__dirname, '../src/server.js'), [], { env, silent: true,
        execArgv: ['--require', path.resolve(__dirname, 'helpers/startup-without-database.cjs')] });
    let log = '';
    child.stdout.on('data', chunk => { log += chunk; });
    child.stderr.on('data', chunk => { log += chunk; });
    const messages = [];
    child.on('message', message => messages.push(message.fixture));
    const exited = once(child, 'exit');
    try {
        const deadline = Date.now() + 5000;
        while (!log.includes('server.listening')) {
            if (child.exitCode !== null || Date.now() > deadline) throw new Error(`Startup fixture failed: ${log}`);
            await new Promise(resolve => setTimeout(resolve, 20));
        }
        assert.equal((await fetch(`http://127.0.0.1:${port}/api/health`)).status, 200);
        assert.match(log, /customer_email.runtime.ready/);
        assert.match(log, /sla.runtime.ready/);
        child.send({ type: 'system:smoke-shutdown' });
        const result = await Promise.race([exited, new Promise((_, reject) => {
            const timer = setTimeout(() => reject(new Error('Shutdown fixture timed out')), 12000); timer.unref();
        })]);
        assert.equal(result[0], 0);
        assert.match(log, /shutdown.completed/);
        assert.deepEqual(messages, ['database-connect-stub', 'database-disconnect-stub']);
    } finally { if (child.exitCode === null) { child.kill(); await exited; } }
});
