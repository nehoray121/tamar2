'use strict';
const assert = require('node:assert/strict');
const { randomUUID, createPublicKey } = require('node:crypto');
const { once } = require('node:events');
const fs = require('node:fs');
const http = require('node:http');
const https = require('node:https');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { io: socketClient } = require('../../tamar-server/node_modules/socket.io-client');
const { startProductionBrowser } = require('./production-browser-runtime.cjs');
const { expect, id, navigateThroughSidebar } = require('./acceptance-browser-runtime.cjs');
const fixtureApi = require('./fixture.cjs');
const { signToken, createVerifier, getAuthKeys, ISSUER, AUDIENCE, HMAC_KEY } = require('../../tamar-server/tests/helpers/authFixture.js');
const { loadEnvironment } = require('../../tamar-server/src/config/env.js');
const createApp = require('../../tamar-server/src/app.js');
const createServiceContainer = require('../../tamar-server/src/infrastructure/bootstrap/createServiceContainer.js');
const { initializeSocket, closeSocket } = require('../../tamar-server/src/infrastructure/socket/initializeSocket.js');
const customerFields = require('../../tamar-server/tests/helpers/ticketCustomerFields.js');

const output = process.env.TAMAR_ITZI_TEST_OUTPUT;
const report = { pageErrors: [], api: [], checks: [], organizationalEnvironment: 'synthetic' };
const profileNumber = '0012345';
const authPath = '/api/auth/me';
const credentials = ['authorization', 'x-tamar-personal-number', 'x-tamar-personal-number-encoded'];
const responseFor = (page, pathname, method = 'GET') => page.waitForResponse(response =>
    new URL(response.url()).pathname === pathname && response.request().method() === method);
const destination = room => '/#/dashboard?roomId=' + id(room);
const dashboard = page => page.locator('.dashboard-page-v4b');
const read = async (response, status) => {
    const body = await response.json();
    assert.equal(response.status(), status, JSON.stringify(body.error));
    return body.data;
};
const record = (check, evidence) => {
    report.checks.push({ check, evidence });
    console.log('PASS ' + check);
};

const productionEnv = () => ({
    NODE_ENV: 'production', PORT: '4000', CLIENT_ORIGINS: 'https://sharepoint-fixture.invalid',
    LOG_LEVEL: 'error', MONGODB_URI: process.env.TEST_MONGODB_URI, MONGODB_DATABASE: 'tamar_management',
    IDENTITY_SIGNING_KEY: HMAC_KEY, ITZI_ENABLED: 'false', AUTH_MODE: 'sharepoint', SHAREPOINT_IDENTITY_SOURCE: 'gateway',
    SSO_ISSUER: ISSUER, SSO_AUDIENCE: AUDIENCE, SSO_JWKS_URI: 'https://sso.test.example/jwks',
    SSO_PROVIDER_KEY: 'test-sso', SSO_ALLOWED_ALGORITHMS: 'RS256', SSO_PERSONAL_NUMBER_CLAIM: 'personal_number'
});

async function listen(server) {
    await new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(0, '127.0.0.1', resolve);
    });
    return server.address().port;
}

const close = server => new Promise(resolve => {
    server.close(resolve);
    server.closeAllConnections();
});

async function startSignedBackend(env) {
    const parsed = loadEnvironment({ source: productionEnv(), loadDotenv: false });
    const config = { ...parsed, clientOrigins: [...parsed.clientOrigins] };
    const logger = env.runtime.logger;
    const services = createServiceContainer({ config, logger });
    services.auth.accessTokenVerifier = createVerifier(config.auth);
    const server = http.createServer(createApp({ config, logger, services }));
    const io = initializeSocket({ httpServer: server, config, logger, services });
    return { config, io, services, baseUrl: 'http://127.0.0.1:' + await listen(server) };
}

async function startTlsProxy() {
    const key = path.join(output, 'synthetic-loopback.key');
    const cert = path.join(output, 'synthetic-loopback.crt');
    execFileSync('C:/Program Files/Git/usr/bin/openssl.exe', [
        'req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', key, '-out', cert,
        '-days', '1', '-subj', '/CN=127.0.0.1', '-addext', 'subjectAltName=IP:127.0.0.1'
    ], { windowsHide: true, stdio: 'ignore' });
    const edge = { sessions: new Map() };
    const routesToBackend = url => url.startsWith('/api/') || url.startsWith('/socket.io/');
    const upstreamOptions = (req, target) => {
        const headers = { ...req.headers, host: target.host };
        const browserCredentials = credentials.filter(name => Object.hasOwn(headers, name));
        for (const name of credentials) delete headers[name];
        // The simulated organizational session is resolved only at the edge.
        const session = /(?:^|;\s*)tamar_fixture_session=([^;]+)/u.exec(headers.cookie || '')?.[1];
        if (!edge.forwardSessionCookie) delete headers.cookie;
        const token = edge.sessions.get(session);
        if (token && routesToBackend(req.url)) headers.authorization = 'Bearer ' + token;
        return { options: { method: req.method, headers }, browserCredentials };
    };
    const server = https.createServer({ key: fs.readFileSync(key), cert: fs.readFileSync(cert) }, (req, res) => {
        const base = routesToBackend(req.url) ? edge.backend : edge.front;
        const target = new URL(req.url, base);
        const { options, browserCredentials } = upstreamOptions(req, target);
        const upstream = http.request(target, options, response => {
            if (target.pathname.startsWith('/api/')) {
                report.api.push({ path: target.pathname, method: req.method, status: response.statusCode, browserCredentials });
            }
            res.writeHead(response.statusCode, response.headers);
            response.pipe(res);
        });
        upstream.on('error', () => { res.writeHead(502); res.end(); });
        req.pipe(upstream);
    });
    server.on('upgrade', (req, socket, head) => {
        if (!req.url.startsWith('/socket.io/')) return socket.destroy();
        const target = new URL(req.url, edge.backend);
        const { options } = upstreamOptions(req, target);
        const upstream = http.request(target, options);
        upstream.on('upgrade', (response, connection, buffered) => {
            const headers = response.rawHeaders.reduce((lines, value, index, values) => {
                if (index % 2 === 0) lines.push(value + ': ' + values[index + 1]);
                return lines;
            }, []);
            socket.write(`HTTP/1.1 ${response.statusCode} ${response.statusMessage}\r\n${headers.join('\r\n')}\r\n\r\n`);
            if (buffered.length) socket.write(buffered);
            if (head.length) connection.write(head);
            connection.on('error', () => socket.destroy());
            socket.on('close', () => connection.destroy());
            connection.on('close', () => socket.destroy());
            socket.pipe(connection).pipe(socket);
        });
        upstream.on('error', () => socket.destroy());
        upstream.on('response', response => { response.resume(); socket.destroy(); });
        socket.on('error', () => upstream.destroy());
        upstream.end();
    });
    edge.origin = 'https://127.0.0.1:' + await listen(server);
    edge.server = server;
    return edge;
}

// Substitute only the installation-owned SharePoint function in the isolated build.
function installSyntheticSharePoint(buildRoot) {
    fs.writeFileSync(path.join(buildRoot, 'src/features/auth/sharepoint/sharePointCurrentUser.js'), `
export async function getSharePointCurrentUser() {
    const context = SP.ClientContext.get_current();
    const profile = new SP.UserProfiles.PeopleManager(context).getMyProperties();
    context.load(profile);
    await new Promise((resolve, reject) => context.executeQueryAsync(resolve, reject));
    const properties = profile.get_userProfileProperties();
    return Object.freeze({
        id: null,
        personalNumber: Object.hasOwn(properties, 'UserName') ? properties.UserName : undefined,
        displayName: properties.PreferredName,
        email: properties.WorkEmail,
        fixtureProof: properties.fixtureProof
    });
}
`);
}

async function browserPage(env, edge, { token, personalNumber, proof }) {
    const context = await env.browser.newContext({ ignoreHTTPSErrors: true, locale: 'he-IL', viewport: { width: 1440, height: 1000 } });
    await context.addInitScript(({ number, proof }) => {
        const properties = { UserName: number, USER_ID: 'different-account', PreferredName: 'בודק' };
        if (proof) properties.fixtureProof = proof;
        const ctx = { load() {}, executeQueryAsync(success) { queueMicrotask(success); } };
        window.SP = {
            ClientContext: { get_current: () => ctx },
            UserProfiles: { PeopleManager: function () {
                this.getMyProperties = () => ({ get_userProfileProperties: () => properties });
            } }
        };
    }, { number: personalNumber, proof });
    if (token) {
        const session = randomUUID();
        edge.sessions.set(session, token);
        await context.addCookies([{
            name: 'tamar_fixture_session', value: session, url: edge.origin, httpOnly: true, secure: true, sameSite: 'Strict'
        }]);
    }
    const page = await context.newPage();
    page.on('pageerror', error => report.pageErrors.push(error.message));
    return { context, page };
}

async function checkConfigurationAndFailures(env, backend, ordinary, admin) {
    const source = productionEnv();
    assert.equal(backend.config.auth.mode, 'sharepoint');
    assert.throws(() => loadEnvironment({ source: { ...source, AUTH_MODE: 'personal_number' }, loadDotenv: false }),
        /not permitted when NODE_ENV=production/);
    for (const [mode, nodeEnv, expected] of [
        ['personal_number', 'development', 'PERSONAL_NUMBER_REQUIRED'],
        ['sharepoint', 'production', 'AUTHENTICATION_REQUIRED']
    ]) {
        const deniedConfig = loadEnvironment({
            source: { ...source, AUTH_MODE: mode, NODE_ENV: nodeEnv, SHAREPOINT_IDENTITY_SOURCE: '' }, loadDotenv: false
        });
        const logger = env.runtime.logger;
        const services = createServiceContainer({ config: deniedConfig, logger });
        const server = http.createServer(createApp({ config: deniedConfig, logger, services }));
        try {
            const runtime = { baseUrl: 'http://127.0.0.1:' + await listen(server), config: deniedConfig };
            const response = await fixtureApi.request(runtime, authPath, { method: 'POST', body: { personalNumber: profileNumber } });
            assert.equal(response.status, 401);
            assert.equal(response.body.error.code, expected);
        } finally {
            await close(server);
        }
        record(mode + ' without independent proof returns ' + expected, 401);
    }

    const call = options => fixtureApi.request(backend, authPath, options);
    const cases = [
        ['missing proof', { body: { personalNumber: profileNumber } }, 401, 'AUTHENTICATION_REQUIRED'],
        ['browser personal-number header with matching body', {
            personalNumber: admin.personalNumber, body: { personalNumber: admin.personalNumber }
        }, 401, 'AUTHENTICATION_REQUIRED'],
        ['invalid bearer', { token: 'invalid', body: { personalNumber: profileNumber } }, 401, 'INVALID_ACCESS_TOKEN'],
        ['missing body number', { token: ordinary.token, body: {} }, 401, 'PERSONAL_NUMBER_INVALID'],
        ['numeric body number', { token: ordinary.token, body: { personalNumber: 12345 } }, 401, 'PERSONAL_NUMBER_INVALID'],
        ['blank body number', { token: ordinary.token, body: { personalNumber: ' ' } }, 401, 'PERSONAL_NUMBER_INVALID'],
        ['body without leading zeros', { token: ordinary.token, body: { personalNumber: '12345' } }, 403, 'IDENTITY_PERSONAL_NUMBER_MISMATCH'],
        ['admin number in body and header with ordinary proof', {
            token: ordinary.token, personalNumber: admin.personalNumber, body: { personalNumber: admin.personalNumber }
        }, 403, 'IDENTITY_PERSONAL_NUMBER_MISMATCH'],
        ['missing signed number claim', {
            token: await signToken({ omitPersonalNumber: true }), body: { personalNumber: profileNumber }
        }, 401, 'PERSONAL_NUMBER_CLAIM_MISSING'],
        ['numeric signed number claim', {
            token: await signToken({ personalNumber: 12345 }), body: { personalNumber: profileNumber }
        }, 401, 'IDENTITY_CLAIMS_INVALID']
    ];
    for (const [name, options, status, code] of cases) {
        const response = await call({ method: 'POST', ...options });
        assert.equal(response.status, status, name);
        assert.equal(response.body.error.code, code, name);
        record(name, { status, code });
    }
    const spoofedHeader = await call({ token: ordinary.token, personalNumber: admin.personalNumber });
    assert.equal(spoofedHeader.status, 200);
    assert.equal(spoofedHeader.data.user.id, ordinary.id);
    assert.equal(spoofedHeader.data.capabilities.manageSystem, false);
    record('browser header cannot change a verified REST principal', 200);
    const board = '/api/rooms/' + id(env.fixture.rooms[0]) + '/boards/OPEN/items';
    const noProofAgain = await fixtureApi.request(backend, board, { personalNumber: ordinary.personalNumber });
    assert.equal(noProofAgain.status, 401);
    assert.equal(noProofAgain.body.error.code, 'AUTHENTICATION_REQUIRED');
    assert.equal((await fixtureApi.request(backend, board, { token: ordinary.token })).status, 200);
    record('protected APIs independently require verified proof after sign-in', [401, 200]);

    const settings = '/api/settings/rooms/' + id(env.fixture.rooms[0]);
    const current = await fixtureApi.request(backend, settings, { token: admin.token });
    assert.equal(current.status, 200);
    const save = token => fixtureApi.request(backend, settings, {
        token, method: 'PUT', body: { value: current.data.value },
        headers: { 'If-Match': String(current.data.version) }
    });
    assert.equal((await save(ordinary.token)).status, 403);
    assert.equal((await save(admin.token)).status, 200);
    record('verified room user and administrator retain different write permissions', [403, 200]);

    const unknownNumber = '00087654';
    const unknown = await signToken({ subject: 'not-provisioned', personalNumber: unknownNumber });
    const required = await call({ token: unknown, method: 'POST', body: { personalNumber: unknownNumber } });
    assert.equal(required.status, 200);
    assert.equal(required.data.status, 'ACCESS_REQUIRED');
    assert.equal(required.data.reason, 'USER_NOT_PROVISIONED');
    assert.equal(await backend.services.userRepository.findByPersonalNumber(unknownNumber), null);
    const requested = await fixtureApi.request(backend, '/api/access-requests', {
        token: unknown, method: 'POST', body: {
            requestType: 'INITIAL_ACCESS', requestedRole: 'ROOM_USER', requestedScopeType: 'ROOM',
            requestedScopeId: id(env.fixture.rooms[0]), roomId: id(env.fixture.rooms[0]),
            systemId: id(env.fixture.system), environmentId: id(env.fixture.environment),
            subEnvironmentId: id(env.fixture.subEnvironment), reason: 'בקשת גישה מבודדת'
        }
    });
    assert.equal(requested.status, 201);
    assert.equal((await call({ token: unknown })).data.status, 'ACCESS_REQUEST_PENDING');
    record('verified unprovisioned user enters the existing access request flow', [200, 201]);
}

async function checkSocketCredentials(backend, ordinary, admin) {
    const connect = options => socketClient(backend.baseUrl, {
        reconnection: false, timeout: 5000, ...options
    });
    for (const options of [
        { auth: { personalNumber: admin.personalNumber }, extraHeaders: { 'X-Tamar-Personal-Number': admin.personalNumber } },
        { auth: { accessToken: admin.token } },
        { extraHeaders: { Authorization: 'Bearer invalid' } },
        { query: { accessToken: 'unexpected' }, extraHeaders: { Authorization: 'Bearer ' + ordinary.token } }
    ]) {
        const client = connect(options);
        try {
            const [error] = await once(client, 'connect_error', { signal: AbortSignal.timeout(7000) });
            assert.equal(error.message, 'AUTHENTICATION_REQUIRED');
            assert.equal(client.connected, false);
        } finally {
            client.disconnect();
        }
    }
    const polling = connect({ transports: ['polling'], extraHeaders: { Authorization: 'Bearer ' + ordinary.token } });
    try {
        await once(polling, 'connect', { signal: AbortSignal.timeout(7000) });
        assert.equal(backend.io.sockets.sockets.get(polling.id).data.userId, ordinary.id);
    } finally {
        polling.disconnect();
    }
    record('Socket.IO polling authenticates the signed HTTP credential and rejects missing or invalid credentials', true);
}

async function openDashboard(origin, page, actor, room) {
    const auth = responseFor(page, authPath, 'POST');
    const metrics = responseFor(page, '/api/dashboard');
    const navigation = await page.goto(origin + destination(room), { waitUntil: 'domcontentloaded' });
    report.tls = (await navigation.securityDetails())?.protocol;
    assert.match(report.tls || '', /^TLS/u);
    const response = await auth;
    assert.deepEqual(response.request().postDataJSON(), { personalNumber: actor.personalNumber });
    const decision = await read(response, 200);
    assert.equal(decision.status, 'AUTHORIZED');
    assert.equal(decision.user.id, actor.id);
    await expect(dashboard(page)).toBeVisible();
    await read(await metrics, 200);
    await expect(page.locator('[name="local-development-personal-number"]')).toHaveCount(0);
    const dismissTour = page.getByRole('button', { name: 'לא, תודה', exact: true });
    if (await dismissTour.isVisible()) await dismissTour.click();
    return decision;
}

async function ticketJourney(page, ordinary) {
    await navigateThroughSidebar(page, 'new');
    const fields = customerFields();
    for (const name of ['customerId', 'phone', 'customerName']) {
        await page.locator(`[data-inquiry-system-field="${name}"] input`).fill(fields[name]);
    }
    await page.locator('[data-learning-anchor="form-description"]').fill('בדיקת אימות ארגוני מבודדת');
    const published = responseFor(page, '/api/tickets', 'POST');
    await page.getByRole('button', { name: 'פרסם פנייה', exact: true }).click();
    const ticket = await read(await published, 201);
    assert.equal(ticket.creator.id, ordinary.id);
    record('ordinary user publishes a ticket', 201);

    await navigateThroughSidebar(page, 'open');
    const row = page.getByTestId('board-item-row').filter({ hasText: ticket.ticketNumber });
    await row.getByRole('button', { name: 'צפה בפנייה', exact: true }).click();
    await expect(page.getByTestId('ticket-details-modal')).toBeVisible();
    return ticket;
}

async function editAndClose(page, ticket) {
    await navigateThroughSidebar(page, 'open');
    const row = page.getByTestId('board-item-row').filter({ hasText: ticket.ticketNumber });
    await row.getByRole('button', { name: 'צפה בפנייה', exact: true }).click();
    const modal = page.getByTestId('ticket-details-modal');
    await modal.getByRole('button', { name: 'עריכת פנייה', exact: true }).click();
    await modal.getByRole('combobox', { name: /דחיפות/ }).selectOption('HIGH');
    const ticketPath = '/api/tickets/' + ticket.id;
    const saved = responseFor(page, ticketPath, 'PATCH');
    await modal.getByRole('button', { name: 'שמור שינויים', exact: true }).click();
    assert.equal((await read(await saved, 200)).priority, 'HIGH');
    // Load the committed version from HTTP, independently of realtime updates.
    const reopened = responseFor(page, ticketPath);
    await page.reload({ waitUntil: 'domcontentloaded' });
    assert.equal((await read(await reopened, 200)).priority, 'HIGH');
    await modal.getByRole('button', { name: 'סגירת פנייה', exact: true }).click();
    const dialog = page.locator('[data-tamar-inquiry-layer="close"]');
    await dialog.getByRole('textbox').fill('סגירה בהדמיית PROD');
    const closed = responseFor(page, ticketPath + '/close', 'POST');
    await dialog.getByRole('button', { name: 'סגור פנייה', exact: true }).click();
    await read(await closed, 200);
    await expect(dialog).toBeHidden();
    if (await modal.isVisible()) await modal.getByTestId('ticket-details-close').click();
    record('administrator edits and closes a ticket through the UI', [200, 200]);
}

async function proofBrowser() {
    const contexts = [];
    let edge, env, io;
    try {
        edge = await startTlsProxy();
        edge.forwardSessionCookie = true;
        env = await startProductionBrowser({
            configure: false, report, authMode: 'access_token', apiOrigin: edge.origin,
            fixtureOptions: { legacyActorTokens: false, roomFields: 'none' },
            transformProductionSource(buildRoot) {
                installSyntheticSharePoint(buildRoot);
                fs.appendFileSync(path.join(buildRoot, '.env'), 'VITE_SHAREPOINT_PROOF_FIELD=fixtureProof\n');
            }
        });
        const keys = getAuthKeys();
        const publicKeyPath = path.join(output, 'proof-browser-public.pem');
        fs.writeFileSync(publicKeyPath, createPublicKey({ key: keys.jwks.keys[0], format: 'jwk' })
            .export({ type: 'spki', format: 'pem' }));
        const config = loadEnvironment({ loadDotenv: false, source: {
            ...productionEnv(), NODE_ENV: 'test', CLIENT_ORIGINS: edge.origin,
            SHAREPOINT_IDENTITY_SOURCE: 'proof', SHAREPOINT_SESSION_ORIGIN: edge.origin,
            SHAREPOINT_PROOF_FORMAT: 'jwt', SHAREPOINT_PROOF_PUBLIC_KEY_PATH: publicKeyPath,
            SHAREPOINT_PROOF_KEY_ID: 'proof-browser', SHAREPOINT_PROOF_ALGORITHM: 'RS256',
            SHAREPOINT_PROOF_TOKEN_TYPE: 'test-sharepoint+jwt', SHAREPOINT_PROOF_ISSUER: ISSUER,
            SHAREPOINT_PROOF_AUDIENCE: AUDIENCE, SHAREPOINT_PROOF_PROVIDER_KEY: 'test-sso',
            SHAREPOINT_PROOF_PERSONAL_NUMBER_CLAIM: 'personal_number'
        } });
        const logger = env.runtime.logger;
        const services = createServiceContainer({ config, logger });
        const server = http.createServer(createApp({ config, logger, services }));
        io = initializeSocket({ httpServer: server, config, logger, services });
        edge.backend = 'http://127.0.0.1:' + await listen(server);
        edge.front = env.origin;
        const ordinary = env.fixture.users.ordinary;
        const proof = await signToken({
            personalNumber: ordinary.personalNumber, displayName: ordinary.user.displayName,
            kid: 'proof-browser', typ: 'test-sharepoint+jwt', subject: ordinary.user.externalIdentity.subject,
            extraClaims: { jti: randomUUID() }, expiresIn: '60s'
        });
        const { context, page } = await browserPage(env, edge, { personalNumber: ordinary.personalNumber, proof });
        contexts.push(context);
        const exchangePath = '/api/auth/sharepoint/exchange';
        const exchanged = responseFor(page, exchangePath, 'POST');
        await page.goto(edge.origin + destination(env.fixture.rooms[0]), { waitUntil: 'domcontentloaded' });
        const response = await exchanged;
        assert.deepEqual(response.request().postDataJSON(), { personalNumber: ordinary.personalNumber, proof });
        assert.equal((await read(response, 200)).authenticationMode, 'sharepoint_session');
        await expect(dashboard(page)).toBeVisible();
        await expect.poll(() => [...io.sockets.sockets.values()].some(socket =>
            socket.conn.transport.name === 'websocket' && socket.data.userId === ordinary.id
        )).toBe(true);
        assert.ok((await context.cookies()).some(cookie => cookie.name === '__Host-tamar-sharepoint'
            && cookie.httpOnly && cookie.secure && cookie.sameSite === 'Strict'));
        const refreshed = responseFor(page, authPath, 'POST');
        await page.reload({ waitUntil: 'domcontentloaded' });
        assert.equal((await read(await refreshed, 200)).user.id, ordinary.id);
        await expect(dashboard(page)).toBeVisible();
        assert.equal(report.api.filter(row => row.path === exchangePath).length, 1);
        assert.deepEqual(report.pageErrors, []);
        assert.ok(report.api.some(row => row.path === '/api/dashboard' && row.status === 200));
        record('PROD browser exchanges the exact proof once, reuses its session across reload, REST and WebSocket', true);
        report.passed = true;
    } finally {
        for (const context of contexts) await context.close();
        if (io) await closeSocket(io);
        if (edge) await close(edge.server);
        await env?.close();
    }
}

async function main() {
    if (process.argv.includes('--sharepoint-proof')) return proofBrowser();
    const contexts = [];
    let env, backend, edge;
    try {
        edge = await startTlsProxy();
        env = await startProductionBrowser({
            configure: false, report, authMode: 'access_token', apiOrigin: edge.origin,
            fixtureOptions: { legacyActorTokens: false, roomFields: 'none' },
            transformProductionSource: installSyntheticSharePoint
        });
        backend = await startSignedBackend(env);
        edge.front = env.origin;
        edge.backend = backend.baseUrl;
        // Permit the real loopback browser Origin in this isolated HTTPS run.
        // The parsed production config itself still requires a non-loopback HTTPS origin.
        const origin = edge.origin;
        backend.config.clientOrigins.push(origin);
        const { ordinary, super: admin } = env.fixture.users;
        const [firstRoom, secondRoom] = env.fixture.rooms;
        const User = require('../../tamar-server/src/modules/users/models/User.js');
        await User.updateOne({ _id: ordinary.user._id }, { $set: { personalNumber: profileNumber } });
        ordinary.personalNumber = profileNumber;
        ordinary.token = await signToken({ subject: ordinary.user.externalIdentity.subject, personalNumber: profileNumber });
        await checkConfigurationAndFailures(env, backend, ordinary, admin);
        await checkSocketCredentials(backend, ordinary, admin);

        for (const [personalNumber, error] of [[null, 'חסר מספר אישי בשדה UserName'], [12345, 'המספר האישי בשדה UserName אינו תקין']]) {
            const invalid = await browserPage(env, edge, { token: ordinary.token, personalNumber });
            contexts.push(invalid.context);
            const previousRequests = report.api.length;
            await invalid.page.goto(origin + destination(firstRoom), { waitUntil: 'domcontentloaded' });
            await expect(invalid.page.getByText(error, { exact: false })).toBeVisible();
            assert.equal(report.api.length, previousRequests);
        }
        record('missing or numeric SharePoint UserName is rejected before any API call', true);

        const newPersonalNumber = '00031984';
        const newUser = await browserPage(env, edge, {
            personalNumber: newPersonalNumber,
            token: await signToken({ subject: 'new-browser-user', personalNumber: newPersonalNumber })
        });
        contexts.push(newUser.context);
        await newUser.page.goto(origin + destination(firstRoom), { waitUntil: 'domcontentloaded' });
        await expect(newUser.page.getByTestId('application-access-gate')).toBeVisible();
        await expect(dashboard(newUser.page)).toHaveCount(0);
        assert.equal(await backend.services.userRepository.findByPersonalNumber(newPersonalNumber), null);
        record('verified unprovisioned browser user reaches the access request screen without entering the protected app', true);

        const regular = await browserPage(env, edge, ordinary);
        contexts.push(regular.context);
        const decision = await openDashboard(origin, regular.page, ordinary, firstRoom);
        assert.equal(decision.capabilities.manageSystem, false);
        assert.deepEqual(decision.effectiveAccess.roomIds, [id(firstRoom)]);
        assert.deepEqual(decision.effectiveAccess.environmentIds, [id(env.fixture.environment)]);
        assert.deepEqual(decision.effectiveAccess.subEnvironmentIds, [id(env.fixture.subEnvironment)]);
        await expect.poll(() => [...backend.io.sockets.sockets.values()].some(socket =>
            socket.conn.transport.name === 'websocket' && socket.data.userId === ordinary.id
            && socket.rooms.has('room:' + id(firstRoom)) && !socket.rooms.has('room:' + id(secondRoom))
        )).toBe(true);
        record('browser WebSocket authenticates through the HTTPS edge and joins only its authorized room', true);
        const refreshed = responseFor(regular.page, authPath, 'POST');
        await regular.page.reload({ waitUntil: 'domcontentloaded' });
        assert.equal((await read(await refreshed, 200)).user.id, ordinary.id);
        await expect(dashboard(regular.page)).toBeVisible();
        assert.equal(new URLSearchParams(new URL(regular.page.url()).hash.split('?')[1]).get('roomId'), id(firstRoom));
        record('PROD bundle preserves the exact string and authorizes on reload', [200, 200]);
        const ticket = await ticketJourney(regular.page, ordinary);
        const manager = await browserPage(env, edge, admin);
        contexts.push(manager.context);
        assert.equal((await openDashboard(origin, manager.page, admin, firstRoom)).capabilities.manageSystem, true);
        await editAndClose(manager.page, ticket);
        await navigateThroughSidebar(manager.page, 'dashboard');
        await manager.page.getByRole('button', { name: 'חזרה לבחירת חדרים', exact: true }).click();
        const second = manager.page.getByTestId('organization-entity-card').filter({
            has: manager.page.getByRole('heading', { name: secondRoom.name, exact: true })
        });
        const metrics = responseFor(manager.page, '/api/dashboard');
        await second.getByTestId('organization-entity-open').click();
        await expect(dashboard(manager.page)).toBeVisible();
        assert.equal(new URLSearchParams(new URL(manager.page.url()).hash.split('?')[1]).get('roomId'), id(secondRoom));
        await read(await metrics, 200);
        record('administrator enters a second room and loads its dashboard', 200);
        assert.deepEqual(report.pageErrors, []);
        assert.ok(report.api.every(request => request.browserCredentials.length === 0));
        assert.ok(report.api.every(request => request.status !== 401));
        const assets = fs.readdirSync(path.join(env.buildRoot, 'dist/assets'));
        assert.equal(assets.some(name => /localDevelopmentAuth|LocalDevelopmentAuthUi/.test(name)), false);
        report.receipt = env.receipt;
        report.passed = true;
    } finally {
        for (const context of contexts) await context.close();
        if (backend) await closeSocket(backend.io);
        if (edge) await close(edge.server);
        await env?.close();
    }
}

main().catch(error => { report.error = error.stack; process.exitCode = 1; console.error(error); })
    .finally(() => fs.writeFileSync(path.join(output, 'full-auth-production.json'), JSON.stringify(report, null, 2)));
