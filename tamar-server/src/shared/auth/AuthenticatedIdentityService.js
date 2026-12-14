const AppError = require('../errors/AppError.js');
const { ROLES } = require('./policy/constants.js');
const { sessionReads } = require('../../infrastructure/database/sessionReads.js');
const { isPersonalNumberIdentity } = require('./PersonalNumberIdentityService.js');
const { isSessionIdentity } = require('./PersonalNumberSessionService.js');
const { isUserIdentifier } = require('./userIdentifier.js');

const conflict = () => new AppError({
    statusCode: 403,
    code: 'IDENTITY_BINDING_CONFLICT',
    message: 'The verified identity cannot be bound to this Tamar user'
});

class AuthenticatedIdentityService {
    constructor({
        userRepository,
        accessRequestRepository,
        scopeResolver,
        personalNumberService,
        sharePointCompatibility = false
    }) {
        Object.assign(this, {
            userRepository,
            accessRequestRepository,
            scopeResolver,
            personalNumberService,
            sharePointCompatibility
        });
    }

    async logout(auth) {
        if (isPersonalNumberIdentity(auth)) {
            // There is no server credential/session in this explicitly selected mode.
            return { loggedOut: true, serverSessionEnded: false, identityAssurance: 'client-asserted' };
        }
        await this.userRepository.revokeAccessSession(auth);
        this.onSessionRevoked?.(auth.sessionRevocationKey);
        return { loggedOut: true, serverSessionEnded: true };
    }

    assertClaimedPersonalNumber(auth, claimedPersonalNumber) {
        // The SharePoint UserName submitted by the browser must agree with the
        // verified claim in production before any account can be resolved.
        if (!isUserIdentifier(claimedPersonalNumber)) {
            throw new AppError({
                statusCode: 401,
                code: 'PERSONAL_NUMBER_INVALID',
                message: 'A nonempty user-identifier String is required'
            });
        }
        if (claimedPersonalNumber !== auth?.personalNumber) {
            throw new AppError({
                statusCode: 403,
                code: isPersonalNumberIdentity(auth) ? 'PERSONAL_NUMBER_ASSERTION_MISMATCH' : 'IDENTITY_PERSONAL_NUMBER_MISMATCH',
                message: isPersonalNumberIdentity(auth)
                    ? 'The body personal number does not match the request header assertion'
                    : 'The supplied personal number does not match the authenticated identity'
            });
        }
    }

    async resolveUser(auth, { bindIfUnbound = true, session } = {}) {
        if (isSessionIdentity(auth)) {
            await this.userRepository.assertIdentitySessionCurrent(auth, { session });
            const user = await this.userRepository.findById(auth.subject, { session, includeIdentityProtection: true });
            if (!user) throw new AppError({ statusCode: 403, code: 'USER_NOT_PROVISIONED', message: 'The authenticated user is not registered in Tamar' });
            if (!user.isActive) throw new AppError({ statusCode: 403, code: 'USER_DISABLED', message: 'The authenticated user is disabled in Tamar' });
            if (!isUserIdentifier(user.personalNumber)
                || this.personalNumberService.sessionAccountKey(user.personalNumber) !== auth.accountKey) throw conflict();
            return user;
        }
        if (auth.authenticationMode === 'windows') {
            // The IIS proof owns the SID/number association. Existing Tamar external bindings
            // belong to their respective providers and must survive this lookup.
            await require('./AccessSessionRevocation.js').assertAccessSessionCurrent(auth, { session });
            return this.userRepository.findByPersonalNumber(auth.personalNumber, { session, includeIdentityProtection: true });
        }
        if (isPersonalNumberIdentity(auth)) {
            // Lookup only: never bind an unverified assertion to an external provider,
            // and never reuse token/session revocation as a claim of identity proof.
            const personalNumber = this.personalNumberService.normalize(auth.personalNumber);
            return this.userRepository.findByPersonalNumber(personalNumber, { session, includeIdentityProtection: true });
        }
        await this.userRepository.assertIdentitySessionCurrent?.(auth, { session });
        const [byNumber, byExternalIdentity] = await sessionReads([
            () => this.userRepository.findByPersonalNumber(
                auth.personalNumber,
                { session, includeIdentityProtection: true }
            ),
            () => this.userRepository.findByExternalIdentity(
                auth.provider,
                auth.subject,
                { session, includeIdentityProtection: true }
            )
        ], { session });
        if (byNumber && byExternalIdentity
            && String(byNumber._id) !== String(byExternalIdentity._id)) {
            throw conflict();
        }

        const user = byNumber || byExternalIdentity;
        if (!user) return null;
        if (user.personalNumber !== auth.personalNumber) {
            throw conflict();
        }

        const binding = user.externalIdentity;
        if (binding?.provider || binding?.subject) {
            if (binding.provider !== auth.provider || binding.subject !== auth.subject) {
                throw conflict();
            }
            return user;
        }

        if (!bindIfUnbound) throw conflict();
        try {
            const bound = await this.userRepository.bindExternalIdentity(
                user._id,
                auth,
                { session }
            );
            if (!bound) throw conflict();
            return bound;
        } catch {
            throw conflict();
        }
    }

    safeIdentity(auth) {
        return {
            displayName: auth.displayName,
            email: auth.email,
            personalNumberMasked: this.personalNumberService.mask(
                auth.personalNumber
            )
        };
    }

    safeAccessRequest(request) {
        return {
            id: String(request._id),
            requestType: request.requestType,
            requestedRole: request.requestedRole,
            requestedScopeType: request.requestedScopeType,
            requestedScopeId: String(request.requestedScopeId),
            status: request.status,
            createdAt: request.createdAt
        };
    }

    safeMembership(membership) {
        return {
            id: String(membership._id),
            role: membership.role,
            scopeType: membership.scopeType,
            scopeId: String(membership.scopeId),
            systemId: String(membership.systemId),
            environmentId: membership.environmentId
                ? String(membership.environmentId)
                : null,
            subEnvironmentId: membership.subEnvironmentId
                ? String(membership.subEnvironmentId)
                : null,
            roomId: membership.roomId ? String(membership.roomId) : null
        };
    }

    hierarchyCapabilities(memberships, access = {}) {
        const superAdminSystemIds = access.global ? access.systemIds : memberships
            .filter((membership) => membership.role === ROLES.SUPER_ADMIN)
            .map((membership) => membership.systemId);

        const environmentAdminEnvironmentIds = memberships
            .filter((membership) => (
                membership.role === ROLES.ENVIRONMENT_ADMIN
            ))
            .map((membership) => membership.environmentId)
            .filter(Boolean);

        const systemAdminSubEnvironmentIds = memberships
            .filter((membership) => membership.role === ROLES.SYSTEM_ADMIN)
            .map((membership) => membership.subEnvironmentId)
            .filter(Boolean);

        const roomManagerSubEnvironmentIds = memberships
            .filter((membership) => membership.role === ROLES.ROOM_MANAGER)
            .map((membership) => membership.subEnvironmentId)
            .filter(Boolean);

        return {
            canCreateEnvironment: superAdminSystemIds.length > 0,
            canCreateSubEnvironment: (
                superAdminSystemIds.length > 0
                || environmentAdminEnvironmentIds.length > 0
            ),
            canCreateRoom: access.global || memberships.some((membership) => (
                [ROLES.SUPER_ADMIN, ROLES.ENVIRONMENT_ADMIN, ROLES.SYSTEM_ADMIN].includes(membership.role)
            )),
            superAdminSystemIds: [...new Set(superAdminSystemIds)],
            environmentAdminEnvironmentIds: [
                ...new Set(environmentAdminEnvironmentIds)
            ],
            systemAdminSubEnvironmentIds: [
                ...new Set(systemAdminSubEnvironmentIds)
            ],
            roomManagerSubEnvironmentIds: [
                ...new Set(roomManagerSubEnvironmentIds)
            ]
        };
    }

    async getAuthenticationState(auth) {
        const state = await this.getAccountAccessState(auth);
        if (!isPersonalNumberIdentity(auth)) {
            return isSessionIdentity(auth) || ['windows', 'sharepoint_session'].includes(auth?.authenticationMode)
                ? { ...state, authenticationMode: auth.authenticationMode } : state;
        }
        return {
            ...state,
            identityAssurance: 'client-asserted',
            ...(this.sharePointCompatibility ? { authenticationMode: 'sharepoint_personal_number' } : {})
        };
    }

    async getAccountAccessState(auth) {
        const user = await this.resolveUser(auth);
        if (user && !user.isActive) {
            throw new AppError({
                statusCode: 403,
                code: 'USER_DISABLED',
                message: 'The authenticated user is disabled in Tamar'
            });
        }

        if (user) {
            const effectiveAccess = await this.scopeResolver.resolveEffectiveAccess(
                user._id
            );
            if (effectiveAccess.global || effectiveAccess.memberships.length > 0) {
                const memberships = effectiveAccess.memberships.map(
                    (membership) => this.safeMembership(membership)
                );
                const safeEffectiveAccess = {
                    global: effectiveAccess.global,
                    systemIds: effectiveAccess.systemIds,
                    environmentIds: effectiveAccess.environmentIds,
                    subEnvironmentIds: effectiveAccess.subEnvironmentIds,
                    roomIds: effectiveAccess.roomIds,
                    managedRoomIds: effectiveAccess.managedRoomIds
                };

                const managerRoles = [
                    ROLES.ROOM_MANAGER,
                    ROLES.SYSTEM_ADMIN,
                    ROLES.ENVIRONMENT_ADMIN,
                    ROLES.SUPER_ADMIN
                ];

                return {
                    status: 'AUTHORIZED',
                    user: {
                        id: String(user._id),
                        ...(auth.authenticationMode === 'windows' || isSessionIdentity(auth) ? { personalNumber: user.personalNumber } : {}),
                        ...this.safeIdentity({
                            ...auth,
                            displayName: user.displayName,
                            email: user.email
                        })
                    },
                    memberships,
                    effectiveAccess: safeEffectiveAccess,
                    capabilities: {
                        globalAdministration: effectiveAccess.global,
                        reviewAccessRequests: effectiveAccess.global || memberships.some((membership) => (
                            managerRoles.includes(membership.role)
                        )),
                        manageSystem: effectiveAccess.global || memberships.some(m => m.role === ROLES.SUPER_ADMIN),
                        organizationHierarchy: this.hierarchyCapabilities(memberships, effectiveAccess)
                    }
                };
            }
        }

        const pending = await this.accessRequestRepository
            .findCurrentPendingForIdentity({
                provider: auth.provider,
                subject: auth.subject,
                ...(isPersonalNumberIdentity(auth) ? { identityAssurance: auth.identityAssurance, personalNumber: auth.personalNumber } : {}),
                requesterUserId: user?._id
            });
        if (pending) {
            return {
                status: 'ACCESS_REQUEST_PENDING',
                accessRequest: this.safeAccessRequest(pending)
            };
        }

        if (!user) {
            return {
                status: 'ACCESS_REQUIRED',
                reason: 'USER_NOT_PROVISIONED',
                identity: this.safeIdentity(auth)
            };
        }

        return {
            status: 'ACCESS_REQUIRED',
            reason: 'NO_ACTIVE_MEMBERSHIPS',
            user: {
                id: String(user._id),
                ...(isSessionIdentity(auth) ? { personalNumber: user.personalNumber } : {}),
                ...this.safeIdentity({
                    ...auth,
                    displayName: user.displayName,
                    email: user.email
                })
            }
        };
    }
}

module.exports = AuthenticatedIdentityService;
module.exports.identityBindingConflict = conflict;
