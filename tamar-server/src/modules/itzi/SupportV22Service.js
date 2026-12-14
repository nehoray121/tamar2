'use strict';
const { Client, Link, Intake } = require('./models.js');
const Environment = require('../organization/models/Environment.js');
const Room = require('../organization/models/Room.js');
const Ticket = require('../tickets/models/Ticket.js');
const v = require('./validation.js');
const { windowsOwnerKeys } = require('./windowsDirectory.js');
const strict = require('../../shared/validation/strictValidation.js');
const same = (a, b) => String(a) === String(b);
const notFound = () => v.fail(404, 'ITZI_INQUIRY_NOT_FOUND', 'The inquiry was not found');
const unavailable = error => error.code === 'ORGANIZATION_SCOPE_INACTIVE' || [403, 404, 409].includes(error.statusCode);
const inScope = (context, environmentId) => context.client.environmentIds.some(id => same(id, environmentId));

// v2.2 is a connection-owned contract. It never interprets a request/body
// clientId, customer number, Windows username or retired person JWT as authority.
class SupportV22Service {
    constructor(service) { this.service = service; }
    async current(context, scope, session) {
        if (!this.service.config.supportV22Enabled) v.fail(503, 'ITZI_ENDPOINT_NOT_ENABLED', 'Support v2.2 is disabled');
        if (context?.authenticationType !== 'WINDOWS_NEGOTIATE' || !/^[a-f0-9]{64}$/.test(context.connectionIdentityKey || '')) v.fail(401, 'ITZI_WINDOWS_REQUIRED', 'A verified IIS Windows connection is required');
        const scopes = scope === 'inquiries:close' ? ['inquiries:read', scope] : [scope];
        if (context.personWindowsIdentity && !scopes.every(required => context.client.scopes.includes(required))) {
            v.fail(403, 'ITZI_SCOPE_FORBIDDEN', 'The connection does not authorize this operation');
        }
        const client = await Client.findOne({ _id: context.client._id, active: true, version: context.client.version,
            revokedIdentityKeys: { $nin: windowsOwnerKeys(context) }, scopes: { $all: scopes } }).session(session || null).lean();
        if (!client) v.fail(403, 'ITZI_SCOPE_FORBIDDEN', 'The connection does not authorize this operation');
        return { ...context, client };
    }
    async environments(context, ou, session) {
        if (ou !== undefined && (typeof ou !== 'string' || !/^[0-9]{1,10}$/.test(ou))) v.fail(422, 'ITZI_INVALID_OU', 'OU must contain 1–10 ASCII digits');
        const environments = await Environment.find({ _id: { $in: context.client.environmentIds }, isActive: true, archivedAt: null,
            provisioningState: 'READY', ou: ou ?? { $regex: '^[0-9]{1,10}$' } }).session(session || null).lean();
        const allowed = [];
        for (const environment of environments) {
            try {
                await this.service.organization.integrityService.resolveEnvironment(environment._id, { requireOperational: true, session });
                allowed.push(environment);
            } catch (error) { if (!unavailable(error)) throw error; }
        }
        if (ou !== undefined && !allowed.length) v.fail(403, 'ITZI_OU_FORBIDDEN', 'OU is not authorized for this connection');
        return allowed;
    }
    async catalog(context, input = {}) {
        v.keys(input, ['page', 'limit', 'ou']);
        const query = v.query({ page: input.page, limit: input.limit }, true);
        context = await this.current(context, 'catalog:read');
        return this.service.externalContext(context, async () => {
            const environments = await this.environments(context, input.ou);
            const ouByEnvironment = new Map(environments.map(env => [String(env._id), env.ou]));
            const rooms = await Room.find({ environmentId: { $in: environments.map(env => env._id) }, isActive: true, archivedAt: null }).sort({ name: 1, _id: 1 }).lean();
            const visible = [];
            for (const room of rooms) {
                try { await this.service.organization.integrityService.resolveRoom(room._id, { requireOperational: true }); }
                catch (error) { if (unavailable(error)) continue; throw error; }
                const roomId = String(room._id), environmentId = String(room.environmentId);
                visible.push({ id: roomId, name: room.name, environmentId, subEnvironmentId: String(room.subEnvironmentId),
                    roomId, ou: ouByEnvironment.get(environmentId) });
            }
            return { contractVersion: '2.2', environments: environments.map(env => ({ id: String(env._id), name: env.name, ou: env.ou })),
                rooms: visible.slice((query.page - 1) * query.limit, query.page * query.limit), pagination: v.pagination(query.page, query.limit, visible.length) };
        });
    }
    async owned(context, ticketId, session) {
        const link = await Link.findOne({ ticketId, source: 'ITZI', integrationClientId: context.client._id,
            environmentId: { $in: context.client.environmentIds }, isPublic: true }).session(session || null).lean();
        if (!link) return null;
        const [ticket, intake] = await require('../../infrastructure/database/sessionReads.js').sessionReads([
            () => Ticket.findById(ticketId).session(session || null).lean(),
            () => Intake.findOne({ _id: link.intakeRequestId, integrationClientId: context.client._id, status: 'APPROVED', linkedInquiryId: ticketId }).session(session || null).lean()
        ], { session });
        if (!ticket || !intake?.windowsOwnerKey || !same(intake.environmentId, link.environmentId) || !same(ticket.storageEnvironmentId, link.environmentId) || !inScope(context, ticket.environmentId)) return null;
        for (const environmentId of [link.environmentId, ticket.environmentId]) {
            try { await this.service.assertClientCurrent(context, environmentId, session); }
            catch (error) { if (unavailable(error)) return null; throw error; }
        }
        return { ticket, link };
    }
    async dto(context, ticket, link) {
        let canClose = context.client.scopes.includes('inquiries:close') && ticket.status === 'OPEN' && !ticket.activeTransferId;
        if (canClose) {
            try { await this.service.organization.integrityService.resolveRoom(ticket.currentRoomId, { environmentId: ticket.environmentId, requireOperational: true }); }
            catch (error) { if (unavailable(error)) canClose = false; else throw error; }
        }
        return this.service.publicInquiryDto(ticket, link, Boolean(canClose));
    }
    async detail(context, inquiryId, query = {}) {
        v.keys(query, []); const ticketId = v.objectId(inquiryId);
        context = await this.current(context, 'inquiries:read');
        return this.service.externalContext(context, async () => {
            const found = await this.owned(context, ticketId); if (!found) notFound();
            return this.dto(context, found.ticket, found.link);
        });
    }
    async list(context, input = {}) {
        const { ou, ...rest } = input; const query = v.query(rest, true);
        if (query.status && !['OPEN', 'CLOSED'].includes(query.status)) v.fail(400, 'INVALID_ITZI_STATUS', 'Status must be OPEN or CLOSED');
        context = await this.current(context, 'inquiries:read');
        return this.service.externalContext(context, async () => {
            const environments = await this.environments(context, ou);
            const rows = Link.find({ source: 'ITZI', integrationClientId: context.client._id, isPublic: true,
                environmentId: { $in: environments.map(env => env._id) } }).sort({ createdAt: -1, _id: -1 }).maxTimeMS(5000).lean().cursor();
            const items = []; let total = 0;
            const search = query.search?.trim().toLocaleLowerCase();
            try {
                for await (const row of rows) {
                    const found = await this.owned(context, row.ticketId); if (!found) continue;
                    const { ticket, link } = found;
                    if (query.status && ticket.status !== query.status) continue;
                    if (search && ![link.publicSubject, link.publicDescription, ticket.ticketNumber].join(' ').toLocaleLowerCase().includes(search)) continue;
                    total++;
                    if (total > (query.page - 1) * query.limit && items.length < query.limit) items.push(await this.dto(context, ticket, link));
                }
            } finally { await rows.close(); }
            return { items, pagination: v.pagination(query.page, query.limit, total) };
        });
    }
    async close(context, inquiryId, input) {
        strict.assertExactKeys(input, ['expectedVersion', 'closureSummary', 'treatmentReport']);
        if (!Number.isSafeInteger(input.expectedVersion) || input.expectedVersion < 1 || input.expectedVersion >= Number.MAX_SAFE_INTEGER) v.fail(400, 'INVALID_VERSION', 'A positive inquiry version is required');
        const closureSummary = strict.requireString(input.closureSummary, 'closureSummary', { maxLength: 5000 });
        if (closureSummary.length < 3) v.fail(400, 'VALIDATION_ERROR', 'closureSummary must contain at least 3 characters');
        const treatmentReport = require('./operationsReportLifecycle.js').parseTreatmentReportReference(input.treatmentReport);
        const ticketId = v.objectId(inquiryId), expectedVersion = input.expectedVersion, payloadFingerprint = v.fingerprint(input);
        context = await this.current(context, 'inquiries:close');
        return this.service.externalContext(context, async () => {
            const result = await this.service.transaction(async session => {
                const current = await this.current(context, 'inquiries:close', session);
                const found = await this.owned(current, ticketId, session); if (!found) notFound();
                const { ticket, link } = found;
                const fence = await Client.updateOne({ _id: current.client._id, active: true, version: current.client.version,
                    scopes: { $all: ['inquiries:read', 'inquiries:close'] }, environmentIds: { $all: [link.environmentId, ticket.environmentId] } },
                { $inc: { operationFence: 1 } }, { session, runValidators: true });
                if (fence.modifiedCount !== 1) v.fail(403, 'ITZI_CLIENT_ACCESS_CHANGED', 'Connection access changed');
                if (ticket.status === 'CLOSED') {
                    const receipt = link.lastConnectionClose;
                    if (receipt?.expectedVersion !== expectedVersion || receipt.closedVersion !== ticket.version || receipt.payloadFingerprint !== payloadFingerprint) v.fail(409, 'VERSION_CONFLICT', 'The inquiry changed; reload its current state');
                    return { ticket, link, changed: false };
                }
                try { await this.service.organization.integrityService.resolveRoom(ticket.currentRoomId, { environmentId: ticket.environmentId, requireOperational: true, session }); }
                catch (error) { if (unavailable(error)) v.fail(403, 'ITZI_SCOPE_INACTIVE', 'The inquiry room is not operational'); throw error; }
                const externalActor = { source: 'ITZI', integrationClientId: String(current.client._id), identityKey: current.connectionIdentityKey,
                    linkId: String(link._id), actorKind: 'CONNECTION' };
                const closed = await this.service.ticketService.closeAuthorizedWithinTransaction({ ticket, expectedVersion, closureSummary, treatmentReport,
                    actorUserId: null, actorRoleContext: 'EXTERNAL_CONNECTION', externalActor, externalDisplayName: current.client.name }, session);
                const saved = await Link.updateOne({ _id: link._id, version: link.version, source: 'ITZI', integrationClientId: current.client._id, isPublic: true },
                    { $set: { lastConnectionClose: { expectedVersion, closedVersion: closed.ticket.version, payloadFingerprint, closedAt: closed.ticket.closedAt } }, $inc: { version: 1 } }, { session, runValidators: true });
                if (saved.modifiedCount !== 1) v.fail(409, 'VERSION_CONFLICT', 'The inquiry binding changed');
                return { ticket: closed.ticket, link, changed: true };
            });
            if (result.changed) {
                this.service.ticketService.realtimePublisher?.publish('ticket:closed', result.ticket);
                this.service.ticketService.realtimePublisher?.publish('ticket:history:created', result.ticket);
            }
            return this.service.publicInquiryDto(result.ticket, result.link, false);
        });
    }
}
module.exports = SupportV22Service;
