'use strict';

const crypto = require('node:crypto');
const createApp = require('../../tamar-server/src/app.js');
const createServiceContainer = require('../../tamar-server/src/infrastructure/bootstrap/createServiceContainer.js');
const auth = require('../../tamar-server/tests/helpers/authFixture.js');

const identityIssuer = 'https://itzi-test.invalid/';
const identityAudience = 'api://itzi-test';
let serial = 0;
const id = value => String(value?._id || value);
const logger = { info() {}, warn() {}, error() {}, debug() {} };

async function application({ liveDashboardMode = 'OPEN_ONLY', authMode = 'access_token', itziWindowsTrust, accessTokenJwks } = {}) {
    await auth.initializeAuthKeys();
    if (!['access_token', 'personal_number', 'sharepoint_personal_number'].includes(authMode)) throw Error('Unsupported fixture auth mode');
    const config = auth.createTestConfig();
    config.auth = authMode === 'sharepoint_personal_number'
        ? require('../../tamar-server/src/config/env.js').loadEnvironment({ loadDotenv: false, source: {
            NODE_ENV: 'test', AUTH_MODE: authMode, PORT: '4000', CLIENT_ORIGINS: 'http://localhost:5173',
            MONGODB_URI: process.env.TEST_MONGODB_URI, MONGODB_DATABASE: 'tamar_management',
            LOG_LEVEL: 'error', IDENTITY_SIGNING_KEY: auth.HMAC_KEY
        } }).auth
        : { ...config.auth, mode: authMode };
    if (!['OPEN_ONLY', 'PENDING_APPROVALS'].includes(liveDashboardMode)) throw Error('Invalid test live dashboard mode');
    config.liveDashboardMode = liveDashboardMode;
    config.itzi = {
        enabled: true, rateLimitPerMinute: 10000,
        identity: { issuer: identityIssuer, audience: identityAudience, providerKey: 'itzi-test',
            allowedAlgorithms: ['RS256'], jwks: auth.getAuthKeys().jwks, clockToleranceSeconds: 0 }
    };
    const services = createServiceContainer({ config, logger });
    if (itziWindowsTrust) services.itziWindowsTrust = itziWindowsTrust;
    if (authMode === 'access_token') services.auth.accessTokenVerifier = auth.createVerifier(config.auth, accessTokenJwks);
    const server = createApp({ config, logger, services }).listen(0, '127.0.0.1');
    await new Promise(resolve => server.once('listening', resolve));
    const baseUrl = `http://127.0.0.1:${server.address().port}`;
    return { config, services, server, baseUrl, logger, fixtureActorNumbers: new Map() };
}

async function createFixture(runtime, { foreign = false, legacyActorTokens = true, roomFields = 'legacy' } = {}) {
    const { services, config } = runtime;
    const sequence = ++serial;
    const management = services.organization.managementService;
    const system = await management.createSystem({ key: 'ITZI' + sequence, name: 'בדיקת IT‑Zi ' + sequence });
    async function graph(index, targetSystem = system) {
        const environment = await management.createEnvironment({ systemId: targetSystem._id, key: `itzi-env-${sequence}-${index}`, name: `סביבת IT‑Zi ${sequence}.${index}`, ou: String(8000000000 + sequence * 10 + index) });
        const subEnvironment = await management.createSubEnvironment({ systemId: targetSystem._id, environmentId: environment._id, key: `itzi-sub-${sequence}-${index}`, name: `תת סביבת בדיקה ${index}` });
        const rooms = [];
        for (const roomIndex of [0, 1]) rooms.push(await management.createRoom({
            systemId: targetSystem._id, environmentId: environment._id, subEnvironmentId: subEnvironment._id,
            key: `itzi-room-${sequence}-${index}-${roomIndex}`, name: `חדר קליטה ${index}.${roomIndex}`
        }));
        return { system: targetSystem, environment, subEnvironment, rooms };
    }
    const graphs = [await graph(0), await graph(1)];
    if (foreign) graphs.push(await graph(2, await management.createSystem({ key: 'OTHER' + sequence, name: 'מערכת זרה' })));
    const users = {};
    async function actor(name, role, targetGraph = graphs[0], roomIndex = 0) {
        const subject = `itzi-${sequence}-${name}`;
        const personalNumber = String(87000000 + sequence * 10 + Object.keys(users).length);
        const user = await services.userRepository.create({ externalIdentity: { provider: config.auth.providerKey, subject },
            personalNumber, displayName: `בודק ${name}`, isActive: true });
        const scopeType = { SUPER_ADMIN: 'SYSTEM', ENVIRONMENT_ADMIN: 'ENVIRONMENT', SYSTEM_ADMIN: 'SUB_ENVIRONMENT', ROOM_MANAGER: 'ROOM', ROOM_USER: 'ROOM' }[role];
        if (role) {
            const room = targetGraph.rooms[roomIndex];
            const scopeId = scopeType === 'SYSTEM' ? targetGraph.system._id : scopeType === 'ENVIRONMENT' ? targetGraph.environment._id : scopeType === 'SUB_ENVIRONMENT' ? targetGraph.subEnvironment._id : room._id;
            await services.membershipRepository.create({ userId: user._id, role, scopeType, scopeId, systemId: targetGraph.system._id,
                ...(scopeType !== 'SYSTEM' ? { environmentId: targetGraph.environment._id } : {}),
                ...(['SUB_ENVIRONMENT', 'ROOM'].includes(scopeType) ? { subEnvironmentId: targetGraph.subEnvironment._id } : {}),
                ...(scopeType === 'ROOM' ? { roomId: room._id } : {}), isActive: true, assignedBy: user._id });
        }
        const token = config.auth.mode === 'access_token' || legacyActorTokens
            ? await auth.signToken({ subject, personalNumber, displayName: user.displayName, expiresIn: '2h' }) : undefined;
        if (token) runtime.fixtureActorNumbers.set(token, personalNumber);
        return users[name] = { user, id: id(user), personalNumber, ...(token ? { token } : {}) };
    }
    await actor('super', 'SUPER_ADMIN');
    await actor('manager', 'ROOM_MANAGER');
    await actor('destinationManager', 'ROOM_MANAGER', graphs[0], 1);
    await actor('ordinary', 'ROOM_USER');
    await actor('environmentAdmin', 'ENVIRONMENT_ADMIN');
    await actor('subAdmin', 'SYSTEM_ADMIN');
    // Historical managed definitions are fixture data, never provisioned by the
    // integration. New-room mapping tests explicitly request roomFields: 'none'.
    if (roomFields === 'legacy') {
        const Setting = require('../../tamar-server/src/modules/settings/models/OrganizationSetting.js');
        const { TEMPLATE, TEMPLATE_VERSION, TEMPLATE_HASH } = require('../../tamar-server/src/modules/itzi/managedFields.js');
        const { createDefaultRoomSettings } = require('../../tamar-server/src/modules/settings/services/defaultRoomSettings.js');
        const { ensureInquiryDetailLayout } = require('../../tamar-server/src/modules/settings/services/inquiryDetailLayout.js');
        for (const graph of graphs) for (const room of graph.rooms) {
            const value = createDefaultRoomSettings(room._id);
            value.fields = TEMPLATE.map((template, index) => ({ id: `legacy-itzi-${index}`, name: template.name, type: template.type,
                typeLabel: template.type === 'longtext' ? 'טקסט חופשי' : 'טקסט קצר', group: 'room', scope: 'room', required: false, locked: true,
                active: true, visible: true, showInNewInquiry: true, showInRow: false, showInDetails: true, width: 'חצי רוחב',
                placeholder: '', helpText: '', options: [], dependencyMap: {}, linkConfig: {}, maxLength: template.maxLength,
                ownerIntegration: 'ITZI', protectedSourceKey: template.sourceKey, cannotDelete: true, templateVersion: TEMPLATE_VERSION }));
            value.itziManagedFields = { templateVersion: TEMPLATE_VERSION, templateHash: TEMPLATE_HASH,
                bindings: Object.fromEntries(TEMPLATE.map((template, index) => [template.sourceKey, `legacy-itzi-${index}`])) };
            value.sections.push({ id: 'legacy-itzi', title: 'נתוני מקור קיימים', fields: value.fields.map(field => ({ id: field.id, visible: true, width: field.width })) });
            await Setting.create({ scopeType: 'ROOM', scopeId: room._id, namespace: 'room-settings', systemId: graph.system._id,
                environmentId: graph.environment._id, subEnvironmentId: graph.subEnvironment._id, roomId: room._id,
                value: ensureInquiryDetailLayout(value), version: 1, updatedBy: users.super.id });
        }
    }
    const registration = await services.itziService.registerClient(users.super.id, {
        name: 'חיבור בדיקות סינתטי ' + sequence,
        environmentIds: graphs.slice(0, 2).map(g => id(g.environment)),
        scopes: ['intake:write', 'intake:read', 'inquiries:self']
    });
    const fixture = { ...graphs[0], graphs, users, sequence, client: registration.client, credential: registration.credential };
    return fixture;
}

function body(fixture, overrides = {}) {
    return {
        schemaVersion: 2, externalRequestId: crypto.randomUUID(), ou: fixture.environment.ou, environmentName: fixture.environment.name,
        subject: 'בדיקת תקלה ברשת', description: 'תיאור סינתטי שנשלח ממחשב בדיקה בלבד.', priority: 'HIGH',
        reportedAt: '2026-10-26T08:30:00Z', requester: { claimedPersonalNumber: '0012345', displayName: 'לקוח סינתטי', phone: '0501234567' },
        device: { hostname: 'ITZI-QA-PC', os: 'Windows test', appVersion: '3.3.5' },
        diagnostics: [{ code: 'NETWORK_CONNECTIVITY', result: 'failed', summary: 'בדיקת רשת סינתטית.' }],
        ...overrides
    };
}

async function person(subject = 'person-a', overrides = {}) {
    return auth.signToken({ subject, issuer: identityIssuer, audience: identityAudience, expiresIn: '2h',
        extraClaims: { scope: 'itzi:self' }, ...overrides });
}

async function request(runtime, pathname, { token, personalNumber, credential, personToken, method = 'GET', body: payload, rawBody, headers = {} } = {}) {
    // Older Node-side browser scenarios identify fixture actors by their token
    // handle. In number mode resolve only registered handles here and send the
    // current number protocol; neither a JWT nor a token provider reaches the UI.
    const mappedActor = runtime.config.auth.mode === 'personal_number' && token
        ? runtime.fixtureActorNumbers?.get(token) : undefined;
    const actorNumber = personalNumber === undefined ? mappedActor : personalNumber;
    const response = await fetch(runtime.baseUrl + pathname, { method, signal: AbortSignal.timeout(30000), headers: {
        ...((token && mappedActor === undefined) || credential ? { Authorization: `Bearer ${credential || token}` } : {}),
        ...(actorNumber === undefined ? {} : { 'X-Tamar-Personal-Number': actorNumber }),
        ...(personToken ? { 'X-ITZI-User-Token': personToken } : {}),
        ...(payload !== undefined || rawBody !== undefined ? { 'Content-Type': 'application/json' } : {}), ...headers
    }, ...(rawBody !== undefined ? { body: rawBody } : payload !== undefined ? { body: JSON.stringify(payload) } : {}) });
    const text = await response.text();
    let result; try { result = JSON.parse(text); } catch { result = text; }
    return { status: response.status, body: result, data: result?.data, headers: response.headers };
}

function ingest(runtime, fixture, payload = body(fixture), personToken, overrides = {}) {
    return request(runtime, '/api/integrations/itzi/v2/intake-requests', { credential: fixture.credential,
        personToken, method: 'POST', body: payload, headers: { 'Idempotency-Key': payload.externalRequestId }, ...overrides });
}
function configPath(fixture) { return `/api/itzi/environments/${id(fixture.environment)}/config`; }
function configInput(fixture, expectedVersion = 0, roomIndex = 0) {
    return { roomId: id(fixture.rooms[roomIndex]), subEnvironmentId: id(fixture.subEnvironment), expectedVersion };
}
function configure(runtime, fixture, expectedVersion = 0, roomIndex = 0) {
    const actor = runtime.config.auth.mode === 'personal_number' ? { personalNumber: fixture.users.super.personalNumber } : { token: fixture.users.super.token };
    return request(runtime, configPath(fixture), { ...actor, method: 'PUT', body: configInput(fixture, expectedVersion, roomIndex) });
}
function detail(runtime, fixture, receipt, actor = 'super') {
    return request(runtime, `/api/itzi/intake-requests/${receipt.intakeRequestId || receipt.id}`, { token: fixture.users[actor].token });
}
function approval(runtime, fixture, intake, overrides = {}, actor = 'super') {
    return request(runtime, `/api/itzi/intake-requests/${intake.id}/approve`, { token: fixture.users[actor].token,
        method: 'POST', body: { expectedVersion: intake.version, routingVersion: intake.routingVersion, ...overrides } });
}

module.exports = { application, createFixture, body, person, request, ingest, configure, configPath, configInput, detail, approval, id, identityIssuer, identityAudience };
