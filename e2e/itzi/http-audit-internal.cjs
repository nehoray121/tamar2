'use strict';

const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const Room = require('../../tamar-server/src/modules/organization/models/Room.js');
const Setting = require('../../tamar-server/src/modules/settings/models/OrganizationSetting.js');
const Ticket = require('../../tamar-server/src/modules/tickets/models/Ticket.js');
const TicketSequence = require('../../tamar-server/src/modules/tickets/models/TicketSequence.js');
const { Intake, Routing, Directory, Link, Category } = require('../../tamar-server/src/modules/itzi/models.js');
const factory = require('../../tamar-server/src/infrastructure/database/modelFactory.js');
const { TEMPLATE } = require('../../tamar-server/src/modules/itzi/managedFields.js');

module.exports = async function auditInternal(ctx) {
    const { runtime, fixture } = ctx;
    const f = await fixture.createFixture(runtime, { foreign: true });
    const id = value => String(value?._id || value?.id || value);
    const label = text => `${ctx.runId} ${text}`.slice(0, 180);
    const categoryLabel = text => label(text).slice(0, 80);
    const token = actor => f.users[actor || 'super'].token;
    const http = (pathname, options = {}) => ctx.request(runtime, pathname, options);
    const internal = (pathname, options = {}, actor = 'super') => http(pathname, { token: token(actor), ...options });
    const ok = (response, status = 200) => { assert.equal(response.status, status, JSON.stringify(response.body)); return response; };
    const configPath = env => `/api/itzi/environments/${id(env || f.environment)}/config`;
    const unresolvedPath = env => `/api/itzi/environments/${id(env || f.environment)}/unresolved`;
    const boardPath = index => `/api/itzi/rooms/${id(f.rooms[index])}`;
    const itemPath = row => `/api/itzi/intake-requests/${row.intakeRequestId || row.id || id(row)}`;
    const settingsPath = index => `/api/settings/rooms/${id(f.rooms[index])}`;
    const getSettings = async (index = 0) => ok(await internal(settingsPath(index))).data;
    const saveSettings = async (current, value, actor = 'super', index = 0) => internal(settingsPath(index), {
        method: 'PUT', headers: { 'If-Match': `"${current.version}"` }, body: { value }
    }, actor);
    const getItem = async (row, actor = 'super') => ok(await internal(itemPath(row), {}, actor)).data;
    const configure = (version, index = 0) => internal(configPath(), { method: 'PUT', body: {
        expectedVersion: version, roomId: id(f.rooms[index]), subEnvironmentId: id(f.subEnvironment)
    } });
    const ingest = async (subject, overrides = {}, graph = f) => {
        const payload = fixture.body({ ...f, ...graph }, { subject: label(subject), ...overrides });
        const response = ok(await http('/api/integrations/itzi/v2/intake-requests', {
            credential: f.credential, method: 'POST', body: payload, headers: { 'Idempotency-Key': payload.externalRequestId }
        }), 201);
        return { payload, receipt: response.body };
    };
    const managed = value => value.fields.filter(field => field.ownerIntegration === 'ITZI');
    const environmentFilter = { environmentId: f.environment._id };
    const receipts = [], singleton = f.graphs[1];
    let routeVersion, category, archivedCategory, approved, rejected, approvedTicket, oldSettings, pinnedStateVersion;
    const ordinaryFieldId = `audit-old-${randomUUID()}`;
    const requiredFieldId = `audit-required-${randomUUID()}`;
    const oldDraftValue = label('ordinary draft must survive routing');
    let singletonNeedle;

    await ctx.evidence('internal-fixture', {
        runId: ctx.runId, preparation: 'Synthetic fixture created through fixture.createFixture; no collections cleared or normal database touched',
        systemId: id(f.system), environmentId: id(f.environment), roomIds: f.rooms.map(id),
        singletonEnvironmentId: id(singleton.environment), foreignEnvironmentId: id(f.graphs[2].environment),
        actorIds: Object.fromEntries(Object.entries(f.users).map(([key, actor]) => [key, actor.id]))
    });

    await ctx.step('internal: one operational room still requires an explicit destination', async () => {
        // Fixture preparation only: the application has no room-deactivation API.
        // All IT-Zi operations below go through the recorded real HTTP client.
        await Room.updateOne({ _id: singleton.rooms[1]._id, environmentId: singleton.environment._id }, { $set: { isActive: false } });
        await ctx.evidence('internal-singleton-fixture-preparation', { inactiveRoomId: id(singleton.rooms[1]), reason: 'Exactly one operational room; synthetic fixture setup only' });
        await ctx.check('one operational room in synthetic singleton environment', await Room.countDocuments({ environmentId: singleton.environment._id, isActive: true }), 1);
        const config = ok(await internal(configPath(singleton.environment))).data;
        assert.equal(config.readiness, 'NOT_CONFIGURED'); assert.equal(config.roomId, null); assert.equal(config.subEnvironmentId, null);
        singletonNeedle = await ingest('singleton unique needle one', {}, singleton);
        await ingest('singleton other request two', {}, singleton);
        assert.equal(singletonNeedle.receipt.status, 'PENDING'); assert.equal(singletonNeedle.receipt.routeStatus, 'NEEDS_CONFIGURATION');
        const availability = ok(await internal(`/api/itzi/rooms/${id(singleton.rooms[0])}/availability`)).data;
        assert.equal(availability.enabled, false);
        const unresolved = ok(await internal(unresolvedPath(singleton.environment))).data;
        assert.equal(unresolved.items.length, 2); assert.equal(unresolved.pagination.totalItems, 2);
        await ctx.check('singleton ingest creates no Ticket', await Ticket.countDocuments({ environmentId: singleton.environment._id }), 0);
        const row = await Intake.findById(singletonNeedle.receipt.intakeRequestId).lean();
        await ctx.check('singleton unresolved routing in persistent record', { roomId: row.roomId, routeStatus: row.routeStatus, status: row.status, linkedInquiryId: row.linkedInquiryId }, { roomId: null, routeStatus: 'NEEDS_CONFIGURATION', status: 'PENDING', linkedInquiryId: null });
        await ctx.check('singleton raw source unchanged', row.rawPayload, singletonNeedle.payload);
    });

    await ctx.step('internal: scoped configuration permissions and distinct invalid requests', async () => {
        for (const actor of ['ordinary', 'manager', 'environmentAdmin', 'subAdmin']) {
            const deniedRead = ok(await internal(configPath(), {}, actor), 403);
            assert.equal(deniedRead.body.error.code, 'ITZI_CONFIGURATION_FORBIDDEN');
            ok(await internal(configPath(), { method: 'PUT', body: { expectedVersion: 0, roomId: id(f.rooms[0]), subEnvironmentId: id(f.subEnvironment) } }, actor), 403);
            ok(await internal(unresolvedPath(), {}, actor), 403);
        }
        ok(await internal(configPath(f.graphs[2].environment)), 403);
        ok(await internal(configPath(f.graphs[2].environment), { method: 'PUT', body: { expectedVersion: 0, roomId: id(f.graphs[2].rooms[0]), subEnvironmentId: id(f.graphs[2].subEnvironment) } }), 403);
        ok(await http(configPath()), 401);
        const missing = ok(await internal('/api/itzi/not-a-real-route'), 404); assert.equal(missing.body.error.code, 'NOT_FOUND');
        ok(await internal('/api/itzi/environments/not-an-id/config'), 400);
        const malformed = ok(await internal(configPath(), { method: 'PUT', body: { expectedVersion: 0, roomId: false, subEnvironmentId: false } }), 400);
        assert.equal(malformed.body.error.code, 'INVALID_ITZI_DESTINATION');
        await ctx.check('denied config calls persist no routing row', await Routing.countDocuments(environmentFilter), 0);
    });

    await ctx.step('internal: unresolved queue, canonical pagination and no automatic Ticket allocation', async () => {
        const initial = ok(await internal(configPath())).data; assert.equal(initial.readiness, 'NOT_CONFIGURED');
        const empty = ok(await internal(unresolvedPath())).data; assert.deepEqual(empty.items, []); assert.equal(empty.pagination.totalItems, 0);
        for (let index = 0; index < 6; index += 1) receipts.push(await ingest(`internal seed ${index}`));
        const pages = [];
        for (let page = 1; page <= 2; page += 1) {
            const result = ok(await internal(`${unresolvedPath()}?page=${page}&limit=3`)).data;
            assert.equal(result.pagination.totalItems, 6); assert.equal(result.pagination.totalPages, 2); assert.equal(result.items.length, 3);
            pages.push(...result.items.map(row => row.id));
        }
        assert.equal(new Set(pages).size, 6);
        await ctx.check('all six intake records are pending in environment storage', await Intake.countDocuments({ ...environmentFilter, status: 'PENDING', roomId: null, routeStatus: 'NEEDS_CONFIGURATION' }), 6);
        await ctx.check('all six global intake locators persist', await Directory.countDocuments(environmentFilter), 6);
        await ctx.check('ingest allocated no ordinary Tickets', await Ticket.countDocuments(environmentFilter), 0);
        await ctx.check('ingest allocated no ordinary ticket sequence', await TicketSequence.countDocuments({ systemId: f.system._id }), 0);
    });

    await ctx.step('internal: explicit configuration provisions four optional fields and repeated provisioning preserves bindings', async () => {
        const saved = ok(await configure(0)).data; routeVersion = saved.version;
        assert.equal(saved.readiness, 'READY'); assert.equal(saved.roomId, id(f.rooms[0])); assert.equal(saved.fields.length, 4);
        const first = await getSettings();
        const fields = managed(first.value); assert.equal(fields.length, 4);
        assert.deepEqual(fields.map(field => field.protectedSourceKey).sort(), TEMPLATE.map(field => field.sourceKey).sort());
        assert.ok(fields.every(field => field.required === false && field.showInNewInquiry === true && field.showInDetails === true && field.cannotDelete === true));
        for (const systemId of ['priority', 'customerId', 'customerName', 'phone', 'description']) {
            assert.equal(first.value.sections.flatMap(section => section.fields).filter(field => field.id === systemId).length, 1);
            assert.equal(fields.filter(field => field.id === systemId).length, 0);
        }
        const repeated = ok(await configure(routeVersion)).data; routeVersion = repeated.version;
        const second = await getSettings();
        assert.equal(second.version, first.version);
        await ctx.check('repeated provisioning retains four field definitions', managed(second.value), fields);
        await ctx.check('repeated provisioning retains source bindings', second.value.itziManagedFields, first.value.itziManagedFields);
        ok(await configure(0), 409);
        const route = await Routing.findOne(environmentFilter).lean();
        await ctx.check('stale save does not alter committed route version', route.version, routeVersion);
        await ctx.check('all formerly unresolved pending requests moved to explicit room', await Intake.countDocuments({ ...environmentFilter, roomId: f.rooms[0]._id, routingVersion: routeVersion, status: 'PENDING' }), 6);
        assert.equal(ok(await internal(unresolvedPath())).data.pagination.totalItems, 0);
        oldSettings = second;
    });

    await ctx.step('internal: manager room access, availability, sorted paginated lists and search filters', async () => {
        for (const actor of ['manager', 'environmentAdmin', 'subAdmin']) {
            const available = ok(await internal(`${boardPath(0)}/availability`, {}, actor)).data;
            assert.equal(available.enabled, true); assert.equal(available.pendingCount, 6);
            ok(await internal(`${boardPath(0)}/items`, {}, actor));
        }
        for (const suffix of ['availability', 'items', 'categories']) {
            ok(await internal(`${boardPath(0)}/${suffix}`, {}, 'ordinary'), 403);
            ok(await internal(`${boardPath(0)}/${suffix}`, {}, 'destinationManager'), 403);
        }
        const all = [];
        for (let page = 1; page <= 3; page += 1) {
            const response = ok(await internal(`${boardPath(0)}/items?page=${page}&limit=2&sortBy=externalRequestId&sortDirection=asc`, {}, 'manager')).data;
            assert.equal(response.pagination.totalItems, 6); assert.equal(response.items.length, 2); assert.equal(response.counts.all, 6);
            all.push(...response.items.map(item => item.intake.externalRequestId));
        }
        assert.equal(new Set(all).size, 6); assert.deepEqual(all, [...all].sort());
        const needle = encodeURIComponent(receipts[5].payload.subject);
        const searched = ok(await internal(`${boardPath(0)}/items?search=${needle}`, {}, 'manager')).data;
        assert.equal(searched.pagination.totalItems, 1); assert.equal(searched.counts.all, 1); assert.equal(searched.items[0].intake.externalRequestId, receipts[5].payload.externalRequestId);
        assert.equal(ok(await internal(`${boardPath(0)}/items?priority=HIGH`, {}, 'manager')).data.pagination.totalItems, 0);
        assert.equal(ok(await internal(`${boardPath(0)}/items?priority=LOW`, {}, 'manager')).data.pagination.totalItems, 6);
        assert.equal(ok(await internal(`${boardPath(0)}/items?pinMode=PINNED`, {}, 'manager')).data.pagination.totalItems, 0);
        ok(await internal(`${boardPath(0)}/items?limit=101`, {}, 'manager'), 400);
        ok(await internal(`${boardPath(0)}/items?status=OPEN`, {}, 'manager'), 400);
    });

    await ctx.step('internal: ordinary settings edits and draft persistence preserve immutable source', async () => {
        const before = await getSettings();
        const value = structuredClone(before.value);
        value.fields.push({ id: ordinaryFieldId, name: label('old room ordinary note'), type: 'text', active: true, visible: true, required: false,
            showInNewInquiry: true, showInDetails: true, showInRow: false, width: 'חצי רוחב', group: 'room', scope: 'room' });
        value.sections.push({ id: `audit-section-${randomUUID()}`, title: label('ordinary section'), fields: [{ id: ordinaryFieldId, visible: true, width: 'חצי רוחב' }] });
        ok(await saveSettings(before, value, 'manager'));
        const row = await getItem(receipts[2].receipt, 'manager');
        const storedBefore = await Intake.findById(row.id).lean();
        const hostnameId = value.itziManagedFields.bindings['itzi.device.hostname'];
        const draft = { subject: label('reviewed subject'), description: label('private reviewed description'), fieldValues: { [ordinaryFieldId]: oldDraftValue, [hostnameId]: label('reviewed-host') } };
        const saved = ok(await internal(itemPath(row), { method: 'PATCH', body: { expectedVersion: row.version, routingVersion: row.routingVersion, reviewDraft: draft } }, 'manager')).data;
        const refreshed = await getItem(saved, 'manager');
        assert.equal(refreshed.reviewDraft.fieldValues[ordinaryFieldId], oldDraftValue);
        assert.equal(refreshed.reviewDraft.fieldValues[hostnameId], draft.fieldValues[hostnameId]);
        assert.equal(refreshed.reviewDraft.description, draft.description);
        ok(await internal(itemPath(row), { method: 'PATCH', body: { expectedVersion: row.version, routingVersion: row.routingVersion, reviewDraft: draft } }, 'manager'), 409);
        ok(await internal(itemPath(row), { method: 'PATCH', body: { expectedVersion: saved.version, routingVersion: saved.routingVersion, reviewDraft: draft } }, 'ordinary'), 404);
        const storedAfter = await Intake.findById(row.id).lean();
        await ctx.check('draft save keeps complete raw payload', storedAfter.rawPayload, storedBefore.rawPayload);
        await ctx.check('draft save keeps payload fingerprint', storedAfter.payloadFingerprint, storedBefore.payloadFingerprint);
        await ctx.check('draft save keeps original receipt time', storedAfter.receivedAt, storedBefore.receivedAt);
        oldSettings = await getSettings();
    });

    await ctx.step('internal: protected fields reject full-PUT deletion and contract tampering even for super', async () => {
        const current = await getSettings(), original = await Setting.findOne({ scopeId: f.rooms[0]._id, namespace: 'room-settings' }).lean();
        const fieldId = managed(current.value)[0].id;
        for (const actor of ['manager', 'super']) {
            for (const mutation of [
                value => { value.fields = value.fields.filter(field => field.id !== fieldId); },
                value => { value.fields.find(field => field.id === fieldId).type = 'select'; },
                value => { delete value.fields.find(field => field.id === fieldId).protectedSourceKey; },
                value => { value.fields.find(field => field.id === fieldId).cannotDelete = false; },
                value => { value.itziManagedFields.bindings['itzi.device.hostname'] = 'forged'; }
            ]) {
                const value = structuredClone(current.value); mutation(value);
                ok(await saveSettings(current, value, actor), 403);
            }
        }
        await ctx.check('rejected protected edits leave entire stored settings document unchanged', await Setting.findById(original._id).lean(), original);
    });

    await ctx.step('internal: category create/list/rename and stale or unauthorized changes', async () => {
        category = ok(await internal(`${boardPath(0)}/categories`, { method: 'POST', body: { name: categoryLabel('initial category'), color: '#2563eb', description: label('category description') } }, 'manager'), 201).data;
        const list = ok(await internal(`${boardPath(0)}/categories?search=${encodeURIComponent(category.name)}`, {}, 'manager')).data;
        assert.equal(list.pagination.totalItems, 1); assert.equal(list.items[0].id, category.id);
        const renamed = ok(await internal(`${boardPath(0)}/categories/${category.id}`, { method: 'PATCH', headers: { 'If-Match': `"${category.version}"` }, body: { name: categoryLabel('renamed category'), color: '#112233' } }, 'manager')).data;
        ok(await internal(`${boardPath(0)}/categories/${category.id}`, { method: 'PATCH', headers: { 'If-Match': `"${category.version}"` }, body: { name: categoryLabel('stale category') } }, 'manager'), 409);
        category = renamed;
        ok(await internal(`${boardPath(0)}/categories`, { method: 'POST', body: { name: category.name } }, 'manager'), 409);
        ok(await internal(`${boardPath(0)}/categories`, { method: 'POST', body: { name: categoryLabel('unauthorized category') } }, 'ordinary'), 403);
        const stored = await Category.findById(category.id).lean();
        await ctx.check('category rename persisted with CAS version', { name: stored.name, color: stored.color, version: stored.version, roomId: id(stored.roomId) }, { name: category.name, color: '#112233', version: category.version, roomId: id(f.rooms[0]) });
    });

    await ctx.step('internal: pin/category state, filtered counts, stale versions and foreign category isolation', async () => {
        const statePath = `${boardPath(0)}/items/${receipts[2].receipt.intakeRequestId}/state`;
        const initial = ok(await internal(statePath, {}, 'manager')).data;
        // Initial unresolved-to-room migration has already reset the room state
        // and incremented its version. Use the persisted version for CAS.
        assert.ok(Number.isInteger(initial.version) && initial.version >= 0); assert.equal(initial.isPinned, false); assert.equal(initial.category, null);
        ok(await internal(statePath, { method: 'PATCH', body: { isPinned: true } }, 'manager'), 400);
        const changed = ok(await internal(statePath, { method: 'PATCH', headers: { 'If-Match': `"${initial.version}"` }, body: { isPinned: true, categoryId: category.id } }, 'manager')).data;
        assert.equal(changed.version, initial.version + 1); pinnedStateVersion = changed.version;
        assert.equal(changed.isPinned, true); assert.equal(changed.category.id, category.id);
        ok(await internal(statePath, { method: 'PATCH', headers: { 'If-Match': `"${initial.version}"` }, body: { isPinned: false } }, 'manager'), 409);
        ok(await internal(statePath, { method: 'PATCH', headers: { 'If-Match': `"${changed.version}"` }, body: { isPinned: false } }, 'ordinary'), 403);
        const foreign = ok(await internal(`${boardPath(1)}/categories`, { method: 'POST', body: { name: categoryLabel('destination only category') } }, 'destinationManager'), 201).data;
        ok(await internal(statePath, { method: 'PATCH', headers: { 'If-Match': `"${changed.version}"` }, body: { categoryId: foreign.id } }, 'manager'), 404);
        const refreshed = ok(await internal(statePath, {}, 'manager')).data;
        await ctx.check('failed state changes preserve persisted state', refreshed, changed);
        const filtered = ok(await internal(`${boardPath(0)}/items?categoryId=${category.id}&pinMode=PINNED`, {}, 'manager')).data;
        assert.equal(filtered.pagination.totalItems, 1); assert.equal(filtered.counts.all, 1); assert.equal(filtered.counts[category.id], 1);
        assert.equal(filtered.items[0].intake.id, receipts[2].receipt.intakeRequestId);
        const unpinned = ok(await internal(`${boardPath(0)}/items?pinMode=UNPINNED`, {}, 'manager')).data;
        assert.equal(unpinned.pagination.totalItems, 5);
    });

    await ctx.step('internal: category archive removes only category association and retains pin', async () => {
        archivedCategory = ok(await internal(`${boardPath(0)}/categories/${category.id}/archive`, { method: 'POST', headers: { 'If-Match': `"${category.version}"` }, body: {} }, 'manager')).data;
        assert.equal(archivedCategory.isActive, false);
        assert.equal(ok(await internal(`${boardPath(0)}/categories`, {}, 'manager')).data.pagination.totalItems, 0);
        assert.equal(ok(await internal(`${boardPath(0)}/categories?includeArchived=true`, {}, 'manager')).data.pagination.totalItems, 1);
        const state = ok(await internal(`${boardPath(0)}/items/${receipts[2].receipt.intakeRequestId}/state`, {}, 'manager')).data;
        assert.equal(state.category, null); assert.equal(state.isPinned, true); assert.equal(state.version, pinnedStateVersion + 1);
        const board = ok(await internal(`${boardPath(0)}/items?categoryMode=UNCATEGORIZED`, {}, 'manager')).data;
        assert.equal(board.pagination.totalItems, 6); assert.equal(board.counts.categorized, 0);
        await ctx.check('archived category no longer referenced in any room intake', await Intake.countDocuments({ roomId: f.rooms[0]._id, 'boardState.categoryId': category.id }), 0);
    });

    await ctx.step('internal: direct unauthorized approve/reject cannot create Tickets or finalize requests', async () => {
        const row = await getItem(receipts[0].receipt), before = await Intake.findById(row.id).lean();
        for (const actor of ['ordinary', 'destinationManager']) for (const action of ['approve', 'reject']) {
            const response = ok(await internal(`${itemPath(row)}/${action}`, { method: 'POST', body: { expectedVersion: row.version, routingVersion: row.routingVersion, ...(action === 'reject' ? { reason: label('unauthorized rejection') } : {}) } }, actor), 404);
            assert.equal(response.body.error.code, 'ITZI_INTAKE_NOT_FOUND');
        }
        ok(await http(`${itemPath(row)}/approve`, { method: 'POST', body: { expectedVersion: row.version, routingVersion: row.routingVersion } }), 401);
        await ctx.check('unauthorized review leaves intake document identical', await Intake.findById(row.id).lean(), before);
        await ctx.check('unauthorized reviews create no tickets', await Ticket.countDocuments(environmentFilter), 0);
    });

    await ctx.step('internal: final approved/rejected records established before routing change', async () => {
        const first = await getItem(receipts[0].receipt, 'manager');
        approved = ok(await internal(`${itemPath(first)}/approve`, { method: 'POST', body: { expectedVersion: first.version, routingVersion: first.routingVersion } }, 'manager')).data;
        const second = await getItem(receipts[1].receipt, 'manager');
        rejected = ok(await internal(`${itemPath(second)}/reject`, { method: 'POST', body: { expectedVersion: second.version, routingVersion: second.routingVersion, reason: label('reviewed rejection for route preservation') } }, 'manager')).data;
        assert.equal(approved.status, 'APPROVED'); assert.equal(rejected.status, 'REJECTED'); assert.equal(rejected.linkedInquiryId, null);
        approvedTicket = await Ticket.findById(approved.linkedInquiryId).lean();
        await ctx.check('approved Ticket has LOW and human reviewer', { priority: approvedTicket.priority, createdBy: id(approvedTicket.createdBy), currentRoomId: id(approvedTicket.currentRoomId) }, { priority: 'LOW', createdBy: f.users.manager.id, currentRoomId: id(f.rooms[0]) });
        ok(await internal(`/api/tickets/${approved.linkedInquiryId}`, {}, 'manager'));
        await ctx.check('one approval plus rejection creates exactly one ticket', await Ticket.countDocuments(environmentFilter), 1);
    });

    async function approvalSnapshot(intakeId) {
        const physical = await factory.modelForEnvironment('ItziIntakeRequest', f.environment._id);
        return {
            intake: await Intake.findById(intakeId).lean(), route: await Routing.findOne(environmentFilter).lean(),
            tickets: await Ticket.find(environmentFilter).sort({ _id: 1 }).lean(), links: await Link.find(environmentFilter).sort({ _id: 1 }).lean(),
            ticketDirectory: await factory.getDirectoryCollection().find({ systemId: f.system._id }).sort({ _id: 1 }).toArray(),
            sequence: await TicketSequence.findOne({ systemId: f.system._id }).lean(),
            customerEmailCount: await physical.db.collection('runtime').countDocuments({ recordKind: 'CUSTOMER_EMAIL' }),
            slaEventCount: await physical.db.collection('events').countDocuments({ recordKind: 'SLA_EVENT' })
        };
    }

    await ctx.step('internal: missing customer fields fail approval atomically without invented data', async () => {
        const input = await ingest('missing customer data', { requester: {} }); receipts.push(input);
        const row = await getItem(input.receipt, 'manager');
        assert.equal(row.reviewDraft.fieldValues.customerId, ''); assert.equal(row.reviewDraft.fieldValues.customerName, ''); assert.equal(row.reviewDraft.fieldValues.phone, '');
        const before = await approvalSnapshot(row.id);
        const failure = ok(await internal(`${itemPath(row)}/approve`, { method: 'POST', body: { expectedVersion: row.version, routingVersion: row.routingVersion } }, 'manager'), 400);
        assert.equal(failure.body.error.code, 'INVALID_TYPED_FIELD_VALUE'); assert.ok(failure.body.error.fieldErrors.customerId);
        await ctx.check('missing customer approval rolls back intake/route/ticket/number/link/directory/outbox/SLA', await approvalSnapshot(row.id), before);
    });

    await ctx.step('internal: missing or invalid room-required field fails atomically; explicit draft completion persists separately', async () => {
        const current = await getSettings(), value = structuredClone(current.value);
        value.fields.push({ id: requiredFieldId, name: label('required room choice'), type: 'select', options: ['allowed'], required: true, active: true, visible: true,
            showInNewInquiry: true, showInDetails: true, showInRow: false, width: 'חצי רוחב', group: 'room', scope: 'room' });
        value.sections.push({ id: `required-section-${randomUUID()}`, title: label('required field section'), fields: [{ id: requiredFieldId, visible: true, width: 'חצי רוחב' }] });
        ok(await saveSettings(current, value, 'manager'));
        const input = await ingest('missing mandatory room choice'); receipts.push(input);
        const row = await getItem(input.receipt, 'manager'), before = await approvalSnapshot(row.id);
        for (const supplied of [undefined, 'not-an-option']) {
            const response = ok(await internal(`${itemPath(row)}/approve`, { method: 'POST', body: { expectedVersion: row.version, routingVersion: row.routingVersion,
                ...(supplied ? { reviewDraft: { fieldValues: { [requiredFieldId]: supplied } } } : {}) } }, 'manager'), 400);
            assert.equal(response.body.error.code, 'INVALID_TYPED_FIELD_VALUE'); assert.ok(response.body.error.fieldErrors[requiredFieldId]);
            await ctx.check(`room-required approval rollback for ${supplied || 'missing value'}`, await approvalSnapshot(row.id), before);
        }
        const completed = ok(await internal(itemPath(row), { method: 'PATCH', body: { expectedVersion: row.version, routingVersion: row.routingVersion, reviewDraft: { fieldValues: { [requiredFieldId]: 'allowed' } } } }, 'manager')).data;
        assert.equal(completed.status, 'PENDING'); assert.equal(completed.reviewDraft.fieldValues[requiredFieldId], 'allowed');
        const stored = await Intake.findById(row.id).lean();
        await ctx.check('draft completion does not rewrite source', stored.rawPayload, input.payload);
        oldSettings = await getSettings();
    });

    await ctx.step('internal: destination change moves every pending record and preserves final records, Tickets and unrelated environment', async () => {
        const pendingBefore = await Intake.find({ ...environmentFilter, status: 'PENDING' }).sort({ _id: 1 }).lean();
        const finalsBefore = await Intake.find({ ...environmentFilter, status: { $in: ['APPROVED', 'REJECTED'] } }).sort({ _id: 1 }).lean();
        const singletonBefore = await Intake.find({ environmentId: singleton.environment._id }).sort({ _id: 1 }).lean();
        const directoryBefore = await Directory.find(environmentFilter).sort({ _id: 1 }).lean();
        const stale = await getItem(receipts[2].receipt, 'manager');
        const moved = ok(await configure(routeVersion, 1)).data; routeVersion = moved.version;
        assert.equal(moved.pendingCount, pendingBefore.length); assert.equal(moved.roomId, id(f.rooms[1]));
        const pendingAfter = await Intake.find({ ...environmentFilter, status: 'PENDING' }).sort({ _id: 1 }).lean();
        assert.equal(pendingAfter.length, pendingBefore.length);
        for (let index = 0; index < pendingBefore.length; index += 1) {
            const before = pendingBefore[index], after = pendingAfter[index];
            await ctx.check(`moved intake ${id(before._id)} stable identity/source/time`, { id: id(after._id), externalRequestId: after.externalRequestId, rawPayload: after.rawPayload, payloadFingerprint: after.payloadFingerprint, receivedAt: after.receivedAt },
                { id: id(before._id), externalRequestId: before.externalRequestId, rawPayload: before.rawPayload, payloadFingerprint: before.payloadFingerprint, receivedAt: before.receivedAt });
            assert.equal(id(after.roomId), id(f.rooms[1])); assert.equal(after.routingVersion, routeVersion); assert.equal(after.routeStatus, 'RESOLVED');
            assert.equal(after.boardState.categoryId, null); assert.equal(after.boardState.isPinned, false);
            assert.deepEqual(after.preservedDrafts.at(-1).reviewDraft, before.reviewDraft);
        }
        const draftRow = pendingAfter.find(row => id(row._id) === receipts[2].receipt.intakeRequestId);
        assert.equal(draftRow.preservedDrafts.at(-1).reviewDraft.fieldValues[ordinaryFieldId], oldDraftValue);
        await ctx.check('approved/rejected intake documents remain exactly in former room', await Intake.find({ ...environmentFilter, status: { $in: ['APPROVED', 'REJECTED'] } }).sort({ _id: 1 }).lean(), finalsBefore);
        await ctx.check('approved Ticket never moves with Intake routing', await Ticket.findById(approved.linkedInquiryId).lean(), approvedTicket);
        await ctx.check('unrelated unresolved environment remains identical', await Intake.find({ environmentId: singleton.environment._id }).sort({ _id: 1 }).lean(), singletonBefore);
        await ctx.check('global idempotency locators do not move or change', await Directory.find(environmentFilter).sort({ _id: 1 }).lean(), directoryBefore);
        const old = ok(await internal(`${boardPath(0)}/items`, {}, 'manager')).data; assert.equal(old.pagination.totalItems, 0);
        const destination = ok(await internal(`${boardPath(1)}/items`, {}, 'destinationManager')).data; assert.equal(destination.pagination.totalItems, pendingBefore.length);
        ok(await internal(itemPath(stale), {}, 'manager'), 404);
        ok(await internal(itemPath(stale), {}, 'destinationManager'));
        ok(await internal(`${itemPath(stale)}/approve`, { method: 'POST', body: { expectedVersion: stale.version, routingVersion: stale.routingVersion } }), 409);
        assert.equal(ok(await internal(`${boardPath(0)}/availability`, {}, 'manager')).data.enabled, false);
        assert.equal(ok(await internal(`${boardPath(1)}/availability`, {}, 'destinationManager')).data.enabled, true);
        assert.equal(managed((await getSettings(1)).value).length, 4);
        await ctx.check('old-room protected field definitions remain intact', managed((await getSettings(0)).value), managed(oldSettings.value));
        await ctx.evidence('internal-routing-summary', { pendingMoved: pendingBefore.length, finalUnmoved: finalsBefore.length, ordinaryTicketsUnmoved: 1, singletonUnchanged: singletonBefore.length, routingVersion: routeVersion });
    });

    // Contract probes are last and independent, so one suspected failure does
    // not hide the other or prevent the main workflow from being exercised.
    const contractFailures = [];
    for (const [name, probe] of [
        ['internal contract: unresolved search filters items and total before pagination', async () => {
            const response = ok(await internal(`${unresolvedPath(singleton.environment)}?search=${encodeURIComponent(singletonNeedle.payload.subject)}&limit=1`)).data;
            assert.equal(response.pagination.totalItems, 1);
            assert.equal(response.items.length, 1);
            assert.equal(response.items[0].externalRequestId, singletonNeedle.payload.externalRequestId);
        }],
        ['internal contract: archive rejects undocumented metadata instead of renaming during archive', async () => {
            const created = ok(await internal(`${boardPath(1)}/categories`, { method: 'POST', body: { name: categoryLabel('archive contract original') } }, 'destinationManager'), 201).data;
            const before = await Category.findById(created.id).lean();
            const response = await internal(`${boardPath(1)}/categories/${created.id}/archive`, { method: 'POST', headers: { 'If-Match': `"${created.version}"` }, body: { name: categoryLabel('unexpected archive rename'), color: '#abcdef' } }, 'destinationManager');
            await ctx.evidence('internal-archive-extra-body-observed', { expectedStatus: 400, actualStatus: response.status, body: response.body });
            ok(response, 400);
            await ctx.check('rejected archive body preserves full category', await Category.findById(created.id).lean(), before);
        }],
        ['internal contract: explicit category sort and query validation, literal search, and missing draft rejection', async () => {
            const names = [categoryLabel('sort audit A'), categoryLabel('sort audit Z')];
            for (const name of names) ok(await internal(`${boardPath(1)}/categories`, { method: 'POST', body: { name } }, 'destinationManager'), 201);
            const search = encodeURIComponent(categoryLabel('sort audit'));
            for (const direction of ['asc', 'desc']) {
                const result = ok(await internal(`${boardPath(1)}/categories?search=${search}&sortBy=name&sortDirection=${direction}&includeArchived=false`, {}, 'destinationManager')).data;
                assert.equal(result.pagination.totalItems, 2);
                await ctx.check(`category name ${direction} order`, result.items.map(item => item.name), direction === 'asc' ? names : [...names].reverse());
                assert.ok(result.items.every(item => item.isActive === true));
            }
            ok(await internal(`${boardPath(1)}/categories?includeArchived=yes`, {}, 'destinationManager'), 400);
            ok(await internal(`${boardPath(1)}/categories?sortBy=receivedAt`, {}, 'destinationManager'), 400);
            ok(await internal(`${unresolvedPath(singleton.environment)}?status=PENDING`), 400);
            ok(await internal(`${unresolvedPath(singleton.environment)}?unexpected=value`), 400);
            const literal = ok(await internal(`${unresolvedPath(singleton.environment)}?search=${encodeURIComponent('[.*]')}`)).data;
            assert.equal(literal.pagination.totalItems, 0); assert.deepEqual(literal.items, []);
            const row = await getItem(receipts[2].receipt, 'destinationManager');
            const before = await Intake.findById(row.id).lean(), routeBefore = await Routing.findOne(environmentFilter).lean();
            const missingDraft = ok(await internal(itemPath(row), { method: 'PATCH', body: { expectedVersion: row.version, routingVersion: row.routingVersion } }, 'destinationManager'), 400);
            assert.equal(missingDraft.body.error.code, 'ITZI_DRAFT_REQUIRED');
            await ctx.check('missing draft request leaves full intake unchanged', await Intake.findById(row.id).lean(), before);
            await ctx.check('missing draft request leaves routing fence unchanged', await Routing.findOne(environmentFilter).lean(), routeBefore);
        }]
    ]) {
        try { await ctx.step(name, probe); }
        catch (error) { contractFailures.push({ name, message: error.message }); }
    }
    await ctx.evidence('internal-audit-summary', { fixtureSystemId: id(f.system), fixtureEnvironmentId: id(f.environment), totalOwnIntake: await Intake.countDocuments(environmentFilter), totalOwnTickets: await Ticket.countDocuments(environmentFilter), routeVersion, contractFailures });
    if (contractFailures.length) throw new AggregateError(contractFailures.map(row => new Error(`${row.name}: ${row.message}`)), 'Internal HTTP contract probes failed; see recorded real responses');
};
