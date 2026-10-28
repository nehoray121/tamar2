const { ROLES, ROLE_SCOPE_TYPES } = require('../../../../shared/auth/policy/constants.js');
const { TRANSFER_DIRECTIONS, TRANSFER_STATUSES } = require('../domain/transfer.constants.js');

const sameId = (left, right) => String(left ?? '') === String(right ?? '');
const includesId = (values, value) => (values || []).some((item) => sameId(item, value));

class TicketTransferAuthorizationService {
    constructor({ ticketAuthorizationService }) { this.ticketAuthorizationService = ticketAuthorizationService; }

    superAdminSystemIds(access) {
        if (access?.global) return access.systemIds;
        return [...new Set((access?.memberships || []).filter((item) => item.role === ROLES.SUPER_ADMIN)
            .map((item) => String(item.systemId)))];
    }

    // Only effective, active management memberships in this exact lineage count.
    // Seeing a room (roomIds), a primary-scope badge, or an unrelated admin role
    // must never grant automatic acceptance in that room.
    managesRoom(access, { systemId, environmentId, subEnvironmentId, roomId } = {}) {
        if (access?.isActive !== true || !access.userId
            || ![systemId, environmentId, subEnvironmentId, roomId].every(Boolean)) return false;
        if (access.global) return true;
        if (!Array.isArray(access.memberships)) return false;
        return access.memberships.some((membership) => {
            if (!membership || membership.isActive !== true
                || membership.revokedAt || membership.revokedBy
                || !sameId(membership.userId, access.userId)
                || !sameId(membership.systemId, systemId)
                || membership.scopeType !== ROLE_SCOPE_TYPES[membership.role]) return false;
            switch (membership.role) {
            case ROLES.SUPER_ADMIN:
                return sameId(membership.scopeId, systemId);
            case ROLES.ENVIRONMENT_ADMIN:
                return sameId(membership.environmentId, environmentId)
                    && sameId(membership.scopeId, environmentId);
            case ROLES.SYSTEM_ADMIN:
                return sameId(membership.environmentId, environmentId)
                    && sameId(membership.subEnvironmentId, subEnvironmentId)
                    && sameId(membership.scopeId, subEnvironmentId);
            case ROLES.ROOM_MANAGER:
                return sameId(membership.environmentId, environmentId)
                    && sameId(membership.subEnvironmentId, subEnvironmentId)
                    && sameId(membership.roomId, roomId)
                    && sameId(membership.scopeId, roomId);
            default:
                return false;
            }
        });
    }

    canAutoAcceptInitiated(access, transfer) {
        if (transfer?.status !== TRANSFER_STATUSES.PENDING_ACCEPTANCE
            || !access?.userId || !sameId(transfer.initiatedBy, access.userId)
            || !transfer.systemId || !transfer.sourceRoomId || !transfer.destinationRoomId
            || sameId(transfer.sourceRoomId, transfer.destinationRoomId)) return false;
        return this.canViewSource(access, transfer)
            && this.canViewDestination(access, transfer)
            && this.managesRoom(access, {
                systemId: transfer.systemId,
                environmentId: transfer.sourceEnvironmentId,
                subEnvironmentId: transfer.sourceSubEnvironmentId,
                roomId: transfer.sourceRoomId
            })
            && this.managesRoom(access, {
                systemId: transfer.systemId,
                environmentId: transfer.destinationEnvironmentId,
                subEnvironmentId: transfer.destinationSubEnvironmentId,
                roomId: transfer.destinationRoomId
            });
    }

    canViewSource(access, transfer) {
        return Boolean(access?.isActive && (this.superAdminSystemIds(access).some((id) => sameId(id, transfer.systemId))
            || includesId(access.roomIds, transfer.sourceRoomId)));
    }

    canViewDestination(access, transfer) {
        return Boolean(access?.isActive && (this.superAdminSystemIds(access).some((id) => sameId(id, transfer.systemId))
            || includesId(access.roomIds, transfer.destinationRoomId)));
    }

    canView(access, transfer) { return this.canViewSource(access, transfer) || this.canViewDestination(access, transfer); }

    buildDirectionFilter(access, direction) {
        if (!access?.isActive) return { _id: null };
        const systemIds = this.superAdminSystemIds(access);
        const incoming = [];
        const outgoing = [];
        if (systemIds.length) {
            incoming.push({ systemId: { $in: systemIds } });
            outgoing.push({ systemId: { $in: systemIds } });
        }
        if ((access.roomIds || []).length) {
            incoming.push({ destinationRoomId: { $in: access.roomIds } });
            outgoing.push({ sourceRoomId: { $in: access.roomIds } });
        }
        const incomingFilter = incoming.length ? { $or: incoming } : { _id: null };
        const outgoingFilter = outgoing.length ? { $or: outgoing } : { _id: null };
        if (direction === TRANSFER_DIRECTIONS.INCOMING) return incomingFilter;
        if (direction === TRANSFER_DIRECTIONS.OUTGOING) return outgoingFilter;
        return { $or: [incomingFilter, outgoingFilter] };
    }
}

module.exports = TicketTransferAuthorizationService;
