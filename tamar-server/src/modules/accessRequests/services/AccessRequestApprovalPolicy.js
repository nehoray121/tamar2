const { canReviewRequest } = require('../../../shared/auth/policy/reviewAuthority.js');
const AppError = require('../../../shared/errors/AppError.js');
const { ROLES } = require('../../../shared/auth/policy/constants.js');
const {
    assertApprovedRoleNotHigher,
    assertRequestRoleScopeCompatibility
} = require('../../../shared/auth/policy/validators.js');

const forbidden = (
    message = 'Reviewer is not authorized for this Access Request'
) => new AppError({
    statusCode: 403,
    code: 'ACCESS_REQUEST_REVIEW_FORBIDDEN',
    message
});

const sameId = (left, right) => String(left ?? '') === String(right ?? '');

class AccessRequestApprovalPolicy {
    constructor({ scopeResolver, hierarchyIntegrityService }) {
        this.scopeResolver = scopeResolver;
        this.hierarchyIntegrityService = hierarchyIntegrityService;
    }

    async assertCanReviewTarget(reviewerAccess, accessRequest, options = {}) {
        assertRequestRoleScopeCompatibility(accessRequest.requestedRole, accessRequest.requestedScopeType);
        await this.hierarchyIntegrityService.resolveScope({
            role: accessRequest.requestedRole, scopeType: accessRequest.requestedScopeType,
            scopeId: accessRequest.requestedScopeId, systemId: accessRequest.systemId,
            environmentId: accessRequest.environmentId, subEnvironmentId: accessRequest.subEnvironmentId,
            roomId: accessRequest.roomId
        }, options);
        this.assertReviewerAuthority(reviewerAccess, accessRequest);
    }

    assertReviewerAuthority(reviewerAccess, accessRequest) {
        if (!reviewerAccess.isActive) throw forbidden('Inactive reviewer cannot review Access Requests');
        if (!canReviewRequest(reviewerAccess, accessRequest)) {
            if ([ROLES.ENVIRONMENT_ADMIN, ROLES.SYSTEM_ADMIN].includes(accessRequest.requestedRole)) {
                throw forbidden(`${accessRequest.requestedRole} requests require SUPER_ADMIN approval`);
            }
            throw forbidden();
        }
    }

    async assertCanReview({
        reviewerUserId,
        accessRequest,
        approvedRole,
        approvedScope
    }, options = {}) {
        assertRequestRoleScopeCompatibility(
            accessRequest.requestedRole,
            accessRequest.requestedScopeType
        );
        assertRequestRoleScopeCompatibility(approvedRole, approvedScope.scopeType);
        assertApprovedRoleNotHigher(accessRequest.requestedRole, approvedRole);

        const canonicalApprovedScope = await this.hierarchyIntegrityService.resolveScope({
            role: approvedRole,
            scopeType: approvedScope.scopeType,
            scopeId: approvedScope.scopeId,
            systemId: approvedScope.systemId,
            environmentId: approvedScope.environmentId,
            subEnvironmentId: approvedScope.subEnvironmentId,
            roomId: approvedScope.roomId
        }, options);

        // Revalidate the request's own canonical lineage, including rejection and
        // role downgrades; a stale/forged parent must not select another grant.
        await this.hierarchyIntegrityService.resolveScope({
            role: accessRequest.requestedRole, scopeType: accessRequest.requestedScopeType,
            scopeId: accessRequest.requestedScopeId, systemId: accessRequest.systemId,
            environmentId: accessRequest.environmentId, subEnvironmentId: accessRequest.subEnvironmentId,
            roomId: accessRequest.roomId
        }, options);

        this.assertDecisionIsWithinRequest(
            accessRequest,
            approvedRole,
            canonicalApprovedScope
        );

        const reviewerAccess = await this.scopeResolver.resolveEffectiveAccess(
            reviewerUserId,
            options
        );
        this.assertReviewerAuthority(reviewerAccess, accessRequest);
        return canonicalApprovedScope;
    }

    assertDecisionIsWithinRequest(accessRequest, approvedRole, approvedScope) {
        if (accessRequest.requestedRole === ROLES.ENVIRONMENT_ADMIN) {
            if (approvedRole === ROLES.ENVIRONMENT_ADMIN) {
                if (!sameId(approvedScope.scopeId, accessRequest.requestedScopeId)) {
                    throw forbidden(
                        'ENVIRONMENT_ADMIN approval must remain on the requested environment'
                    );
                }
                return;
            }

            if (!sameId(
                approvedScope.environmentId,
                accessRequest.requestedScopeId
            )) {
                throw forbidden(
                    'Lower role must belong to the requested environment'
                );
            }
            return;
        }

        if (accessRequest.requestedRole === ROLES.SYSTEM_ADMIN) {
            if (approvedRole === ROLES.SYSTEM_ADMIN) {
                if (!sameId(
                    approvedScope.scopeId,
                    accessRequest.requestedScopeId
                )) {
                    throw forbidden(
                        'SYSTEM_ADMIN approval must remain on the requested sub-environment'
                    );
                }
                return;
            }

            if (!sameId(
                approvedScope.subEnvironmentId,
                accessRequest.requestedScopeId
            )) {
                throw forbidden(
                    'Lower room role must belong to the requested sub-environment'
                );
            }
            return;
        }

        if (!sameId(approvedScope.scopeId, accessRequest.requestedScopeId)) {
            throw forbidden(
                'Room request cannot be moved to another room during approval'
            );
        }
    }
}

module.exports = AccessRequestApprovalPolicy;
