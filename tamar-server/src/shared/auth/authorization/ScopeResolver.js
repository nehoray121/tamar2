const { hasGlobalAdministratorGrant } = require('../policy/authority.js');
const { ROLES } = require('../policy/constants.js');
const { toIdSet } = require('../policy/validators.js');
const { sessionReads } = require('../../../infrastructure/database/sessionReads.js');
const { withActorDatabaseContext } = require('../../../infrastructure/database/modelFactory.js');

const emptyAccess = (userId) => ({
    userId: String(userId),
    isActive: false,
    global: false,
    memberships: [],
    superAdminSystemIds: [],
    systemIds: [],
    environmentIds: [],
    subEnvironmentIds: [],
    roomIds: [],
    managedRoomIds: [],
    environmentAdminRoomIds: [],
    systemAdminRoomIds: []
});

class ScopeResolver {
    constructor({ userRepository, membershipRepository, hierarchyIntegrityService }) {
        Object.assign(this, { userRepository, membershipRepository, hierarchyIntegrityService });
    }

    async resolveEffectiveAccess(userId, options = {}) {
        return withActorDatabaseContext(userId,
            () => this.resolveEffectiveAccessInContext(userId, options), options);
    }

    async resolveEffectiveAccessInContext(userId, options = {}) {
        const user = await this.userRepository.findActiveById(userId, options);
        if (!user || user.isActive !== true) return emptyAccess(userId);
        const global = hasGlobalAdministratorGrant(user);

        const stored = await this.membershipRepository.findActiveByUserId(userId, options);
        const operational = [];
        for (const membership of stored) {
            operational.push(await this.hierarchyIntegrityService.isScopeOperational(membership, options));
        }
        const memberships = stored.filter((membership, index) => operational[index]
            && membership.isActive === true && !membership.revokedAt && !membership.revokedBy
            && String(membership.userId) === String(userId));

        const systemIds = toIdSet(memberships.map((item) => item.systemId));
        const environmentIds = toIdSet(memberships.map((item) => item.environmentId));
        const subEnvironmentIds = toIdSet(memberships.map((item) => item.subEnvironmentId));
        const roomIds = toIdSet(memberships.map((item) => item.roomId));

        const directManagedRoomIds = memberships
            .filter((item) => item.role === ROLES.ROOM_MANAGER)
            .map((item) => item.roomId)
            .filter(Boolean);

        const environmentAdminEnvironmentIds = memberships
            .filter((item) => item.role === ROLES.ENVIRONMENT_ADMIN)
            .map((item) => item.environmentId)
            .filter(Boolean);

        const systemAdminSubEnvironmentIds = memberships
            .filter((item) => item.role === ROLES.SYSTEM_ADMIN)
            .map((item) => item.subEnvironmentId)
            .filter(Boolean);

        const localSuperAdminSystemIds = memberships
            .filter((item) => item.role === ROLES.SUPER_ADMIN)
            .map((item) => item.systemId)
            .filter(Boolean);

        const superAdminSystemIds = global
            ? await this.hierarchyIntegrityService.getActiveSystemIds(options)
            : localSuperAdminSystemIds;
        superAdminSystemIds.forEach(id => systemIds.add(String(id)));
        if (superAdminSystemIds.length) {
            const descendants = await this.hierarchyIntegrityService.getActiveEnvironmentIdsForSystems(superAdminSystemIds, options);
            descendants.forEach(id => environmentIds.add(String(id)));
            const subs = await this.hierarchyIntegrityService.getActiveSubEnvironmentIdsForEnvironments(descendants, options);
            subs.forEach(id => subEnvironmentIds.add(String(id)));
        }

        const environmentAdminRoomIds = new Set();
        if (environmentAdminEnvironmentIds.length) {
            const [descendantSubEnvironments, descendantRooms] = await sessionReads([
                () => this.hierarchyIntegrityService.getActiveSubEnvironmentIdsForEnvironments(
                    environmentAdminEnvironmentIds,
                    options
                ),
                () => this.hierarchyIntegrityService.getActiveRoomIdsForEnvironments(
                    environmentAdminEnvironmentIds,
                    options
                )
            ], options);

            descendantSubEnvironments.forEach((id) => subEnvironmentIds.add(String(id)));
            descendantRooms.forEach((id) => {
                roomIds.add(String(id));
                environmentAdminRoomIds.add(String(id));
            });
        }

        const systemAdminRoomIds = new Set();
        if (systemAdminSubEnvironmentIds.length) {
            const descendants = await this.hierarchyIntegrityService.getActiveRoomIdsForSubEnvironments(
                systemAdminSubEnvironmentIds,
                options
            );
            descendants.forEach((id) => {
                roomIds.add(String(id));
                systemAdminRoomIds.add(String(id));
            });
        }

        const superAdminRoomIds = new Set();
        if (superAdminSystemIds.length) {
            const descendants = await this.hierarchyIntegrityService.getActiveRoomIdsForSystems(
                superAdminSystemIds,
                options
            );
            descendants.forEach((id) => { roomIds.add(String(id)); superAdminRoomIds.add(String(id)); });
        }

        const managedRoomIds = new Set([
            ...directManagedRoomIds.map(String),
            ...superAdminRoomIds,
            ...environmentAdminRoomIds,
            ...systemAdminRoomIds
        ]);

        return {
            userId: String(userId),
            isActive: true,
            global,
            superAdminSystemIds: [...new Set(superAdminSystemIds.map(String))],
            memberships,
            systemIds: [...systemIds],
            environmentIds: [...environmentIds],
            subEnvironmentIds: [...subEnvironmentIds],
            roomIds: [...roomIds],
            managedRoomIds: [...managedRoomIds],
            environmentAdminRoomIds: [...environmentAdminRoomIds],
            systemAdminRoomIds: [...systemAdminRoomIds]
        };
    }

    async getActiveMemberships(userId, options = {}) {
        return (await this.resolveEffectiveAccess(userId, options)).memberships;
    }

    async getAccessibleEnvironmentIds(userId) {
        return (await this.resolveEffectiveAccess(userId)).environmentIds;
    }

    async getAccessibleSubEnvironmentIds(userId) {
        return (await this.resolveEffectiveAccess(userId)).subEnvironmentIds;
    }

    async getAccessibleRoomIds(userId) {
        return (await this.resolveEffectiveAccess(userId)).roomIds;
    }

    async hasRoleAtScope(userId, role, scopeType, scopeId) {
        return (await this.getActiveMemberships(userId)).some((item) => (
            item.role === role
            && item.scopeType === scopeType
            && String(item.scopeId) === String(scopeId)
        ));
    }
}

module.exports = ScopeResolver;
