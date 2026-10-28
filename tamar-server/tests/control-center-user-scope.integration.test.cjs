'use strict';

const assert = require('node:assert/strict');
const { before, after, test } = require('node:test');
const { connectTestDatabase, clearTestCollections, dropAndDisconnectTestDatabase } = require('./helpers/testDatabase.js');
const { application, createFixture, request, id } = require('../../e2e/itzi/fixture.cjs');
const User = require('../src/modules/users/models/User.js');
const Membership = require('../src/modules/memberships/models/OrganizationMembership.js');

before(connectTestDatabase);
after(dropAndDisconnectTestDatabase);

test('Control Center selection intersects applicable memberships before paging, roles and full-result KPIs', async (t) => {
    await clearTestCollections();
    const runtime = await application();
    try {
        const f = await createFixture(runtime, { foreign: true });
        const [a, b, foreign] = f.graphs;
        const scope = (graph, room = 0) => ({ systemId: graph.system._id, environmentId: graph.environment._id,
            subEnvironmentId: graph.subEnvironment._id, roomId: graph.rooms[room]._id,
            scopeType: 'ROOM', scopeId: graph.rooms[room]._id });
        const users = await User.insertMany(Array.from({ length: 107 }, (_, index) => ({
            personalNumber: `0094${String(index).padStart(5, '0')}`, displayName: `zz scoped ${String(index).padStart(3, '0')}`,
            isActive: index !== 106
        })));
        await Membership.insertMany(users.map((user, index) => ({ userId: user._id,
            role: index >= 97 ? 'ROOM_MANAGER' : 'ROOM_USER', ...scope(a), assignedBy: f.users.super.id })));
        const sibling = await User.create({ personalNumber: '009499990', displayName: 'zz sibling room', isActive: true });
        const outside = await User.create({ personalNumber: '009499991', displayName: 'zz outside environment', isActive: true });
        const cross = await User.create({ personalNumber: '009499992', displayName: 'zz cross assignment', isActive: true });
        const hidden = await User.create({ personalNumber: '009499993', displayName: 'zz foreign system', isActive: true });
        const unassigned = await User.create({ personalNumber: '009499994', displayName: 'zz unassigned', isActive: true });
        await Membership.insertMany([
            { userId: sibling._id, role: 'ROOM_USER', ...scope(a, 1), assignedBy: f.users.super.id },
            { userId: outside._id, role: 'ROOM_USER', ...scope(b), assignedBy: f.users.super.id },
            { userId: cross._id, role: 'ROOM_USER', ...scope(a), assignedBy: f.users.super.id },
            { userId: cross._id, role: 'ROOM_MANAGER', ...scope(b), assignedBy: f.users.super.id },
            { userId: hidden._id, role: 'ROOM_USER', ...scope(foreign), assignedBy: f.users.super.id }
        ]);
        const selected = { environmentId: id(a.environment), subEnvironmentId: id(a.subEnvironment), roomId: id(a.rooms[0]) };
        const list = async (query = {}, actor = 'super', status = 200) => {
            const response = await request(runtime, `/api/users?${new URLSearchParams(query)}`, { token: f.users[actor].token });
            assert.equal(response.status, status, JSON.stringify(response.body));
            return response.data || response.body;
        };
        await t.test('environment, sub-environment and room include applicable ancestor administrators and exclude unrelated assignments', async () => {
            const environment = await list({ environmentId: id(a.environment), limit: 100 });
            assert.equal(environment.pagination.totalItems, 115); // six fixture actors + 107 + sibling + cross
            const sub = await list({ subEnvironmentId: id(a.subEnvironment), limit: 100 });
            assert.equal(sub.pagination.totalItems, 115);
            const room = await list({ ...selected, limit: 100 });
            assert.equal(room.pagination.totalItems, 113); // destination manager and sibling excluded
            const roomLast = await list({ ...selected, limit: 100, page: 2 });
            const roomItems = [...room.items, ...roomLast.items];
            for (const actor of ['super', 'environmentAdmin', 'subAdmin', 'manager', 'ordinary']) {
                assert.ok(roomItems.some(user => user.id === f.users[actor].id), actor);
            }
            assert.ok(!roomItems.some(user => [id(sibling), id(outside), id(hidden), id(unassigned)].includes(user.id)));
            const other = await list({ environmentId: id(b.environment), limit: 100 });
            assert.deepEqual(new Set(other.items.map(user => user.id)), new Set([f.users.super.id, id(outside), id(cross)]));
        });
        await t.test('the selected membership determines role and DTO; multiple assignments do not duplicate counts', async () => {
            const local = await list({ ...selected, search: 'zz cross' });
            assert.equal(local.pagination.totalItems, 1);
            assert.equal(local.items[0].primaryRole, 'ROOM_USER');
            assert.equal(local.items[0].memberships.length, 1);
            assert.equal(local.items[0].memberships[0].roomId, id(a.rooms[0]));
            assert.equal((await list({ ...selected, search: 'zz cross', primaryRole: 'ROOM_MANAGER' })).pagination.totalItems, 0);
            assert.equal((await list({ ...selected, search: 'zz cross', role: 'ROOM_MANAGER' })).pagination.totalItems, 0);
            assert.equal((await list({ search: 'zz cross' })).items[0].primaryRole, 'ROOM_MANAGER');
        });
        await t.test('filtering precedes server pagination and summary counts exceed the 100 row payload', async () => {
            const last = await list({ ...selected, search: 'zz scoped', limit: 7, page: 16 });
            assert.equal(last.pagination.totalItems, 107);
            assert.equal(last.pagination.totalPages, 16);
            assert.equal(last.pagination.hasNext, false);
            assert.deepEqual(last.items.map(user => user.id), users.slice(105).map(id));
            const summary = await runtime.services.userManagementService.list(f.users.super.id, { ...selected, limit: 5, includeSummary: true });
            assert.equal(summary.items.length, 5);
            assert.deepEqual(summary.summary, { total: 113, active: 112, unassigned: 0, managers: 14 });
            const analytics = await request(runtime, `/api/control-center?${new URLSearchParams(selected)}`, { token: f.users.super.token });
            assert.equal(analytics.status, 200, JSON.stringify(analytics.body));
            const kpi = Object.fromEntries(analytics.data.users.kpis.map(item => [item.title, item.value]));
            assert.equal(kpi['סה״כ משתמשים'], 113);
            assert.equal(kpi['משתמשים פעילים'], 112);
            assert.equal(kpi['מנהלים'], 14);
            assert.equal(analytics.data.users.rows.length, 100);
        });
        await t.test('invalid cross-lineage selection and unauthorized scope are rejected; authority and selection share one membership', async () => {
            await list({ ...selected, environmentId: id(b.environment) }, 'super', 400);
            await list({ environmentId: id(foreign.environment) }, 'super', 403);
            await list({ environmentId: id(b.environment) }, 'environmentAdmin', 403);
            await list(selected, 'ordinary', 403);
            const envAdmin = await list({ ...selected, search: 'zz cross' }, 'environmentAdmin');
            assert.equal(envAdmin.items[0].primaryRole, 'ROOM_USER');
            assert.equal(envAdmin.items[0].memberships.length, 1);
            assert.equal((await list({ ...selected, role: 'SUPER_ADMIN' }, 'environmentAdmin')).pagination.totalItems, 0);
        });
        await t.test('the global option retains installation-wide unassigned users; selecting a room excludes them', async () => {
            await User.updateOne({ _id: f.users.super.id }, { $set: { globalAdminGrant: {
                version: 1, grantedAt: new Date(), grantedBy: 'isolated-test', reason: 'Verify existing installation-global semantics'
            } } });
            const global = await list({ search: 'zz unassigned' });
            assert.deepEqual(global.items.map(user => user.id), [id(unassigned)]);
            assert.equal((await list({ ...selected, search: 'zz unassigned' })).pagination.totalItems, 0);
            const summary = await runtime.services.userManagementService.list(f.users.super.id, { includeSummary: true, limit: 5 });
            assert.equal(summary.summary.total, await User.countDocuments());
            assert.equal(summary.summary.unassigned, 1);
        });
    } finally { await new Promise(resolve => runtime.server.close(resolve)); }
});
