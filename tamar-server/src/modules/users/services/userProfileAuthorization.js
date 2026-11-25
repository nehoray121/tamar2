const { ROLES } = require('../../../shared/auth/policy/constants.js');
const { canManage } = require('./UserDeletionService.js');

const profileRoles = new Set([ROLES.SUPER_ADMIN, ROLES.ENVIRONMENT_ADMIN, ROLES.SYSTEM_ADMIN]);

const canEditUserProfile = (access, account, memberships) => {
    if (!access?.isActive) return false;
    if (access.global === true) return true;
    if (account?.globalAdminGrant || !memberships?.length) return false;
    // Each target scope needs a grant that supplies BOTH profile authority and coverage.
    const profileAccess = { ...access, memberships: (access.memberships || []).filter(m => profileRoles.has(m.role)) };
    return memberships.every(membership => canManage(profileAccess, membership));
};

module.exports = { canEditUserProfile };
