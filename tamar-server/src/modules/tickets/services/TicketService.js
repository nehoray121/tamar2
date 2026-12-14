const { TICKET_HISTORY_EVENTS, TICKET_MUTABLE_FIELDS, TICKET_STATUSES, TICKET_VIEWS } = require('../domain/constants.js');
const { ticketError, ticketNotFound } = require('../domain/errors.js');
const { toHistoryDto, toTicketDto } = require('./ticketDto.js');
const { transferActionSummary } = require('../transfers/domain/transfer.dto.js');
const { slaMatch } = require('../../sla/slaCore.js');
const { withDatabaseContext } = require('../../../infrastructure/database/modelFactory.js');
const { requireString, validationError } = require('../../../shared/validation/strictValidation.js');
const { normalizeExternalClosureActor, EXTERNAL_REQUESTER_ROLE, EXTERNAL_PROFESSIONAL_ROLE, EXTERNAL_CONNECTION_ROLE, externalActorRole, externalActorSource } = require('../domain/ticketClosureActor.js');

const sameId = (left, right) => String(left ?? '') === String(right ?? '');
const escapedRegex = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const truncate = (value) => typeof value === 'string' && value.length > 240 ? `${value.slice(0, 237)}...` : value;
const boundedValue = (value) => {
    // Mongo may omit an empty Mixed field; history represents an absent value as null.
    if (value === undefined || value === null) return null;
    if (['boolean', 'number'].includes(typeof value)) return value;
    if (typeof value === 'string') return truncate(value);
    const serialized = JSON.stringify(value);
    return serialized.length <= 1000 ? JSON.parse(serialized) : { summary: `${serialized.slice(0, 960)}...`, truncated: true };
};
const changed = (before, after) => JSON.stringify(before ?? null) !== JSON.stringify(after ?? null);
const pagination = (page, limit, totalItems) => {
    const totalPages = Math.ceil(totalItems / limit);
    return { page, limit, totalItems, totalPages, hasNext: page < totalPages, hasPrevious: page > 1 };
};

class TicketService {
    constructor(dependencies) { Object.assign(this, dependencies); }

    async operationalRoomLineage(roomId, session, { missingForbidden = false } = {}) {
        try {
            const lineage = await this.organization.integrityService.resolveRoom(roomId, { requireOperational: true, session });
            return {
                systemId: lineage.system._id,
                environmentId: lineage.environment._id,
                subEnvironmentId: lineage.subEnvironment._id,
                roomId: lineage.room._id,
                systemKey: lineage.system.key
            };
        } catch (error) {
            if (missingForbidden && error?.code === 'ROOM_NOT_FOUND') {
                throw ticketError(403, 'TICKET_CREATE_FORBIDDEN', 'You cannot create a ticket in this room');
            }
            if (['ORGANIZATION_SCOPE_INACTIVE', 'ROOM_NOT_FOUND', 'SUB_ENVIRONMENT_NOT_FOUND', 'ENVIRONMENT_NOT_FOUND', 'SYSTEM_NOT_FOUND'].includes(error?.code)) {
                throw ticketError(400, 'TICKET_SCOPE_INACTIVE', 'The selected room or its parent scope is inactive');
            }
            throw error;
        }
    }

    ticketPrefix(systemKey) {
        const canonical = String(systemKey ?? '').normalize('NFKC').trim().toUpperCase();
        if (!/^[A-Z0-9][A-Z0-9_-]{1,31}$/.test(canonical)) {
            throw ticketError(500, 'TICKET_NUMBER_ALLOCATION_FAILED', 'System key cannot be used for ticket numbering');
        }
        return canonical;
    }

    reservationDto(reservation) {
        return {
            id: String(reservation._id),
            ticketNumber: reservation.ticketNumber,
            sequenceNumber: reservation.sequenceNumber,
            roomId: String(reservation.roomId),
            expiresAt: reservation.expiresAt
        };
    }

    async reserveNumber(userId, roomId) {
        const access = await this.authorizationService.resolveAccess(userId);
        const lineage = await this.operationalRoomLineage(roomId, undefined, { missingForbidden: true });
        if (!this.authorizationService.canCreate(access, lineage)) {
            throw ticketError(403, 'TICKET_CREATE_FORBIDDEN', 'You cannot create a ticket in this room');
        }

        const reusable = await this.reservationRepository.findReusable(userId, lineage.roomId);
        if (reusable && sameId(reusable.systemId, lineage.systemId)) {
            return this.reservationDto(reusable);
        }

        const reservation = await this.transactionRunner.run(async (session) => {
            await this.lifecycleLock?.(session);
            const currentAccess = await this.authorizationService.resolveAccess(userId, { session });
            if (!this.authorizationService.canCreate(currentAccess, lineage)) {
                throw ticketError(403, 'TICKET_CREATE_FORBIDDEN', 'You cannot create a ticket in this room');
            }
            const existing = await this.reservationRepository.findReusable(
                userId,
                lineage.roomId,
                { session }
            );
            if (existing && sameId(existing.systemId, lineage.systemId)) return existing;

            const sequenceNumber = await this.sequenceRepository.allocate(
                lineage.systemId,
                { session }
            );
            const ticketNumber = `${this.ticketPrefix(lineage.systemKey)}-${String(sequenceNumber).padStart(8, '0')}`;

            return this.reservationRepository.create({
                userId,
                systemId: lineage.systemId,
                roomId: lineage.roomId,
                sequenceNumber,
                ticketNumber,
                expiresAt: new Date(Date.now() + (24 * 60 * 60 * 1000)),
                consumedAt: null
            }, { session });
        });

        return this.reservationDto(reservation);
    }

    historyPayload(ticket, eventType, actorUserId, actorRoleContext, versionBefore, changedFields, changes = {}, metadata = {}) {
        return {
            ticketId: ticket._id,
            ticketNumber: ticket.ticketNumber,
            systemId: ticket.systemId,
            environmentId: ticket.environmentId,
            subEnvironmentId: ticket.subEnvironmentId,
            roomId: ticket.currentRoomId,
            eventType,
            ...(eventType === TICKET_HISTORY_EVENTS.CREATED ? { createdAt: ticket.createdAt } : {}),
            ...(eventType === TICKET_HISTORY_EVENTS.CLOSED ? { createdAt: ticket.closedAt } : {}),
            actorUserId,
            actorRoleContext,
            versionBefore,
            versionAfter: ticket.version,
            changedFields,
            changes,
            metadata
        };
    }

    recommendAssignment(userId, roomId) {
        return this.creationAssignmentService.recommend(userId, roomId);
    }

    async authorizedCreationRoom(access, roomId, session) {
        const lineage = await this.operationalRoomLineage(roomId, session, { missingForbidden: true });
        if (!this.authorizationService.canCreate(access, lineage)) {
            throw ticketError(403, 'TICKET_CREATE_FORBIDDEN', 'You cannot create a ticket in this room');
        }
        return lineage;
    }

    async creationTargets(userId, roomId) {
        const access = await this.authorizationService.resolveAccess(userId);
        const { systemId } = await this.authorizedCreationRoom(access, roomId);
        const { environmentRepository, subEnvironmentRepository, roomRepository } = this.organization;
        const summarize = ({ _id, name }) => ({ id: String(_id), name });
        const byName = (left, right) => left.name.localeCompare(right.name, 'he') || left.id.localeCompare(right.id);
        return withDatabaseContext({ systemTask: 'TRANSFER_TARGET_LOOKUP', systemIds: [String(systemId)] }, async () => {
            const options = { operationalOnly: true };
            const environments = await environmentRepository.findBySystemId(systemId, options);
            const environmentIds = environments.map(environment => environment._id);
            const subs = await subEnvironmentRepository.findByEnvironmentIds(environmentIds, options);
            const subById = new Map(subs.map(sub => [String(sub._id), sub]));
            const rooms = await roomRepository.findBySubEnvironmentIds(subs.map(sub => sub._id), options);
            return {
                environments: environments.map(summarize).sort(byName),
                subEnvironments: subs.map(sub => ({ ...summarize(sub), environmentId: String(sub.environmentId) })).sort(byName),
                rooms: rooms.filter(room => sameId(subById.get(String(room.subEnvironmentId))?.environmentId, room.environmentId))
                    .map(room => ({ ...summarize(room), environmentId: String(room.environmentId),
                        subEnvironmentId: String(room.subEnvironmentId), systemId: String(systemId) })).sort(byName)
            };
        });
    }

    async creationTargetSettings(userId, roomId, destinationRoomId) {
        const access = await this.authorizationService.resolveAccess(userId);
        const { systemId } = await this.authorizedCreationRoom(access, roomId);
        const destination = await this.transferService.operationalLineage(destinationRoomId, { systemId, target: true });
        return this.transferService.destinationForm(destination);
    }

    async create(userId, payload) {
        const created = await this.transactionRunner.run(async session => {
            const result = await this.createWithinTransaction(userId, payload, session);
            if (!payload.destinationRoomId || result.replayed) return result;
            const sent = await this.transferService.initiateInSession(userId, result.ticket._id, result.ticket.version, {
                destinationRoomId: payload.destinationRoomId, reason: 'שליחת פנייה חדשה לחדר', guidelinesVersion: payload.guidelinesVersion
            }, session, { newInquiry: true });
            return { ...result, ticket: sent.ticket, sent };
        });
        this.publishCreated(created);
        if (created.sent) this.transferService.publishInitiated(created.sent);
        if (payload.destinationRoomId) return this.get(userId, created.ticket._id);
        const summaries=this.assigneeSummaryService ? await this.assigneeSummaryService.forTicket(created.ticket) : [];
        const [ticket] = await this.historyRepository.withTicketActors([created.ticket]);
        return toTicketDto(ticket, this.capabilityService.forTicket(created.access, created.ticket),summaries);
    }

    // Shared command: the caller owns the session and publishes after commit.
    async createWithinTransaction(userId, payload, session) {
            if (!session) throw new Error('Ticket creation command requires a transaction session');
            await this.lifecycleLock?.(session);
            const access = await this.authorizationService.resolveAccess(userId, { session });
            const lineage = await this.authorizedCreationRoom(access, payload.roomId, session);
            const consent = this.creationAssignmentService ? await this.creationAssignmentService.prepare(userId, payload, session) : {};
            if (consent.previous) return {ticket: consent.previous, access, replayed:true};
            payload = require('../domain/typedFieldValidation.js').validateTicketCreateContract(payload);
            const destination = payload.destinationRoomId ? await this.transferService.operationalLineage(payload.destinationRoomId, {
                systemId: lineage.systemId, session, target: true
            }) : null;
            let fieldValidationPolicy;
            const validate = () => this.validateFieldValues ? this.validateFieldValues(destination?.room._id || lineage.roomId, payload.fieldValues || {}, session, undefined,
                { priority: payload.priority, publishAndClose: payload.publishAndClose === true, sending: Boolean(destination),
                    capturePolicy: policy => { fieldValidationPolicy = policy; } }) : payload.fieldValues || {};
            // The exact target was resolved above. Read its rules without extending the actor's routing scope for any other operation.
            const fieldValues = destination ? await withDatabaseContext({
                systemTask: 'TRANSFER_TARGET_LOOKUP', environmentIds: [String(destination.environment._id)], session
            }, validate) : await validate();
            let sequenceNumber;
            let ticketNumber;

            if (payload.reservationId) {
                const reservation = await this.reservationRepository.consume(
                    payload.reservationId,
                    userId,
                    lineage.roomId,
                    { session }
                );
                if (!reservation || !sameId(reservation.systemId, lineage.systemId)) {
                    throw ticketError(
                        409,
                        'TICKET_NUMBER_RESERVATION_INVALID',
                        'The reserved ticket number is invalid or expired'
                    );
                }
                sequenceNumber = reservation.sequenceNumber;
                ticketNumber = reservation.ticketNumber;
            } else {
                sequenceNumber = await this.sequenceRepository.allocate(
                    lineage.systemId,
                    { session }
                );
                const prefix = this.ticketPrefix(lineage.systemKey);
                ticketNumber = `${prefix}-${String(sequenceNumber).padStart(8, '0')}`;
            }
            const createdAt = new Date();
            const sla = this.slaService ? await this.slaService.forCreate({
                originalRoomId: lineage.roomId, status: TICKET_STATUSES.OPEN,
                priority: payload.priority, fieldValues, createdAt
            }, session) : null;
            const ticket = await this.ticketRepository.create({
                systemId: lineage.systemId,
                environmentId: lineage.environmentId,
                subEnvironmentId: lineage.subEnvironmentId,
                originalRoomId: lineage.roomId,
                currentRoomId: lineage.roomId,
                visibleRoomIds: [lineage.roomId],
                sequenceNumber,
                ticketNumber,
                subject: payload.subject,
                description: payload.description,
                priority: payload.priority,
                fieldValues,
                ...(fieldValidationPolicy ? { fieldValidationPolicy } : {}),
                status: TICKET_STATUSES.OPEN,
                ...(consent.requestKey ? {creationRequestKey:consent.requestKey,creationFingerprint:consent.fingerprint} : {}),
                createdBy: userId,
                activeAssigneeIds: [],
                activeTransferId: null,
                createdAt,
                ...(this.slaService ? { sla } : {}),
                version: 1
            }, { session });
            await this.slaService?.record(ticket.toObject(), 'CREATED', userId, session, { snapshot: sla }, createdAt);
            const actorRole = this.authorizationService.actorRoleContext(access, ticket);
            const openingEvent = await this.historyRepository.append(this.historyPayload(
                ticket, TICKET_HISTORY_EVENTS.CREATED, userId, actorRole, 0,
                ['subject', 'description', 'priority', 'fieldValues', 'status'], {}, { source: 'TICKET_API' }
            ), { session });
            await this.customerNotifications?.enqueue({
                ticket, eventType: 'OPENED', eventId: openingEvent._id,
                eventAt: createdAt, eventSequence: ticket.version, session
            });
            let result = { ticket: ticket.toObject(), access };
            if (consent.candidateId) {
                await this.ticketAssignmentService.assertEligibleTargets(ticket,[consent.candidateId],session);
                const assignmentChange=await this.ticketAssignmentService.applyChange({ticket:ticket.toObject(),access,actorUserId:userId,desiredIds:[consent.candidateId],source:'SINGLE',removedReason:'REPLACED_ASSIGNMENT_SET',session});
                result = {...assignmentChange,assignmentChange};
            }
            if (payload.publishAndClose) {
                const closure = await this.closeWithinTransaction(userId, result.ticket._id, result.ticket.version, payload.closureSummary, session);
                result = { ...result, ...closure, publishedClosed: true };
            }
            return result;
    }

    publishCreated(created) {
        if (!created.replayed) {
            this.realtimePublisher.publish('ticket:created', created.ticket);
            if (created.assignmentChange) this.ticketAssignmentService.publishChanges([created.assignmentChange]);
            else this.realtimePublisher.publish('ticket:history:created', created.ticket);
            if (created.publishedClosed) this.realtimePublisher.publish('ticket:closed', created.ticket);
        }
    }

    buildListFilter(access, userId, query, now = new Date()) {
        const historicalVisibility = query.view !== TICKET_VIEWS.OPEN;
        const conditions = [this.authorizationService.buildAccessFilter(access, { historical: historicalVisibility })];
        conditions.push({ status: query.view === TICKET_VIEWS.HISTORY ? TICKET_STATUSES.CLOSED : TICKET_STATUSES.OPEN });
        if (query.view === TICKET_VIEWS.OPEN) conditions.push({ activeTransferId: null });
        if (query.view === TICKET_VIEWS.MY_TASKS) {
            conditions.push({ $or: [{ createdBy: userId }, { activeAssigneeIds: userId }] });
        }
        for (const field of ['systemId', 'environmentId', 'subEnvironmentId']) if (query[field]) conditions.push({ [field]: query[field] });
        if (query.roomId) conditions.push({ currentRoomId: query.roomId });
        if (query.priority) conditions.push({ priority: query.priority });
        if (query.slaStatus) conditions.push(slaMatch(query.slaStatus, now));
        if (query.createdBy) conditions.push({ createdBy: query.createdBy });
        if (query.customerId) conditions.push({ 'fieldValues.customerId': query.customerId });
        const ranges = [['createdAt', 'createdFrom', 'createdTo'], ['updatedAt', 'updatedFrom', 'updatedTo'], ['closedAt', 'closedFrom', 'closedTo']];
        for (const [field, from, to] of ranges) {
            if (query[from] || query[to]) conditions.push({ [field]: {
                ...(query[from] ? { $gte: query[from] } : {}), ...(query[to] ? { $lte: query[to] } : {})
            } });
        }
        if (query.search) conditions.push(require('../domain/ticketSearch.js').ticketSearch(query.search, query.searchMode));
        return { $and: conditions };
    }

    async list(userId, query) {
        const access = await this.authorizationService.resolveAccess(userId);
        const now = new Date();
        const filter = this.buildListFilter(access, userId, query, now);
        const sort = { [query.sortBy]: query.sortDirection === 'asc' ? 1 : -1, _id: query.sortDirection === 'asc' ? 1 : -1 };
        const { decodeCursor, encodeCursor } = require('../domain/ticketPagination.js');
        const cursorMode = query.paginationMode === 'cursor';
        const result = await this.ticketRepository.list(filter, { page: query.page, limit: query.limit, sort,
            cursorMode, afterFilter: decodeCursor(query) });
        const activeTransfers = await this.transferRepository.findManyByIds(
            result.items.map((ticket) => ticket.activeTransferId).filter(Boolean)
        );
        const transfersById = new Map(activeTransfers.map((transfer) => [String(transfer._id), transfer]));
        const summaries = await this.assigneeSummaryService.forTickets(result.items);
        const projectedTickets = await this.historyRepository.withTicketActors(result.items);
        return {
            items: projectedTickets.map((ticket) => {
                const activeTransfer = ticket.activeTransferId ? transfersById.get(String(ticket.activeTransferId)) : null;
                return toTicketDto(
                    ticket,
                    this.capabilityService.forTicket(access, ticket, activeTransfer),
                    summaries.get(String(ticket._id)) || [],
                    now
                );
            }),
            pagination: cursorMode ? { mode: 'cursor', limit: query.limit, hasNextPage: result.hasNextPage,
                nextCursor: result.hasNextPage ? encodeCursor(query, result.items.at(-1)) : null }
                : pagination(query.page, query.limit, result.totalItems),
            appliedFilters: { ...query, search: query.search || undefined },
            sort: { sortBy: query.sortBy, sortDirection: query.sortDirection }
        };
    }

    async get(userId, ticketId) {
        const [access, ticket] = await Promise.all([
            this.authorizationService.resolveAccess(userId), this.ticketRepository.findById(ticketId)
        ]);
        if (!ticket || !this.authorizationService.canView(access, ticket)) throw ticketNotFound();
        const [summaries, activeTransfer] = await Promise.all([
            this.assigneeSummaryService.forTicket(ticket),
            ticket.activeTransferId ? this.transferRepository.findById(ticket.activeTransferId) : null
        ]);
        const [projectedTicket] = await this.historyRepository.withTicketActors([ticket]);
        const latest = activeTransfer || await this.transferRepository.latestForTicket(ticketId);
        if (latest) {
            const [transfer] = await this.historyRepository.withTransferActors([latest]);
            projectedTicket.latestTransfer = transferActionSummary(transfer);
        }
        return toTicketDto(projectedTicket, this.capabilityService.forTicket(access, ticket, activeTransfer), summaries);
    }

    async update(userId, ticketId, expectedVersion, updates) {
        const result = await this.transactionRunner.run(async (session) => {
            const access = await this.authorizationService.resolveAccess(userId, { session });
            const ticket = await this.ticketRepository.findById(ticketId, { session });
            if (!ticket || !this.authorizationService.canView(access, ticket)) throw ticketNotFound();
            if (ticket.status !== TICKET_STATUSES.OPEN) throw ticketError(409, 'TICKET_NOT_OPEN', 'Only an open ticket can be edited');
            if (!this.authorizationService.canEdit(access, ticket)) throw ticketError(403, 'TICKET_EDIT_FORBIDDEN', 'You cannot edit this ticket');
            if (ticket.version !== expectedVersion) throw ticketError(409, 'VERSION_CONFLICT', 'Ticket version is stale');
            const updated = await this.updateAuthorizedWithinTransaction({ ticket, access, userId, expectedVersion, updates }, session);
            return { ticket: updated, access };
        });
        this.realtimePublisher.publish('ticket:updated', result.ticket);
        this.realtimePublisher.publish('ticket:history:created', result.ticket);
        const summaries = await this.assigneeSummaryService.forTicket(result.ticket);
        const [projectedTicket] = await this.historyRepository.withTicketActors([result.ticket]);
        return toTicketDto(projectedTicket, this.capabilityService.forTicket(result.access, result.ticket), summaries);
    }

    async updateAuthorizedWithinTransaction({ ticket, access, userId, expectedVersion, updates, allowUnchanged = false }, session) {
        if (!session) throw new Error('Ticket update command requires a transaction session');
        if (this.validateFieldValues) updates = {
            ...updates,
            fieldValues: await this.validateFieldValues(ticket.currentRoomId, updates.fieldValues === undefined ? ticket.fieldValues || {} : updates.fieldValues, session,
                ticket.fieldValues || {}, { priority: updates.priority ?? ticket.priority, previousPriority: ticket.priority,
                    fieldValidationPolicy: ticket.fieldValidationPolicy })
        };
        const changedFields = TICKET_MUTABLE_FIELDS.filter((field) => updates[field] !== undefined && changed(ticket[field], updates[field]));
        if (!changedFields.length && allowUnchanged) return ticket;
        if (!changedFields.length) throw ticketError(400, 'EMPTY_UPDATE', 'At least one ticket field must change');
        const actualUpdates = Object.fromEntries(changedFields.map((field) => [field, updates[field]]));
        await this.slaService?.forEdit(ticket, actualUpdates, userId, session);
        const updated = await this.ticketRepository.updateOpen(ticket._id, expectedVersion, actualUpdates, { session });
        if (!updated) throw ticketError(409, 'VERSION_CONFLICT', 'Ticket changed while it was being edited');
        const changes = Object.fromEntries(changedFields.map((field) => [field, {
            before: boundedValue(ticket[field]), after: boundedValue(updated[field])
        }]));
        const history = await this.historyRepository.append(this.historyPayload(
            updated, TICKET_HISTORY_EVENTS.UPDATED, userId,
            this.authorizationService.actorRoleContext(access, ticket), expectedVersion, changedFields, changes
        ), { session });
        await this.customerNotifications?.enqueueUpdate?.({ ticket: updated, history, session });
        return updated;
    }

    async closeWithinTransaction(userId, ticketId, expectedVersion, closureSummary, session, treatmentReport) {
        const access = await this.authorizationService.resolveAccess(userId, { session });
        const ticket = await this.ticketRepository.findById(ticketId, { session });
        if (!ticket || !this.authorizationService.canView(access, ticket)) throw ticketNotFound();
        if (ticket.status === TICKET_STATUSES.CLOSED) throw ticketError(409, 'TICKET_ALREADY_CLOSED', 'Ticket is already closed');
        if (!this.authorizationService.canClose(access, ticket)) throw ticketError(403, 'TICKET_CLOSE_FORBIDDEN', 'You cannot close this ticket');
        const result = await this.closeAuthorizedWithinTransaction({ ticket, expectedVersion, closureSummary, treatmentReport,
            actorUserId: userId, actorRoleContext: this.authorizationService.actorRoleContext(access, ticket) }, session);
        return { ...result, access };
    }

    // Internal domain command. Its caller must authorize the staff member or
    // verified requester against the same transaction and fence that authority.
    // There is deliberately no HTTP-controlled authorization-bypass argument.
    async closeAuthorizedWithinTransaction({ ticket, expectedVersion, closureSummary, treatmentReport, actorUserId, actorRoleContext, externalActor, externalDisplayName, professionalClose, multilineSummary = false }, session) {
        if (!session) throw new Error('Ticket closure command requires a transaction session');
        if (!Number.isSafeInteger(expectedVersion) || expectedVersion < 1) throw validationError('expectedVersion must be a positive integer');
        if (multilineSummary) {
            if (typeof closureSummary !== 'string' || closureSummary.length > 2000 || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u.test(closureSummary)) throw validationError('Invalid multiline closure summary');
            closureSummary = closureSummary.trim();
        } else closureSummary = requireString(closureSummary, 'closureSummary', { maxLength: 5000 });
        if (closureSummary.length < 3) throw validationError('closureSummary must contain at least 3 characters');
        if (!ticket) throw ticketNotFound();
        if (ticket.status === TICKET_STATUSES.CLOSED) throw ticketError(409, 'TICKET_ALREADY_CLOSED', 'Ticket is already closed');
        if (ticket.status !== TICKET_STATUSES.OPEN) throw ticketError(409, 'TICKET_CLOSE_BLOCKED', 'Only an open ticket can be closed');
        if (ticket.version !== expectedVersion) throw ticketError(409, 'VERSION_CONFLICT', 'Ticket version is stale');
        if (ticket.activeTransferId) throw ticketError(409, 'TICKET_CLOSE_BLOCKED', 'Ticket cannot be closed while a transfer is pending');
        const selectedReport = await require('../../itzi/operationsReportLifecycle.js').bindTreatmentReportForClose(ticket, treatmentReport, { session });
        const verifiedActor = externalActor ? normalizeExternalClosureActor(externalActor) : null;
        if (verifiedActor ? (actorUserId != null || actorRoleContext !== externalActorRole(verifiedActor))
            : (!actorUserId || !actorRoleContext || [EXTERNAL_REQUESTER_ROLE, EXTERNAL_PROFESSIONAL_ROLE, EXTERNAL_CONNECTION_ROLE].includes(actorRoleContext))) {
            throw ticketError(500, 'INVALID_TICKET_CLOSURE_ACTOR', 'Ticket closure actor is invalid');
        }
        if ((actorRoleContext === EXTERNAL_PROFESSIONAL_ROLE && !professionalClose) || (professionalClose && (actorRoleContext !== EXTERNAL_PROFESSIONAL_ROLE || professionalClose.expectedVersion !== expectedVersion
            || typeof professionalClose.payloadFingerprint !== 'string' || !/^[a-f0-9]{64}$/.test(professionalClose.payloadFingerprint)))) {
            throw ticketError(500, 'INVALID_TICKET_CLOSURE_ACTOR', 'Professional closure receipt is invalid');
        }
        const attribution = verifiedActor ? { source: externalActorSource(verifiedActor), externalActor: verifiedActor } : undefined;
        const closedAt = new Date();
        const sla = this.slaService ? await this.slaService.forClose(ticket, closedAt, actorUserId || null, session, attribution) : undefined;
        const closed = await this.ticketRepository.close(ticket._id, expectedVersion, {
            status: TICKET_STATUSES.CLOSED, closedBy: actorUserId || null, closedByExternal: verifiedActor, closedAt, closureSummary,
            ...(sla !== undefined ? { sla } : {})
        }, { session });
        if (!closed) throw ticketError(409, 'VERSION_CONFLICT', 'Ticket changed while it was being closed');
        const history = this.historyPayload(closed, TICKET_HISTORY_EVENTS.CLOSED, actorUserId || null,
            actorRoleContext, expectedVersion, ['status', 'closedBy', 'closedAt', 'closureSummary', ...(verifiedActor ? ['closedByExternal'] : [])],
            { status: { before: TICKET_STATUSES.OPEN, after: TICKET_STATUSES.CLOSED } },
            verifiedActor ? { source: externalActorSource(verifiedActor) } : {});
        if (verifiedActor) { history.externalActor = verifiedActor; history.actorDisplayName = externalDisplayName; }
        if (professionalClose) history.metadata.professionalClose = { expectedVersion, payloadFingerprint: professionalClose.payloadFingerprint };
        if (selectedReport) history.metadata.treatmentReport = selectedReport;
        const closureEvent = await this.historyRepository.append(history, { session });
        await this.customerNotifications?.enqueue({
            ticket: closed, eventType: 'CLOSED', eventId: closureEvent._id,
            eventAt: closedAt, eventSequence: closed.version, session
        });
        return { ticket: closed };
    }

    async close(userId, ticketId, expectedVersion, closureSummary, treatmentReport) {
        const result = await this.transactionRunner.run(session =>
            this.closeWithinTransaction(userId, ticketId, expectedVersion, closureSummary, session, treatmentReport));
        this.realtimePublisher.publish('ticket:closed', result.ticket);
        this.realtimePublisher.publish('ticket:history:created', result.ticket);
        const summaries = await this.assigneeSummaryService.forTicket(result.ticket);
        const [ticket] = await this.historyRepository.withTicketActors([result.ticket]);
        return toTicketDto(ticket, this.capabilityService.forTicket(result.access, result.ticket), summaries);
    }

    async reopen(userId, ticketId, expectedVersion) {
        const result = await this.transactionRunner.run(async (session) => {
            const access = await this.authorizationService.resolveAccess(
                userId,
                { session }
            );
            const ticket = await this.ticketRepository.findById(
                ticketId,
                { session }
            );

            if (
                !ticket
                || !this.authorizationService.canView(access, ticket)
            ) {
                throw ticketNotFound();
            }

            if (ticket.status !== TICKET_STATUSES.CLOSED) {
                throw ticketError(
                    409,
                    'TICKET_NOT_CLOSED',
                    'Only a closed ticket can be reopened'
                );
            }

            if (!this.authorizationService.canReopen(access, ticket)) {
                throw ticketError(
                    403,
                    'TICKET_REOPEN_FORBIDDEN',
                    'You cannot reopen this ticket'
                );
            }

            if (ticket.version !== expectedVersion) {
                throw ticketError(
                    409,
                    'VERSION_CONFLICT',
                    'Ticket version is stale'
                );
            }

            await this.operationalRoomLineage(
                ticket.currentRoomId,
                session
            );

            const lifecycleFieldKeys = [
                'treatment',
                'status',
                'closingDate',
                'closedAt',
                'closureSummary'
            ];
            const fieldValues = ticket.fieldValues || {};
            const clearedFieldValues = lifecycleFieldKeys.filter(
                (key) => Object.prototype.hasOwnProperty.call(
                    fieldValues,
                    key
                )
            );

            const sla = this.slaService ? await this.slaService.forReopen(ticket, userId, session) : undefined;
            const reopened = await this.ticketRepository.reopen(
                ticketId,
                expectedVersion,
                { session, ...(sla !== undefined ? { sla } : {}) }
            );

            if (!reopened) {
                throw ticketError(
                    409,
                    'VERSION_CONFLICT',
                    'Ticket changed while it was being reopened'
                );
            }

            const changedFields = [
                'status',
                'closedBy',
                ...(ticket.closedByExternal ? ['closedByExternal'] : []),
                'closedAt',
                'closureSummary',
                ...clearedFieldValues.map(
                    (key) => `fieldValues.${key}`
                )
            ];

            await this.historyRepository.append(
                this.historyPayload(
                    reopened,
                    TICKET_HISTORY_EVENTS.REOPENED,
                    userId,
                    this.authorizationService.actorRoleContext(
                        access,
                        ticket
                    ),
                    expectedVersion,
                    changedFields,
                    {
                        status: {
                            before: TICKET_STATUSES.CLOSED,
                            after: TICKET_STATUSES.OPEN
                        }
                    },
                    {
                        source: 'TICKET_API',
                        clearedFieldValues,
                        treatmentCleared: clearedFieldValues.includes(
                            'treatment'
                        )
                    }
                ),
                { session }
            );

            return { ticket: reopened, access };
        });

        this.realtimePublisher.publish(
            'ticket:reopened',
            result.ticket
        );
        this.realtimePublisher.publish(
            'ticket:history:created',
            result.ticket
        );

        const summaries = await this.assigneeSummaryService.forTicket(
            result.ticket
        );

        const [projectedTicket] = await this.historyRepository.withTicketActors([result.ticket]);
        return toTicketDto(
            projectedTicket,
            this.capabilityService.forTicket(
                result.access,
                result.ticket
            ),
            summaries
        );
    }

    async notificationStatus(userId, ticketId) {
        const access = await this.authorizationService.resolveAccess(userId);
        const ticket = await this.ticketRepository.findById(ticketId);
        if (!ticket || !this.authorizationService.canView(access, ticket)) throw ticketNotFound();
        const notifications = await this.customerNotifications.listForTicket({ ticket });
        const mayRetry = this.authorizationService.hasManagementAuthority(access, ticket);
        return { notifications: notifications.map(item => ({ ...item, canRetry: mayRetry && item.retryable === true })) };
    }

    async retryNotification(userId, ticketId, notificationId) {
        // A fresh authorization check and retry transition share one transaction.
        // The caller cannot change the captured recipient or replay a lifecycle action.
        await this.transactionRunner.run(async session => {
            const access = await this.authorizationService.resolveAccess(userId, { session });
            const ticket = await this.ticketRepository.findById(ticketId, { session });
            if (!ticket || !this.authorizationService.canView(access, ticket)) throw ticketNotFound();
            if (!this.authorizationService.hasManagementAuthority(access, ticket)) {
                throw ticketError(403, 'CUSTOMER_NOTIFICATION_RETRY_FORBIDDEN', 'אין הרשאה לנסות שוב את שליחת ההודעה.');
            }
            await this.customerNotifications.retry({ ticket, notificationId, session });
        });
        return this.notificationStatus(userId, ticketId);
    }

    async history(userId, ticketId, query) {
        const [access, ticket] = await Promise.all([
            this.authorizationService.resolveAccess(userId), this.ticketRepository.findById(ticketId)
        ]);
        if (!ticket || !this.authorizationService.canView(access, ticket)) throw ticketNotFound();
        const [result, activeTransfer] = await Promise.all([
            this.historyRepository.list(ticketId, query),
            ticket.activeTransferId ? this.transferRepository.findById(ticket.activeTransferId) : null
        ]);
        return {
            items: (await require('../../itzi/operationsReportLifecycle.js').withReportContentAvailability(ticket, result.items)).map(toHistoryDto),
            pagination: pagination(query.page, query.limit, result.totalItems),
            sort: { sortDirection: query.sortDirection },
            capabilities: this.capabilityService.forTicket(access, ticket, activeTransfer)
        };
    }
}

module.exports = TicketService;
