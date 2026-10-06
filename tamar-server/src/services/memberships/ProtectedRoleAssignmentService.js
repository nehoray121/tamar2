const AppError = require('../../errors/AppError.js');
const { ROLES, SCOPE_TYPES } = require('../../domain/access/constants.js');
const { withUserLifecycleTransaction } = require('../users/UserLifecycleService.js');

class ProtectedRoleAssignmentService {
    constructor({ userRepository, membershipRepository, scopeResolver, hierarchyIntegrityService, centralAudit }) {
        this.userRepository = userRepository;
        this.membershipRepository = membershipRepository;
        this.scopeResolver = scopeResolver;
        this.hierarchyIntegrityService = hierarchyIntegrityService;
        this.centralAudit = centralAudit;
    }

    async assignSuperAdmin(input, options = {}) {
        return withUserLifecycleTransaction((session) => this.assignSuperAdminInTransaction(input, { session }), options);
    }

    async assignSuperAdminInTransaction({ actorUserId, targetUserId, systemId }, options) {
        const actorAccess = await this.scopeResolver.resolveEffectiveAccess(actorUserId, options);
        if (!actorAccess.isActive || !actorAccess.global || !actorAccess.systemIds.includes(String(systemId))) {
            throw new AppError({
                statusCode: 403,
                code: 'SUPER_ADMIN_ASSIGNMENT_FORBIDDEN',
                message: 'Only an authenticated SUPER_ADMIN for this System may assign SUPER_ADMIN'
            });
        }

        const targetUser = await this.userRepository.findActiveById(targetUserId, options);
        if (!targetUser) {
            throw new AppError({ statusCode: 404, code: 'ACTIVE_USER_NOT_FOUND', message: 'Active user was not found' });
        }

        const canonicalScope = await this.hierarchyIntegrityService.resolveScope({
            role: ROLES.SUPER_ADMIN,
            scopeType: SCOPE_TYPES.SYSTEM,
            scopeId: systemId,
            systemId
        }, options);

        const membership = await this.membershipRepository.create({
            userId: targetUserId,
            role: ROLES.SUPER_ADMIN,
            ...canonicalScope,
            isActive: true,
            assignedBy: actorUserId
        }, options);
        await this.centralAudit?.({ ...canonicalScope, action: 'MEMBERSHIP_GRANTED', actorUserId,
            targetType: 'MEMBERSHIP', targetId: membership._id }, options);
        return membership;
    }
}

module.exports = ProtectedRoleAssignmentService;
