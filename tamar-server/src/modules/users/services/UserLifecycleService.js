const mongoose = require('mongoose');
const UserLifecycleLock = require('../models/UserLifecycleLock.js');
const AppError = require('../../../shared/errors/AppError.js');
const { getDatabaseContext, withDatabaseContext } = require('../../../infrastructure/database/modelFactory.js');

async function lockUserLifecycle(session) {
    if (!session) throw new Error('Account lifecycle mutations require a transaction');
    await UserLifecycleLock.findOneAndUpdate(
        { _id: 'accounts' }, { $inc: { revision: 1 } },
        { upsert: true, session, returnDocument: 'after', maxTimeMS: 10000 }
    ).exec();
}

async function withUserLifecycleTransaction(work, { session } = {}) {
    if (session) {
        await lockUserLifecycle(session);
        return work(session);
    }
    // Bootstrap outside the transaction: a concurrent first insert must not be
    // misreported as a duplicate account or leave a transaction already aborted.
    try {
        await UserLifecycleLock.updateOne({ _id: 'accounts' },
            { $setOnInsert: { revision: 0 } }, { upsert: true, maxTimeMS: 10000 }).exec();
    } catch (error) { if (error?.code !== 11000) throw error; }
    const ownedSession = await mongoose.startSession();
    try {
        let result;
        await ownedSession.withTransaction(async () => {
            await lockUserLifecycle(ownedSession);
            const context = getDatabaseContext();
            // A retry has a new snapshot. Reuse routing and lineage reads only
            // within this attempt, never from an earlier aborted attempt.
            result = context
                ? await withDatabaseContext({ ...context, session: ownedSession }, () => work(ownedSession))
                : await work(ownedSession);
        }, { readConcern: { level: 'snapshot' }, writeConcern: { w: 'majority' },
            // Driver 7 CSOT adds maxTimeMS to transactional getMore, which MongoDB
            // rejects for ordinary cursors. Keep the driver's bounded transaction
            // retry window and the explicit lock/commit limits without enabling CSOT.
            maxCommitTimeMS: 10000 });
        return result;
    } catch (error) {
        if (error?.code === 20 || /Transaction numbers are only allowed/u.test(error?.message || '')) {
            throw new AppError({ statusCode: 503, code: 'USER_TRANSACTION_UNAVAILABLE',
                message: 'User changes require a MongoDB replica set transaction', cause: error });
        }
        throw error;
    } finally {
        await ownedSession.endSession();
    }
}

module.exports = { lockUserLifecycle, withUserLifecycleTransaction };
