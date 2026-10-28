const { ROLES, SCOPE_TYPES, REQUESTABLE_ROLES, ROLE_SCOPE_TYPES } = require('./constants.js');
const { superAdminSystemIds } = require('./authority.js');

const sameId = (left, right) => left != null && right != null && String(left) === String(right);
const REVIEWABLE_ROLES = Object.freeze({
    [ROLES.SUPER_ADMIN]: REQUESTABLE_ROLES,
    [ROLES.ENVIRONMENT_ADMIN]: Object.freeze([ROLES.ROOM_USER, ROLES.ROOM_MANAGER]),
    [ROLES.SYSTEM_ADMIN]: Object.freeze([ROLES.ROOM_USER, ROLES.ROOM_MANAGER]),
    [ROLES.ROOM_MANAGER]: Object.freeze([ROLES.ROOM_USER])
});

// These grants are consumed by both the decision policy and the reviewer query.
// Each role stays attached to its own canonical effective membership lineage.
const reviewGrants = (access) => {
    if (!access?.isActive) return [];
    if (access.global === true) return [{ scope: {}, roles: REQUESTABLE_ROLES }];
    const grants = superAdminSystemIds(access).map(systemId => ({
        scope: { systemId }, roles: REQUESTABLE_ROLES
    }));
    for (const membership of access.memberships || []) {
        const { role, scopeType, scopeId, systemId, environmentId, subEnvironmentId, roomId } = membership;
        if (!systemId || !environmentId || scopeType !== ROLE_SCOPE_TYPES[role]) continue;
        const scope = { systemId: String(systemId), environmentId: String(environmentId) };
        if (role === ROLES.ENVIRONMENT_ADMIN && sameId(scopeId, environmentId)) {
            grants.push({ scope, roles: REVIEWABLE_ROLES[role] });
        } else if (role === ROLES.SYSTEM_ADMIN && subEnvironmentId && sameId(scopeId, subEnvironmentId)) {
            grants.push({ scope: { ...scope, subEnvironmentId: String(subEnvironmentId) }, roles: REVIEWABLE_ROLES[role] });
        } else if (role === ROLES.ROOM_MANAGER && subEnvironmentId && roomId && sameId(scopeId, roomId)) {
            grants.push({ scope: { ...scope, subEnvironmentId: String(subEnvironmentId), roomId: String(roomId) }, roles: REVIEWABLE_ROLES[role] });
        }
    }
    return [...new Map(grants.map(grant => [JSON.stringify(grant), grant])).values()];
};

const canReviewRequest = (access, request) => REQUESTABLE_ROLES.includes(request.requestedRole)
    && request.requestedScopeType === ROLE_SCOPE_TYPES[request.requestedRole]
    && reviewGrants(access).some(grant => grant.roles.includes(request.requestedRole)
        && Object.entries(grant.scope).every(([key, value]) => sameId(request[key], value)));

const reviewQueryClauses = (access) => reviewGrants(access).map(({ scope, roles }) => ({
    ...scope,
    $or: roles.map(role => ({ requestedRole: role, requestedScopeType: ROLE_SCOPE_TYPES[role] }))
}));

module.exports = { canReviewRequest, reviewQueryClauses, REVIEWABLE_ROLES };
