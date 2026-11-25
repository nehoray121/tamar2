const { createHash, createHmac, timingSafeEqual } = require('node:crypto');
const AppError = require('../../../shared/errors/AppError.js');
const User = require('../models/User.js');
const UserDeletionReceipt = require('../models/UserDeletionReceipt.js');
const OrganizationMembership = require('../../memberships/models/OrganizationMembership.js');
const AccessRequest = require('../../accessRequests/models/AccessRequest.js');
const Ticket = require('../../tickets/models/Ticket.js');
const TicketAssignment = require('../../tickets/models/TicketAssignment.js');
const TicketAssignmentRepository = require('../../tickets/repositories/TicketAssignmentRepository.js');
const TicketHistory = require('../../tickets/models/TicketHistory.js');
const TicketNumberReservation = require('../../tickets/models/TicketNumberReservation.js');
const { ROLES } = require('../../../shared/auth/policy/constants.js');
const { withUserLifecycleTransaction } = require('./UserLifecycleService.js');
const { lockRoomWorkload } = require('../../analytics/RoomWorkloadService.js');
const { revokeDeletedIdentity, revokeLocalRefreshCredentials } = require('../../../shared/auth/DeletedIdentityRevocation.js');
const { withDatabaseContext, withActorDatabaseContext } = require('../../../infrastructure/database/modelFactory.js');

const sameId = (left, right) => String(left ?? '') === String(right ?? '');
const deny = (code, message, statusCode = 403) => {
    throw new AppError({ statusCode, code, message });
};
const adminRoles = [ROLES.SUPER_ADMIN, ROLES.ENVIRONMENT_ADMIN, ROLES.SYSTEM_ADMIN, ROLES.ROOM_MANAGER];
const canManage = (access, target) => access?.isActive === true && (access.global || access.memberships.some((actor) => {
    if (actor.role === ROLES.SUPER_ADMIN) return sameId(actor.systemId, target.systemId);
    if (![ROLES.ROOM_USER, ROLES.ROOM_MANAGER].includes(target.role)) return false;
    if (actor.role === ROLES.ENVIRONMENT_ADMIN) return sameId(actor.environmentId, target.environmentId);
    if (actor.role === ROLES.SYSTEM_ADMIN) return sameId(actor.subEnvironmentId, target.subEnvironmentId);
    return actor.role === ROLES.ROOM_MANAGER && target.role === ROLES.ROOM_USER
        && sameId(actor.roomId, target.roomId);
}));

class UserDeletionService {
    constructor(management) { this.management = management; }

    requestQuery(user) {
        return { $or: [
            { requesterUserId: user._id },
            ...(user.personalNumber ? [{ 'requesterIdentitySnapshot.identityAssurance': 'client-asserted',
                'requesterIdentitySnapshot.provider': 'personal-number',
                'requesterIdentitySnapshot.subject': user.personalNumber }] : []),
            ...(user.externalIdentity?.provider && user.externalIdentity?.subject
                ? [{ 'requesterIdentitySnapshot.provider': user.externalIdentity.provider,
                    'requesterIdentitySnapshot.subject': user.externalIdentity.subject }]
                : [])
        ] };
    }

    async assertLastAdministrators(user, memberships, session) {
        if (!user.isActive) return;
        for (const membership of memberships.filter((row) => row.isActive && adminRoles.includes(row.role))) {
            const integrity = this.management.scopeResolver.hierarchyIntegrityService;
            if (!await integrity.isScopeOperational(membership, { session })) continue;
            const others = await OrganizationMembership.find({
                userId: { $ne: user._id }, role: membership.role,
                scopeType: membership.scopeType, scopeId: membership.scopeId, isActive: true
            }).session(session || null).lean().exec();
            const active = await User.find({ _id: { $in: others.map((row) => row.userId) }, isActive: true })
                .select('_id').session(session || null).lean().exec();
            const activeIds = new Set(active.map((row) => String(row._id)));
            let hasEffectiveReplacement = false;
            for (const other of others) {
                if (activeIds.has(String(other.userId)) && await integrity.isScopeOperational(other, { session })) {
                    hasEffectiveReplacement = true;
                    break;
                }
            }
            if (!hasEffectiveReplacement) deny('USER_DELETE_LAST_ADMIN', 'The last effective administrator of this scope cannot be deleted');
        }
    }

    async state(actorUserId, targetUserId, session) {
        const access = await this.management.actorAccess(actorUserId, { session });
        if (sameId(actorUserId, targetUserId)) deny('USER_DELETE_SELF_FORBIDDEN', 'An account cannot permanently delete itself');
        const user = await User.findById(targetUserId).select('+personalNumber')
            .session(session || null).lean().exec();
        if (!user) deny('USER_NOT_FOUND', 'User was not found', 404);
        const memberships = await OrganizationMembership.find({ userId: user._id })
            .sort({ _id: 1 }).session(session || null).lean().exec();
        if (!access.global && !memberships.some((membership) => canManage(access, membership))) {
            deny('USER_DELETE_SCOPE_FORBIDDEN', 'The account is outside the authenticated management scope');
        }
        if (user.globalAdminGrant || memberships.some((row) => row.role === ROLES.SUPER_ADMIN)) {
            deny('USER_DELETE_PROTECTED', 'Protected SUPER_ADMIN accounts cannot be deleted through User Management');
        }
        // Account deletion is global; every membership, including revoked history,
        // must be inside the actor's authority. Membership removal remains separate.
        if (!memberships.every((membership) => canManage(access, membership))) {
            deny('USER_DELETE_SCOPE_FORBIDDEN', 'The actor cannot delete an account with memberships outside their authority');
        }
        await this.assertLastAdministrators(user, memberships, session);
        // The central directory indexes current assignment references. Resolve
        // their canonical storage locations instead of scanning every tenant.
        // This bounded lifecycle context deliberately includes references
        // outside the actor's environments. Hiding those rows would bypass the
        // explicit canManage checks below and permit a partial global deletion.
        const { tickets, assignments } = await withDatabaseContext({
            systemTask: 'USER_LIFECYCLE', targetUserId: String(user._id)
        }, async () => {
            const tickets = await Ticket.find({ activeAssigneeIds: user._id })
                .sort({ _id: 1 }).session(session || null).lean().exec();
            const assignments = tickets.length ? await TicketAssignment.find({
                ticketId: { $in: tickets.map((ticket) => ticket._id) },
                userId: user._id, isActive: true
            }).sort({ _id: 1 }).session(session || null).lean().exec() : [];
            return { tickets, assignments };
        });
        const requests = await AccessRequest.find(this.requestQuery(user))
            .select('_id status updatedAt requestedRole requestedScopeType requestedScopeId systemId environmentId subEnvironmentId roomId')
            .sort({ _id: 1 }).session(session || null).lean().exec();
        if (tickets.some((ticket) => !canManage(access, {
            role: ROLES.ROOM_USER, systemId: ticket.systemId, environmentId: ticket.environmentId,
            subEnvironmentId: ticket.subEnvironmentId, roomId: ticket.currentRoomId
        })) || requests.some((request) => request.status === 'PENDING' && !canManage(access, {
            role: request.requestedRole, systemId: request.systemId, environmentId: request.environmentId,
            subEnvironmentId: request.subEnvironmentId, roomId: request.roomId
        }))) {
            deny('USER_DELETE_SCOPE_FORBIDDEN', 'The account has operational references outside the authenticated authority');
        }
        const counts = {
            memberships: memberships.length,
            pendingAccessRequests: requests.filter((row) => row.status === 'PENDING').length,
            activeAssignments: assignments.length,
            affectedTickets: tickets.length
        };
        // Only a one-way digest is sent to the client, never protected identities.
        const fingerprint = createHash('sha256').update(JSON.stringify({
            user: [String(user._id), user.__v, user.updatedAt, user.isActive],
            memberships: memberships.map((row) => [String(row._id), row.__v, row.updatedAt, row.isActive, row.role,
                String(row.scopeId), String(row.systemId), String(row.environmentId), String(row.subEnvironmentId), String(row.roomId)]),
            assignments: assignments.map((row) => [String(row._id), String(row.ticketId), row.updatedAt]),
            tickets: tickets.map((row) => [String(row._id), row.version]),
            requests: requests.map((row) => [String(row._id), row.status, row.updatedAt])
        })).digest('hex');
        return { access, user, memberships, assignments, tickets, counts, fingerprint };
    }

    sign(value) {
        return createHmac('sha256', this.management.personalNumberService.signingKey)
            .update(`tamar:user-delete:v1:${value}`).digest('base64url');
    }

    confirmation(actorUserId, state) {
        const payload = Buffer.from(JSON.stringify({
            actor: String(actorUserId), target: String(state.user._id),
            fingerprint: state.fingerprint, expires: Date.now() + 5 * 60 * 1000
        })).toString('base64url');
        return `${payload}.${this.sign(payload)}`;
    }

    verifyConfirmation(token, actorUserId, targetUserId) {
        try {
            const [payload, signature, extra] = String(token).split('.');
            const expected = this.sign(payload);
            if (extra || !signature || signature.length !== expected.length
                || !timingSafeEqual(Buffer.from(signature), Buffer.from(expected))) throw new Error('signature');
            const value = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
            if (value.actor !== String(actorUserId) || value.target !== String(targetUserId)
                || !Number.isFinite(value.expires) || value.expires < Date.now()) throw new Error('stale');
            return value;
        } catch {
            deny('USER_DELETE_STALE_CONFIRMATION', 'Reopen the confirmation to review the current account state', 409);
        }
    }

    async preview(actorUserId, targetUserId) {
        // Preview and cancellation are read-only. DELETE rechecks under the fence.
        return withActorDatabaseContext(actorUserId, async () => {
        const state = await this.state(actorUserId, targetUserId);
        return {
            userId: String(state.user._id), displayName: state.user.displayName,
            personalNumberMasked: this.management.personalNumberService.mask(state.user.personalNumber),
            confirmationToken: this.confirmation(actorUserId, state), counts: state.counts
        };
        });
    }

    async delete(actorUserId, targetUserId, token) {
        return withActorDatabaseContext(actorUserId,
            () => this.deleteInContext(actorUserId, targetUserId, token));
    }

    async deleteInContext(actorUserId, targetUserId, token) {
        const confirmation = this.verifyConfirmation(token, actorUserId, targetUserId);
        const confirmationDigest = createHash('sha256').update(token).digest('hex');
        const result = await withUserLifecycleTransaction(async (session) => {
            await this.management.actorAccess(actorUserId, { session });
            const receipt = await UserDeletionReceipt.findOne({
                _id: targetUserId, actorUserId, confirmationDigest
            }).session(session).lean().exec();
            if (receipt) return { replay: true, counts: receipt.counts };
            const state = await this.state(actorUserId, targetUserId, session);
            if (state.fingerprint !== confirmation.fingerprint) {
                deny('USER_DELETE_STALE_CONFIRMATION', 'The account, memberships or assignments changed; review them again', 409);
            }
            return withDatabaseContext({ systemTask: 'USER_LIFECYCLE',
                targetUserId: String(state.user._id) }, async () => {
            const now = new Date();
            await lockRoomWorkload(state.tickets.map((ticket) => ticket.currentRoomId), session);
            await revokeDeletedIdentity(state.user, session);
            const changedTickets = [];
            const assignmentRepository = new TicketAssignmentRepository();
            for (const ticket of state.tickets) {
                await TicketAssignment.updateMany({
                    ticketId: ticket._id, userId: state.user._id, isActive: true
                }, {
                    $set: { isActive: false, endedAt: now, endedBy: actorUserId, endedReason: 'USER_DELETED' }
                }, { session, runValidators: true });
                await assignmentRepository.syncActiveSnapshot(ticket._id, { session });
                const before = (ticket.activeAssigneeIds || []).map(String);
                const after = before.filter((id) => id !== String(state.user._id));
                if (after.length === before.length) continue;
                const updated = await Ticket.findOneAndUpdate({ _id: ticket._id, version: ticket.version }, {
                    $pull: { activeAssigneeIds: state.user._id }, $inc: { version: 1 }
                }, { session, returnDocument: 'after', runValidators: true }).lean().exec();
                if (!updated) deny('USER_DELETE_STALE_CONFIRMATION', 'An affected inquiry changed', 409);
                await TicketHistory.create([{
                    ticketId: ticket._id, ticketNumber: ticket.ticketNumber,
                    systemId: ticket.systemId, environmentId: ticket.environmentId,
                    subEnvironmentId: ticket.subEnvironmentId, roomId: ticket.currentRoomId,
                    eventType: 'TICKET_ASSIGNEES_UPDATED', actorUserId,
                    actorRoleContext: state.access.global ? ROLES.SUPER_ADMIN : state.access.memberships[0].role,
                    versionBefore: ticket.version, versionAfter: updated.version,
                    changedFields: ['activeAssigneeIds'], changes: { activeAssigneeIds: { before, after } },
                    metadata: { source: 'USER_DELETED', removedAssigneeIds: [String(state.user._id)], addedCount: 0, removedCount: 1 }
                }], { session });
                changedTickets.push(updated);
            }
            await AccessRequest.deleteMany({ ...this.requestQuery(state.user), status: 'PENDING' }, { session });
            await AccessRequest.updateMany(this.requestQuery(state.user), {
                $set: { requesterDeletedAt: now,
                    requesterIdentitySnapshot: { displayName: 'משתמש שנמחק' },
                    requesterKey: `deleted:${state.user._id}` }
            }, { session, overwriteImmutable: true });
            await AccessRequest.updateMany({ assignedApproverIds: state.user._id },
                { $pull: { assignedApproverIds: state.user._id } }, { session });
            await OrganizationMembership.deleteMany({ userId: state.user._id }, { session });
            await TicketNumberReservation.deleteMany({ userId: state.user._id }, { session });
            const removed = await User.deleteOne({ _id: state.user._id }, { session });
            if (removed.deletedCount !== 1) deny('USER_DELETE_STALE_CONFIRMATION', 'The account changed', 409);
            await UserDeletionReceipt.create([{
                _id: state.user._id, actorUserId, confirmationDigest, counts: state.counts, deletedAt: now
            }], { session });
            for (const systemId of [...new Set(state.memberships.map((row) => String(row.systemId)))]) {
                await this.management.centralAudit?.({ action: 'USER_DELETED', actorUserId,
                    targetType: 'USER', targetId: state.user._id, systemId }, { session });
            }
            return { user: state.user, memberships: state.memberships, counts: state.counts, changedTickets };
            });
        });
        if (result.replay) {
            try { await this.management.realtimePublisher?.refreshUserAccess?.(targetUserId); } catch {}
            return { deleted: true, userId: String(targetUserId), counts: result.counts };
        }
        // Commit the durable identity cutoff before credentials and realtime cleanup.
        try { await revokeLocalRefreshCredentials(result.user, this.management.personalNumberService); } catch {}
        try { await this.management.realtimePublisher?.refreshUserAccess?.(targetUserId); } catch {}
        try { this.management.realtimePublisher?.userPermissionsUpdated?.({
            id: String(targetUserId), isActive: false, deleted: true, memberships: result.memberships
        }); } catch {}
        for (const ticket of result.changedTickets) {
            try { this.management.assignmentRealtimePublisher?.publish({ ticket, addedIds: [], removedIds: [String(targetUserId)] }); } catch {}
            try { this.management.ticketRealtimePublisher?.publish('ticket:updated', ticket); } catch {}
            try { this.management.ticketRealtimePublisher?.publish('ticket:history:created', ticket); } catch {}
        }
        return { deleted: true, userId: String(targetUserId), counts: result.counts };
    }
}

module.exports = UserDeletionService;
module.exports.canManage = canManage;
