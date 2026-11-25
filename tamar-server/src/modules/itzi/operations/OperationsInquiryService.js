const Ticket = require('../../tickets/models/Ticket.js');
const History = require('../../tickets/models/TicketHistory.js');
const factory = require('../../../infrastructure/database/modelFactory.js');
const strict = require('../../../shared/validation/strictValidation.js');
const v = require('../validation.js');
const { parseTreatmentReportReference } = require('../operationsReportLifecycle.js');
const { EXTERNAL_PROFESSIONAL_ROLE, PROFESSIONAL_CLOSE_SOURCE } = require('../../tickets/domain/ticketClosureActor.js');
const READ = 'professional:inquiries', CLOSE = 'professional:inquiries:close';
const id = value => value == null ? null : String(value);

class OperationsInquiryService {
    constructor({ access }) { this.access = access; this.itzi = access.itzi; }
    async dto(resource) {
        const ticket = resource.ticket;
        let canClose = ticket.status === 'OPEN' && !ticket.activeTransferId
            && resource.localCanClose !== false
            && resource.integrationClient.scopes.includes(READ) && resource.integrationClient.scopes.includes(CLOSE);
        if (canClose) {
            try { await this.access.operational(resource); }
            catch (error) { if (![400, 403, 404, 409].includes(error.statusCode)) throw error; canClose = false; }
        }
        return { id: id(ticket._id), ticketNumber: ticket.ticketNumber, subject: ticket.subject, description: ticket.description,
            status: ticket.status, priority: ticket.priority, environmentId: id(ticket.environmentId), roomId: id(ticket.currentRoomId),
            createdAt: ticket.createdAt, updatedAt: ticket.updatedAt, closedAt: ticket.closedAt || null,
            source: resource.link.source, version: ticket.version, canClose };
    }
    async resource(context, inquiryId, { scope = READ, session, requireOperational = false } = {}) {
        const resource = await this.access.professional(context, 'inquiry', inquiryId, { scope, session, requireOperational });
        if (scope === CLOSE && resource.ticket.status === 'OPEN' && resource.localCanClose === false) {
            v.fail(resource.ticket.activeTransferId ? 409 : 403, resource.ticket.activeTransferId ? 'TICKET_CLOSE_BLOCKED' : 'TICKET_CLOSE_FORBIDDEN', 'Current local staff policy does not allow closure');
        }
        return resource;
    }
    async detail(context, inquiryId) { return this.dto(await this.resource(context, inquiryId)); }
    async list(context, input = {}) {
        v.keys(input, ['page', 'limit', 'status', 'search', 'sortBy', 'sortDirection', 'environmentId', 'roomId']);
        const { page, limit } = v.query({ page: input.page, limit: input.limit }, true);
        if (input.status !== undefined && !['OPEN', 'CLOSED'].includes(input.status)) v.fail(400, 'INVALID_ITZI_STATUS', 'Status must be OPEN or CLOSED');
        if (input.sortBy !== undefined && !['createdAt', 'updatedAt', 'ticketNumber'].includes(input.sortBy)) v.fail(400, 'INVALID_ITZI_SORT', 'Invalid inquiry sort field');
        if (input.sortDirection !== undefined && !['asc', 'desc'].includes(input.sortDirection)) v.fail(400, 'INVALID_ITZI_SORT', 'Invalid inquiry sort direction');
        if (input.search !== undefined) v.text(input.search, 200, 'search', false);
        const search = input.search === undefined ? null : input.search.trim().toLocaleLowerCase();
        const environmentId = input.environmentId === undefined ? null : v.objectId(input.environmentId);
        const roomId = input.roomId === undefined ? null : v.objectId(input.roomId);
        const { permitted } = await this.access.professionalAuthority(context, READ);
        if (!permitted.length) return { items: [], pagination: v.pagination(page, limit, 0) };
        return factory.withDatabaseContext({ environmentIds: permitted }, async () => {
            const filter = { environmentId: { $in: permitted }, ...(input.status ? { status: input.status } : {}),
                ...(roomId ? { currentRoomId: roomId } : {}), ...(environmentId ? { $and: [{ environmentId }] } : {}) };
            const sortBy = input.sortBy || 'createdAt', direction = input.sortDirection === 'asc' ? 1 : -1;
            const rows = Ticket.find(filter).sort({ [sortBy]: direction, _id: direction }).lean().cursor();
            let total = 0; const items = [];
            for await (const ticket of rows) {
                let resource;
                try { resource = await this.resource(context, id(ticket._id)); }
                catch (error) { if (error.code === 'OPERATIONS_RESOURCE_NOT_FOUND') continue; throw error; }
                if (search && ![resource.ticket.subject, resource.ticket.description, resource.ticket.ticketNumber].join(' ').toLocaleLowerCase().includes(search)) continue;
                // Authorization and current state precede both counts and pagination.
                if (input.status && resource.ticket.status !== input.status) continue;
                total += 1;
                if (total > (page - 1) * limit && items.length < limit) items.push(await this.dto(resource));
            }
            await this.access.professionalAuthority(context, READ);
            return { items, pagination: v.pagination(page, limit, total) };
        });
    }
    async close(context, inquiryId, input) {
        strict.assertExactKeys(input, ['expectedVersion', 'closureSummary', 'treatmentReport']);
        if (!Number.isSafeInteger(input.expectedVersion) || input.expectedVersion < 1 || input.expectedVersion >= Number.MAX_SAFE_INTEGER) v.fail(400, 'INVALID_VERSION', 'A current positive inquiry version is required');
        const closureSummary = strict.requireString(input.closureSummary, 'closureSummary', { maxLength: 5000 });
        if (closureSummary.length < 3) v.fail(400, 'VALIDATION_ERROR', 'closureSummary must contain at least 3 characters');
        const treatmentReport = parseTreatmentReportReference(input.treatmentReport);
        const expectedVersion = input.expectedVersion, payloadFingerprint = v.fingerprint(input);
        const result = await this.itzi.transaction(async session => {
            await require('../../users/services/UserLifecycleService.js').lockUserLifecycle(session);
            const resource = await this.resource(context, inquiryId, { scope: CLOSE, session, requireOperational: true });
            return this.access.run(resource, async () => {
                const ticket = resource.ticket;
                if (ticket.status === 'CLOSED') {
                    const prior = await History.findOne({ ticketId: ticket._id, eventType: 'TICKET_CLOSED', versionAfter: ticket.version,
                        actorRoleContext: EXTERNAL_PROFESSIONAL_ROLE, 'externalActor.integrationClientId': resource.integrationClient._id,
                        'externalActor.identityKey': resource.professionalIdentity.key, 'metadata.source': PROFESSIONAL_CLOSE_SOURCE,
                        'metadata.professionalClose.expectedVersion': expectedVersion, 'metadata.professionalClose.payloadFingerprint': payloadFingerprint
                    }).session(session).lean();
                    if (!prior) v.fail(409, ticket.version === expectedVersion ? 'TICKET_ALREADY_CLOSED' : 'VERSION_CONFLICT', 'The inquiry changed; reload its state without changing a saved close command');
                    return { ticket, changed: false };
                }
                const externalActor = { source: 'ITZI', actorKind: 'PROFESSIONAL', integrationClientId: resource.integrationClient._id,
                    identityKey: resource.professionalIdentity.key, linkId: resource.link._id };
                const closed = await this.itzi.ticketService.closeAuthorizedWithinTransaction({ ticket, expectedVersion, closureSummary, treatmentReport,
                    actorUserId: null, actorRoleContext: EXTERNAL_PROFESSIONAL_ROLE, externalActor, externalDisplayName: resource.professionalIdentity.displayName,
                    professionalClose: { expectedVersion, payloadFingerprint } }, session);
                return { ticket: closed.ticket, changed: true };
            });
        });
        if (result.changed) {
            this.itzi.ticketService.realtimePublisher?.publish('ticket:closed', result.ticket);
            this.itzi.ticketService.realtimePublisher?.publish('ticket:history:created', result.ticket);
        }
        // Fresh permission/state read after commit also governs a lost-response retry.
        return this.dto(await this.resource(context, inquiryId, { scope: CLOSE }));
    }
}
module.exports = OperationsInquiryService;
