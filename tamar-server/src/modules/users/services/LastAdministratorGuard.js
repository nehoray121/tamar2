const AppError = require('../../../shared/errors/AppError.js');
const User = require('../models/User.js');
const OrganizationMembership = require('../../memberships/models/OrganizationMembership.js');
const { ROLES } = require('../../../shared/auth/policy/constants.js');

const adminRoles = new Set([ROLES.SUPER_ADMIN, ROLES.ENVIRONMENT_ADMIN,
    ROLES.SYSTEM_ADMIN, ROLES.ROOM_MANAGER]);

// Caller holds the account lifecycle fence. Apply the same invariant to account
// deletion, status changes and membership removal so serialization cannot leave
// a final administrator revocable by a different mutation route.
const assertAdministratorsRemain = async ({ user, memberships, hierarchyIntegrityService, session }) => {
    if (!user?.isActive) return;
    for (const membership of memberships) {
        if (!membership.isActive || !adminRoles.has(membership.role)) continue;
        if (!await hierarchyIntegrityService.isScopeOperational(membership, { session })) continue;
        const others = await OrganizationMembership.find({
            userId: { $ne: user._id }, role: membership.role,
            scopeType: membership.scopeType, scopeId: membership.scopeId, isActive: true
        }).session(session || null).lean().exec();
        const active = await User.find({
            _id: { $in: others.map((row) => row.userId) }, isActive: true
        }).select('_id').session(session || null).lean().exec();
        const activeIds = new Set(active.map((row) => String(row._id)));
        let replacement = false;
        for (const other of others) {
            if (activeIds.has(String(other.userId))
                && await hierarchyIntegrityService.isScopeOperational(other, { session })) {
                replacement = true;
                break;
            }
        }
        if (!replacement) throw new AppError({ statusCode: 403, code: 'USER_DELETE_LAST_ADMIN',
            message: 'The last effective administrator of this scope cannot be removed' });
    }
};

module.exports = { assertAdministratorsRemain };
