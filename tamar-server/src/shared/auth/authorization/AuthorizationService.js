const { hasSystemAuthority } = require('../policy/authority.js');
const { ROLES, SCOPE_TYPES } = require('../policy/constants.js');
const { assertRoleScopeCompatibility } = require('../policy/validators.js');

const sameId = (left, right) => String(left ?? '') === String(right ?? '');

class AuthorizationService {
    constructor({ scopeResolver }) {
        this.scopeResolver = scopeResolver;
    }

    async canAssignRole(actorUserId, role, scope, options = {}) {
        assertRoleScopeCompatibility(role, scope.scopeType);
        scope = await this.scopeResolver.hierarchyIntegrityService.resolveScope({ ...scope, role }, options);
        const access = await this.scopeResolver.resolveEffectiveAccess(actorUserId, options);
        if (!access.isActive) return false;

        if (hasSystemAuthority(access, scope.systemId)) return true;

        if ([ROLES.SUPER_ADMIN, ROLES.ENVIRONMENT_ADMIN, ROLES.SYSTEM_ADMIN].includes(role)) {
            return false;
        }

        const targetRoomId = String(scope.scopeId);
        if (!access.roomIds.includes(targetRoomId)) return false;

        if (access.memberships.some((membership) => (
            membership.role === ROLES.ENVIRONMENT_ADMIN
            && sameId(membership.environmentId, scope.environmentId)
        ))) {
            return true;
        }

        if (access.memberships.some((membership) => (
            membership.role === ROLES.SYSTEM_ADMIN
            && sameId(membership.subEnvironmentId, scope.subEnvironmentId)
        ))) {
            return true;
        }

        return role === ROLES.ROOM_USER && access.memberships.some((membership) => (
            membership.role === ROLES.ROOM_MANAGER
            && membership.scopeType === SCOPE_TYPES.ROOM
            && sameId(membership.scopeId, targetRoomId)
        ));
    }

    async canManageMembership(actorUserId, targetMembership, options = {}) {
        return this.canAssignRole(actorUserId, targetMembership.role, {
            scopeType: targetMembership.scopeType,
            scopeId: targetMembership.scopeId,
            systemId: targetMembership.systemId,
            environmentId: targetMembership.environmentId,
            subEnvironmentId: targetMembership.subEnvironmentId,
            roomId: targetMembership.roomId
        }, options);
    }
}

module.exports = AuthorizationService;
