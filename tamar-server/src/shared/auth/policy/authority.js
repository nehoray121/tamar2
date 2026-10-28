const { ROLES, SCOPE_TYPES } = require('./constants.js');

// Only persisted central-user state can establish installation authority. This
// function must never be called with JWT claims or a client permission DTO.
const hasGlobalAdministratorGrant = (user) => {
    const grant = user?.globalAdminGrant;
    return user?.isActive === true && grant?.version === 1
        && grant.grantedAt instanceof Date && Number.isFinite(grant.grantedAt.getTime())
        && typeof grant.grantedBy === 'string' && grant.grantedBy.trim().length > 0
        && typeof grant.reason === 'string' && grant.reason.trim().length > 0
        && !grant.revokedAt;
};

// Coverage and role are taken from the same effective grant. systemIds is a
// visibility union and must never be used to establish local admin authority.
const superAdminSystemIds = (access) => [...new Set((access?.memberships || [])
    .filter(m => m.role === ROLES.SUPER_ADMIN && m.scopeType === SCOPE_TYPES.SYSTEM
        && m.systemId && String(m.scopeId) === String(m.systemId))
    .map(m => String(m.systemId)))];
const hasSystemAuthority = (access, systemId) => Boolean(access?.isActive && systemId
    && (access.global === true || superAdminSystemIds(access).includes(String(systemId))));

module.exports = { hasGlobalAdministratorGrant, hasSystemAuthority, superAdminSystemIds };
