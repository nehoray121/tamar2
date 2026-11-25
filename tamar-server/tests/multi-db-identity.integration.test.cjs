const assert = require('node:assert/strict');
const { before, beforeEach, after, test } = require('node:test');
const mongoose = require('mongoose');
const { connectTestDatabase, clearTestCollections, dropAndDisconnectTestDatabase } = require('./helpers/testDatabase.js');
const { createTestConfig } = require('./helpers/authFixture.js');
const createServiceContainer = require('../src/infrastructure/bootstrap/createServiceContainer.js');
const { withDatabaseContext, withActorDatabaseContext, provisionEnvironment } = require('../src/infrastructure/database/modelFactory.js');
const { environmentDatabaseName } = require('../src/infrastructure/database/topology.js');
const User = require('../src/modules/users/models/User.js');
const Membership = require('../src/modules/memberships/models/OrganizationMembership.js');
const System = require('../src/modules/organization/models/System.js');
const SubEnvironment = require('../src/modules/organization/models/SubEnvironment.js');
const Room = require('../src/modules/organization/models/Room.js');
const Ticket = require('../src/modules/tickets/models/Ticket.js');
const TicketHistory = require('../src/modules/tickets/models/TicketHistory.js');
const AssignmentRepository = require('../src/modules/tickets/repositories/TicketAssignmentRepository.js');
const UserDeletionService = require('../src/modules/users/services/UserDeletionService.js');
const { assertIdentitySessionCurrent } = require('../src/shared/auth/DeletedIdentityRevocation.js');

before(connectTestDatabase);
beforeEach(clearTestCollections);
after(dropAndDisconnectTestDatabase);
const bootstrap = (fn) => withDatabaseContext({ systemTask: 'BOOTSTRAP' }, fn);
const logger = { info() {}, warn() {}, error() {}, debug() {} };
const strings = (values) => values.map(String).sort();

async function fixture() {
    return bootstrap(async () => {
        const services = createServiceContainer({ config: createTestConfig(), logger });
        const systems = [];
        for (const key of ['identity-a', 'identity-b']) systems.push(await System.create({ key, name: key }));
        const branches = [];
        for (let index = 0; index < 3; index += 1) {
            const system = systems[index === 2 ? 1 : 0];
            const environment = await provisionEnvironment({ systemId: system._id, key: `identity-env-${index}`, name: `Synthetic environment ${index}` });
            const sub = await SubEnvironment.create({ systemId: system._id, environmentId: environment._id, key: `identity-sub-${index}`, name: `Synthetic sub ${index}` });
            const room = await Room.create({ systemId: system._id, environmentId: environment._id, subEnvironmentId: sub._id, key: `identity-room-${index}`, name: `Synthetic room ${index}` });
            branches.push({ system, environment, sub, room });
        }
        let number = 1;
        const user = async () => {
            const personalNumber = `00123${String(number++).padStart(4, '0')}`;
            return User.create({ personalNumber, displayName: 'Synthetic identity user',
                externalIdentity: { provider: 'test-sso', subject: `multi-db-${personalNumber}` } });
        };
        const member = (account, branch, role = 'ROOM_USER') => Membership.create({
            userId: account._id, role, scopeType: 'ROOM', scopeId: branch.room._id,
            systemId: branch.system._id, environmentId: branch.environment._id,
            subEnvironmentId: branch.sub._id, roomId: branch.room._id, isActive: true
        });
        const admin = await user();
        await Membership.create({ userId: admin._id, role: 'SUPER_ADMIN', scopeType: 'SYSTEM',
            scopeId: systems[0]._id, systemId: systems[0]._id, isActive: true });
        const target = await user();
        const firstMembership = await member(target, branches[0]);
        let sequence = 0;
        const ticket = async (branch, account = target) => {
            sequence += 1;
            const row = await Ticket.create({
                systemId: branch.system._id, environmentId: branch.environment._id,
                subEnvironmentId: branch.sub._id, originalRoomId: branch.room._id,
                currentRoomId: branch.room._id, visibleRoomIds: [branch.room._id],
                sequenceNumber: sequence, ticketNumber: `SYNTHETIC-IDENTITY-${sequence}`,
                subject: 'Synthetic retained inquiry', description: 'Deletion must retain this inquiry',
                createdBy: account._id, activeAssigneeIds: [account._id], priority: 'LOW'
            });
            await new AssignmentRepository().createMany([{
                ticketId: row._id, ticketNumber: row.ticketNumber, systemId: branch.system._id,
                environmentId: branch.environment._id, subEnvironmentId: branch.sub._id,
                roomId: branch.room._id, userId: account._id, assignedBy: admin._id,
                assignedAt: new Date(), assignmentSource: 'SINGLE', isActive: true
            }]);
            return row;
        };
        return { services, branches, systems, admin, target, firstMembership, user, member, ticket,
            deletion: new UserDeletionService(services.userManagementService) };
    });
}

test('one canonical String user spans environments while central collections and per-environment placement remain exact', async () => {
    const f = await fixture();
    await bootstrap(() => f.member(f.target, f.branches[1]));
    const persisted = await User.findById(f.target._id).select('+personalNumber').lean();
    assert.equal(persisted.personalNumber, '001230002');
    assert.equal(typeof persisted.personalNumber, 'string');
    assert.equal(await User.countDocuments({ personalNumber: persisted.personalNumber }), 1);
    assert.equal(await Membership.countDocuments({ userId: f.target._id }), 2);
    const client = mongoose.connection.getClient();
    const names = async (database) => (await client.db(database).listCollections({}, { nameOnly: true }).toArray())
        .map((row) => row.name).filter((name) => !name.startsWith('system.')).sort();
    assert.deepEqual(await names('tamar_users'), ['accessRequests', 'learningProgress', 'memberships', 'userLifecycle', 'users']);
    assert.deepEqual(await names('tamar_management'), ['auditEvents', 'intakeDirectory', 'integrationClients', 'operationsReportReceipts', 'operationsReports', 'organizationRegistry', 'runtime', 'ticketDirectory']);
    for (const branch of f.branches) {
        const database = branch.environment.databaseName;
        assert.deepEqual(await names(database), ['boardCategories', 'events', 'intakeCategories', 'intakeRequests', 'integrationTicketLinks', 'itziRouting',
            'operationsActivity', 'operationsSessions', 'operationsViews', 'organizationNodes', 'runtime', 'settings', 'slaPolicies', 'ticketMessages', 'tickets', 'userBoardState']);
        assert.equal(await client.db(database).collection('organizationNodes').countDocuments({ recordKind: 'ROOM' }), 1);
    }
    const access = await f.services.scopeResolver.resolveEffectiveAccess(f.target._id);
    assert.deepEqual(strings(access.roomIds), strings(f.branches.slice(0, 2).map((row) => row.room._id)));
});

test('global deletion commits assignments, history, identity revocation and retry receipt across two environment databases', async () => {
    const f = await fixture();
    const tickets = await bootstrap(async () => {
        await f.member(f.target, f.branches[1]);
        return [await f.ticket(f.branches[0]), await f.ticket(f.branches[1])];
    });
    const preview = await f.deletion.preview(f.admin._id, f.target._id);
    assert.equal(preview.counts.activeAssignments, 2);
    const removed = await f.deletion.delete(f.admin._id, f.target._id, preview.confirmationToken);
    assert.equal(removed.deleted, true);
    assert.equal(await User.findById(f.target._id), null);
    assert.equal(await Membership.countDocuments({ userId: f.target._id }), 0);
    const client = mongoose.connection.getClient();
    for (const [index, ticket] of tickets.entries()) {
        const database = client.db(f.branches[index].environment.databaseName);
        const fresh = await database.collection('tickets').findOne({ _id: ticket._id });
        assert.equal(String(fresh.createdBy), String(f.target._id));
        assert.deepEqual(fresh.activeAssigneeIds, []);
        assert.deepEqual(fresh.activeAssignments, []);
        const assignment = await database.collection('events').findOne({ recordKind: 'ASSIGNMENT', ticketId: ticket._id });
        assert.equal(assignment.isActive, false);
        assert.equal(assignment.endedReason, 'USER_DELETED');
        assert.equal(await database.collection('events').countDocuments({ recordKind: 'TICKET_HISTORY', ticketId: ticket._id, eventType: 'TICKET_ASSIGNEES_UPDATED' }), 1);
        const directory = await client.db('tamar_management').collection('ticketDirectory').findOne({ _id: ticket._id });
        assert.deepEqual(directory.activeAssigneeIds, []);
    }
    const records = await client.db('tamar_users').collection('userLifecycle').find({}).toArray();
    assert.deepEqual(records.map((row) => row.recordKind).sort(), ['DELETION_RECEIPT', 'IDENTITY_REVOCATION', 'LIFECYCLE_LOCK']);
    assert.equal(records.some((row) => Object.hasOwn(row, 'personalNumber') || Object.hasOwn(row, 'displayName')), false);
    await assert.rejects(assertIdentitySessionCurrent({ provider: f.target.externalIdentity.provider,
        subject: f.target.externalIdentity.subject,
        tokenIssuedAt: new Date(0) }), (error) => error.code === 'ACCOUNT_SESSION_REVOKED');
    assert.deepEqual(await f.deletion.delete(f.admin._id, f.target._id, preview.confirmationToken), removed);
    const audit = await client.db('tamar_management').collection('auditEvents').find({
        eventType: 'USER_DELETED', entityId: f.target._id
    }).toArray();
    assert.equal(audit.length, 1, 'lost-response replay must not duplicate the administrative event');
    assert.equal(String(audit[0].actorUserId), String(f.admin._id));
    assert.equal(Object.hasOwn(audit[0], 'personalNumber'), false);
    const replacement = await User.create({ personalNumber: f.target.personalNumber, displayName: 'Synthetic new account' });
    assert.notEqual(String(replacement._id), String(f.target._id));
    assert.equal(await Membership.countDocuments({ userId: replacement._id }), 0);
});

test('outside-scope operational assignment cannot be hidden by actor environment routing during deletion', async () => {
    const f = await fixture();
    const outside = await bootstrap(() => f.ticket(f.branches[2]));
    await assert.rejects(withActorDatabaseContext(f.admin._id,
        () => f.deletion.preview(f.admin._id, f.target._id)),
    (error) => error.code === 'USER_DELETE_SCOPE_FORBIDDEN');
    assert.ok(await User.findById(f.target._id));
    const rows = await mongoose.connection.getClient().db(f.branches[2].environment.databaseName)
        .collection('events').find({ recordKind: 'ASSIGNMENT', ticketId: outside._id }).toArray();
    assert.equal(rows.length, 1);
    assert.equal(rows[0].isActive, true);
});

test('second-environment history failure rolls the whole deletion back and retry completes once', async (t) => {
    const f = await fixture();
    const tickets = await bootstrap(async () => {
        await f.member(f.target, f.branches[1]);
        return [await f.ticket(f.branches[0]), await f.ticket(f.branches[1])];
    });
    const preview = await f.deletion.preview(f.admin._id, f.target._id);
    const original = TicketHistory.create.bind(TicketHistory);
    let calls = 0;
    const mocked = t.mock.method(TicketHistory, 'create', async (...args) => {
        calls += 1;
        if (calls === 2) throw new Error('Synthetic second-environment write failure');
        return original(...args);
    });
    await assert.rejects(f.deletion.delete(f.admin._id, f.target._id, preview.confirmationToken), /second-environment/);
    mocked.mock.restore();
    assert.ok(await User.findById(f.target._id));
    assert.equal(await Membership.countDocuments({ userId: f.target._id }), 2);
    assert.equal(await mongoose.connection.getClient().db('tamar_management').collection('auditEvents')
        .countDocuments({ eventType: 'USER_DELETED', entityId: f.target._id }), 0);
    for (const [index, ticket] of tickets.entries()) {
        const database = mongoose.connection.getClient().db(f.branches[index].environment.databaseName);
        const fresh = await database.collection('tickets').findOne({ _id: ticket._id });
        assert.deepEqual(strings(fresh.activeAssigneeIds), [String(f.target._id)]);
        assert.equal(await database.collection('events').countDocuments({ ticketId: ticket._id, recordKind: 'ASSIGNMENT', isActive: true }), 1);
        assert.equal(await database.collection('events').countDocuments({ ticketId: ticket._id, recordKind: 'TICKET_HISTORY' }), 0);
    }
    assert.equal((await f.deletion.delete(f.admin._id, f.target._id, preview.confirmationToken)).deleted, true);
});

test('central audit insert and all account/environment mutations share one rollback boundary', async () => {
    const f = await fixture();
    const ticket = await bootstrap(() => f.ticket(f.branches[0]));
    const preview = await f.deletion.preview(f.admin._id, f.target._id);
    const management = f.services.userManagementService;
    const original = management.centralAudit;
    assert.equal(typeof original, 'function', 'the production container must provide its audit writer');
    management.centralAudit = async (...args) => {
        await original(...args);
        throw new Error('Synthetic failure after audit insert');
    };
    await assert.rejects(f.deletion.delete(f.admin._id, f.target._id, preview.confirmationToken), /after audit insert/);
    management.centralAudit = original;
    const client = mongoose.connection.getClient();
    assert.ok(await User.findById(f.target._id));
    assert.equal(await client.db('tamar_management').collection('auditEvents').countDocuments({ entityId: f.target._id }), 0);
    assert.equal(await client.db('tamar_users').collection('userLifecycle').countDocuments({ recordKind: 'DELETION_RECEIPT' }), 0);
    const persisted = await client.db(f.branches[0].environment.databaseName).collection('tickets').findOne({ _id: ticket._id });
    assert.deepEqual(strings(persisted.activeAssigneeIds), [String(f.target._id)]);
    assert.equal((await f.deletion.delete(f.admin._id, f.target._id, preview.confirmationToken)).deleted, true);
});

test('concurrent administrator deletion cannot remove the last effective administrator', async () => {
    const f = await fixture();
    const managers = await bootstrap(async () => {
        const result = [await f.user(), await f.user()];
        for (const manager of result) await f.member(manager, f.branches[1], 'ROOM_MANAGER');
        return result;
    });
    const previews = [];
    for (const manager of managers) previews.push(await f.deletion.preview(f.admin._id, manager._id));
    const outcomes = await Promise.allSettled(managers.map((manager, index) =>
        f.deletion.delete(f.admin._id, manager._id, previews[index].confirmationToken)));
    assert.equal(outcomes.filter((row) => row.status === 'fulfilled').length, 1);
    assert.equal(outcomes.find((row) => row.status === 'rejected').reason.code, 'USER_DELETE_LAST_ADMIN');
    assert.equal(await User.countDocuments({ _id: { $in: managers.map((row) => row._id) } }), 1);
});

test('fresh authorization loses revoked access and concurrent users keep independent environment contexts', async () => {
    const f = await fixture();
    const other = await bootstrap(async () => {
        const account = await f.user(); await f.member(account, f.branches[2]); return account;
    });
    const accesses = await Promise.all([f.target, other, f.target, other].map((account) =>
        f.services.scopeResolver.resolveEffectiveAccess(account._id)));
    for (const [index, access] of accesses.entries()) {
        assert.deepEqual(access.roomIds, [String(f.branches[index % 2 === 0 ? 0 : 2].room._id)]);
    }
    await Membership.updateOne({ _id: f.firstMembership._id }, {
        $set: { isActive: false, revokedBy: f.admin._id, revokedAt: new Date() }
    });
    assert.deepEqual((await f.services.scopeResolver.resolveEffectiveAccess(f.target._id)).roomIds, []);
    assert.deepEqual((await f.services.scopeResolver.resolveEffectiveAccess(other._id)).roomIds, [String(f.branches[2].room._id)]);
});
