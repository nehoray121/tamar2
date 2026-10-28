'use strict';
const mongoose = require('mongoose');
const User = require('../models/User.js');
const AppError = require('../../../shared/errors/AppError.js');
const { hasGlobalAdministratorGrant } = require('../../../shared/auth/policy/authority.js');
const { withUserLifecycleTransaction } = require('./UserLifecycleService.js');

const fail = (code, message) => { throw new AppError({ statusCode: 409, code, message }); };

// Trusted installation-operator entry point ONLY. Deliberately absent from the
// service container, HTTP routes, identity sync and ordinary bootstrap. The
// operator must arrange refresh on every serving process (or stop all servers).
class GlobalAdministratorGrantService {
    constructor({ refreshUserAccess }) {
        if (typeof refreshUserAccess !== 'function') throw new TypeError('All-process access invalidation is required');
        this.refreshUserAccess = refreshUserAccess;
    }

    async change({ targetUserId, expectedVersion, grant, operator, reason }) {
        if (typeof targetUserId !== 'string' || !/^[a-fA-F0-9]{24}$/.test(targetUserId)
            || !Number.isSafeInteger(expectedVersion) || expectedVersion < 0
            || typeof grant !== 'boolean' || typeof operator !== 'string' || !operator.trim()
            || typeof reason !== 'string' || !reason.trim() || reason.length > 500) {
            fail('GLOBAL_GRANT_INPUT_INVALID', 'An exact account, version and recorded operator approval are required');
        }
        const result = await withUserLifecycleTransaction(async session => {
            const user = await User.findById(targetUserId).session(session).lean().exec();
            if (!user?.isActive) fail('ACTIVE_USER_NOT_FOUND', 'Global grants require an active central account');
            const current = hasGlobalAdministratorGrant(user);
            if (current === grant && (grant || !user.globalAdminGrant)) return { changed: false };
            if ((user.__v || 0) !== expectedVersion) fail('GLOBAL_GRANT_VERSION_CONFLICT', 'Account changed; review it again');
            if (!grant && current) {
                const others = await User.find({ _id: { $ne: new mongoose.Types.ObjectId(targetUserId) },
                    isActive: true, 'globalAdminGrant.version': 1 }).session(session).lean().exec();
                if (!others.some(hasGlobalAdministratorGrant)) {
                    fail('GLOBAL_GRANT_LAST_ADMIN', 'Grant a replacement before revoking the last global administrator');
                }
            }
            const update = grant ? { $set: { globalAdminGrant: {
                version: 1, grantedAt: new Date(), grantedBy: operator.trim(), reason: reason.trim()
            } }, $inc: { __v: 1 } } : { $unset: { globalAdminGrant: '' }, $inc: { __v: 1 } };
            const changed = await User.findOneAndUpdate({ _id: targetUserId, __v: expectedVersion, isActive: true },
                update, { session, runValidators: true, returnDocument: 'after' }).exec();
            if (!changed) fail('GLOBAL_GRANT_VERSION_CONFLICT', 'Account changed; review it again');
            return { changed: true };
        });
        // Also retry invalidation for an idempotent rerun after a partial transport
        // failure. The existing SocketAuthorization fence removes stale channels.
        await this.refreshUserAccess(targetUserId);
        return { ...result, targetUserId, global: grant };
    }
}

module.exports = GlobalAdministratorGrantService;
