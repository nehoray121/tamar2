const { test } = require('node:test');
const assert = require('node:assert/strict');
const { sessionReads } = require('../src/infrastructure/database/sessionReads.js');
const AuthenticatedIdentityService = require('../src/shared/auth/AuthenticatedIdentityService.js');
const { loadLocalAuthConfig } = require('../scripts/local-auth/config.js');
const { centralAuditRecord, appendCentralAudit } = require('../src/shared/auth/authorization/centralAudit.js');
const mongoose = require('mongoose');
const UserLifecycleLock = require('../src/modules/users/models/UserLifecycleLock.js');
const { withUserLifecycleTransaction } = require('../src/modules/users/services/UserLifecycleService.js');
const { withActorDatabaseContext, getDatabaseContext } = require('../src/infrastructure/database/modelFactory.js');
const turn = () => new Promise((resolve) => setImmediate(resolve));

test('transactional reads start one at a time and preserve ordered results', async () => {
    const calls = [];
    let active = 0;
    const operations = [1, 2, 3].map((value) => async () => {
        assert.equal(active, 0, 'parallel MongoDB transaction operation');
        active += 1; calls.push(`start:${value}`);
        await turn();
        active -= 1; calls.push(`end:${value}`);
        return value;
    });
    assert.deepEqual(await sessionReads(operations, { session: {} }), [1, 2, 3]);
    assert.deepEqual(calls, ['start:1', 'end:1', 'start:2', 'end:2', 'start:3', 'end:3']);
});

test('transactional read failure never starts later operations', async () => {
    const failure = new Error('Synthetic transaction read failure');
    const calls = [];
    await assert.rejects(sessionReads([
        async () => { calls.push('first'); throw failure; },
        async () => { calls.push('second'); }
    ], { session: {} }), (error) => error === failure);
    assert.deepEqual(calls, ['first']);
});

test('independent nontransactional reads retain concurrency', async () => {
    let active = 0;
    let peak = 0;
    await sessionReads([1, 2].map(() => async () => {
        active += 1; peak = Math.max(peak, active);
        await turn(); active -= 1;
    }));
    assert.equal(peak, 2);
});

test('verified identity resolution preserves exact String and binding on a single transaction session', async () => {
    const session = {};
    const identity = { personalNumber: '001234567', provider: 'synthetic-provider', subject: 'CaseSensitiveSubject' };
    const user = { _id: 'canonical-user', personalNumber: identity.personalNumber,
        externalIdentity: { provider: identity.provider, subject: identity.subject } };
    const calls = [];
    let active = false;
    const read = async (label, options) => {
        assert.equal(options.session, session);
        assert.equal(active, false);
        active = true; calls.push(label); await turn(); active = false;
        return user;
    };
    const service = new AuthenticatedIdentityService({ userRepository: {
        assertIdentitySessionCurrent: async (auth, options) => {
            assert.equal(auth, identity); assert.equal(options.session, session); calls.push('revocation');
        },
        findByPersonalNumber: async (number, options) => {
            assert.equal(number, '001234567'); return read('number', options);
        },
        findByExternalIdentity: async (provider, subject, options) => {
            assert.equal(provider, identity.provider); assert.equal(subject, identity.subject);
            return read('binding', options);
        },
        bindExternalIdentity: async () => assert.fail('existing binding must remain unchanged')
    } });
    assert.equal(await service.resolveUser(identity, { session }), user);
    assert.deepEqual(calls, ['revocation', 'number', 'binding']);
});

test('moving identity storage does not allow mismatched account or provider binding', async () => {
    const identity = { personalNumber: '001234567', provider: 'synthetic-provider', subject: 'subject' };
    for (const byExternal of [
        { _id: 'different-user', personalNumber: identity.personalNumber },
        { _id: 'number-user', personalNumber: identity.personalNumber,
            externalIdentity: { provider: 'other-provider', subject: identity.subject } }
    ]) {
        const byNumber = { _id: 'number-user', personalNumber: identity.personalNumber,
            externalIdentity: byExternal.externalIdentity || identity };
        const service = new AuthenticatedIdentityService({ userRepository: {
            findByPersonalNumber: async () => byNumber,
            findByExternalIdentity: async () => byExternal
        } });
        await assert.rejects(service.resolveUser(identity, { session: {} }),
            (error) => error.code === 'IDENTITY_BINDING_CONFLICT' && error.statusCode === 403);
    }
});

test('local provider requires explicit multi-database startup and retains development-only mode', () => {
    const source = { NODE_ENV: 'development', TAMAR_AUTH_MODE: 'local-personal-number',
        MONGODB_DATABASE: 'tamar_management' };
    assert.equal(loadLocalAuthConfig(source).host, '127.0.0.1');
    for (const database of ['tamar_dev', 'tamar_test', 'tamar_users', 'admin', 'tamar_env_client']) {
        assert.throws(() => loadLocalAuthConfig({ ...source, MONGODB_DATABASE: database }), /tamar_management/);
    }
    assert.throws(() => loadLocalAuthConfig({ ...source, NODE_ENV: 'production' }), /development/);
});

test('central audit retains only validated administrative references and rejects missing transaction sessions', async () => {
    const id = '000000000000000000000001';
    const row = centralAuditRecord({ action: 'USER_DELETED', actorUserId: id,
        targetType: 'USER', targetId: id, systemId: id,
        personalNumber: '001234567', displayName: 'Must not retain', confirmationToken: 'must-not-retain',
        account: { personalNumber: '001234567' } }, new Date(0));
    assert.deepEqual(Object.keys(row).sort(), ['action', 'actorUserId', 'createdAt', 'entityId', 'entityType', 'eventType', 'systemId']);
    assert.equal(JSON.stringify(row).includes('001234567'), false);
    assert.throws(() => centralAuditRecord({ action: 'LOGIN_PAYLOAD', targetType: 'USER' }), /Unsupported/);
    assert.throws(() => centralAuditRecord({ action: 'USER_DELETED', targetType: 'USER', actorUserId: 'untrusted' }), /actorUserId/);
    await assert.rejects(appendCentralAudit({}), /transaction session/);
});

test('a retried lifecycle transaction never reuses an aborted attempt routing cache', async (t) => {
    const actorId = '000000000000000000000001';
    let attempts = 0;
    const session = { endSession: async () => {}, withTransaction: async (work) => {
        await assert.rejects(work(), /Synthetic retry/);
        await work();
    } };
    t.mock.method(mongoose, 'startSession', async () => session);
    t.mock.method(UserLifecycleLock, 'updateOne', () => ({ exec: async () => ({}) }));
    t.mock.method(UserLifecycleLock, 'findOneAndUpdate', () => ({ exec: async () => ({}) }));
    const result = await withActorDatabaseContext(actorId, async () => {
        getDatabaseContext().cache.set('request-read', 'outside snapshot');
        return withUserLifecycleTransaction(async (actualSession) => {
            const context = getDatabaseContext();
            assert.equal(actualSession, session);
            assert.equal(context.session, session);
            assert.equal(context.actorId, actorId);
            assert.equal(context.cache.has('request-read'), false);
            assert.equal(context.cache.has('attempt-read'), false);
            context.cache.set('attempt-read', ++attempts);
            if (attempts === 1) throw new Error('Synthetic retry');
            return attempts;
        });
    });
    assert.equal(result, 2);
    assert.equal(attempts, 2);
});
