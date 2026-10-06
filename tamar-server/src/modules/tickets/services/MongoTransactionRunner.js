const mongoose = require('mongoose');
const { getDatabaseContext, withDatabaseContext } = require('../../../persistence/modelFactory.js');

class MongoTransactionRunner {
    async run(work) {
        const session = await mongoose.startSession();
        try {
            let result;
            const parentContext = getDatabaseContext() || {};
            await session.withTransaction(async () => {
                result = await withDatabaseContext({ ...parentContext, session }, () => work(session));
            });
            return result;
        } finally {
            await session.endSession();
        }
    }
}

module.exports = MongoTransactionRunner;
