'use strict';
const assert = require('node:assert/strict');
const { createHash, randomBytes, randomUUID } = require('node:crypto');
const { createServer, request } = require('node:http');
const { once } = require('node:events');
const path = require('node:path');
const { test } = require('node:test');
const { validateProfile, createAccountResolver } = require('../src/modules/itzi/iisNativeDirectory.js');
const { createIisNativeGate } = require('../src/modules/itzi/http/iisNativeConnection.js');
const { createWindowsConnectionGate } = require('../src/modules/itzi/http/windowsConnection.js');
const { prefix, intakeCollectionPath, redactRequestLogPath } = require('../src/modules/itzi/http/windowsContract.js');

const clientId = 'a'.repeat(24);
const sid = 'S-1-5-21-111-222-333-1001';
const group = 'S-1-5-21-111-222-333-1010';
const endpoint = '/api/integrations/itzi/v2/intake-requests';
const numeric = { account: '00123456', sid, objectGuid: randomUUID(), scopes: ['intake:write', 'intake:read'] };
const alpha = { account: 'A0012345', sid: 'S-1-5-21-111-222-333-1002', objectGuid: randomUUID(), scopes: ['intake:read'] };
const profileDocument = {
    version: 1, stage: 'approved', domain: 'LAB', domainDns: 'lab.example', controller: 'dc.lab.example',
    host: 'tamar.lab.example', clientId, allowedGroupSid: group, accounts: [numeric, alpha],
    approval: { reference: 'LAB-001', channelVerified: true, accountNamesNeverReassigned: true, historicalSidBindingsVerified: true }
};

test('IT-Zi preserves the older app route export and shields that app logger at finish', async () => {
    const express = require('express');
    const oldLogger = require('../../Tamar-Personal-Number-JWT/work/tamar-server/src/shared/middleware/requestLogger.js');
    const externalErrorHandler = require('../src/modules/itzi/http/externalErrorHandler.js');
    const records = [];
    const logger = { info: (_event, record) => records.push(record), error() {} };
    const api = express();
    api.use(oldLogger(logger));
    api.use(express.json());
    api.use(prefix, (req, res, next) => { redactRequestLogPath(req, res); next(); });
    api.get(prefix + '/technicians/:number/rooms', (req, res) => res.end(req.params.number));
    api.get('/api/auth/me', (req, res) => res.end('ordinary'));
    api.use(externalErrorHandler({ logger }));
    const server = api.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const base = 'http://127.0.0.1:' + server.address().port;
    try {
        assert.equal(intakeCollectionPath, endpoint);
        const selected = await fetch(base + prefix + '/technicians/A0012345/rooms');
        assert.equal(await selected.text(), 'A0012345');
        const rejected = await fetch(base + prefix + '/technicians/A0012345/rooms', {
            method: 'POST', body: '{', headers: { 'Content-Type': 'application/json' }
        });
        assert.equal(rejected.status, 400);
        await rejected.text();
        const ordinary = await fetch(base + '/api/auth/me');
        assert.equal(await ordinary.text(), 'ordinary');
        assert.deepEqual(records.map(row => row.path), [prefix, prefix, '/api/auth/me']);
    } finally {
        server.closeAllConnections();
        await new Promise(resolve => server.close(resolve));
    }
});

test('approval requires all evidence flags and a unique permanent name, SID and GUID', () => {
    const { approval } = profileDocument;
    for (const key of ['channelVerified', 'accountNamesNeverReassigned', 'historicalSidBindingsVerified']) {
        assert.throws(() => validateProfile({ ...profileDocument, approval: { ...approval, [key]: false } }), /Approval is missing/);
    }
    assert.equal(validateProfile({ ...profileDocument, stage: 'pilot', approval: undefined }).stage, 'pilot');
    for (const change of [{ account: numeric.account }, { sid: numeric.sid }, { objectGuid: numeric.objectGuid }]) {
        assert.throws(() => validateProfile({ ...profileDocument, accounts: [numeric, { ...alpha, ...change }] }), /duplicate pinned account/);
    }
    assert.throws(() => validateProfile({ ...profileDocument, accounts: [{ ...alpha, scopes: ['intake:on-behalf'] }] }),
        { code: 'INVALID_ITZI_CLIENT' });
});

test('directory denies recycled names, disabled accounts, revoked group membership and stale authorization after AD failure', async () => {
    const profile = validateProfile(profileDocument);
    const binding = profile.accounts.get(numeric.account);
    let now = 0, lookups = 0, result = { ...numeric, status: 'allowed' };
    const lookup = async () => { lookups += 1; if (result instanceof Error) throw result; return result; };
    const resolve = createAccountResolver({ lookup, now: () => now });
    assert.deepEqual(await Promise.all([resolve(profile, binding, false), resolve(profile, binding, false)]), [sid, sid]);
    assert.equal(lookups, 1);
    result = { ...alpha, account: numeric.account, status: 'allowed' };
    now = 60001;
    await assert.rejects(resolve(profile, binding, false), { code: 'ITZI_IIS_ACCOUNT_BINDING_MISMATCH' });
    result = { ...numeric, status: 'disabled' };
    await assert.rejects(resolve(profile, binding, true), { code: 'ITZI_IIS_ACCOUNT_DISABLED' });
    result = { ...numeric, status: 'ungrouped' };
    await assert.rejects(resolve(profile, binding, true), { code: 'ITZI_IIS_GROUP_FORBIDDEN' });
    result = { ...numeric, status: 'allowed' };
    assert.equal(await resolve(profile, binding, false), sid);
    result = new Error('simulated directory outage');
    await assert.rejects(resolve(profile, binding, true), { code: 'ITZI_IIS_DIRECTORY_UNAVAILABLE' });
    await assert.rejects(resolve(profile, binding, false), { code: 'ITZI_IIS_DIRECTORY_UNAVAILABLE' });
});

test('group lookup requires no individual enrollment and cannot be approved', async () => {
    const { accounts, approval, ...connection } = profileDocument;
    const document = { ...connection, version: 2, stage: 'pilot' };
    const profile = validateProfile(document);
    assert.equal(profile.groupPilot, true);
    assert.equal(profile.accounts, undefined);
    assert.throws(() => validateProfile({ ...document, stage: 'approved', approval }), /Invalid profile/);
    assert.throws(() => validateProfile({ ...document, accounts }), /Invalid profile/);

    let current = { ...alpha, status: 'allowed' };
    let lookups = 0;
    const resolve = createAccountResolver({ lookup: async () => { lookups += 1; return current; } });
    const account = { account: alpha.account };
    assert.equal(await resolve(profile, account, false), alpha.sid);
    current = { ...current, sid: numeric.sid, objectGuid: numeric.objectGuid };
    assert.equal(await resolve(profile, account, false), numeric.sid);
    assert.equal(lookups, 2);
    current.status = 'ungrouped';
    await assert.rejects(resolve(profile, account, false), { code: 'ITZI_IIS_GROUP_FORBIDDEN' });
});

test('the loaded native profile setting fails closed on an unavailable IIS listener', async () => {
    const { loadItziConfig } = require('../src/modules/itzi/config.js');
    const config = loadItziConfig({ ITZI_ENABLED: 'true', ITZI_IIS_NATIVE_PROFILE: '' }, 'production');
    const gate = createWindowsConnectionGate({ config }, { nativeOptions: { env: {} },
        readTrust() { assert.fail('old trust was read'); } });
    const error = await new Promise(resolve => gate({}, null, resolve));
    assert.equal(error.code, 'ITZI_IIS_NATIVE_UNAVAILABLE');
});

test('the native gate uses the process runtime by default and fails closed for missing injected ENV values', async t => {
    const env = { NODE_ENV: 'production', AUTH_MODE: 'verified_personal_number', IISNODE_VERSION: 'fixture',
        TAMAR_WINDOWS_AUTH_DOMAIN: 'LAB', TAMAR_IIS_IDENTITY_KEY: randomBytes(32).toString('hex') };
    const previous = Object.fromEntries(Object.keys(env).map(name => [name, process.env[name]]));
    t.after(() => {
        for (const [name, value] of Object.entries(previous)) {
            if (value === undefined) delete process.env[name];
            else process.env[name] = value;
        }
    });
    Object.assign(process.env, env);
    const service = { config: { enabled: true } };
    const check = gate => new Promise(resolve => gate({}, null, resolve));
    if (process.platform === 'win32') {
        // The runtime passes, but a request without a trusted listener must fail.
        assert.equal((await check(createIisNativeGate(service))).code, 'ITZI_WINDOWS_REQUIRED');
    }
    for (const name of Object.keys(env)) {
        const incomplete = { ...env };
        delete incomplete[name];
        const error = await check(createIisNativeGate(service, { env: incomplete, platform: 'win32' }));
        assert.equal(error.code, 'ITZI_IIS_NATIVE_UNAVAILABLE', name);
    }
});

test('the production app routes IT-Zi intake over the verified IIS pipe with the default group profile',
    { skip: process.platform !== 'win32' }, async t => {
        const createApp = require('../src/app.js');
        const { createIisWindowsIdentityListener } = require('../src/shared/auth/getVerifiedWindowsPersonalNumber.js');
        const pipe = '\\\\.\\pipe\\' + randomUUID();
        const key = randomBytes(32).toString('hex');
        const env = { NODE_ENV: 'production', AUTH_MODE: 'verified_personal_number', IISNODE_VERSION: 'fixture',
            TAMAR_WINDOWS_AUTH_DOMAIN: 'LAB', TAMAR_IIS_IDENTITY_KEY: key, ProgramData: 'C:\\ProgramData' };
        const { accounts, approval, domain, ...connection } = profileDocument;
        const profile = validateProfile({ ...connection, version: 2, approval: {
            reference: 'LAB-001', lifecycleEvidence: 'LAB-002', channelVerified: true, personalNumbersNeverReassigned: true,
            accountReplacementGateVerified: true, oldCredentialsRetired: true,
            accountCreatedThrough: '2025-01-01T00:00:00Z', approvedAt: '2025-01-02T00:00:00Z', expiresAt: '2099-01-01T00:00:00Z'
        } });
        let groupStatus = 'allowed';
        let writes = 0;
        const events = [];
        const externalRequestId = randomUUID();
        const app = createApp({
            config: { nodeEnv: 'production', auth: { personalNumberSession: {} }, clientOrigins: [] },
            iisNativeRuntime: { platform: process.platform, nodeEnv: env.NODE_ENV, authMode: env.AUTH_MODE,
                iisnodeVersion: env.IISNODE_VERSION, domain: env.TAMAR_WINDOWS_AUTH_DOMAIN, key, programData: env.ProgramData },
            logger: { info() {}, error(_event, record) { events.push(record); } },
            services: {
                itziOperations: {},
                itziService: {
                    config: { enabled: true },
                    ticketService: {},
                    async authenticateWindowsConnection(id, scope) {
                        assert.equal(id, clientId);
                        assert.equal(scope, 'intake:write');
                        return { authenticationType: 'WINDOWS_NEGOTIATE', client: { scopes: ['intake:write'] } };
                    },
                    async ingest(context, body, idempotencyKey) {
                        assert.equal(context.windowsPersonalNumber, numeric.account);
                        assert.equal(context.legacyWindowsOwnerKey, createHash('sha256').update(clientId + '\n' + sid).digest('hex'));
                        assert.equal(body.externalRequestId, externalRequestId);
                        assert.equal(idempotencyKey, externalRequestId);
                        return { replayed: writes++ > 0, receipt: { status: 'PENDING' } };
                    }
                },
                itziWindowsTrust: {
                    readTrust() { assert.fail('The signed bridge was selected'); },
                    nativeOptions: {
                        env: {}, platform: 'linux',
                        readProfile(file) {
                            assert.equal(file, path.join(env.ProgramData, 'Tamar', 'ITZi-Authentication', 'native-profile.json'));
                            return profile;
                        },
                        resolveAccount: createAccountResolver({ lookup: async () => ({
                            ...numeric, status: groupStatus, createdAt: '2024-01-01T00:00:00Z', groups: []
                        }) })
                    }
                }
            }
        });
        const server = createServer(app);
        createIisWindowsIdentityListener({ pipe, iisnodeVersion: 'fixture', domain: 'LAB', key }).attachTo(server);
        server.listen(pipe);
        await once(server, 'listening');
        t.after(() => new Promise(resolve => server.close(resolve)));

        const send = (headers = {}) => {
            const raw = JSON.stringify({ externalRequestId });
            return new Promise((resolve, reject) => {
                const req = request({ socketPath: pipe, path: endpoint, method: 'POST', agent: false, headers: {
                    Host: profile.host, 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': Buffer.byteLength(raw),
                    'Idempotency-Key': externalRequestId, Accept: 'application/json', 'User-Agent': 'IT-Zi',
                    'X-Tamar-IIS-Identity-Key': key, 'X-IISNode-Auth_User': 'LAB\\' + numeric.account,
                    'X-IISNode-Logon_User': 'LAB\\' + numeric.account, 'X-IISNode-Auth_Type': 'Negotiate', ...headers
                } }, res => {
                    let body = '';
                    res.on('data', chunk => { body += chunk; });
                    res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: JSON.parse(body) }));
                });
                req.on('error', reject);
                req.end(raw);
            });
        };
        const accepted = await send({ Authorization: 'Negotiate YWJj' });
        assert.equal(accepted.status, 201, accepted.body.code);
        assert.equal((await send()).status, 200);
        const bearer = await send({ Authorization: 'Bearer test' });
        assert.equal(bearer.status, 401);
        assert.equal(bearer.headers['www-authenticate'], undefined);
        assert.equal(events.at(-1).stage, 'iis_native_credentials');
        const untrusted = await send({ 'X-Tamar-IIS-Identity-Key': '' });
        assert.equal(untrusted.status, 401);
        assert.equal(events.at(-1).stage, 'iis_native_transport');
        groupStatus = 'ungrouped';
        const denied = await send();
        assert.equal(denied.status, 403);
        assert.equal(denied.body.code, 'ITZI_IIS_GROUP_FORBIDDEN');
        assert.equal(writes, 2);
    });

test('native IIS verifies the existing named-pipe identity, scopes and historical ownership', { skip: process.platform !== 'win32' }, async t => {
    const existing = require('../src/shared/auth/getVerifiedWindowsPersonalNumber.js');
    const pipe = '\\\\.\\pipe\\' + randomUUID();
    const key = randomBytes(32).toString('hex');
    const env = { NODE_ENV: 'production', AUTH_MODE: 'verified_personal_number', IISNODE_VERSION: 'fixture',
        TAMAR_WINDOWS_AUTH_DOMAIN: 'LAB', TAMAR_IIS_IDENTITY_KEY: key };
    let profile = validateProfile(profileDocument);
    let revoked = [];
    let businessCalls = 0;
    const gate = createIisNativeGate({
        config: { enabled: true },
        authenticateWindowsConnection: async (id, scope) => {
            assert.equal(id, clientId);
            assert.match(scope, /^intake:(read|write)$/);
            return { client: { scopes: ['intake:read', 'intake:write', 'intake:on-behalf'], revokedIdentityKeys: revoked }, authenticationType: 'WINDOWS_NEGOTIATE' };
        }
    }, { env, verifyPersonalNumber: existing, readProfile: () => profile, resolveAccount: async (_profile, binding) => binding.sid || numeric.sid });

    const serve = (incoming, response) => {
        incoming.originalUrl = incoming.url;
        gate(incoming, response, error => {
            response.statusCode = error?.statusCode || 200;
            if (!error) businessCalls += 1;
            response.end(JSON.stringify(error ? { code: error.code } : {
                owner: incoming.itziContext.windowsOwnerKey, scopes: incoming.itziContext.client.scopes,
                personalNumber: incoming.itziContext.windowsPersonalNumber
            }));
        });
    };
    const server = createServer(serve);
    existing.createIisWindowsIdentityListener({ pipe, iisnodeVersion: 'fixture', domain: 'LAB', key }).attachTo(server);
    server.listen(pipe);
    await once(server, 'listening');
    t.after(() => new Promise(resolve => server.close(resolve)));
    const tcp = createServer(serve).listen(0, '127.0.0.1');
    await once(tcp, 'listening');
    t.after(() => new Promise(resolve => tcp.close(resolve)));

    const call = ({ overTcp = false, account = numeric.account, method = 'POST', route = endpoint, ...options } = {}) => {
        const headers = { Host: profile.host, 'X-Tamar-IIS-Identity-Key': key,
            'X-IISNode-Auth_User': 'LAB\\' + account, 'X-IISNode-Logon_User': 'LAB\\' + account,
            'X-IISNode-Auth_Type': 'Negotiate', ...options.headers };
        return new Promise((resolve, reject) => {
            const req = request({ ...(overTcp ? { host: '127.0.0.1', port: tcp.address().port } : { socketPath: pipe }),
                path: route, method, headers, agent: false }, res => {
                let body = '';
                res.on('data', chunk => { body += chunk; });
                res.on('end', () => resolve({ status: res.statusCode, ...JSON.parse(body) }));
            });
            req.on('error', reject);
            req.end();
        });
    };
    const declined = (status, code = 'ITZI_WINDOWS_REQUIRED') => ({ status, code });
    const expectedOwner = createHash('sha256').update(clientId + '\n' + sid).digest('hex');
    assert.deepEqual(await call({ headers: { Authorization: 'NTLM YWJj' } }),
        { status: 200, owner: expectedOwner, scopes: ['intake:read', 'intake:write'], personalNumber: numeric.account });
    const received = await call({ account: alpha.account, method: 'GET', route: endpoint + '/' + clientId,
        headers: { Authorization: 'Negotiate YWJj' } });
    assert.equal(received.status, 200);
    assert.equal(received.owner, createHash('sha256').update(clientId + '\n' + alpha.sid).digest('hex'));
    assert.equal(received.personalNumber, alpha.account);
    assert.deepEqual(received.scopes, alpha.scopes);
    assert.deepEqual(await call({ account: alpha.account }), declined(403, 'ITZI_IIS_ACCOUNT_FORBIDDEN'));
    assert.deepEqual(await call({ overTcp: true }), declined(401));
    assert.deepEqual(await call({ headers: { 'X-Tamar-IIS-Identity-Key': '' } }), declined(401));
    assert.deepEqual(await call({ headers: { 'X-IISNode-Auth_User': ['LAB\\' + numeric.account, 'LAB\\' + alpha.account] } }), declined(401));
    assert.deepEqual(await call({ headers: { 'X-IISNode-Auth_Type': '' } }), declined(401));
    assert.deepEqual(await call({ headers: { Authorization: 'Bearer test' } }), declined(401));
    assert.deepEqual(await call({ headers: { 'X-Tamar-IIS-Signature': 'old' } }), declined(401));
    assert.deepEqual(await call({ headers: { 'X-IISNode-Auth_User': 'OTHER\\00123456', 'X-IISNode-Logon_User': 'OTHER\\00123456' } }),
        declined(403, 'ITZI_WINDOWS_DOMAIN_FORBIDDEN'));
    revoked = [expectedOwner];
    assert.deepEqual(await call(), declined(403, 'ITZI_IDENTITY_REVOKED'));
    revoked = [];
    profile = validateProfile({ ...profileDocument, stage: 'pilot', approval: undefined });
    assert.deepEqual(await call(), declined(503, 'ITZI_IIS_PILOT_VERIFIED'));
    assert.deepEqual(await call({ method: 'OPTIONS' }), declined(404, 'NOT_IMPLEMENTED'));
    const { approval, accounts, ...connection } = profileDocument;
    profile = validateProfile({ ...connection, version: 2, stage: 'pilot' });
    assert.deepEqual(await call({ account: '00New123' }), declined(503, 'ITZI_IIS_PILOT_VERIFIED'));
    assert.deepEqual(await call({ account: '00New123', overTcp: true }), declined(401));
    revoked = [expectedOwner];
    assert.deepEqual(await call({ account: '00New123' }), declined(403, 'ITZI_IDENTITY_REVOKED'));
    assert.equal(businessCalls, 2);
});
