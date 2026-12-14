const mongoose = require('mongoose');
const { createHash } = require('node:crypto');
const { Client, Directory, Routing, Intake, Link, Category } = require('./models.js');
const v = require('./validation.js');
const { windowsOwnerKeys } = require('./windowsDirectory.js');
const { SELF_READ_SCOPE, SELF_CLOSE_SCOPE, validateClientScopes } = require('./scopes.js');
const { assertEnabled } = require('./config.js');
const ExternalUserIdentityVerifier = require('./ExternalUserIdentityVerifier.js');
const { withDatabaseContext, getDatabaseContext, connectionFor } = require('../../infrastructure/database/modelFactory.js');
const { hasSystemAuthority } = require('../../shared/auth/policy/authority.js');
const Setting = require('../settings/models/OrganizationSetting.js');
const Environment = require('../organization/models/Environment.js');
const Ticket = require('../tickets/models/Ticket.js');
const User = require('../users/models/User.js');
const { actorNames, snapshotName, actionActor } = require('../tickets/services/actionActors.js');
const { sanitizeFieldValues } = require('../tickets/domain/fieldValues.js');
const { createDefaultRoomSettings } = require('../settings/services/defaultRoomSettings.js');
const { toCategoryDto, toStateDto } = require('../tickets/boards/domain/board.dto.js');
const id = value => value ? String(value) : null;
const same = (a, b) => id(a) === id(b);
const capabilities = Object.freeze({ canView: true, canReview: true, canApprove: true, canReject: true, canChangePin: true, canChangeCategory: true, canManageCategories: true, canCreateCategory: true, canEditCategory: true, canArchiveCategory: true });
const receipt = row => ({ intakeRequestId: id(row._id), externalRequestId: row.externalRequestId, status: row.status, routeStatus: row.routeStatus, receivedAt: row.receivedAt, linkedInquiryId: id(row.linkedInquiryId), linkedInquiryNumber: row.linkedInquiryNumber || null });
const blankState = () => ({ categoryId: null, isPinned: false, pinnedAt: null, version: 0 });
const effectiveBinding = row => row.requesterBinding || row.identityBinding;
const ownerFilter = key => ({ $or: [{ 'requesterBinding.key': key }, { requesterBinding: { $exists: false }, 'identityBinding.key': key }] });
const safeIdentity = identity => identity ? { displayName: identity.displayName || null, subject: identity.subject, provider: identity.provider } : null;
const intakeSearchPaths = ['externalRequestId', 'rawPayload.subject', 'rawPayload.description', 'rawPayload.requester.claimedPersonalNumber', 'rawPayload.requester.displayName', 'rawPayload.requester.phone', 'rawPayload.device.hostname', 'reviewDraft.subject', 'reviewDraft.description', 'reviewDraft.fieldValues.customerId', 'reviewDraft.fieldValues.customerName', 'reviewDraft.fieldValues.phone'];
const diagSummary = diagnostics => `${diagnostics.length} בדיקות; פירוט מלא בנתוני המקור\n${diagnostics.map(item => `${item.code}: ${item.result}`).join('\n')}`;
function sourceValues(payload, bindings = {}) {
    const values = { customerId: payload.requester?.claimedPersonalNumber?.trim() || '', customerName: payload.requester?.displayName || '', phone: v.ticketPhone(payload.requester?.phone) || '' };
    const sources = { 'itzi.device.hostname': payload.device?.hostname || '', 'itzi.device.os': payload.device?.os || '', 'itzi.device.appVersion': payload.device?.appVersion || '', 'itzi.diagnostics.summary': diagSummary(payload.diagnostics || []) };
    for (const [key, fieldId] of Object.entries(bindings)) if (Object.hasOwn(sources, key)) values[fieldId] = sources[key];
    return values;
}
function intakeSourceValues(context, payload, bindings) {
    const values = sourceValues(payload, bindings);
    const verified = context.windowsPersonalNumber;
    const claimed = payload.requester?.claimedPersonalNumber?.trim();
    if (verified && payload.submission?.mode !== 'ON_BEHALF'
        && (claimed ? claimed.toUpperCase() === verified.toUpperCase() : payload.submission?.mode === 'SELF')) {
        values.customerId = verified;
    }
    return values;
}
function remapDraft(row, bindings) {
    const old = row.reviewDraft || {}, oldValues = old.fieldValues || {};
    const fields = sourceValues(row.rawPayload, bindings);
    for (const key of ['customerId', 'customerName', 'phone']) if (Object.hasOwn(oldValues, key)) fields[key] = oldValues[key];
    for (const [sourceKey, nextId] of Object.entries(bindings)) {
        const oldId = row.managedBindings?.[sourceKey];
        if (oldId && Object.hasOwn(oldValues, oldId)) fields[nextId] = oldValues[oldId];
    }
    return { ...old, fieldValues: fields };
}
class ItziService {
    constructor(dependencies) {
        Object.assign(this, dependencies);
        this.config ||= { enabled: false };
        this.identityVerifier = new ExternalUserIdentityVerifier(this.config.identity);
        this.rateCounters = new Map();
    }
    async transaction(work) {
        // First-writer fence/directory upserts may collide before Mongo considers
        // the operation retryable. Retry the entire unit, never a partial write.
        for (let attempt = 0; ; attempt += 1) {
            try { return await this.transactionRunner.run(work); }
            catch (error) { if (error?.code !== 11000 || attempt >= 3) throw error; }
        }
    }
    async superEnvironment(actorId, environmentId, session) {
        const lineage = await this.organization.integrityService.resolveEnvironment(environmentId, { requireOperational: true, session });
        const access = await this.scopeResolver.resolveEffectiveAccess(actorId, { session });
        if (!hasSystemAuthority(access, lineage.system._id)) v.fail(403, 'ITZI_CONFIGURATION_FORBIDDEN', 'Only an authorized super administrator may manage this environment');
        return lineage;
    }
    async managerRoom(actorId, roomId, session) {
        const lineage = await this.organization.integrityService.resolveRoom(roomId, { requireOperational: true, session });
        const access = await this.scopeResolver.resolveEffectiveAccess(actorId, { session });
        const allowed = hasSystemAuthority(access, lineage.system._id) || (access.isActive && (access.memberships || []).some(m => (
            (m.role === 'ENVIRONMENT_ADMIN' && same(m.environmentId, lineage.environment._id)) ||
            (m.role === 'SYSTEM_ADMIN' && same(m.subEnvironmentId, lineage.subEnvironment._id)) ||
            (m.role === 'ROOM_MANAGER' && same(m.roomId || m.scopeId, roomId))
        )));
        if (!allowed) v.fail(403, 'ITZI_REVIEW_FORBIDDEN', 'Only an authorized manager may review intake requests');
        return lineage;
    }
    async audit(action, actorId, environmentId, entityId, session) {
        const environment = environmentId ? await Environment.findById(environmentId).session(session).lean() : null;
        await connectionFor('management').collection('auditEvents').insertOne({ action, eventType: action, entityType: 'ITZI', actorUserId: actorId ? new mongoose.Types.ObjectId(String(actorId)) : null, systemId: environment?.systemId || null, environmentId: environmentId ? new mongoose.Types.ObjectId(String(environmentId)) : null, entityId: new mongoose.Types.ObjectId(String(entityId)), createdAt: new Date() }, { session });
    }
    publish(row, extra = {}) {
        // Metadata only: authorization is checked again by the subsequent GET.
        this.realtimePublisher?.publish('itzi:changed', { _id: row.environmentId, systemId: row.systemId, environmentId: row.environmentId, subEnvironmentId: row.subEnvironmentId, roomId: row.roomId, updatedAt: new Date() }, { routingVersion: row.routingVersion ?? row.version, ...extra });
    }
    async fence(environmentId, systemId, session) {
        const route = await Routing.findOneAndUpdate({ _id: environmentId, environmentId }, {
            $setOnInsert: { systemId, roomId: null, subEnvironmentId: null, version: 0, readiness: 'NOT_CONFIGURED', bindings: {}, fieldTemplateVersion: 0 }, $inc: { fence: 1 }
        }, { session, upsert: true, returnDocument: 'after', setDefaultsOnInsert: false, runValidators: true });
        return route;
    }
    async settings(roomId, session) {
        if (!roomId) return null;
        const row = await Setting.findOne({ scopeType: 'ROOM', scopeId: roomId, namespace: 'room-settings' }).session(session || null).lean();
        return row?.value || createDefaultRoomSettings(roomId);
    }
    async routeReady(route, session) {
        if (!route?.roomId || route.readiness !== 'READY') return false;
        try { await this.organization.integrityService.resolveRoom(route.roomId, { environmentId: route.environmentId, subEnvironmentId: route.subEnvironmentId, requireOperational: true, session }); }
        catch (error) { if (['ORGANIZATION_SCOPE_INACTIVE', 'ROOM_NOT_FOUND', 'SUB_ENVIRONMENT_NOT_FOUND', 'ENVIRONMENT_NOT_FOUND', 'SYSTEM_NOT_FOUND', 'INCONSISTENT_ORGANIZATION_LINEAGE'].includes(error.code)) return false; throw error; }
        const setting = await this.settings(route.roomId, session), { mappingState, TEMPLATE_VERSION } = require('./managedFields.js');
        return route.fieldTemplateVersion === TEMPLATE_VERSION && mappingState(setting, route.bindings || {}).ready;
    }
    async configDto(environment, route) {
        const settings = await this.settings(route?.roomId);
        const pendingCount = await Intake.countDocuments({ environmentId: environment._id, status: 'PENDING' });
        const unresolvedCount = await Intake.countDocuments({ environmentId: environment._id, status: 'PENDING', routeStatus: 'NEEDS_CONFIGURATION' });
        const readiness = route?.roomId ? await this.routeReady(route) ? 'READY' : 'NEEDS_REPAIR' : 'NOT_CONFIGURED';
        const mapping = require('./managedFields.js').mappingState(settings || {}, route?.bindings || {});
        return { environmentId: id(environment._id), environmentName: environment.name, subEnvironmentId: id(route?.subEnvironmentId), roomId: id(route?.roomId), version: route?.version || 0, routingVersion: route?.version || 0, readiness, fieldTemplateVersion: route?.fieldTemplateVersion || 0, fields: mapping.fields, bindings: route?.bindings || {}, mappingIssues: mapping.issues, pendingCount, unresolvedCount, changedAt: route?.changedAt || null, changedBy: id(route?.changedBy) };
    }
    async getConfig(actorId, environmentId) {
        const lineage = await this.superEnvironment(actorId, environmentId);
        const route = await Routing.findOne({ environmentId }).lean();
        return this.configDto(lineage.environment, route);
    }
    async getFieldMappings(actorId, environmentId, roomId) {
        await this.superEnvironment(actorId, environmentId);
        await this.organization.integrityService.resolveRoom(roomId, { environmentId, requireOperational: true });
        const route = await Routing.findOne({ environmentId }).lean();
        const mapping = require('./managedFields.js').mappingState(await this.settings(roomId), same(route?.roomId, roomId) ? route.bindings : undefined);
        return { roomId: id(roomId), ...mapping };
    }
    async repairManagedFieldDisplay(actorId, environmentId, roomId, input = {}) {
        v.keys(input, ['dryRun', 'expectedVersion']);
        const dryRun = input.dryRun === undefined ? true : input.dryRun;
        if (typeof dryRun !== 'boolean') v.fail(400, 'INVALID_ITZI_DISPLAY_UPGRADE', 'dryRun must be a boolean');
        if (!dryRun || input.expectedVersion !== undefined) v.version(input.expectedVersion);
        const result = await this.transaction(async session => {
            const lineage = await this.superEnvironment(actorId, environmentId, session);
            const room = await this.organization.integrityService.resolveRoom(roomId, { environmentId: lineage.environment._id, requireOperational: true, session });
            const report = await require('./managedFields.js').upgradeManagedFieldVisibility({ roomId: room.room._id, userId: actorId, expectedVersion: input.expectedVersion, dryRun, session });
            if (report.applied) await this.audit('ITZI_MANUAL_FIELD_VISIBILITY_UPGRADED', actorId, lineage.environment._id, room.room._id, session);
            return { ...report, environmentId: id(lineage.environment._id), systemId: id(lineage.system._id), subEnvironmentId: id(room.subEnvironment._id) };
        });
        if (result.applied) this.realtimePublisher?.settingsUpdated({ _id: result.roomId, systemId: result.systemId, environmentId: result.environmentId, subEnvironmentId: result.subEnvironmentId, roomId: result.roomId, version: result.settingsVersion });
        return result;
    }
    async saveConfig(actorId, environmentId, input) {
        v.keys(input, ['subEnvironmentId', 'roomId', 'expectedVersion', 'bindings']); v.version(input.expectedVersion);
        const clearDestination = input.roomId === null && input.subEnvironmentId === null;
        const explicitDestination = [input.roomId, input.subEnvironmentId].every(value => typeof value === 'string' && /^[a-fA-F0-9]{24}$/.test(value));
        if (!clearDestination && !explicitDestination) v.fail(400, 'INVALID_ITZI_DESTINATION', 'Choose an explicit room and sub-environment, or clear both with null');
        const result = await this.transaction(async session => {
            const lineage = await this.superEnvironment(actorId, environmentId, session);
            const route = await this.fence(lineage.environment._id, lineage.system._id, session);
            if (route.version !== input.expectedVersion) v.fail(409, 'ITZI_VERSION_CONFLICT', 'The destination changed; refresh before saving');
            let prepared = { templateVersion: 0, bindings: {}, fields: [], ready: false };
            if (input.roomId) {
                v.objectId(input.roomId, 'roomId'); v.objectId(input.subEnvironmentId, 'subEnvironmentId');
                await this.organization.integrityService.resolveRoom(input.roomId, { environmentId, subEnvironmentId: input.subEnvironmentId, requireOperational: true, session });
                prepared = await require('./managedFields.js').ensureManagedFields({ roomId: input.roomId, session,
                    bindings: input.bindings === undefined && same(route.roomId, input.roomId) ? route.bindings : input.bindings });
            }
            const oldRoomId = route.roomId, oldSubEnvironmentId = route.subEnvironmentId, oldVersion = route.version;
            route.roomId = input.roomId || null; route.subEnvironmentId = input.subEnvironmentId || null; route.version += 1;
            route.readiness = prepared.ready ? 'READY' : 'NOT_CONFIGURED'; route.bindings = prepared.bindings; route.fieldTemplateVersion = prepared.templateVersion;
            route.changedBy = actorId; route.changedAt = new Date();
            await route.save({ session });
            // The shared fence serializes ingestion, approval and this all-or-none
            // move. Process interruption rolls back the whole destination change.
            const pending = await Intake.find({ environmentId, status: 'PENDING' }).session(session);
            const actorDisplayName = pending.length ? await snapshotName(actorId, session) : null;
            for (const row of pending) {
                const nextRoomId = prepared.ready ? route.roomId : null;
                if (!same(row.roomId, nextRoomId) || v.fingerprint(row.managedBindings || {}) !== v.fingerprint(prepared.bindings)) {
                    row.preservedDrafts.push({ roomId: id(row.roomId), routingVersion: row.routingVersion, savedAt: new Date(), reviewDraft: structuredClone(row.reviewDraft || {}), boardState: row.boardState.toObject() });
                    row.reviewDraft = remapDraft(row, prepared.bindings); row.boardState = { ...blankState(), version: row.boardState.version + 1 };
                }
                row.routeHistory.push({ fromRoomId: id(row.roomId), toRoomId: id(nextRoomId), routingVersion: route.version, at: new Date(), changedBy: id(actorId), actorDisplayName, previousRoutingVersion: oldVersion });
                row.managedBindings = prepared.bindings; row.roomId = nextRoomId; row.subEnvironmentId = prepared.ready ? route.subEnvironmentId : null;
                row.routingVersion = route.version; row.routeStatus = prepared.ready ? 'RESOLVED' : 'NEEDS_CONFIGURATION'; row.version += 1;
                await row.save({ session });
            }
            await this.audit('ITZI_DESTINATION_CHANGED', actorId, environmentId, environmentId, session);
            return { route: route.toObject(), oldRoomId, oldSubEnvironmentId, environment: lineage.environment, settingsVersion: prepared.settingsVersion };
        });
        this.publish(result.route);
        if (result.oldRoomId && !same(result.oldRoomId, result.route.roomId)) this.publish({ ...result.route, roomId: result.oldRoomId, subEnvironmentId: result.oldSubEnvironmentId });
        return this.configDto(result.environment, result.route);
    }
    clientDto(client) { return { id: id(client._id), name: client.name, active: client.active, scopes: client.scopes, environmentIds: client.environmentIds.map(id), version: client.version, updatedAt: client.updatedAt, authenticationMode: 'WINDOWS_NEGOTIATE' }; }
    async registerClient(actorId, input) {
        v.keys(input, ['name', 'environmentIds', 'scopes']); v.text(input.name, 200, 'name');
        if (!Array.isArray(input.environmentIds) || !input.environmentIds.length || input.environmentIds.length > 100 || new Set(input.environmentIds).size !== input.environmentIds.length) v.fail(400, 'INVALID_ITZI_CLIENT', 'Choose distinct authorized environments');
        validateClientScopes(input.scopes);
        const connectionId = new mongoose.Types.ObjectId();
        const client = await this.transaction(async session => {
            for (const environmentId of input.environmentIds) await this.superEnvironment(actorId, v.objectId(environmentId), session);
            // Preserve the existing unique legacy index without a migration.
            // This public marker is not a credential and never authenticates.
            const [row] = await Client.create([{ _id: connectionId, name: input.name.trim(), environmentIds: input.environmentIds, scopes: input.scopes, credentialHash: createHash('sha256').update('windows-connection:' + connectionId).digest('hex'), changedBy: actorId }], { session });
            await this.audit('ITZI_CLIENT_CREATED', actorId, input.environmentIds[0], row._id, session); return row;
        });
        return { client: this.clientDto(client) };
    }
    async listClients(actorId, environmentId) {
        await this.superEnvironment(actorId, environmentId);
        const clients = await Client.find({ environmentIds: environmentId }).lean();
        return { items: clients.map(client => this.clientDto(client)) };
    }
    async changeClient(actorId, clientId, input, action) {
        if (['rotate', 'expiry'].includes(action)) v.fail(410, 'ITZI_CREDENTIALS_RETIRED', 'Windows integration does not issue or renew credentials');
        v.keys(input, action === 'revoke-identity' ? ['expectedVersion', 'identityKey'] : action === 'scopes' ? ['expectedVersion', 'scopes'] : ['rotate', 'expiry'].includes(action) ? ['expectedVersion', 'expiresAt'] : ['expectedVersion']); v.version(input.expectedVersion);
        if (action === 'scopes') validateClientScopes(input.scopes);
        if (action === 'revoke-identity' && (typeof input.identityKey !== 'string' || !/^[a-f0-9]{64}$/.test(input.identityKey))) v.fail(400, 'INVALID_ITZI_IDENTITY_KEY', 'A verified identity key is required');
        const changed = await this.transaction(async session => {
            const client = await Client.findById(clientId).session(session);
            if (!client) v.fail(404, 'ITZI_CLIENT_NOT_FOUND', 'Integration client was not found');
            for (const env of client.environmentIds) await this.superEnvironment(actorId, env, session);
            if (client.version !== input.expectedVersion) v.fail(409, 'ITZI_VERSION_CONFLICT', 'Integration client changed');
            if (action === 'revoke') client.active = false;
            if (action === 'scopes') {
                if (!client.active) v.fail(409, 'ITZI_CLIENT_REVOKED', 'A revoked client cannot have its scopes changed');
                client.scopes = [...input.scopes];
            }
            if (action === 'revoke-identity') client.revokedIdentityKeys = [...new Set([...client.revokedIdentityKeys, input.identityKey])];
            client.version += 1; client.changedBy = actorId; await client.save({ session });
            await this.audit(`ITZI_CLIENT_${action.toUpperCase().replaceAll('-', '_')}`, actorId, client.environmentIds[0], client._id, session); return client;
        });
        return { client: this.clientDto(changed) };
    }
    async manualBinding(actorId, clientId, inquiryId, input, personToken, { revoke = false } = {}) {
        v.keys(input, revoke ? ['expectedVersion', 'expectedTicketVersion'] : ['expectedVersion', 'expectedTicketVersion', 'publicSubject', 'publicDescription']);
        v.version(input.expectedVersion); v.version(input.expectedTicketVersion);
        if (!input.expectedTicketVersion) v.fail(400, 'ITZI_TICKET_VERSION_REQUIRED', 'A current Ticket version is required');
        const publicSubject = revoke ? null : require('../../shared/validation/strictValidation.js').requireString(input.publicSubject, 'publicSubject', { maxLength: 200 });
        const publicDescription = revoke ? null : require('../tickets/domain/ticketDescription.js').requireTicketDescription(input.publicDescription);
        if (!revoke && publicSubject.length < 3) v.fail(400, 'ITZI_PUBLIC_TEXT_REQUIRED', 'Explicit requester-facing title and description are required');
        if (this.identityVerifier.config !== this.config.identity) this.identityVerifier = new ExternalUserIdentityVerifier(this.config.identity);
        const result = await this.transaction(async session => {
            await require('../users/services/UserLifecycleService.js').lockUserLifecycle(session);
            const ticket = await Ticket.findById(inquiryId).session(session).lean();
            if (!ticket) v.fail(404, 'ITZI_INQUIRY_NOT_FOUND', 'The inquiry was not found');
            // Disclosure authority must cover the current operational room and
            // immutable origin store. Ordinary room managers cannot grant it.
            await this.superEnvironment(actorId, ticket.environmentId, session);
            if (!same(ticket.storageEnvironmentId, ticket.environmentId)) await this.superEnvironment(actorId, ticket.storageEnvironmentId, session);
            const client = await Client.findOne({ _id: clientId, active: true }).session(session).lean();
            if (!client || !client.scopes.includes('inquiries:self') || !client.environmentIds.some(env => same(env, ticket.storageEnvironmentId)) || !client.environmentIds.some(env => same(env, ticket.environmentId))) v.fail(403, 'ITZI_BINDING_CLIENT_FORBIDDEN', 'The client does not authorize this inquiry scope');
            const current = await Link.findOne({ ticketId: ticket._id, environmentId: ticket.storageEnvironmentId }).session(session);
            if ((current?.version || 0) !== input.expectedVersion || ticket.version !== input.expectedTicketVersion) v.fail(409, 'ITZI_VERSION_CONFLICT', 'The inquiry or public binding changed');
            if (current && (current.source !== 'MANUAL' || !same(current.integrationClientId, client._id))) v.fail(409, 'ITZI_BINDING_IMMUTABLE', 'An established origin cannot be replaced by manual binding');
            if (revoke && !current) v.fail(404, 'ITZI_BINDING_NOT_FOUND', 'A manual public binding was not found');
            const identityBinding = revoke ? current.identityBinding : await this.identityVerifier.verify(personToken, client);
            if (!revoke && current && current.identityBinding.key !== identityBinding.key) v.fail(409, 'ITZI_BINDING_IMMUTABLE', 'A public binding cannot be reassigned to another person');
            // Actual Ticket write is the CAS fence against edits and transfers.
            // It changes no number, priority, status, assignment, or customer data.
            const changedTicket = await Ticket.findOneAndUpdate({ _id: ticket._id, version: input.expectedTicketVersion }, { $inc: { version: 1 } }, { session, returnDocument: 'after', runValidators: true }).lean();
            if (!changedTicket) v.fail(409, 'ITZI_VERSION_CONFLICT', 'The inquiry changed');
            let link = current;
            if (!link) {
                [link] = await Link.create([{ source: 'MANUAL', systemId: ticket.systemId, environmentId: ticket.storageEnvironmentId, integrationClientId: client._id, ticketId: ticket._id, identityBinding, publicSubject, publicDescription, changedBy: actorId }], { session });
            } else {
                link.isPublic = !revoke; link.revokedAt = revoke ? new Date() : null; link.changedBy = actorId; link.version += 1;
                if (!revoke) { link.publicSubject = publicSubject; link.publicDescription = publicDescription; }
                await link.save({ session });
            }
            await this.audit(revoke ? 'ITZI_MANUAL_BINDING_REVOKED' : 'ITZI_MANUAL_BINDING_VERIFIED', actorId, ticket.storageEnvironmentId, ticket._id, session);
            return { ticket: changedTicket, binding: { id: id(link._id), inquiryId: id(link.ticketId), source: link.source, isPublic: link.isPublic, version: link.version, ticketVersion: changedTicket.version, updatedAt: link.updatedAt } };
        });
        this.ticketService.realtimePublisher?.publish('ticket:updated', result.ticket);
        return result.binding;
    }
    async authenticateClient() {
        v.fail(401, 'ITZI_WINDOWS_REQUIRED', 'Integration credentials are no longer accepted');
    }
    async authenticateWindowsConnection(clientId, scope) {
        assertEnabled(this.config);
        const enabled = ['intake:read', 'intake:write'];
        if (this.config.supportV22Enabled) enabled.push('catalog:read', 'inquiries:read', 'inquiries:close');
        if (this.config.windowsOperations) enabled.push('catalog:read', 'professional:inquiries', 'professional:inquiries:close');
        if (this.config.windowsRequester) enabled.push(SELF_READ_SCOPE, SELF_CLOSE_SCOPE);
        if (this.config.windowsReports) enabled.push('intake:reports');
        if (!enabled.includes(scope)) v.fail(403, 'ITZI_SCOPE_FORBIDDEN', 'This operation is not enabled');
        const client = await Client.findOne({ _id: v.objectId(clientId), active: true }).lean();
        if (!client) v.fail(403, 'ITZI_CONNECTION_FORBIDDEN', 'The integration connection is not active');
        if (!client.scopes.includes(scope)) v.fail(403, 'ITZI_SCOPE_FORBIDDEN', 'The integration connection does not authorize this operation');
        const key = id(client._id), now = Date.now(), old = this.rateCounters.get(key);
        const counter = old && old.expires > now ? old : { count: 0, expires: now + 60000 }; counter.count += 1;
        this.rateCounters.set(key, counter);
        if (this.rateCounters.size > 5000) for (const [k, item] of this.rateCounters) if (item.expires <= now) this.rateCounters.delete(k);
        if (counter.count > (this.config.rateLimitPerMinute || 120)) v.fail(429, 'ITZI_RATE_LIMITED', 'Too many integration requests; retry after one minute');
        return { client, authenticationType: 'WINDOWS_NEGOTIATE', identityBinding: null };
    }
    externalContext(context, callback) {
        // Only scopes from the authorized persistent connection enter this scope.
        return withDatabaseContext({ environmentIds: context.client.environmentIds.map(id) }, callback);
    }
    async assertClientCurrent(context, environmentId, session) {
        const client = await Client.findOne({ _id: context.client._id, active: true, version: context.client.version, environmentIds: environmentId }).session(session || null).lean();
        if (!client) v.fail(403, 'ITZI_CLIENT_ACCESS_CHANGED', 'The integration access changed');
        if (context.authenticationType !== 'WINDOWS_NEGOTIATE') v.fail(401, 'ITZI_WINDOWS_REQUIRED', 'A verified IIS connection is required');
        if ([...windowsOwnerKeys(context), context.identityBinding?.key].some(key => key && client.revokedIdentityKeys?.includes(key))) {
            v.fail(403, 'ITZI_IDENTITY_REVOKED', 'The person no longer has access');
        }
        await this.organization.integrityService.resolveEnvironment(environmentId, { requireOperational: true, session });
        return client;
    }
    async ingest(context, payload, idempotencyKey) {
        return this.externalContext(context, async () => {
            v.headerKey(payload, idempotencyKey);
            const result = await this.transaction(async session => {
                const onBehalf = payload.submission?.mode === 'ON_BEHALF';
                let submittedIdentity = context.identityBinding;
                if (onBehalf) {
                    if (!context.client.scopes.includes('intake:on-behalf')) v.fail(403, 'ITZI_ON_BEHALF_FORBIDDEN', 'intake:on-behalf is required');
                    // Even the legacy on-behalf body extension does not bind a
                    // Windows account or require a local requester/submitter.
                    const fenced = await Client.updateOne({ _id: context.client._id, active: true, version: context.client.version, scopes: { $all: ['intake:write', 'intake:on-behalf'] } }, { $inc: { operationFence: 1 } }, { session });
                    if (fenced.modifiedCount !== 1) v.fail(403, 'ITZI_CLIENT_ACCESS_CHANGED', 'Integration access changed');
                } else if (context.identityBinding && !context.client.scopes.includes('inquiries:self')) v.fail(403, 'ITZI_SCOPE_FORBIDDEN', 'Self identity binding requires inquiries:self');
                const existing = await Directory.findOne({ integrationClientId: context.client._id, externalRequestId: payload.externalRequestId }).session(session).lean();
                if (existing) {
                    const row = await Intake.findOne({ _id: existing.intakeRequestId, environmentId: existing.environmentId }).session(session).lean();
                    if (!windowsOwnerKeys(context).includes(row?.windowsOwnerKey)) v.fail(404, 'ITZI_INTAKE_NOT_FOUND', 'The request was not found');
                    await this.assertClientCurrent(context, existing.environmentId, session);
                    // Compare the stored body only after verifying receipt ownership.
                    if (existing.payloadFingerprint !== v.fingerprint(payload)) v.fail(409, 'IDEMPOTENCY_CONFLICT', 'The request identifier is already bound to different content');
                    if (context.identityBinding && (onBehalf ? row.submittedBy : row.identityBinding)?.key !== context.identityBinding.key) v.fail(404, 'ITZI_INTAKE_NOT_FOUND', 'The request was not found');
                    return { replayed: true, row };
                }
                v.validatePayload(payload, idempotencyKey, { client4123: context.personWindowsIdentity === true });
                // The immutable directory branch above resolves retries before OU lookup:
                // changing an OU never re-routes an accepted FrozenBody, including legacy
                // bodies without OU. New requests only resolve this exact string value.
                const environment = await Environment.findOne({ ou: payload.ou, isActive: true, archivedAt: null, provisioningState: 'READY' }).session(session).lean();
                if (!environment) v.fail(404, 'ITZI_OU_NOT_FOUND', 'No available environment is configured with this exact OU');
                if (!context.client.environmentIds.some(environmentId => same(environmentId, environment._id))) v.fail(403, 'ITZI_ENVIRONMENT_FORBIDDEN', 'The integration client is not authorized for this environment');
                await this.assertClientCurrent(context, environment._id, session);
                const route = await this.fence(environment._id, environment.systemId, session);
                const resolved = await this.routeReady(route, session);
                const [row] = await Intake.create([{
                    source: 'ITZI', effectivePriority: 'LOW',
                    integrationClientId: context.client._id, externalRequestId: payload.externalRequestId, rawPayload: structuredClone(payload), payloadFingerprint: v.fingerprint(payload), receivedAt: new Date(), ...(payload.reportedAt ? { reportedAt: new Date(payload.reportedAt) } : {}),
                    systemId: environment.systemId, environmentId: environment._id, roomId: resolved ? route.roomId : null, subEnvironmentId: resolved ? route.subEnvironmentId : null,
                    routingVersion: route.version, routeStatus: resolved ? 'RESOLVED' : 'NEEDS_CONFIGURATION', managedBindings: resolved ? route.bindings : {}, identityBinding: onBehalf ? undefined : context.identityBinding,
                    submittedBy: submittedIdentity || undefined, windowsOwnerKey: context.windowsOwnerKey,
                    reviewDraft: { subject: payload.subject, description: payload.description, fieldValues: intakeSourceValues(context, payload, resolved ? route.bindings : {}) },
                    audit: [{ action: 'RECEIVED', at: new Date() }]
                }], { session });
                await Directory.create([{ integrationClientId: context.client._id, externalRequestId: payload.externalRequestId, systemId: environment.systemId, environmentId: environment._id, intakeRequestId: row._id, payloadFingerprint: row.payloadFingerprint }], { session });
                return { replayed: false, row: row.toObject() };
            });
            if (!result.replayed) this.publish(result.row);
            return { replayed: result.replayed, receipt: receipt(result.row) };
        });
    }
    async getReceipt(context, intakeId, externalRequestId) {
        return this.externalContext(context, async () => {
            const locator = await Directory.findOne({ integrationClientId: context.client._id, ...(externalRequestId ? { externalRequestId } : { intakeRequestId: v.objectId(intakeId) }) }).lean();
            if (!locator) v.fail(404, 'ITZI_INTAKE_NOT_FOUND', 'The request was not found');
            const row = await Intake.findOne({ _id: locator.intakeRequestId, environmentId: locator.environmentId }).lean();
            if (!windowsOwnerKeys(context).includes(row?.windowsOwnerKey)) v.fail(404, 'ITZI_INTAKE_NOT_FOUND', 'The request was not found');
            await this.assertClientCurrent(context, locator.environmentId);
            if (context.identityBinding && (row.submittedBy || row.identityBinding)?.key !== context.identityBinding.key) v.fail(404, 'ITZI_INTAKE_NOT_FOUND', 'The request was not found');
            return receipt(row);
        });
    }
    async locate(actorId, intakeId, session) {
        const locator = await Directory.findOne({ intakeRequestId: v.objectId(String(intakeId)) }).session(session || null).lean();
        if (!locator) v.fail(404, 'ITZI_INTAKE_NOT_FOUND', 'The request was not found');
        const row = await Intake.findOne({ _id: locator.intakeRequestId, environmentId: locator.environmentId }).session(session || null);
        if (!row) v.fail(404, 'ITZI_INTAKE_NOT_FOUND', 'The request was not found');
        try { if (row.roomId) await this.managerRoom(actorId, row.roomId, session); else await this.superEnvironment(actorId, row.environmentId, session); }
        catch (error) { if ([403, 404].includes(error.statusCode)) v.fail(404, 'ITZI_INTAKE_NOT_FOUND', 'The request was not found'); throw error; }
        return row;
    }
    async intakeActors(row) {
        const decision = { APPROVED: 'APPROVE', REJECTED: 'REJECT' }[row.status];
        const entries = row.audit || [];
        const review = decision && entries.find(entry => entry.action === decision);
        const submitted = row.submittedBy || row.identityBinding;
        const names = await actorNames([!submitted?.displayName && submitted?.userId,
            !review?.actorDisplayName && row.reviewedBy, ...entries.filter(entry => !entry.actorDisplayName).map(entry => entry.actorId)]);
        const reviewer = decision ? actionActor(row.reviewedBy, review && { ...review, actorUserId: review.actorId }, names) : null;
        return { submittedByName: submitted?.displayName || names.get(id(submitted?.userId)) || null, reviewer,
            audit: entries.map(entry => ({ ...entry, actorDisplayName: entry.actorDisplayName || names.get(id(entry.actorId)) || null })) };
    }
    async intakeDto(row, { details = true } = {}) {
        const data = row.toObject ? row.toObject() : row;
        const actors = await this.intakeActors(data);
        const fields = details ? (await this.settings(data.roomId))?.fields || [] : [];
        let canOpenLinkedInquiry = false;
        if (data.linkedInquiryId && this.ticketService?.authorizationService && getDatabaseContext()?.actorId) {
            const ticket = await Ticket.findById(data.linkedInquiryId).lean();
            if (ticket) { const access = await this.ticketService.authorizationService.resolveAccess(getDatabaseContext().actorId); canOpenLinkedInquiry = this.ticketService.authorizationService.canView(access, ticket); }
        }
        return {
            id: id(data._id), externalRequestId: data.externalRequestId, environmentId: id(data.environmentId), roomId: id(data.roomId), subEnvironmentId: id(data.subEnvironmentId), status: data.status, routeStatus: data.routeStatus, routingVersion: data.routingVersion, version: data.version,
            receivedAt: data.receivedAt, reportedAt: data.reportedAt || null, effectivePriority: 'LOW', rawPayload: data.rawPayload, reviewDraft: data.reviewDraft, identityLinked: Boolean(effectiveBinding(data)) && data.requesterBindingActive !== false,
            ...(details ? { requestContext: await this.requestContextDto(data, getDatabaseContext()?.actorId, undefined, actors) } : {}),
            linkedInquiryId: id(data.linkedInquiryId), linkedInquiryNumber: data.linkedInquiryNumber || null, fields, preservedDrafts: data.preservedDrafts, routeHistory: data.routeHistory,
            source: data.source, submittedByName: actors.submittedByName, reviewer: actors.reviewer,
            ...(details ? { audit: actors.audit, rejectionReason: data.rejectionReason || null, reviewedAt: data.reviewedAt || null, reviewedBy: id(data.reviewedBy) } : {}),
            capabilities: { ...capabilities, canReview: data.status === 'PENDING', canApprove: data.status === 'PENDING' && data.routeStatus === 'RESOLVED', canReject: data.status === 'PENDING', canOpenLinkedInquiry }
        };
    }
    async getIntake(actorId, intakeId) { return this.intakeDto(await this.locate(actorId, intakeId)); }
    async requestContextDto(row, actorId, knownTicket, actors) {
        actors ||= await this.intakeActors(row);
        const ticket = knownTicket || (row.linkedInquiryId ? await Ticket.findById(row.linkedInquiryId).lean() : null);
        let canManageRequesterBinding = false;
        if (actorId && row.rawPayload.submission?.mode === 'ON_BEHALF' && row.status !== 'REJECTED') {
            try {
                await this.superEnvironment(actorId, row.environmentId);
                if (ticket && !same(ticket.environmentId, row.environmentId)) await this.superEnvironment(actorId, ticket.environmentId);
                canManageRequesterBinding = true;
            } catch (error) { if (![403, 404, 409].includes(error.statusCode)) throw error; }
        }
        const submittedBy = safeIdentity(row.submittedBy || row.identityBinding);
        return { mode: row.rawPayload.submission?.mode || 'SELF', submittedBy: submittedBy && { ...submittedBy, displayName: actors.submittedByName },
            status: row.status, reviewer: actors.reviewer, reviewedAt: row.reviewedAt,
            requester: row.rawPayload.requester || {}, device: row.rawPayload.device || {}, submission: row.rawPayload.submission || null,
            requesterVerification: { status: row.requesterBindingActive === false ? 'REVOKED' : effectiveBinding(row) ? 'VERIFIED' : 'UNVERIFIED', identity: safeIdentity(effectiveBinding(row)) },
            intakeId: id(row._id), intakeVersion: row.version, ticketVersion: ticket?.version ?? null,
            capabilities: { canManageRequesterBinding } };
    }
    async inquiryRequestContext(actorId, inquiryId) {
        const ticket = await Ticket.findById(v.objectId(inquiryId)).lean();
        const access = await this.ticketService.authorizationService.resolveAccess(actorId);
        if (!ticket || !this.ticketService.authorizationService.canView(access, ticket)) v.fail(404, 'ITZI_INQUIRY_NOT_FOUND', 'The inquiry was not found');
        const link = await Link.findOne({ ticketId: ticket._id, source: 'ITZI' }).lean();
        if (!link) return null;
        const row = await Intake.findOne({ _id: link.intakeRequestId, environmentId: link.environmentId }).lean();
        if (!row) v.fail(503, 'ITZI_INTAKE_UNAVAILABLE', 'The request context is temporarily unavailable');
        return this.requestContextDto(row, actorId, ticket);
    }
    async bindRequester(actorId, intakeId, input, personToken, { revoke = false } = {}) {
        v.keys(input, ['expectedVersion', 'expectedTicketVersion']); v.version(input.expectedVersion);
        if (input.expectedTicketVersion !== undefined) v.version(input.expectedTicketVersion);
        if (this.identityVerifier.config !== this.config.identity) this.identityVerifier = new ExternalUserIdentityVerifier(this.config.identity);
        const result = await this.transaction(async session => {
            await require('../users/services/UserLifecycleService.js').lockUserLifecycle(session);
            const row = await this.locate(actorId, intakeId, session);
            await this.superEnvironment(actorId, row.environmentId, session);
            if (row.rawPayload.submission?.mode !== 'ON_BEHALF' || row.status === 'REJECTED') v.fail(409, 'ITZI_REQUESTER_BINDING_UNAVAILABLE', 'Requester verification is only available for non-rejected ON_BEHALF requests');
            if (row.version !== input.expectedVersion) v.fail(409, 'ITZI_VERSION_CONFLICT', 'The intake or requester binding changed');
            let ticket = row.linkedInquiryId ? await Ticket.findById(row.linkedInquiryId).session(session).lean() : null;
            if (row.linkedInquiryId && !ticket) v.fail(503, 'ITZI_INQUIRY_UNAVAILABLE', 'The linked inquiry is unavailable');
            if (ticket) {
                await this.superEnvironment(actorId, ticket.environmentId, session);
                if (ticket.version !== input.expectedTicketVersion) v.fail(409, 'ITZI_VERSION_CONFLICT', 'The linked inquiry changed');
            } else if (input.expectedTicketVersion !== undefined) v.fail(400, 'INVALID_ITZI_FIELD', 'An unapproved intake has no expectedTicketVersion');
            const client = await Client.findOne({ _id: row.integrationClientId, active: true }).session(session).lean();
            if (!client || !client.scopes.includes('inquiries:self') || !client.environmentIds.some(env => same(env, row.environmentId)) || (ticket && !client.environmentIds.some(env => same(env, ticket.environmentId)))) v.fail(403, 'ITZI_BINDING_CLIENT_FORBIDDEN', 'The client does not authorize requester access in this scope');
            if (revoke && !row.requesterBinding) v.fail(404, 'ITZI_BINDING_NOT_FOUND', 'No verified requester binding exists');
            const binding = revoke ? row.requesterBinding : await this.identityVerifier.verify(personToken, client, { session, includeDisplayName: true });
            const fenced = await Client.updateOne({ _id: client._id, active: true, version: client.version }, { $inc: { operationFence: 1 } }, { session });
            if (fenced.modifiedCount !== 1) v.fail(409, 'ITZI_CLIENT_ACCESS_CHANGED', 'Client permissions changed');
            const previousIdentityKey = row.requesterBinding?.key || null;
            if (!revoke) row.requesterBinding = binding;
            row.requesterBindingActive = !revoke; row.version += 1;
            row.audit.push({ action: revoke ? 'REQUESTER_BINDING_REVOKED' : 'REQUESTER_BINDING_VERIFIED', actorId: id(actorId), actorDisplayName: await snapshotName(actorId, session), at: new Date(), previousIdentityKey, identityKey: binding.key, version: row.version });
            await row.save({ session });
            if (ticket) {
                const changed = await Ticket.findOneAndUpdate({ _id: ticket._id, version: input.expectedTicketVersion }, { $inc: { version: 1 } }, { session, returnDocument: 'after' }).lean();
                if (!changed) v.fail(409, 'ITZI_VERSION_CONFLICT', 'The inquiry changed');
                ticket = changed;
                const linked = await Link.updateOne({ ticketId: ticket._id, intakeRequestId: row._id, integrationClientId: client._id }, {
                    $set: { requesterBinding: binding.toObject ? binding.toObject() : binding, isPublic: !revoke, revokedAt: revoke ? new Date() : null, changedBy: actorId },
                    $unset: { lastSelfClose: '' }, $inc: { version: 1 }
                }, { session, runValidators: true });
                if (linked.modifiedCount !== 1) v.fail(409, 'ITZI_VERSION_CONFLICT', 'The public inquiry binding changed');
            }
            await this.audit(revoke ? 'ITZI_REQUESTER_BINDING_REVOKED' : 'ITZI_REQUESTER_BINDING_VERIFIED', actorId, row.environmentId, row._id, session);
            return { row: row.toObject(), ticket };
        });
        this.publish(result.row);
        if (result.ticket) this.ticketService.realtimePublisher?.publish('ticket:updated', result.ticket);
        return this.requestContextDto(result.row, actorId, result.ticket);
    }
    validateDraft(input) {
        v.keys(input, ['subject', 'description', 'fieldValues'], 'reviewDraft');
        if (input.subject !== undefined) v.text(input.subject, 200, 'subject', false);
        if (input.description !== undefined) v.text(input.description, 20000, 'description', false);
        return { ...input, ...(input.fieldValues !== undefined ? { fieldValues: sanitizeFieldValues(input.fieldValues) } : {}) };
    }
    async review(actorId, intakeId, input, action) {
        v.keys(input, ['expectedVersion', 'routingVersion', ...(action === 'reject' ? ['reason'] : ['reviewDraft'])]);
        v.version(input.expectedVersion); v.version(input.routingVersion);
        if (action === 'reject') v.text(input.reason, 2000, 'reason');
        const draft = input.reviewDraft === undefined ? null : this.validateDraft(input.reviewDraft);
        if (action === 'draft' && !draft) v.fail(400, 'ITZI_DRAFT_REQUIRED', 'reviewDraft is required');
        let ticketResult;
        const result = await this.transaction(async session => {
            // Reset side-effect state on every transaction callback retry.
            ticketResult = null;
            const row = await this.locate(actorId, intakeId, session);
            if (row.status === 'APPROVED' && action === 'approve') return row.toObject();
            if (row.status !== 'PENDING') v.fail(409, 'ITZI_FINAL_STATE', 'This intake request has already been reviewed');
            const route = await this.fence(row.environmentId, row.systemId, session);
            if (row.version !== input.expectedVersion || row.routingVersion !== input.routingVersion || row.routingVersion !== route.version || (row.routeStatus === 'RESOLVED' && !same(row.roomId, route.roomId))) v.fail(409, 'ITZI_VERSION_CONFLICT', 'The request or destination changed; refresh before reviewing');
            if (draft) row.reviewDraft = { ...row.reviewDraft, ...draft, fieldValues: { ...(row.reviewDraft?.fieldValues || {}), ...(draft.fieldValues || {}) } };
            if (action === 'approve') {
                if (!row.roomId || row.routeStatus !== 'RESOLVED' || !await this.routeReady(route, session)) v.fail(409, 'ITZI_NEEDS_CONFIGURATION', 'An explicit valid destination is required');
                await this.managerRoom(actorId, row.roomId, session);
                const review = row.reviewDraft || {};
                const fieldValues = sanitizeFieldValues({ ...sourceValues(row.rawPayload, row.managedBindings), ...(review.fieldValues || {}) });
                let subject;
                try { subject = require('../../shared/validation/strictValidation.js').requireString(review.subject, 'subject', { maxLength: 200 }); } catch { subject = ''; }
                if (subject.length < 3) subject = `פנייה עבור ${String(fieldValues.customerName || '').normalize('NFKC').replace(/[\u0000-\u001F\u007F\s]+/gu, ' ')}`.trim().slice(0, 200);
                v.text(subject, 200, 'subject'); v.text(review.description, 20000, 'description');
                ticketResult = await this.ticketService.createWithinTransaction(actorId, { roomId: id(row.roomId), subject, description: review.description, priority: 'LOW', fieldValues }, session);
                const ticket = ticketResult.ticket;
                // Hook is injected by tests only and cannot be triggered by HTTP input.
                await this.afterTicketCreated?.({ ticket, row, session });
                await Link.create([{ source: 'ITZI', changedBy: actorId, systemId: row.systemId, environmentId: row.environmentId, integrationClientId: row.integrationClientId, intakeRequestId: row._id, ticketId: ticket._id, windowsOwnerKey: row.rawPayload.submission?.mode === 'ON_BEHALF' ? undefined : row.windowsOwnerKey, identityBinding: row.identityBinding, requesterBinding: row.requesterBinding, isPublic: row.requesterBindingActive !== false, publicSubject: row.rawPayload.subject, publicDescription: row.rawPayload.description }], { session });
                row.status = 'APPROVED'; row.linkedInquiryId = ticket._id; row.linkedInquiryNumber = ticket.ticketNumber;
            } else if (action === 'reject') { row.status = 'REJECTED'; row.rejectionReason = input.reason.trim(); }
            if (action !== 'draft') { row.reviewedBy = actorId; row.reviewedAt = new Date(); }
            row.version += 1; row.audit.push({ action: action.toUpperCase(), at: new Date(), actorId: id(actorId), actorDisplayName: await snapshotName(actorId, session), version: row.version });
            await row.save({ session }); return row.toObject();
        });
        if (ticketResult) this.ticketService.publishCreated(ticketResult);
        this.publish(result);
        return this.intakeDto(result);
    }
    async availability(actorId, roomId) {
        const lineage = await this.managerRoom(actorId, roomId);
        const route = await Routing.findOne({ environmentId: lineage.environment._id }).lean();
        const enabled = same(route?.roomId, roomId) && await this.routeReady(route);
        return { enabled, pendingCount: enabled ? await Intake.countDocuments({ roomId, status: 'PENDING' }) : 0, capabilities };
    }
    filterItems(roomId, query) {
        if (query.status && !['PENDING', 'APPROVED', 'REJECTED'].includes(query.status)) v.fail(400, 'INVALID_ITZI_STATUS', 'Invalid intake status');
        const filter = { roomId, status: query.status || 'PENDING' };
        if (query.priority) filter.effectivePriority = query.priority;
        if (query.categoryId) filter['boardState.categoryId'] = v.objectId(query.categoryId);
        else if (query.categoryMode === 'UNCATEGORIZED') filter['boardState.categoryId'] = null;
        else if (query.categoryMode === 'CATEGORIZED') filter['boardState.categoryId'] = { $ne: null };
        if (query.pinMode && query.pinMode !== 'ALL') filter['boardState.isPinned'] = query.pinMode === 'PINNED';
        if (query.search?.trim()) {
            const search = v.regex(query.search.trim());
            filter.$or = intakeSearchPaths.map(key => ({ [key]: search }));
        }
        return filter;
    }
    async boardStateDto(row) {
        const category = row.boardState?.categoryId ? await Category.findOne({ _id: row.boardState.categoryId, roomId: row.roomId, isActive: true }).lean() : null;
        return toStateDto(row.boardState, { category, capabilities });
    }
    async listItems(actorId, roomId, rawQuery) {
        await this.managerRoom(actorId, roomId);
        const query = v.query(rawQuery), filter = this.filterItems(roomId, query);
        if (query.search?.trim()) {
            const search = v.regex(query.search.trim());
            const fields = (await this.settings(roomId))?.fields || [];
            for (const field of fields) if (field.active !== false && typeof field.id === 'string' && !/[.$]/.test(field.id)) filter.$or.push({ [`reviewDraft.fieldValues.${field.id}`]: search });
        }
        const sortKey = query.sortBy === 'externalRequestId' ? 'externalRequestId' : 'receivedAt', direction = query.sortDirection === 'asc' ? 1 : -1;
        const total = await Intake.countDocuments(filter);
        const rows = await Intake.find(filter).sort({ 'boardState.isPinned': -1, 'boardState.pinnedAt': -1, [sortKey]: direction, _id: direction }).skip((query.page - 1) * query.limit).limit(query.limit).lean();
        const counts = {};
        for (const status of ['PENDING', 'APPROVED', 'REJECTED']) counts[status] = await Intake.countDocuments({ roomId, status });
        const countFilter = { ...filter }; delete countFilter['boardState.categoryId'];
        counts.all = await Intake.countDocuments(countFilter);
        counts.categorized = await Intake.countDocuments({ ...countFilter, 'boardState.categoryId': { $ne: null } });
        counts.uncategorized = counts.all - counts.categorized;
        for (const category of await Category.find({ roomId, isActive: true }).select('_id').lean()) counts[id(category._id)] = await Intake.countDocuments({ ...countFilter, 'boardState.categoryId': category._id });
        const items = [];
        for (const row of rows) items.push({ boardType: 'INTAKE', roomId: id(roomId), itemType: 'INTAKE', intake: await this.intakeDto(row, { details: false }), boardState: await this.boardStateDto(row) });
        return { boardType: 'INTAKE', roomId: id(roomId), items, pagination: v.pagination(query.page, query.limit, total), capabilities, counts };
    }
    async unresolved(actorId, environmentId, rawQuery) {
        await this.superEnvironment(actorId, environmentId);
        v.keys(rawQuery, ['page', 'limit', 'search']);
        const query = v.query(rawQuery), filter = { environmentId, status: 'PENDING', routeStatus: 'NEEDS_CONFIGURATION' };
        if (query.search?.trim()) {
            const search = v.regex(query.search.trim());
            filter.$or = intakeSearchPaths.map(key => ({ [key]: search }));
        }
        const rows = await Intake.find(filter).sort({ receivedAt: -1, _id: -1 }).skip((query.page - 1) * query.limit).limit(query.limit).lean();
        const items = []; for (const row of rows) items.push(await this.intakeDto(row, { details: false }));
        return { items, pagination: v.pagination(query.page, query.limit, await Intake.countDocuments(filter)) };
    }
    async getState(actorId, roomId, intakeId) {
        await this.managerRoom(actorId, roomId);
        const row = await this.locate(actorId, intakeId);
        if (!same(row.roomId, roomId)) v.fail(404, 'ITZI_INTAKE_NOT_FOUND', 'The request was not found in this room');
        return this.boardStateDto(row);
    }
    async changeState(actorId, roomId, intakeId, expectedVersion, input) {
        v.keys(input, ['categoryId', 'isPinned']); v.version(expectedVersion);
        if (input.isPinned !== undefined && typeof input.isPinned !== 'boolean') v.fail(400, 'INVALID_ITZI_STATE', 'isPinned must be boolean');
        if (input.categoryId !== undefined && input.categoryId !== null) v.objectId(input.categoryId);
        const result = await this.transaction(async session => {
            await this.managerRoom(actorId, roomId, session);
            const row = await this.locate(actorId, intakeId, session);
            if (!same(row.roomId, roomId)) v.fail(409, 'ITZI_DESTINATION_CHANGED', 'The request moved to another room');
            if (row.boardState.version !== expectedVersion) v.fail(409, 'ITZI_VERSION_CONFLICT', 'The board state changed');
            if (row.status === 'PENDING') { const route = await this.fence(row.environmentId, row.systemId, session); if (!same(route.roomId, roomId)) v.fail(409, 'ITZI_DESTINATION_CHANGED', 'The destination changed'); }
            if (input.categoryId) { const category = await Category.findOne({ _id: input.categoryId, roomId, isActive: true }).session(session); if (!category) v.fail(404, 'ITZI_CATEGORY_NOT_FOUND', 'Category was not found in this room'); }
            if (input.categoryId !== undefined) row.boardState.categoryId = input.categoryId;
            if (input.isPinned !== undefined) { row.boardState.isPinned = input.isPinned; row.boardState.pinnedAt = input.isPinned ? new Date() : null; }
            row.boardState.version += 1; await row.save({ session }); return row.toObject();
        });
        this.publish(result); return this.boardStateDto(result);
    }
    async categories(actorId, roomId, rawQuery) {
        await this.managerRoom(actorId, roomId);
        v.keys(rawQuery, ['page', 'limit', 'search', 'includeArchived', 'sortBy', 'sortDirection']);
        if (rawQuery.includeArchived !== undefined && !['true', 'false'].includes(rawQuery.includeArchived)) v.fail(400, 'INVALID_ITZI_FILTER', 'includeArchived must be true or false');
        const query = v.query(rawQuery), filter = { roomId, ...(query.includeArchived === 'true' ? {} : { isActive: true }) };
        if (query.sortBy && query.sortBy !== 'name') v.fail(400, 'INVALID_ITZI_SORT', 'Category sortBy must be name');
        if (query.search) filter.name = v.regex(query.search);
        const direction = query.sortDirection === 'desc' ? -1 : 1;
        const rows = await Category.find(filter).sort({ name: direction, _id: direction }).skip((query.page - 1) * query.limit).limit(query.limit).lean();
        return { items: rows.map(toCategoryDto), pagination: v.pagination(query.page, query.limit, await Category.countDocuments(filter)), capabilities };
    }
    async changeCategory(actorId, roomId, categoryId, expectedVersion, input, archive = false) {
        v.keys(input, archive ? [] : ['name', 'description', 'color']);
        if (!archive && (!categoryId || input.name !== undefined)) v.text(input.name, 80, 'name');
        if (input.description != null) v.text(input.description, 500, 'description', false);
        if (input.color != null && (typeof input.color !== 'string' || !/^#[0-9a-fA-F]{6}$/.test(input.color))) v.fail(400, 'INVALID_ITZI_CATEGORY', 'Category color must be a hexadecimal color');
        if (categoryId) v.version(expectedVersion);
        let result;
        try { result = await this.transaction(async session => {
            const lineage = await this.managerRoom(actorId, roomId, session);
            if (!categoryId) {
                const [row] = await Category.create([{ ...input, name: input.name.trim(), normalizedName: input.name.normalize('NFKC').trim().toLocaleLowerCase(), roomId, environmentId: lineage.environment._id, systemId: lineage.system._id, changedBy: actorId }], { session }); return row.toObject();
            }
            const row = await Category.findOne({ _id: categoryId, roomId, isActive: true }).session(session);
            if (!row) v.fail(404, 'ITZI_CATEGORY_NOT_FOUND', 'Category was not found');
            if (row.version !== expectedVersion) v.fail(409, 'ITZI_VERSION_CONFLICT', 'Category changed');
            Object.assign(row, input); if (input.name) { row.name = input.name.trim(); row.normalizedName = input.name.normalize('NFKC').trim().toLocaleLowerCase(); }
            if (archive) {
                row.isActive = false; row.archivedAt = new Date();
                await Intake.updateMany({ roomId, 'boardState.categoryId': row._id }, { $set: { 'boardState.categoryId': null }, $inc: { 'boardState.version': 1 } }, { session });
            }
            row.version += 1; row.changedBy = actorId; await row.save({ session }); return row.toObject();
        }); } catch (error) { if (error.code === 11000) v.fail(409, 'ITZI_CATEGORY_EXISTS', 'An active category with this name already exists'); throw error; }
        this.publish(result); return toCategoryDto(result);
    }
    async assertBindingCurrent(binding, session) {
        if (binding?.userId && !await User.exists({ _id: binding.userId, isActive: true }).session(session || null)) return false;
        return true;
    }
    publicInquiryDto(ticket, link, canClose = false) {
        return { id: id(ticket._id), ticketNumber: ticket.ticketNumber, subject: link.publicSubject, description: link.publicDescription,
            status: ticket.status, priority: ticket.priority, createdAt: ticket.createdAt, updatedAt: ticket.updatedAt,
            source: link.source, version: ticket.version, closedAt: ticket.closedAt || null, canClose };
    }
    async canClosePersonal(context, ticket) {
        if (!context.client.scopes.includes(SELF_CLOSE_SCOPE) || ticket.status !== 'OPEN' || ticket.activeTransferId) return false;
        try {
            await this.organization.integrityService.resolveRoom(ticket.currentRoomId, { environmentId: ticket.environmentId, requireOperational: true });
            return true;
        } catch (error) {
            if (error.code === 'ORGANIZATION_SCOPE_INACTIVE' || [403, 404, 409].includes(error.statusCode)) return false;
            throw error;
        }
    }
    async closePersonal(context, inquiryId, input) {
        const strict = require('../../shared/validation/strictValidation.js');
        strict.assertExactKeys(input, ['expectedVersion', 'closureSummary', 'treatmentReport']);
        if (!Number.isSafeInteger(input.expectedVersion) || input.expectedVersion < 1 || input.expectedVersion >= Number.MAX_SAFE_INTEGER) v.fail(400, 'INVALID_VERSION', 'A current positive inquiry version is required');
        const closureSummary = strict.requireString(input.closureSummary, 'closureSummary', { maxLength: 5000 });
        if (closureSummary.length < 3) v.fail(400, 'VALIDATION_ERROR', 'closureSummary must contain at least 3 characters');
        const treatmentReport = require('./operationsReportLifecycle.js').parseTreatmentReportReference(input.treatmentReport);
        if (!context.identityBinding || ![SELF_READ_SCOPE, SELF_CLOSE_SCOPE].every(scope => context.client.scopes.includes(scope))) v.fail(403, 'ITZI_SCOPE_FORBIDDEN', 'A verified person and both self-read and self-close scopes are required');
        const ticketId = v.objectId(inquiryId), payloadFingerprint = v.fingerprint(input), expectedVersion = input.expectedVersion;
        return this.externalContext(context, async () => {
            const result = await this.transaction(async session => {
                await require('../users/services/UserLifecycleService.js').lockUserLifecycle(session);
                const currentIdentity = await this.identityVerifier.verify(context.personToken, context.client, { session, includeDisplayName: true });
                if (currentIdentity.key !== context.identityBinding.key) v.fail(403, 'ITZI_IDENTITY_REVOKED', 'The person identity changed');
                const link = await Link.findOne({ ticketId, integrationClientId: context.client._id,
                    environmentId: { $in: context.client.environmentIds }, ...ownerFilter(currentIdentity.key), isPublic: true }).session(session).lean();
                if (!link || !await this.assertBindingCurrent(effectiveBinding(link), session)) v.fail(404, 'ITZI_INQUIRY_NOT_FOUND', 'The inquiry was not found');
                const ticket = await Ticket.findById(ticketId).session(session).lean();
                if (!ticket || !context.client.environmentIds.some(env => same(env, ticket.environmentId))) v.fail(404, 'ITZI_INQUIRY_NOT_FOUND', 'The inquiry was not found');
                await this.assertClientCurrent(context, link.environmentId, session);
                if (!same(link.environmentId, ticket.environmentId)) await this.assertClientCurrent(context, ticket.environmentId, session);
                // This write serializes the business mutation with credential,
                // scope and identity revocation. It grants no new permission.
                const fenced = await Client.updateOne({ _id: context.client._id, active: true, version: context.client.version,
                    scopes: { $all: [SELF_READ_SCOPE, SELF_CLOSE_SCOPE] }, revokedIdentityKeys: { $ne: currentIdentity.key },
                    environmentIds: { $all: [link.environmentId, ticket.environmentId] } }, { $inc: { operationFence: 1 } }, { session, runValidators: true });
                if (fenced.modifiedCount !== 1) v.fail(403, 'ITZI_CLIENT_ACCESS_CHANGED', 'The integration access changed');
                if (ticket.status === 'CLOSED') {
                    const receipt = link.lastSelfClose;
                    const replay = receipt?.expectedVersion === expectedVersion && receipt.closedVersion === ticket.version
                        && receipt.payloadFingerprint === payloadFingerprint;
                    if (ticket.version !== expectedVersion && !replay) v.fail(409, 'VERSION_CONFLICT', 'The inquiry changed; reload its current state');
                    return { ticket, link, changed: false };
                }
                if (ticket.version !== expectedVersion) v.fail(409, 'VERSION_CONFLICT', 'The inquiry version is stale');
                await this.organization.integrityService.resolveRoom(ticket.currentRoomId, { environmentId: ticket.environmentId, requireOperational: true, session });
                const externalActor = { source: 'ITZI', integrationClientId: link.integrationClientId, identityKey: currentIdentity.key, linkId: link._id };
                const closed = await this.ticketService.closeAuthorizedWithinTransaction({ ticket, expectedVersion, closureSummary, treatmentReport,
                    actorUserId: null, actorRoleContext: 'EXTERNAL_REQUESTER', externalActor, externalDisplayName: currentIdentity.displayName || effectiveBinding(link)?.displayName }, session);
                const saved = await Link.updateOne({ _id: link._id, version: link.version, isPublic: true, ...ownerFilter(currentIdentity.key) }, {
                    $set: { lastSelfClose: { expectedVersion, closedVersion: closed.ticket.version, payloadFingerprint, closedAt: closed.ticket.closedAt } }, $inc: { version: 1 }
                }, { session, runValidators: true });
                if (saved.modifiedCount !== 1) v.fail(409, 'VERSION_CONFLICT', 'The public inquiry binding changed');
                return { ticket: closed.ticket, link, changed: true };
            });
            if (result.changed) {
                this.ticketService.realtimePublisher?.publish('ticket:closed', result.ticket);
                this.ticketService.realtimePublisher?.publish('ticket:history:created', result.ticket);
            }
            return this.publicInquiryDto(result.ticket, result.link, false);
        });
    }
    async personal(context, rawQuery, { intake = false, inquiryId } = {}) {
        if (!(context.identityBinding || (context.windowsOwnerKey && !intake)) || !context.client.scopes.includes('inquiries:self')) v.fail(403, 'ITZI_PERSON_REQUIRED', 'A verified person identity and self scope are required');
        return this.externalContext(context, async () => {
            const query = v.query(rawQuery, true);
            if (query.status && !(intake ? ['PENDING', 'APPROVED', 'REJECTED'] : ['OPEN', 'CLOSED']).includes(query.status)) v.fail(400, 'INVALID_ITZI_STATUS', 'Invalid status for this resource');
            const environments = await Environment.find({ _id: { $in: context.client.environmentIds }, isActive: true, archivedAt: null, provisioningState: 'READY' }).select('_id systemId').lean();
            const available = [];
            for (const env of environments) { try { await this.assertClientCurrent(context, env._id); available.push(env._id); } catch (error) { if (error.code !== 'ORGANIZATION_SCOPE_INACTIVE') throw error; } }
            const filter = { integrationClientId: context.client._id, environmentId: { $in: available }, ...(context.windowsOwnerKey ? { windowsOwnerKey: { $in: windowsOwnerKeys(context) } } : ownerFilter(context.identityBinding.key)), ...(intake ? { requesterBindingActive: { $ne: false } } : { isPublic: true }), ...(inquiryId ? { ticketId: v.objectId(inquiryId) } : {}) };
            const rows = intake ? Intake.find(filter).sort({ receivedAt: -1, _id: -1 }).lean().cursor() : Link.find(filter).sort({ createdAt: -1, _id: -1 }).lean().cursor();
            const pageItems = []; let total = 0;
            const lower = query.search?.trim().toLocaleLowerCase();
            // Merge routed cursors in one stable global order; filter access and
            // current ticket state before counting/pagination, across all stores.
            for await (const row of rows) {
                if (!context.windowsOwnerKey && !await this.assertBindingCurrent(effectiveBinding(row))) continue;
                let dto;
                if (intake) {
                    if (row.linkedInquiryId) {
                        const currentTicket = await Ticket.findById(row.linkedInquiryId).lean();
                        if (!currentTicket || !available.some(environmentId => same(environmentId, currentTicket.environmentId))) continue;
                    }
                    dto = { ...receipt(row), subject: row.rawPayload.subject, description: row.rawPayload.description, effectivePriority: 'LOW' };
                }
                else {
                    const ticket = await Ticket.findById(row.ticketId).lean();
                    // Both the immutable origin and the current operational
                    // environment must remain inside the authenticated scope.
                    if (!ticket || !available.some(environmentId => same(environmentId, ticket.environmentId))) continue;
                    dto = this.publicInquiryDto(ticket, row, await this.canClosePersonal(context, ticket));
                }
                if (query.status && dto.status !== query.status) continue;
                if (lower && ![dto.subject, dto.description, dto.ticketNumber, dto.externalRequestId].filter(Boolean).join(' ').toLocaleLowerCase().includes(lower)) continue;
                total += 1; if (total > (query.page - 1) * query.limit && pageItems.length < query.limit) pageItems.push(dto);
            }
            if (inquiryId) { if (!pageItems[0]) v.fail(404, 'ITZI_INQUIRY_NOT_FOUND', 'The inquiry was not found'); return pageItems[0]; }
            return { items: pageItems, pagination: v.pagination(query.page, query.limit, total) };
        });
    }
}
module.exports = ItziService;
module.exports.receipt = receipt;
module.exports.sourceValues = sourceValues;
module.exports.remapDraft = remapDraft;
