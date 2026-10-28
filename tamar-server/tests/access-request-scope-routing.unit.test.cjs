const test = require('node:test');
const assert = require('node:assert/strict');
const factory = require('../src/infrastructure/database/modelFactory.js');
const createController = require('../src/api/controllers/AccessRequestOptionsController.js');
const AccessRequestOptionsService = require('../src/modules/accessRequests/services/AccessRequestOptionsService.js');
const AccessRequestService = require('../src/modules/accessRequests/services/AccessRequestService.js');

const ids = { actor: '6f2100000000000000000016', system: '6f2000000000000000000001', env: '6f200000000000000000000b', foreign: '6f200000000000000000000c', sub: '6f2000000000000000000015', room: '6f200000000000000000001f' };
const entities = Object.fromEntries(['system', 'env', 'sub', 'room'].map(key => [key, { _id: ids[key], name: key, key }]));
const scope = { systemId: ids.system, environmentId: ids.env, subEnvironmentId: ids.sub };
const discovered = () => factory.getDatabaseContext()?.systemTask === 'ACCESS_OPTIONS'
    && factory.getDatabaseContext().environmentIds?.length === 1
    && factory.getDatabaseContext().environmentIds[0] === ids.env;
function optionsService() {
    return new AccessRequestOptionsService({ organization: {
        hierarchyAdapter: { findActiveSystemById: async () => entities.system },
        hierarchyService: { resolveLineage: async () => ({ system: entities.system, environment: entities.env, subEnvironment: entities.sub }) },
        systemRepository: { findOperational: async () => [entities.system] },
        environmentRepository: { findBySystemId: async () => [entities.env] },
        subEnvironmentRepository: { findByEnvironmentId: async () => discovered() ? [entities.sub] : [] },
        roomRepository: { findBySubEnvironmentIds: async () => discovered() ? [entities.room] : [] }
    } });
}
async function options(query, service = optionsService()) {
    let body;
    await createController({ accessRequestOptionsService: service }).getOptions({ query }, { json: value => { body = value; } });
    return body;
}
test('a provisioned requester without memberships can discover children without inheriting operational access', async () => {
    await factory.withActorDatabaseContext(ids.actor, async () => {
        const before = factory.getDatabaseContext();
        const body = await options(scope);
        assert.deepEqual(body.data.subEnvironments.map(item => item.id), [ids.sub]);
        assert.deepEqual(body.data.rooms.map(item => item.id), [ids.room]);
        assert.deepEqual(Object.keys(body.data.rooms[0]).sort(), ['id', 'key', 'name']);
        assert.equal(factory.getDatabaseContext(), before);
        assert.equal(before.systemTask, undefined);
    });
});
test('discovery scope is empty at root and bounded to the exact selected environment', async () => {
    for (const [query, expected] of [[{}, []], [{ systemId: ids.system }, []], [scope, [ids.env]]]) {
        await options(query, { getOptions: async parsed => {
            const context = factory.getDatabaseContext();
            assert.equal(context.systemTask, 'ACCESS_OPTIONS');
            assert.deepEqual(context.environmentIds, expected);
            assert.equal(context.actorId, undefined);
            assert.equal(context.session, undefined);
            return { parsed };
        } });
    }
});
test('invalid and extra query fields are rejected before discovery executes', async () => {
    for (const query of [{ environmentId: 'bad' }, { actorId: ids.actor }, { systemTask: 'BOOTSTRAP' }]) {
        let calls = 0;
        await assert.rejects(options(query, { getOptions: async () => { calls++; } }));
        assert.equal(calls, 0);
    }
});
test('existing parent-lineage validation is preserved and context restores on errors', async () => {
    await factory.withActorDatabaseContext(ids.actor, async () => {
        const before = factory.getDatabaseContext();
        await assert.rejects(options({ environmentId: ids.env }), error => error.code === 'SCOPE_LINEAGE_MISMATCH');
        assert.equal(factory.getDatabaseContext(), before);
    });
});
const payload = { requesterUserId: ids.actor, requesterIdentitySnapshot: { provider: 'synthetic', subject: 'requester', personalNumber: '007200016' }, requestedRole: 'ROOM_USER', requestedScopeType: 'ROOM', requestedScopeId: ids.room, ...scope, roomId: ids.room, reason: 'Synthetic request' };
test('request creation resolves only its requested hierarchy, then writes under the original actor transaction', async () => {
    const session = { synthetic: true };
    await factory.withDatabaseContext({ actorId: ids.actor, environmentIds: [ids.foreign], session }, async () => {
        const original = factory.getDatabaseContext();
        const service = new AccessRequestService({
            userRepository: { findActiveById: async () => ({ _id: ids.actor }) },
            hierarchyIntegrityService: { resolveScope: async (requested, options) => {
                assert.equal(discovered(), true);
                assert.equal(factory.getDatabaseContext().session, session);
                assert.equal(options.session, session);
                return { scopeType: 'ROOM', scopeId: ids.room, ...scope, roomId: ids.room };
            } },
            membershipRepository: { findActiveEquivalent: async () => { assert.equal(factory.getDatabaseContext(), original); return null; } },
            accessRequestRepository: {
                findPendingEquivalent: async () => null,
                create: async value => { assert.equal(factory.getDatabaseContext(), original); return { ...value, status: 'PENDING' }; }
            }
        });
        const request = await service.createAccessRequestInTransaction(payload, { session });
        assert.equal(request.status, 'PENDING');
        assert.equal(request.roomId, ids.room);
        assert.equal(factory.getDatabaseContext(), original);
    });
});
test('inactive requester is still rejected before hierarchy discovery or writes', async () => {
    let resolves = 0, writes = 0;
    const service = new AccessRequestService({ userRepository: { findActiveById: async () => null },
        hierarchyIntegrityService: { resolveScope: async () => { resolves++; } },
        accessRequestRepository: { create: async () => { writes++; } } });
    await assert.rejects(service.createAccessRequestInTransaction(payload, {}), error => error.code === 'USER_DISABLED');
    assert.equal(resolves, 0); assert.equal(writes, 0);
});
