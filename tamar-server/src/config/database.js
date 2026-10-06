const mongoose = require('mongoose');
const { ensureRequiredIndexes } = require('./requiredIndexes.js');
const { connectionFor, prepareTopology } = require('../persistence/modelFactory.js');

let listenersRegistered = false;

const registerConnectionLogging = (logger) => {
    if (listenersRegistered) return;
    listenersRegistered = true;

    mongoose.connection.on('connected', () => logger.info('mongodb.connected'));
    mongoose.connection.on('disconnected', () => logger.warn('mongodb.disconnected'));
    mongoose.connection.on('reconnected', () => logger.info('mongodb.reconnected'));
    mongoose.connection.on('error', (error) => logger.error('mongodb.connection_error', { error }));
};

const connectToDatabase = async (config, logger) => {
    if(config.mongodbDatabase!=='tamar_management')throw Object.assign(new Error('Explicit multi-database configuration is required. Rehearse migration before approving normal-database cutover.'),{code:'MULTI_DB_CONFIGURATION_REQUIRED'});
    registerConnectionLogging(logger);
    mongoose.set('autoIndex', false);
    mongoose.set('strictQuery', true);

    await mongoose.connect(config.mongodbUri, {
        dbName: config.mongodbDatabase,
        autoIndex: false,
        serverSelectionTimeoutMS: 8_000,
        maxPoolSize: 10
    });

    const runtime = connectionFor('management').collection('runtime');
    const operation = await runtime.findOne({ _id: 'migration:owner', recordKind: 'MIGRATION' });
    if (operation && operation.phase !== 'CUTOVER_READY') throw Object.assign(new Error('Migrated target is not ready for application writes'), { code: 'MIGRATION_NOT_READY' });
    if (operation) {
        const now = new Date();
        const accepted = operation.targetWritesAccepted === true;
        const changed = await runtime.updateOne({
            _id: operation._id, recordKind: 'MIGRATION', phase: 'CUTOVER_READY',
            targetWritesAccepted: accepted ? true : { $ne: true },
            $or: [{ owner: { $exists: false } }, { owner: null }, { owner: '' }, { leaseUntil: { $lte: now } }]
        }, { $set: { targetWritesAccepted: true, lastApplicationStartAt: now, ...(!accepted ? { targetWritesAcceptedAt: now } : {}) } });
        if (changed.matchedCount !== 1) throw Object.assign(new Error('Migration state changed or an active migration lease prevents application startup'), { code: 'MIGRATION_STARTUP_CONFLICT' });
    }
    // The durable acceptance boundary is claimed before any startup DDL/writes;
    // CLI phases can no longer replace pre-write receipts or allow rollback.
    await prepareTopology();
    await ensureRequiredIndexes();
    // An existing local database must be explicitly finalized before startup.
    // This check validates the one current contract; it never repairs data.
    const invalidIdentity = await connectionFor('users').db.collection('users').findOne({
        $or: [{ personalNumber: { $not: { $type: 'string' } } }, { personalNumber: '' }]
    }, { projection: { _id: 1 } });
    if (invalidIdentity) {
        throw Object.assign(new Error('Users require canonical String identities. Run the explicit local database transition before starting Tamar.'), { code: 'CANONICAL_IDENTITY_REQUIRED' });
    }
    logger.info('mongodb.ready', { database: config.mongodbDatabase });
};

const disconnectFromDatabase = async () => {
    if (mongoose.connection.readyState !== 0) {
        await mongoose.disconnect();
    }
};

const isDatabaseReady = () => mongoose.connection.readyState === 1;

const pingDatabase = async () => {
    if (!isDatabaseReady() || !mongoose.connection.db) return false;
    try {
        const result = await mongoose.connection.db.admin().command({ ping: 1 });
        return result?.ok === 1;
    } catch {
        return false;
    }
};

module.exports = { connectToDatabase, disconnectFromDatabase, isDatabaseReady, pingDatabase };
