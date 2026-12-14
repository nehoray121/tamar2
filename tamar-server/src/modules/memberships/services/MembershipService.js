const AppError = require('../../../shared/errors/AppError.js');
const { ROLES } = require('../../../shared/auth/policy/constants.js');
const { withUserLifecycleTransaction } = require('../../users/services/UserLifecycleService.js');
const { assertAdministratorsRemain } = require('../../users/services/LastAdministratorGuard.js');

class MembershipService {
    constructor({ userRepository, membershipRepository, hierarchyIntegrityService, authorizationService, centralAudit }) {
        this.userRepository = userRepository;
        this.membershipRepository = membershipRepository;
        this.hierarchyIntegrityService = hierarchyIntegrityService;
        this.authorizationService = authorizationService;
        this.centralAudit = centralAudit;
    }

    async assignRole(input, options = {}) {
        return withUserLifecycleTransaction((session) => this.assignRoleInTransaction(input, { session }), options);
    }

    async assignRoleInTransaction({ actorUserId, targetUserId, role, scope }, options) {
        if (role === ROLES.SUPER_ADMIN) {
            throw new AppError({
                statusCode: 403,
                code: 'PROTECTED_ROLE_ASSIGNMENT_REQUIRED',
                message: 'SUPER_ADMIN requires the protected administrative assignment service'
            });
        }

        const targetUser = await this.userRepository.findActiveById(targetUserId, options);
        if (!targetUser) {
            throw new AppError({ statusCode: 404, code: 'ACTIVE_USER_NOT_FOUND', message: 'Active user was not found' });
        }

        const canonicalScope = await this.resolveAssignableScope(actorUserId, role, scope, options);
        return this.createAssignment(actorUserId, targetUserId, role, canonicalScope, options);
    }

    async assignRoomRoleByPersonalNumberInTransaction({ actorUserId, personalNumber, role, scope }, options) {
        if (![ROLES.ROOM_USER, ROLES.ROOM_MANAGER].includes(role)) {
            throw new AppError({ statusCode: 422, code: 'VALIDATION_ERROR', message: 'Select a room role' });
        }

        // Check destination authority before resolving an account outside the actor's visible directory.
        const canonicalScope = await this.resolveAssignableScope(actorUserId, role, scope, options);
        const user = await this.userRepository.findByPersonalNumber(personalNumber, options);
        if (!user?.isActive) {
            throw new AppError({ statusCode: 404, code: 'ACTIVE_USER_NOT_FOUND', message: 'Active user was not found' });
        }
        return this.createAssignment(actorUserId, user._id, role, canonicalScope, options);
    }

    async resolveAssignableScope(actorUserId, role, scope, options) {
        const canonicalScope = await this.hierarchyIntegrityService.resolveScope({ role, ...scope }, options);
        const authorized = await this.authorizationService.canAssignRole(actorUserId, role, canonicalScope, options);
        if (!authorized) {
            throw new AppError({
                statusCode: 403,
                code: 'ROLE_ASSIGNMENT_FORBIDDEN',
                message: 'Actor cannot assign this role at the requested scope'
            });
        }

        return canonicalScope;
    }

    async createAssignment(actorUserId, targetUserId, role, canonicalScope, options) {
        const membership = await this.membershipRepository.create({
            userId: targetUserId,
            role,
            ...canonicalScope,
            isActive: true,
            assignedBy: actorUserId
        }, options);
        await this.centralAudit?.({ ...canonicalScope, action: 'MEMBERSHIP_GRANTED', actorUserId,
            targetType: 'MEMBERSHIP', targetId: membership._id }, options);
        return membership;
    }

    async revokeMembership(input, options = {}) {
        return withUserLifecycleTransaction((session) => this.revokeMembershipInTransaction(input, { session }), options);
    }

    async revokeMembershipInTransaction({ actorUserId, membershipId, reason }, options) {
        const membership = await this.membershipRepository.findActiveById(membershipId, options);
        if (!membership) {
            throw new AppError({ statusCode: 404, code: 'ACTIVE_MEMBERSHIP_NOT_FOUND', message: 'Active membership was not found' });
        }

        const authorized = await this.authorizationService.canManageMembership(actorUserId, membership, options);
        if (!authorized) {
            throw new AppError({ statusCode: 403, code: 'MEMBERSHIP_REVOKE_FORBIDDEN', message: 'Actor cannot revoke this membership' });
        }

        await assertAdministratorsRemain({
            user: await this.userRepository.findActiveById(membership.userId, options),
            memberships: [membership], hierarchyIntegrityService: this.hierarchyIntegrityService,
            session: options.session
        });

        const revoked = await this.membershipRepository.revoke(membershipId, {
            revokedBy: actorUserId,
            revocationReason: reason
        }, options);
        await this.centralAudit?.({ action: 'MEMBERSHIP_REVOKED', actorUserId,
            targetType: 'MEMBERSHIP', targetId: membership._id, systemId: membership.systemId,
            environmentId: membership.environmentId, subEnvironmentId: membership.subEnvironmentId,
            roomId: membership.roomId }, options);
        return revoked;
    }
}

module.exports = MembershipService;
