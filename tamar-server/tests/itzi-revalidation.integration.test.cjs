'use strict';
const assert = require('node:assert/strict');
const { test, before, beforeEach, after } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const { connectTestDatabase, clearTestCollections, dropAndDisconnectTestDatabase } = require('./helpers/testDatabase.js');
const { application, createFixture, request, ingest, configure, configPath, configInput, detail, approval, id } = require('../../e2e/itzi/windows-fixture.cjs');
const { Intake, Routing, Directory } = require('../src/modules/itzi/models.js');
const Setting = require('../src/modules/settings/models/OrganizationSetting.js');
const Ticket = require('../src/modules/tickets/models/Ticket.js');
const factory = require('../src/infrastructure/database/modelFactory.js');
let runtime;
const ok = (response, status = 200) => assert.equal(response.status, status, JSON.stringify(response.body));
const roomPath = (fixture, index, suffix) => `/api/itzi/rooms/${id(fixture.rooms[index])}/${suffix}`;
const evidence = (name, value) => {
    if (process.env.TAMAR_ITZI_TEST_OUTPUT) fs.writeFileSync(path.join(process.env.TAMAR_ITZI_TEST_OUTPUT, name), JSON.stringify(value, null, 2));
};
before(async () => { await connectTestDatabase(); runtime = await application(); });
beforeEach(clearTestCollections);
after(async () => { await new Promise(resolve => runtime.server.close(resolve)); await dropAndDisconnectTestDatabase(); });

test('Revalidation: disabled external ingress preserves authenticated internal configuration, explicit empty state and distinct errors', async () => {
    const fixture = await createFixture(runtime), service = runtime.services.itziService, originalConfig = service.config;
    service.config = { ...originalConfig, enabled: false };
    const responses = [];
    const capture = (name, response) => { responses.push({ name, status: response.status, body: response.body }); return response; };
    try {
        const initial = capture('internal-unconfigured', await request(runtime, configPath(fixture), { token: fixture.users.super.token }));
        ok(initial); assert.equal(initial.data.readiness, 'NOT_CONFIGURED'); assert.equal(initial.data.roomId, null);
        const unresolved = capture('internal-empty-unresolved', await request(runtime, `/api/itzi/environments/${id(fixture.environment)}/unresolved`, { token: fixture.users.super.token }));
        ok(unresolved); assert.deepEqual(unresolved.data.items, []); assert.equal(unresolved.data.pagination.totalItems, 0);
        const unavailable = capture('internal-room-before-config', await request(runtime, roomPath(fixture, 0, 'availability'), { token: fixture.users.manager.token }));
        ok(unavailable); assert.equal(unavailable.data.enabled, false);
        const disabled = capture('external-disabled', await ingest(runtime, fixture));
        ok(disabled, 503); assert.equal((disabled.body.error || disabled.body).code, 'ITZI_DISABLED');
        const unauthorized = capture('internal-no-token', await request(runtime, configPath(fixture)));
        ok(unauthorized, 401);
        const forbidden = capture('internal-manager-config-forbidden', await request(runtime, configPath(fixture), { token: fixture.users.manager.token }));
        ok(forbidden, 403); assert.equal(forbidden.body.error.code, 'ITZI_CONFIGURATION_FORBIDDEN');
        const missing = capture('internal-missing-route', await request(runtime, '/api/itzi/route-that-does-not-exist', { token: fixture.users.super.token }));
        ok(missing, 404); assert.equal(missing.body.error.code, 'NOT_FOUND');
        const saved = capture('internal-save-while-external-disabled', await configure(runtime, fixture));
        ok(saved); assert.equal(saved.data.readiness, 'READY'); assert.equal(saved.data.roomId, id(fixture.rooms[0]));
        const refreshed = capture('internal-refresh', await request(runtime, configPath(fixture), { token: fixture.users.super.token }));
        ok(refreshed); assert.equal(refreshed.data.version, 1); assert.equal(refreshed.data.roomId, saved.data.roomId);
        const available = capture('internal-room-after-config', await request(runtime, roomPath(fixture, 0, 'availability'), { token: fixture.users.manager.token }));
        ok(available); assert.equal(available.data.enabled, true);
        assert.equal(await Intake.countDocuments({}), 0);
        assert.equal(await Ticket.countDocuments({}), 0);
        assert.equal(service.config.enabled, false);
        evidence('external-disabled-internal-management.json', responses);
    } finally { service.config = originalConfig; }
});

test('Revalidation: malformed falsy destination values cannot silently clear a configured target', async () => {
    const fixture = await createFixture(runtime); ok(await configure(runtime, fixture));
    const original = await Routing.findOne({ environmentId: fixture.environment._id }).lean();
    const invalidDestinations = [false, 0, '', [], {}, 'not-an-object-id'].map(invalid => ({ roomId: invalid, subEnvironmentId: invalid }));
    invalidDestinations.push({}, { roomId: null }, { subEnvironmentId: null }, { roomId: id(fixture.rooms[0]), subEnvironmentId: null }, { roomId: null, subEnvironmentId: id(fixture.subEnvironment) });
    for (const destination of invalidDestinations) {
        const result = await request(runtime, configPath(fixture), { token: fixture.users.super.token, method: 'PUT', body: { expectedVersion: 1, ...destination } });
        ok(result, 400);
        assert.equal(result.body.error.code, 'INVALID_ITZI_DESTINATION');
        assert.deepEqual(await Routing.findOne({ environmentId: fixture.environment._id }).lean(), original);
    }
    const cleared = await request(runtime, configPath(fixture), { token: fixture.users.super.token, method: 'PUT', body: { expectedVersion: 1, roomId: null, subEnvironmentId: null } });
    ok(cleared); assert.equal(cleared.data.roomId, null); assert.equal(cleared.data.readiness, 'NOT_CONFIGURED');
    assert.equal(cleared.data.subEnvironmentId, null); assert.equal(cleared.data.version, 2);
    const selected = await configure(runtime, fixture, 2, 1); ok(selected);
    assert.equal(selected.data.roomId, id(fixture.rooms[1])); assert.equal(selected.data.subEnvironmentId, id(fixture.subEnvironment)); assert.equal(selected.data.readiness, 'READY'); assert.equal(selected.data.version, 3);
});

test('Revalidation: 500 pending requests move atomically; failure after 250 actual row saves rolls back every stored document and retry moves all', { timeout: 180000 }, async () => {
    const fixture = await createFixture(runtime), pendingCount = 500, half = pendingCount / 2, receipts = [];
    const ingestStarted = Date.now();
    // Exercise the real authenticated ingestion API, including 250 unresolved
    // records and 250 records received after the explicit initial destination.
    for (let index = 0; index < pendingCount; index += 1) {
        if (index === half) ok(await configure(runtime, fixture));
        const accepted = await ingest(runtime, fixture); ok(accepted, 201); receipts.push(accepted.body);
    }
    const ingestionMs = Date.now() - ingestStarted;
    const approvedReceipt = await ingest(runtime, fixture); ok(approvedReceipt, 201);
    const approvedDetail = await detail(runtime, fixture, approvedReceipt.body); ok(approvedDetail);
    ok(await approval(runtime, fixture, approvedDetail.data));
    const rejectedReceipt = await ingest(runtime, fixture); ok(rejectedReceipt, 201);
    const rejectedDetail = await detail(runtime, fixture, rejectedReceipt.body); ok(rejectedDetail);
    ok(await request(runtime, `/api/itzi/intake-requests/${rejectedDetail.data.id}/reject`, { token: fixture.users.manager.token, method: 'POST', body: { expectedVersion: rejectedDetail.data.version, routingVersion: rejectedDetail.data.routingVersion, reason: 'Synthetic final record retained in original room' } }));
    const note = await detail(runtime, fixture, receipts[0]); ok(note);
    ok(await request(runtime, `/api/itzi/intake-requests/${note.data.id}`, { token: fixture.users.manager.token, method: 'PATCH', body: { expectedVersion: note.data.version, routingVersion: note.data.routingVersion, reviewDraft: { fieldValues: { oldRoomNote: 'Preserve this old-room draft value' } } } }));
    const filter = { environmentId: fixture.environment._id };
    const originalIntakes = await Intake.find(filter).sort({ _id: 1 }).lean();
    const originalRoute = await Routing.findOne(filter).lean();
    const originalSettings = await Setting.find({ scopeType: 'ROOM', scopeId: { $in: fixture.rooms.map(room => room._id) }, namespace: 'room-settings' }).sort({ _id: 1 }).lean();
    const originalDirectory = await Directory.find(filter).sort({ _id: 1 }).lean();
    const originalTickets = await Ticket.find(filter).sort({ _id: 1 }).lean();
    const auditCollection = factory.connectionFor('management').collection('auditEvents');
    const originalAudit = await auditCollection.find(filter).sort({ _id: 1 }).toArray();
    assert.equal(originalIntakes.filter(row => row.status === 'PENDING').length, pendingCount);
    const PhysicalIntake = await factory.modelForEnvironment('ItziIntakeRequest', fixture.environment._id);
    const originalSave = PhysicalIntake.prototype.save;
    let actualPartialWrites = 0, failed;
    const failureStarted = Date.now();
    PhysicalIntake.prototype.save = async function (...args) {
        const result = await originalSave.apply(this, args);
        if (this.status === 'PENDING' && this.routingVersion === 2 && ++actualPartialWrites === half) throw new Error('SYNTHETIC_HALF_MOVE_FAILURE_MUST_NOT_LEAK');
        return result;
    };
    try { failed = await request(runtime, configPath(fixture), { token: fixture.users.super.token, method: 'PUT', body: configInput(fixture, 1, 1) }); }
    finally { PhysicalIntake.prototype.save = originalSave; }
    const failureMs = Date.now() - failureStarted;
    ok(failed, 500); assert.equal(failed.body.success, false); assert.equal(failed.body.error.code, 'INTERNAL_ERROR');
    assert.equal(JSON.stringify(failed.body).includes('SYNTHETIC_HALF'), false); assert.equal(actualPartialWrites, half);
    assert.deepEqual(await Intake.find(filter).sort({ _id: 1 }).lean(), originalIntakes);
    assert.deepEqual(await Routing.findOne(filter).lean(), originalRoute);
    assert.deepEqual(await Setting.find({ scopeType: 'ROOM', scopeId: { $in: fixture.rooms.map(room => room._id) }, namespace: 'room-settings' }).sort({ _id: 1 }).lean(), originalSettings);
    assert.deepEqual(await Directory.find(filter).sort({ _id: 1 }).lean(), originalDirectory);
    assert.deepEqual(await Ticket.find(filter).sort({ _id: 1 }).lean(), originalTickets);
    assert.deepEqual(await auditCollection.find(filter).sort({ _id: 1 }).toArray(), originalAudit);
    const unchanged = await request(runtime, configPath(fixture), { token: fixture.users.super.token }); ok(unchanged);
    assert.equal(unchanged.data.roomId, id(fixture.rooms[0])); assert.equal(unchanged.data.version, 1); assert.equal(unchanged.data.readiness, 'READY'); assert.equal(unchanged.data.pendingCount, pendingCount);
    const retryStarted = Date.now();
    const moved = await configure(runtime, fixture, 1, 1); ok(moved);
    const retryMs = Date.now() - retryStarted;
    assert.equal(moved.data.roomId, id(fixture.rooms[1])); assert.equal(moved.data.version, 2); assert.equal(moved.data.pendingCount, pendingCount);
    const currentIntakes = await Intake.find(filter).sort({ _id: 1 }).lean();
    for (let index = 0; index < originalIntakes.length; index += 1) {
        const beforeRow = originalIntakes[index], afterRow = currentIntakes[index];
        if (beforeRow.status !== 'PENDING') { assert.deepEqual(afterRow, beforeRow); continue; }
        assert.equal(id(afterRow._id), id(beforeRow._id)); assert.equal(afterRow.externalRequestId, beforeRow.externalRequestId);
        assert.deepEqual(afterRow.rawPayload, beforeRow.rawPayload); assert.deepEqual(afterRow.receivedAt, beforeRow.receivedAt);
        assert.equal(id(afterRow.roomId), id(fixture.rooms[1])); assert.equal(afterRow.routingVersion, 2); assert.equal(afterRow.status, 'PENDING');
        assert.deepEqual(afterRow.preservedDrafts.at(-1).reviewDraft, beforeRow.reviewDraft);
        assert.equal(afterRow.preservedDrafts.at(-1).roomId, id(fixture.rooms[0]));
    }
    assert.deepEqual(await Directory.find(filter).sort({ _id: 1 }).lean(), originalDirectory);
    assert.deepEqual(await Ticket.find(filter).sort({ _id: 1 }).lean(), originalTickets);
    const previousBoard = await request(runtime, roomPath(fixture, 0, 'items'), { token: fixture.users.manager.token }); ok(previousBoard); assert.equal(previousBoard.data.pagination.totalItems, 0);
    const previousDetail = await detail(runtime, fixture, receipts[0], 'manager'); ok(previousDetail, 404);
    const currentBoard = await request(runtime, roomPath(fixture, 1, 'items?page=5&limit=100'), { token: fixture.users.destinationManager.token }); ok(currentBoard);
    assert.equal(currentBoard.data.items.length, 100); assert.equal(currentBoard.data.pagination.totalItems, pendingCount); assert.equal(currentBoard.data.pagination.totalPages, 5); assert.equal(currentBoard.data.counts.PENDING, pendingCount); assert.equal(currentBoard.data.counts.all, pendingCount);
    evidence('large-queue-migration.json', { pendingCount, receivedUnresolved: half, receivedResolved: half, untouchedFinalCount: 2, failureAfterActualTransactionalRowSaves: actualPartialWrites, failureResponse: { status: failed.status, body: failed.body }, routeAfterFailure: unchanged.data, successResponse: moved.data, ingestionMs, failureMs, retryMs, allDocumentsEqualAfterRollback: true, allPendingMovedOnRetry: true, oldManagerCannotReadMovedRequest: true, finalRequestsAndTicketsUnchanged: true });
});
