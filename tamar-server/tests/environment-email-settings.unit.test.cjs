const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const Environment = require('../src/modules/organization/models/Environment.js');
const Service = require('../src/modules/organization/services/EnvironmentEmailSettingsService.js');
const OrganizationHierarchyMutationService = require('../src/modules/organization/services/OrganizationHierarchyMutationService.js');
const {
    parseEnvironmentEmailSettings, environmentEmailSettingsDto,
    canManageEnvironmentEmailSettings
} = require('../src/modules/organization/domain/environmentEmailSettings.js');
const {
    parseCreateInput, parseCreateEnvironmentInput, parseEmailSettingsVersion
} = require('../src/api/controllers/OrganizationHierarchyController.js');
const createRoutes = require('../src/api/routes/organizationHierarchy.routes.js');
const UserManagementService = require('../src/modules/users/services/UserManagementService.js');

const ids = {
    actor: '000000000000000000000001',
    system: '000000000000000000000002',
    environment: '000000000000000000000003',
    other: '000000000000000000000004'
};
const environment = () => ({
    _id: ids.environment, systemId: ids.system, name: 'Test environment',
    isActive: true, archivedAt: null, provisioningState: 'READY'
});
const access = (role, patch = {}) => ({
    isActive: true, global: false, environmentIds: [ids.environment],
    memberships: role ? [{
        role, systemId: ids.system, environmentId: ids.environment, isActive: true
    }] : [],
    ...patch
});
const errorCode = (code) => (error) => error.code === code;

function harness(role = 'ENVIRONMENT_ADMIN', options = {}) {
    let record = environment();
    let currentAccess = access(role, options.access);
    const state = { updates: [], audits: [], authorizationReads: 0, transactions: 0 };
    const session = { marker: 'transaction' };
    let transactionQueue = Promise.resolve();
    const service = new Service({
        authorizationService: {
            integrityService: { resolveEnvironment: async (_id, flags) => {
                assert.equal(_id, ids.environment);
                assert.equal(flags.requireOperational, true);
                if (flags.session) assert.equal(flags.session, session);
                if (!record.isActive) throw Object.assign(new Error('inactive'), { code: 'ORGANIZATION_NODE_INACTIVE' });
                return { environment: structuredClone(record) };
            } },
            access: async (userId, options) => {
                assert.equal(String(userId), ids.actor);
                if (options.session) assert.equal(options.session, session);
                state.authorizationReads += 1;
                return currentAccess;
            }
        },
        environmentModel: { findOneAndUpdate: (filter, update, writeOptions) => ({
            lean() { return this; },
            async exec() {
                state.updates.push({ filter, update, writeOptions });
                assert.equal(writeOptions.session, session);
                const version = record.emailSettings?.version ?? 0;
                if ((filter.$or && version !== 0)
                    || (!filter.$or && filter['emailSettings.version'] !== version)) return null;
                Object.assign(record, structuredClone(update.$set));
                return structuredClone(record);
            }
        }) },
        transactionRunner: { run: (work) => {
            const pending = transactionQueue.then(async () => {
                state.transactions += 1;
                if (options.revokeBeforeTransaction) currentAccess = access('ROOM_USER');
                const before = structuredClone(record);
                try { return await work(session); }
                catch (error) { record = before; throw error; }
            });
            transactionQueue = pending.catch(() => {});
            return pending;
        } },
        auditWriter: async (event, auditSession) => {
            assert.equal(auditSession, session);
            if (options.failAudit) throw new Error('audit write failed');
            state.audits.push(event);
        }
    });
    return { service, state, get record() { return record; } };
}

test('email settings permit only the two exact domains and reject unknown or audit fields', () => {
    for (const domain of ['IAF.idf.il', 'army.idf.il']) {
        assert.deepEqual(parseEnvironmentEmailSettings({ defaultEmailDomain: domain }), { defaultEmailDomain: domain });
    }
    for (const value of [null, [], {}, { defaultEmailDomain: null }, { defaultEmailDomain: 'iaf.idf.il' },
        { defaultEmailDomain: 'evil.example' }, { defaultEmailDomain: 'army.idf.il', updatedBy: ids.other }]) {
        assert.throws(() => parseEnvironmentEmailSettings(value), errorCode('VALIDATION_ERROR'));
    }
});

test('public environment creation requires OU while optional email configuration remains strict and unambiguous', () => {
    assert.throws(() => parseCreateEnvironmentInput({ name: 'Missing OU' }), errorCode('ENVIRONMENT_OU_INVALID'));
    assert.deepEqual(parseCreateEnvironmentInput({ name: 'No email', ou: '001' }), { ...parseCreateInput({ name: 'No email' }), ou: '001' });
    const expected = { name: 'Configured', description: undefined, ou: '002', emailSettings: { defaultEmailDomain: 'IAF.idf.il' } };
    assert.deepEqual(parseCreateEnvironmentInput({ name: 'Configured', ou: '002', defaultEmailDomain: 'IAF.idf.il' }), expected);
    assert.deepEqual(parseCreateEnvironmentInput({ name: 'Configured', ou: '002', emailSettings: expected.emailSettings }), expected);
    assert.throws(() => parseCreateEnvironmentInput({ name: 'Both', ou: '002', emailSettings: expected.emailSettings, defaultEmailDomain: 'army.idf.il' }), errorCode('VALIDATION_ERROR'));
    assert.throws(() => parseCreateInput({ name: 'Sub or room', emailSettings: expected.emailSettings }), errorCode('VALIDATION_ERROR'));
});

test('Environment schema leaves legacy rows unset and validates configured domains without new topology fields', () => {
    const legacy = new Environment(environment());
    assert.equal(legacy.emailSettings, undefined);
    assert.equal(legacy.toObject().emailSettings, undefined);
    const invalid = new Environment({ ...environment(), emailSettings: { defaultEmailDomain: 'other.invalid', version: 1, updatedBy: ids.actor, updatedAt: new Date() } });
    assert(invalid.validateSync().errors['emailSettings.defaultEmailDomain']);
    assert.deepEqual(environmentEmailSettingsDto(legacy), { defaultEmailDomain: null, version: 0, updatedAt: null, updatedBy: null });
});

for (const [role, mayWrite] of [['SUPER_ADMIN', true], ['ENVIRONMENT_ADMIN', true],
    ['SYSTEM_ADMIN', false], ['ROOM_MANAGER', false], ['ROOM_USER', false]]) {
    test(`${role} can read its environment; email-setting write authority is ${mayWrite}`, async () => {
        const h = harness(role);
        const initial = await h.service.get(ids.actor, ids.environment);
        assert.equal(initial.canUpdate, mayWrite);
        assert.equal(initial.version, 0);
        if (mayWrite) assert.equal((await h.service.update(ids.actor, ids.environment, { defaultEmailDomain: 'army.idf.il' }, 0)).version, 1);
        else {
            await assert.rejects(h.service.update(ids.actor, ids.environment, { defaultEmailDomain: 'army.idf.il' }, 0), errorCode('ENVIRONMENT_EMAIL_SETTINGS_FORBIDDEN'));
            assert.equal(h.state.updates.length, 0);
        }
    });
}

test('global grant allows updates without local membership; foreign, revoked, and inactive grants do not', async () => {
    const global = harness(null, { access: { global: true, memberships: [], environmentIds: [] } });
    assert.equal((await global.service.update(ids.actor, ids.environment, { defaultEmailDomain: 'IAF.idf.il' }, 0)).canUpdate, true);
    for (const membership of [
        { role: 'SUPER_ADMIN', systemId: ids.other },
        { role: 'ENVIRONMENT_ADMIN', systemId: ids.system, environmentId: ids.other },
        { role: 'ENVIRONMENT_ADMIN', systemId: ids.other, environmentId: ids.environment },
        { role: 'SUPER_ADMIN', systemId: ids.system, revokedAt: new Date() },
        { role: 'SUPER_ADMIN', systemId: ids.system, revokedBy: ids.other },
        { role: 'SUPER_ADMIN', systemId: ids.system, isActive: false }
    ]) assert.equal(canManageEnvironmentEmailSettings(access(null, { memberships: [membership] }), environment()), false);
    assert.equal(canManageEnvironmentEmailSettings(access('SUPER_ADMIN', { isActive: false, global: true }), environment()), false);
});

test('read rejects a foreign environment and nonoperational lineage without writes', async () => {
    const foreign = harness('ROOM_USER', { access: { environmentIds: [] } });
    await assert.rejects(foreign.service.get(ids.actor, ids.environment), errorCode('ENVIRONMENT_EMAIL_SETTINGS_FORBIDDEN'));
    const inactive = harness();
    inactive.record.isActive = false;
    await assert.rejects(inactive.service.get(ids.actor, ids.environment), errorCode('ORGANIZATION_NODE_INACTIVE'));
    assert.equal(foreign.state.updates.length + inactive.state.updates.length, 0);
});

test('update atomically persists canonical domain/version and authenticated audit actor', async () => {
    const h = harness();
    const result = await h.service.update(ids.actor, ids.environment, { defaultEmailDomain: 'IAF.idf.il' }, 0);
    assert.equal(result.defaultEmailDomain, 'IAF.idf.il');
    assert.equal(result.updatedBy, ids.actor);
    assert(result.updatedAt instanceof Date);
    assert.equal(h.state.audits.length, 1);
    assert.equal(h.state.audits[0].actorUserId, ids.actor);
    assert.equal(h.state.audits[0].previousDefaultEmailDomain, null);
    assert.equal(h.state.audits[0].version, 1);
    const { filter, update, writeOptions } = h.state.updates[0];
    assert.equal(filter.systemId, ids.system);
    assert.equal(filter.provisioningState, 'READY');
    assert.equal(filter.isActive, true);
    assert.deepEqual(Object.keys(update.$set).sort(), ['emailSettings', 'updatedBy']);
    assert.equal(writeOptions.runValidators, true);
});

test('stale initial write and concurrent same-version writes cannot overwrite the winner', async () => {
    const h = harness();
    await h.service.update(ids.actor, ids.environment, { defaultEmailDomain: 'IAF.idf.il' }, 0);
    await assert.rejects(h.service.update(ids.actor, ids.environment, { defaultEmailDomain: 'army.idf.il' }, 0), errorCode('VERSION_CONFLICT'));
    const outcomes = await Promise.allSettled([
        h.service.update(ids.actor, ids.environment, { defaultEmailDomain: 'army.idf.il' }, 1),
        h.service.update(ids.actor, ids.environment, { defaultEmailDomain: 'IAF.idf.il' }, 1)
    ]);
    assert.equal(outcomes.filter((row) => row.status === 'fulfilled').length, 1);
    assert.equal(outcomes.find((row) => row.status === 'rejected').reason.code, 'VERSION_CONFLICT');
    assert.equal(h.state.audits.length, 2);
    assert.equal(h.record.emailSettings.version, 2);
    assert.equal(h.record.emailSettings.defaultEmailDomain, 'army.idf.il');
});

test('authorization is rechecked inside the transaction and failed audit rejects the update', async () => {
    const revoked = harness('ENVIRONMENT_ADMIN', { revokeBeforeTransaction: true });
    await assert.rejects(revoked.service.update(ids.actor, ids.environment, { defaultEmailDomain: 'IAF.idf.il' }, 0), errorCode('ENVIRONMENT_EMAIL_SETTINGS_FORBIDDEN'));
    assert.equal(revoked.state.updates.length, 0);
    const auditFailure = harness('ENVIRONMENT_ADMIN', { failAudit: true });
    await assert.rejects(auditFailure.service.update(ids.actor, ids.environment, { defaultEmailDomain: 'IAF.idf.il' }, 0), /audit write failed/);
    assert.equal(auditFailure.record.emailSettings, undefined);
});

test('If-Match is mandatory and bounded; weak/quoted decimal versions are supported', () => {
    assert.throws(() => parseEmailSettingsVersion({ headers: {} }), errorCode('PRECONDITION_REQUIRED'));
    for (const raw of ['0', '"1"', 'W/"2"']) assert.equal(parseEmailSettingsVersion({ headers: { 'if-match': raw } }), Number(raw.replace(/\D/g, '')));
    for (const raw of ['*', '-1', '1.5', '9007199254740992', 'NaN', '"1', '1"', 'W/1']) {
        assert.throws(() => parseEmailSettingsVersion({ headers: { 'if-match': raw } }), errorCode('INVALID_VERSION'));
    }
});

test('creation stores only validated optional email settings and server-owned actor/version metadata', async () => {
    const payloads = [];
    const service = new OrganizationHierarchyMutationService({
        authorizationService: { assertCanCreateEnvironment: async () => ({ system: { _id: ids.system } }) },
        managementService: { createEnvironment: async (payload) => { payloads.push(payload); return { ...payload, _id: ids.environment }; } }
    });
    await service.createEnvironment(ids.actor, ids.system, { name: 'No email', ou: '001' });
    assert.equal(Object.hasOwn(payloads[0], 'emailSettings'), false);
    const result = await service.createEnvironment(ids.actor, ids.system, { name: 'Configured', ou: '002', emailSettings: { defaultEmailDomain: 'army.idf.il' } });
    assert.equal(payloads[1].emailSettings.updatedBy, ids.actor);
    assert.equal(payloads[1].emailSettings.version, 1);
    assert.equal(result.defaultEmailDomain, 'army.idf.il');
    assert.equal(result.emailSettings.version, 1);
});

test('new-account email defaults use canonical environment, preserve leading zeroes, and never override manual/empty email', async (t) => {
    const service = new UserManagementService({});
    const session = { transaction: true };
    const queries = [];
    let configuredDomain = 'IAF.idf.il';
    t.mock.method(Environment, 'findOne', (filter) => ({
        select(fields) { assert.equal(fields, 'emailSettings'); return this; },
        session(value) { assert.equal(value, session); return this; },
        lean() { return this; },
        async exec() { queries.push(filter); return { emailSettings: { defaultEmailDomain: configuredDomain } }; }
    }));
    const scope = { systemId: ids.system, environmentId: ids.environment };
    assert.equal(await service.creationEmail('001234567', undefined, scope, { session }), '001234567@IAF.idf.il');
    configuredDomain = 'army.idf.il';
    assert.equal(await service.creationEmail('001234567', undefined, scope, { session }), '001234567@army.idf.il');
    assert.equal(queries[0]._id, ids.environment);
    assert.equal(queries[0].systemId, ids.system);
    assert.equal(queries[0].isActive, true);
    assert.equal(queries[0].provisioningState, 'READY');
    for (const value of ['manual@elsewhere.invalid', '']) {
        assert.equal(await service.creationEmail('001234567', value, scope, { session }), value || undefined);
    }
    assert.equal(await service.creationEmail('001234567', undefined, { systemId: ids.system }, { session }), undefined);
    assert.equal(queries.length, 2);
    configuredDomain = undefined;
    assert.equal(await service.creationEmail('001234567', undefined, scope, { session }), undefined);
});

test('GET/PUT email routes retain authentication middleware and enforce actual HTTP If-Match/strict body', async () => {
    const h = harness();
    const app = express();
    app.use(express.json());
    const pass = (_req, _res, next) => next();
    app.use(createRoutes({
        authenticateAccessToken: (req, res, next) => {
            if (req.headers.authorization !== 'test-session') return res.status(401).json({ code: 'UNAUTHENTICATED' });
            req.user = { _id: ids.actor }; next();
        },
        requireProvisionedUser: pass, requireActiveUser: pass, requireEffectiveMembership: pass,
        mutationService: {
            getEnvironmentEmailSettings: h.service.get.bind(h.service),
            updateEnvironmentEmailSettings: h.service.update.bind(h.service)
        }
    }));
    app.use((error, _req, res, _next) => res.status(error.statusCode || 500).json({ code: error.code }));
    const server = app.listen(0, '127.0.0.1');
    await new Promise((resolve) => server.once('listening', resolve));
    try {
        const url = `http://127.0.0.1:${server.address().port}/environments/${ids.environment}/email-settings`;
        assert.equal((await fetch(url)).status, 401);
        assert.equal((await fetch(url, { method: 'PUT' })).status, 401);
        const headers = { authorization: 'test-session', 'content-type': 'application/json' };
        assert.equal((await (await fetch(url, { headers })).json()).data.version, 0);
        assert.equal((await fetch(url, { method: 'PUT', headers, body: JSON.stringify({ defaultEmailDomain: 'army.idf.il' }) })).status, 428);
        const update = await fetch(url, { method: 'PUT', headers: { ...headers, 'if-match': '"0"' }, body: JSON.stringify({ defaultEmailDomain: 'army.idf.il' }) });
        assert.equal(update.status, 200);
        assert.equal((await update.json()).data.version, 1);
        assert.equal((await fetch(url, { method: 'PUT', headers: { ...headers, 'if-match': '1' }, body: JSON.stringify({ defaultEmailDomain: 'other.invalid' }) })).status, 400);
        assert.equal((await fetch(url, { method: 'PUT', headers: { ...headers, 'if-match': '0' }, body: JSON.stringify({ defaultEmailDomain: 'IAF.idf.il' }) })).status, 409);
    } finally {
        server.closeAllConnections();
        await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
    }
});
