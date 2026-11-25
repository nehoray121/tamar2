// Explicit registry of existing application index contracts. createIndexes
// adds/verifies declarations; unlike syncIndexes it never drops other indexes.
const requiredModels = [
    require('../../modules/learning/LearningProgress.js'),
    require('../../modules/settings/models/OrganizationSetting.js'),
    require('../../modules/users/models/User.js'),
    require('../../modules/users/models/DeletedUserIdentity.js'),
    require('../../modules/users/models/RevokedAccessSession.js'),
    require('../../modules/users/models/UserLifecycleLock.js'),
    require('../../modules/users/models/UserDeletionReceipt.js'),
    require('../../modules/memberships/models/OrganizationMembership.js'),
    require('../../modules/accessRequests/models/AccessRequest.js'),
    require('../../modules/organization/models/System.js'),
    require('../../modules/organization/models/Environment.js'),
    require('../../modules/organization/models/SubEnvironment.js'),
    require('../../modules/organization/models/Room.js'),
    require('../../modules/tickets/models/Ticket.js'),
    require('../../modules/tickets/models/TicketSequence.js'),
    require('../../modules/tickets/models/TicketNumberReservation.js'),
    require('../../modules/tickets/models/TicketAssignment.js'),
    require('../../modules/tickets/models/TicketHistory.js'),
    require('../../modules/tickets/transfers/models/TicketTransfer.js'),
    require('../../modules/tickets/messages/models/TicketMessage.js'),
    require('../../modules/tickets/boards/models/TicketBoardCategory.js'),
    require('../../modules/tickets/boards/models/TicketBoardItemState.js'),
    ...Object.values(require('../../modules/itzi/models.js'))
];

const ensureRequiredIndexes = async () => {
    for (const model of requiredModels) {
        if (require('./modelFactory.js').definitions.get(model.modelName)?.database === 'environment') continue;
        try {
            await model.createIndexes();
        } catch (error) {
            // MongoDB errors may contain real duplicate key values. Report
            // only the collection, expected index names and numeric code.
            const names = model.schema.indexes().map(([, options]) => options.name).filter(Boolean);
            const failure = new Error(
                `Required indexes for ${model.collection.collectionName} could not be provisioned `
                + `(MongoDB code ${Number(error.code) || 'unknown'}; indexes: ${names.join(', ')}). `
                + 'Inspect duplicate records or incompatible indexes and perform a controlled migration. '
                + 'No records or existing indexes were deleted.'
            );
            failure.code = 'REQUIRED_INDEX_PROVISION_FAILED';
            failure.collection = model.collection.collectionName;
            failure.mongoCode = Number(error.code) || null;
            throw failure;
        }
    }
    try {
        await require('../../modules/users/models/UserLifecycleLock.js').updateOne(
            { _id: 'accounts' }, { $setOnInsert: { revision: 0 } }, { upsert: true, maxTimeMS: 10000 }
        ).exec();
    } catch (error) { if (error?.code !== 11000) throw error; }
};

module.exports = { ensureRequiredIndexes, requiredModels };
