const { Client, Link, Intake, CommandReceipt } = require('./models.js');
const User = require('../users/models/User.js');
const Ticket = require('../tickets/models/Ticket.js');
const Room = require('../organization/models/Room.js');
const Environment = require('../organization/models/Environment.js');
const { lockUserLifecycle } = require('../users/services/UserLifecycleService.js');
const { TICKET_PRIORITY_VALUES } = require('../tickets/domain/constants.js');
const { ASSIGNMENT_SOURCES, ASSIGNMENT_END_REASONS } = require('../tickets/domain/assignmentConstants.js');
const { requireString } = require('../../shared/validation/strictValidation.js');
const { readDirectory, resolveWindowsUser, resolveStaffNumber, personalNumberFormat, windowsOwnerKeys } = require('./windowsDirectory.js');
const v = require('./validation.js');

const STAFF = 'professional:inquiries';
const WRITE = 'professional:inquiries:close';
const SELF = 'inquiries:self';
const SELF_CLOSE = 'inquiries:self:close';
const direct = new Set(['ROOM_USER', 'ROOM_MANAGER']);
const id = value => String(value);
const text = value => typeof value === 'string' ? value : '';
const numberMatches = (staff, number) => staff.directory ? staff.entry.personalNumber === number
    : staff.entry.personalNumber.toUpperCase() === number.toUpperCase();
const staffProjection = (directory, user) => {
    if (!user) return undefined;
    if (!directory) return personalNumberFormat.test(user.personalNumber || '') ? user : undefined;
    const entry = directory.get(id(user._id));
    return entry?.personalNumber === user.personalNumber ? entry : undefined;
};
const includes = (ids, value) => ids.some(item => id(item) === id(value));
const notFound = () => v.fail(404, 'ITZI_INQUIRY_NOT_FOUND', 'The inquiry was not found');
const roomRole = (access, roomId) => {
    const matches = access.memberships.filter(m => m.scopeType === 'ROOM' && direct.has(m.role) && id(m.roomId) === id(roomId));
    return matches.some(m => m.role === 'ROOM_MANAGER') ? 'manager' : matches.length ? 'member' : null;
};
const pageResult = (items, query, hasNext) => ({ items, nextPage: hasNext ? query.page + 1 : null });
// IT-Zi 4.1.23 only reads the first response. Explicit pagination keeps the normal defaults.
const operationsQuery = input => v.query(input.page === undefined && input.limit === undefined
    ? { ...input, limit: 100 } : input, true);
const memberQuery = input => {
    v.keys(input, ['page', 'limit'], 'query', 422);
    return operationsQuery(input);
};
const assertVersion = input => {
    if (!Number.isSafeInteger(input.expectedVersion) || input.expectedVersion < 1) v.fail(422, 'VALIDATION_ERROR', 'A positive expectedVersion is required');
};
const personal = value => {
    if (typeof value !== 'string' || !personalNumberFormat.test(value)) v.fail(422, 'VALIDATION_ERROR', 'A personal number of 1 to 32 ASCII letters or digits is required');
    return value;
};
const summary = value => {
    if (typeof value !== 'string' || value.length > 2000 || (value.match(/[\p{L}\p{N}]/gu)?.length || 0) < 3
        || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u.test(value)) v.fail(422, 'VALIDATION_ERROR', 'Provide a substantive treatmentText of up to 2000 characters');
    return value.trim();
};
// Operations generates these lines even when the technician did no work.
// Match TreatmentSummary.HasContent for finishing updates only.
function hasTreatmentContent(value) {
    const content = value.split(/\r\n?|\n/u).map(line => line.trim())
        .filter(line => !/^(?:זמן עבודה פעיל|בדיקות לקריאה בלבד|אופן הטיפול|מחשב \/ יעד)/u.test(line))
        .map(line => line.replace(/^(?:בוצע|לא הצליח|הערות מנהל הרשת|הערות הטכנאי|תוצאה)/u, ''))
        .join('');
    return (content.match(/\p{L}/gu) || []).length >= 3;
}

class WindowsOperationsService {
    constructor(service, operations) {
        this.itzi = service;
        this.operations = operations;
        this.tickets = service.ticketService;
        this.assignments = this.tickets.ticketAssignmentService;
    }

    async current(context, scope, session) {
        const scopes = scope === WRITE ? [STAFF, WRITE] : scope === SELF_CLOSE ? [SELF, SELF_CLOSE] : [scope];
        if (context.personWindowsIdentity && !scopes.every(required => context.client.scopes.includes(required))) {
            v.fail(403, 'ITZI_SCOPE_FORBIDDEN', 'The authenticated account or connection is not authorized');
        }
        const filter = { _id: context.client._id, version: context.client.version, active: true,
            revokedIdentityKeys: { $nin: windowsOwnerKeys(context) }, scopes: { $all: scopes } };
        const client = await Client.findOne(filter).session(session || null).lean();
        if (!client) v.fail(403, 'ITZI_SCOPE_FORBIDDEN', 'The authenticated account or connection is not authorized');
        if (session) {
            const result = await Client.updateOne(filter, { $inc: { operationFence: 1 } }, { session, timestamps: false });
            if (result.modifiedCount !== 1) v.fail(403, 'ITZI_CLIENT_ACCESS_CHANGED', 'The integration access changed');
        }
    }

    async staff(context, scope, session) {
        await this.current(context, scope, session);
        const directory = context.personWindowsIdentity ? null : (this.itzi.windowsDirectory || readDirectory)();
        const account = directory ? await resolveWindowsUser(context.windowsSid, session, directory)
            : await resolveStaffNumber(context.windowsPersonalNumber, session).then(user => ({ user, entry: user }));
        const access = await this.itzi.scopeResolver.resolveEffectiveAccess(account.user._id, { session });
        if (!access.isActive) v.fail(403, 'ITZI_WINDOWS_ACCOUNT_NOT_MAPPED', 'The user account is not active');
        return { ...account, access, directory };
    }

    async room(context, staff, roomId, manager = false, session) {
        const role = roomRole(staff.access, roomId);
        if (!role || (manager && role !== 'manager')) {
            v.fail(403, manager ? 'NOT_ROOM_MANAGER' : 'NOT_ROOM_MEMBER', 'An active membership in this room is required');
        }
        const lineage = await this.itzi.organization.integrityService.resolveRoom(roomId, { requireOperational: true, session });
        if (!includes(context.client.environmentIds, lineage.environment._id)) v.fail(403, 'NOT_ROOM_MEMBER', 'This room is outside the integration scope');
        return lineage;
    }

    async catalog(context, input) {
        v.keys(input, [], 'query', 422);
        const staff = await this.staff(context, 'catalog:read');
        if (staff.directory && staff.entry.catalog !== true) v.fail(403, 'ITZI_CATALOG_FORBIDDEN', 'Catalog access requires an explicit grant');
        return this.itzi.externalContext(context, async () => {
            const environments = await Environment.find({ _id: { $in: context.client.environmentIds.filter(env => includes(staff.access.environmentIds, env)) },
                ou: /^[0-9]{1,10}$/, isActive: true, provisioningState: 'READY', archivedAt: null }).sort({ ou: 1 }).lean();
            const byId = new Map(environments.map(env => [id(env._id), env.ou]));
            const rooms = await Room.find({ _id: { $in: staff.access.roomIds }, environmentId: { $in: [...byId.keys()] }, isActive: true, archivedAt: null })
                .sort({ name: 1, _id: 1 }).lean();
            return { environments: environments.map(env => ({ ou: env.ou, name: env.name })),
                rooms: rooms.map(room => ({ roomId: id(room._id), name: room.name, ou: byId.get(id(room.environmentId)) })) };
        });
    }

    async rooms(context, number, input) {
        const query = memberQuery(input);
        const staff = await this.staff(context, STAFF);
        if (!numberMatches(staff, personal(number))) v.fail(403, 'ITZI_PERSONAL_NUMBER_MISMATCH', 'The personal number does not match the Windows account');
        const candidates = staff.access.memberships.filter(m => direct.has(m.role) && m.scopeType === 'ROOM' && includes(context.client.environmentIds, m.environmentId));
        return this.itzi.externalContext(context, async () => {
            const rows = await Room.find({ _id: { $in: candidates.map(m => m.roomId) }, isActive: true, archivedAt: null }).sort({ name: 1, _id: 1 })
                .skip((query.page - 1) * query.limit).limit(query.limit + 1).select('name').maxTimeMS(5000).lean();
            return pageResult(rows.slice(0, query.limit).map(room => ({ roomId: id(room._id), name: room.name,
                role: roomRole(staff.access, room._id) })), query, rows.length > query.limit);
        });
    }

    async members(context, roomId, input) {
        const query = memberQuery(input);
        const staff = await this.staff(context, STAFF);
        return this.itzi.externalContext(context, async () => {
            const { room, system, environment, subEnvironment } = await this.room(context, staff, roomId, true);
            const { items, totalItems } = await this.assignments.membershipRepository.listAssignableUsers({
                ticket: { currentRoomId: room._id, systemId: system._id, environmentId: environment._id, subEnvironmentId: subEnvironment._id },
                ...query
            });
            const users = await User.find({ _id: { $in: items.map(item => item._id) }, isActive: true }).select('displayName +personalNumber').maxTimeMS(5000).lean();
            const byId = new Map(users.map(user => [id(user._id), user]));
            const directoryById = staff.directory && new Map(staff.directory.map(entry => [entry.userId, entry]));
            return pageResult(items.filter(item => byId.has(id(item._id))).map(item => {
                const user = byId.get(id(item._id));
                const entry = staffProjection(directoryById, user);
                // Keep the wire shape, but do not publish dispatch codes before approval.
                return { displayName: user.displayName, personalNumber: entry?.personalNumber || '', assigneeCode: '',
                    role: item.eligibleRoomRole === 'ROOM_MANAGER' ? 'manager' : 'member' };
            }), query, totalItems > query.page * query.limit);
        });
    }

    async inquiries(context, roomId, input) {
        v.keys(input, ['page', 'limit', 'status'], 'query', 422);
        const query = operationsQuery(input);
        if (input.status !== undefined && input.status !== 'open') v.fail(422, 'VALIDATION_ERROR', 'This endpoint lists open inquiries');
        const staff = await this.staff(context, STAFF);
        return this.itzi.externalContext(context, async () => {
            const { room } = await this.room(context, staff, roomId);
            const rows = await Ticket.find({ currentRoomId: room._id, environmentId: room.environmentId, status: 'OPEN' })
                .sort({ createdAt: -1, _id: -1 }).skip((query.page - 1) * query.limit).limit(query.limit + 1)
                .select('ticketNumber subject description status priority createdAt sla.dueAt fieldValues activeAssigneeIds version').maxTimeMS(5000).lean();
            const visible = rows.slice(0, query.limit);
            const links = await Link.find({ ticketId: { $in: visible.map(ticket => ticket._id) }, source: 'ITZI' }).select('ticketId intakeRequestId').maxTimeMS(5000).lean();
            const intakeRows = await Intake.find({ _id: { $in: links.map(link => link.intakeRequestId) }, status: 'APPROVED' })
                .select('externalRequestId rawPayload.device.hostname').maxTimeMS(5000).lean();
            const intakeById = new Map(intakeRows.map(row => [id(row._id), row]));
            const intakeByTicket = new Map(links.map(link => [id(link.ticketId), intakeById.get(id(link.intakeRequestId))]));
            const users = await User.find({ _id: { $in: visible.flatMap(ticket => ticket.activeAssigneeIds || []) }, isActive: true })
                .select('displayName +personalNumber').maxTimeMS(5000).lean();
            const usersById = new Map(users.map(user => [id(user._id), user]));
            const directoryById = staff.directory && new Map(staff.directory.map(entry => [entry.userId, entry]));
            return pageResult(visible.map(ticket => {
                const requester = ticket.fieldValues || {}, intake = intakeByTicket.get(id(ticket._id));
                const assignees = (ticket.activeAssigneeIds || []).map(userId => {
                    const user = usersById.get(id(userId));
                    const entry = staffProjection(directoryById, user);
                    return { personalNumber: entry?.personalNumber || '', displayName: text(user?.displayName), assigneeCode: '' };
                });
                return { inquiryId: id(ticket._id), inquiryNumber: ticket.ticketNumber, subject: ticket.subject, description: ticket.description,
                    status: ticket.status, priority: ticket.priority, createdAt: ticket.createdAt, slaDueAt: ticket.sla?.dueAt || null,
                    requester: { personalNumber: text(requester.customerId), displayName: text(requester.customerName), phone: text(requester.phone) },
                    ...(intake ? { externalRequestId: intake.externalRequestId, device: { hostname: text(intake.rawPayload?.device?.hostname) } } : {}),
                    room: room.name, assignee: assignees[0]?.personalNumber || '', assigneeName: assignees[0]?.displayName || '',
                    assigneeCode: assignees[0]?.assigneeCode || '', assignees, version: ticket.version };
            }), query, rows.length > query.limit);
        });
    }

    async command(context, action, inquiryId, key, input, authorize, mutate) {
        inquiryId = v.objectId(inquiryId);
        const filter = key === undefined ? null : { integrationClientId: context.client._id, ownerKey: context.windowsOwnerKey, commandId: key };
        const fingerprint = filter && v.fingerprint({ action, inquiryId: id(inquiryId), input });
        const result = await this.itzi.externalContext(context, () => this.itzi.transaction(async session => {
            await lockUserLifecycle(session);
            const authorized = await authorize(inquiryId, session);
            if (!filter) return mutate(authorized, session);
            const prior = await CommandReceipt.findOne({ ...filter, ownerKey: { $in: windowsOwnerKeys(context) } }).session(session).lean();
            if (prior) {
                if (prior.fingerprint !== fingerprint) v.fail(409, 'IDEMPOTENCY_CONFLICT', 'The key was accepted with different content');
                return { response: prior.response };
            }
            const { response, publish, progressWritten } = await mutate(authorized, session);
            await CommandReceipt.create([{ ...filter, fingerprint, response, progressWritten }], { session });
            return { response, publish };
        }));
        result.publish?.();
        return result.response;
    }

    async staffTicket(context, inquiryId, manager, session) {
        const staff = await this.staff(context, WRITE, session);
        const ticket = await this.tickets.ticketRepository.findById(inquiryId, { session });
        if (!ticket) notFound();
        await this.room(context, staff, ticket.currentRoomId, manager, session);
        return { ticket, staff };
    }

    assertOpen(ticket) {
        if (ticket.status !== 'OPEN') v.fail(409, 'INQUIRY_CLOSED', 'The inquiry is closed');
        if (ticket.activeTransferId) v.fail(409, 'TICKET_CLOSE_BLOCKED', 'The inquiry has a pending transfer');
    }

    assignment(context, inquiryId, key, input, action) {
        const manager = action === 'assign';
        v.keys(input, ['assigneePersonalNumber', 'expectedVersion', ...(manager ? ['assignedByPersonalNumber'] : [])], 'body', 422);
        const number = personal(input.assigneePersonalNumber);
        if (input.expectedVersion !== undefined) assertVersion(input);
        return this.command(context, action, inquiryId, key, input, (ticketId, session) => this.staffTicket(context, ticketId, manager, session),
            async ({ ticket, staff }, session) => {
                const claimedActor = manager ? personal(input.assignedByPersonalNumber) : number;
                if (!numberMatches(staff, claimedActor)) v.fail(403, 'ITZI_PERSONAL_NUMBER_MISMATCH', 'The actor does not match the Windows account');
                this.assertOpen(ticket);
                if (manager && !this.tickets.authorizationService.canAssign(staff.access, ticket)) {
                    v.fail(403, 'NOT_ROOM_MANAGER', 'Tamar assignment authority is required for this room');
                }
                const assigned = ticket.activeAssigneeIds || [];
                if (!manager && key !== undefined && assigned.length) v.fail(409, 'ALREADY_ASSIGNED', 'The inquiry already has an assignee');
                if (input.expectedVersion !== undefined && ticket.version !== input.expectedVersion) v.fail(409, 'VERSION_CONFLICT', 'The inquiry version is stale');
                if (assigned.length > 1) v.fail(409, 'MULTIPLE_ASSIGNEES', 'Use Tamar to change a multiple-assignee inquiry');
                let user;
                if (staff.directory) {
                    const entry = staff.directory.find(account => account.personalNumber === number);
                    if (!entry) v.fail(403, 'NOT_ROOM_MEMBER', 'The assignee is not mapped to an active room member');
                    ({ user } = await resolveWindowsUser(entry.sid, session, staff.directory));
                } else {
                    user = await resolveStaffNumber(number, session);
                    if (manager && !numberMatches(staff, number)) await context.authorizeAssignee(number);
                }
                try { await this.assignments.assertEligibleTargets(ticket, [id(user._id)], session); }
                catch (error) {
                    if (error.code === 'ASSIGNMENT_TARGET_NOT_IN_ROOM') v.fail(403, 'NOT_ROOM_MEMBER', 'The assignee is not an active member of the room');
                    throw error;
                }
                if (includes(assigned, user._id)) return { response: this.state(ticket) };
                // A current server read does not tell us which assignment or version the client saw.
                if (assigned.length && (!manager || input.expectedVersion === undefined)) {
                    v.fail(409, 'ALREADY_ASSIGNED', 'The inquiry already has an assignee');
                }
                const result = await this.assignments.applyChange({ ticket, access: staff.access, actorUserId: staff.user._id,
                    desiredIds: [id(user._id)], source: ASSIGNMENT_SOURCES.SINGLE,
                    removedReason: ASSIGNMENT_END_REASONS.REPLACED_ASSIGNMENT_SET, session });
                return { response: this.state(result.ticket), publish: () => this.assignments.publishChanges([result]) };
            });
    }

    work(context, inquiryId, key, input) {
        v.keys(input, ['updateId', 'expectedVersion', 'status', 'treatmentText', 'treatmentReportHtml', 'appVersion', 'subject', 'priority'], 'body', 422);
        if (input.updateId !== key) v.fail(400, 'INVALID_IDEMPOTENCY_KEY', 'updateId must equal Idempotency-Key');
        if (input.expectedVersion !== undefined) assertVersion(input);
        const closureSummary = summary(input.treatmentText);
        if (!['in_progress', 'waiting_customer', 'resolved', 'closed'].includes(input.status)) v.fail(422, 'INVALID_STATUS_TRANSITION', 'Unknown work status');
        const close = ['resolved', 'closed'].includes(input.status);
        if (close && !hasTreatmentContent(closureSummary)) v.fail(422, 'VALIDATION_ERROR', 'A closing summary must describe the work or its result');
        if (!close && input.treatmentReportHtml !== undefined) v.fail(422, 'VALIDATION_ERROR', 'A treatment report requires a finishing update');
        let expectedVersion = input.expectedVersion;
        if (input.appVersion !== undefined) v.text(input.appVersion, 50, 'appVersion', false);
        const updates = {};
        if (input.subject !== undefined) {
            try { updates.subject = requireString(input.subject, 'subject', { maxLength: 200 }); }
            catch { v.fail(422, 'VALIDATION_ERROR', 'Invalid subject'); }
            if (updates.subject.length < 3) v.fail(422, 'VALIDATION_ERROR', 'Invalid subject');
        }
        if (input.priority !== undefined) {
            if (!TICKET_PRIORITY_VALUES.includes(input.priority)) v.fail(422, 'VALIDATION_ERROR', 'Invalid priority');
            updates.priority = input.priority;
        }
        return this.command(context, 'work-updates', inquiryId, key, input, async (ticketId, session) => {
            const authorized = await this.staffTicket(context, ticketId, false, session);
            if (!includes(authorized.ticket.activeAssigneeIds || [], authorized.staff.user._id)) v.fail(403, 'NOT_ASSIGNEE', 'Only an active assignee may send a work update');
            return authorized;
        }, async ({ ticket, staff }, session) => {
            this.assertOpen(ticket);
            if (!this.tickets.authorizationService.canEdit(staff.access, ticket)) v.fail(403, 'NOT_ROOM_MEMBER', 'Tamar edit authority is required for this room');
            // A retry of the Mongo transaction must keep the version first observed
            // for a client command that arrived without an expectedVersion.
            expectedVersion ??= ticket.version;
            if (ticket.version !== expectedVersion) v.fail(409, 'VERSION_CONFLICT', 'The inquiry version is stale');
            const configured = (await this.itzi.settings(ticket.currentRoomId, session)).fields?.find(field => field.id === 'treatment');
            const ticketUpdates = { ...updates };
            if (!configured || (configured.active !== false && configured.visible !== false && ['text', 'longtext'].includes(configured.type))) {
                const existing = ticket.fieldValues?.treatment;
                // A final summary may replace this operator's own intermediate
                // update only at that exact version. Preserve manual edits,
                // old records without provenance and another operator's notes.
                const ownProgress = close && existing && await CommandReceipt.exists({
                    integrationClientId: context.client._id, ownerKey: { $in: windowsOwnerKeys(context) },
                    progressWritten: true, 'response.inquiryId': id(ticket._id), 'response.version': ticket.version
                }).session(session);
                if (!close || !existing || ownProgress) {
                    ticketUpdates.fieldValues = { ...ticket.fieldValues, treatment: closureSummary };
                }
            } else if (!close) v.fail(422, 'INVALID_STATUS_TRANSITION', 'The room treatment field does not accept a free-text work update');
            let updated = ticket;
            if (Object.keys(ticketUpdates).length) {
                try {
                    updated = await this.tickets.updateAuthorizedWithinTransaction({ ticket, access: staff.access, userId: staff.user._id,
                        expectedVersion: ticket.version, updates: ticketUpdates, allowUnchanged: true }, session);
                } catch (error) {
                    if (error.statusCode === 400) v.fail(422, 'VALIDATION_ERROR', error.message, error.fieldErrors);
                    throw error;
                }
            }
            const treatmentReport = await this.treatmentReport(context, updated, staff, key, input.treatmentReportHtml, session);
            const final = close ? (await this.tickets.closeAuthorizedWithinTransaction({ ticket: updated, expectedVersion: updated.version,
                closureSummary, treatmentReport: treatmentReport?.reference, multilineSummary: true, actorUserId: staff.user._id,
                actorRoleContext: this.tickets.authorizationService.actorRoleContext(staff.access, updated) }, session)).ticket : updated;
            return { response: this.state(final),
                progressWritten: !close && ticket.fieldValues?.treatment !== closureSummary
                    && updated.fieldValues?.treatment === closureSummary ? true : undefined,
                publish: () => {
                if (updated !== ticket) this.publish(updated, 'ticket:updated');
                if (close) this.publish(final, 'ticket:closed');
                if (treatmentReport) this.operations.realtimePublisher?.changed('itzi:reports-changed', treatmentReport.resource);
            } };
        });
    }

    async treatmentReport(context, ticket, staff, key, html, session) {
        if (html === undefined) return undefined;
        if (!this.itzi.config.windowsReports) v.fail(404, 'NOT_IMPLEMENTED', 'External report uploads are disabled');
        if (typeof html !== 'string') v.fail(422, 'INVALID_REPORT_HTML', 'Expected an HTML string');
        const access = this.operations.access;
        const resource = await access.resolve('inquiry', id(ticket._id), { actorId: staff.user._id, session, allowUnlinked: true });
        await access.operational(resource, session);
        await access.targetFence(resource, session);
        const stored = await access.run(resource, async () => {
            const { OperationsReport } = require('./OperationsReport.js');
            const existing = await OperationsReport.findOne({ resourceId: resource.resourceId, kind: 'TREATMENT_REPORT' }).session(session).lean();
            // The inline command lacks a report version. Do not overwrite an existing report.
            if (existing) v.fail(409, 'REPORT_VERSION_CONFLICT', 'A treatment report already exists; review it in Tamar before replacement');
            const cycle = await require('./operationsReportLifecycle.js').treatmentCycle(ticket, { session });
            return this.storeReport(context, resource, 'TREATMENT_REPORT', key, 0, Buffer.from(html, 'utf8'), 'text/html; charset=utf-8', session, cycle, staff.user._id);
        });
        return { resource, reference: { id: stored.operation.reportId, version: stored.operation.version } };
    }

    issueReport(context, intakeId, key, input, buffer, contentType) {
        v.keys(input, ['expectedVersion'], 'query', 422);
        if (!/^(0|[1-9][0-9]*)$/.test(input.expectedVersion || '') || typeof input.expectedVersion !== 'string'
            || !Number.isSafeInteger(Number(input.expectedVersion))) v.fail(422, 'VALIDATION_ERROR', 'Expected a nonnegative report expectedVersion');
        const expectedVersion = Number(input.expectedVersion);
        const content = require('./operationsReportContent.js');
        const original = content.validateReportBody(buffer, contentType, 2 * 1024 * 1024);
        const access = this.operations.access;
        return this.command(context, 'issue-report', intakeId, key, { sha256: original.sha256, expectedVersion }, async (target, session) => {
            await this.current(context, 'intake:reports', session);
            const resource = await access.resolve('intake', id(target), { session });
            if (!windowsOwnerKeys(context).includes(resource.intake?.windowsOwnerKey)
                || !includes(context.client.environmentIds, resource.storageEnvironmentId)
                || !includes(context.client.environmentIds, resource.environmentId)) v.fail(404, 'ITZI_INTAKE_NOT_FOUND', 'The intake was not found');
            await access.operational(resource, session);
            await access.targetFence(resource, session);
            return resource;
        }, async (resource, session) => {
            const result = await access.run(resource, () => this.storeReport(context, resource, 'ISSUE_REPORT', key, expectedVersion, buffer, contentType, session));
            return { response: { operation: result.operation, current: result.current },
                publish: () => this.operations.realtimePublisher?.changed('itzi:reports-changed', resource) };
        });
    }

    async storeReport(context, resource, kind, key, expectedVersion, buffer, contentType, session, treatmentCycle, userId) {
        const content = require('./operationsReportContent.js');
        const original = content.validateReportBody(buffer, contentType, 2 * 1024 * 1024);
        content.requireStaticHtml(buffer);
        const compressed = await content.compressReport(buffer);
        this.operations.access.reportCapabilities(resource, true, kind === 'ISSUE_REPORT');
        resource.writeActorKey = 'windows:' + context.windowsOwnerKey;
        resource.uploadedBy = { source: kind === 'ISSUE_REPORT' ? 'SUPPORT' : 'OPERATIONS', integrationClientId: context.client._id,
            identityKey: context.windowsOwnerKey, ...(userId ? { userId } : {}) };
        return this.operations.reports.storeAuthorized(resource, kind, { externalReportId: key, expectedVersion, treatmentCycle }, original, compressed, session);
    }

    async personal(context, input) {
        v.keys(input, ['page', 'limit', 'status', 'search'], 'query', 422);
        await this.current(context, SELF);
        const { items, pagination } = await this.itzi.personal(context, input);
        return { items, nextPage: pagination.hasNextPage ? pagination.page + 1 : null };
    }

    closePersonal(context, inquiryId, key, input) {
        v.keys(input, ['expectedVersion', 'closureSummary'], 'body', 422);
        assertVersion(input);
        const closureSummary = summary(input.closureSummary);
        return this.command(context, 'self-close', inquiryId, key, input, async (ticketId, session) => {
            await this.current(context, SELF_CLOSE, session);
            const link = await Link.findOne({ ticketId, source: 'ITZI', integrationClientId: context.client._id,
                windowsOwnerKey: { $in: windowsOwnerKeys(context) }, isPublic: true }).session(session).lean();
            if (!link) notFound();
            const ticket = await this.tickets.ticketRepository.findById(ticketId, { session });
            if (!ticket || !includes(context.client.environmentIds, ticket.environmentId)) notFound();
            await this.itzi.assertClientCurrent(context, link.environmentId, session);
            await this.itzi.assertClientCurrent(context, ticket.environmentId, session);
            return { link, ticket };
        }, async ({ ticket, link }, session) => {
            this.assertOpen(ticket);
            await this.itzi.organization.integrityService.resolveRoom(ticket.currentRoomId, { environmentId: ticket.environmentId, requireOperational: true, session });
            const { ticket: closed } = await this.tickets.closeAuthorizedWithinTransaction({ ticket, expectedVersion: input.expectedVersion,
                closureSummary, multilineSummary: true, actorUserId: null, actorRoleContext: 'EXTERNAL_REQUESTER',
                externalActor: { source: 'ITZI', integrationClientId: context.client._id, identityKey: context.windowsOwnerKey, linkId: link._id } }, session);
            return { response: this.state(closed), publish: () => this.publish(closed, 'ticket:closed') };
        });
    }

    state(ticket) { return { inquiryId: id(ticket._id), inquiryNumber: ticket.ticketNumber, status: ticket.status, version: ticket.version }; }

    publish(ticket, event) {
        this.tickets.realtimePublisher?.publish(event, ticket);
        this.tickets.realtimePublisher?.publish('ticket:history:created', ticket);
    }
}

module.exports = WindowsOperationsService;
