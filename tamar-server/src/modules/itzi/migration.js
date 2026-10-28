const mongoose = require('mongoose');
const topology = require('../../infrastructure/database/topology.js');
const { connectionFor } = require('../../infrastructure/database/modelFactory.js');
const { validators } = require('./storageContract.js');
const { canonical } = require('./validation.js');
const addedCollections = Object.freeze({ management: ['integrationClients', 'intakeDirectory'], environment: ['itziRouting', 'intakeRequests', 'integrationTicketLinks', 'intakeCategories'] });
async function planItziMigration() {
    topology.loadModelCatalog();
    const environments = await connectionFor('management').collection('organizationRegistry').find({ recordKind: 'ENVIRONMENT', provisioningState: 'READY' }, { projection: { _id: 1, databaseName: 1, connectionKey: 1, schemaVersion: 1 } }).toArray();
    const targets = [{ scope: 'management', database: topology.DATABASES.management }];
    for (const row of environments) {
        if (!topology.isEnvironmentDatabaseName(row.databaseName, row._id) || row.connectionKey !== 'primary' || row.schemaVersion !== 1) throw new Error('ITZI_MIGRATION_INVALID_REGISTRY');
        targets.push({ scope: 'environment', database: row.databaseName });
    }
    const plan = [], conflicts = [];
    for (const target of targets) {
        const db = mongoose.connection.useDb(target.database, { useCache: true }).db;
        const existing = await db.listCollections({}, { nameOnly: false }).toArray();
        const indexes = topology.getIndexContracts(target.scope);
        for (const collection of addedCollections[target.scope]) {
            const prior = existing.find(row => row.name === collection), expected = indexes[collection];
            const actions = [];
            if (!prior) actions.push('CREATE_COLLECTION');
            else {
                const invalidCount = await db.collection(collection).countDocuments({ $nor: [validators[collection]] });
                if (invalidCount) conflicts.push({ database: target.database, collection, code: 'NONCONFORMING_RECORDS', count: invalidCount });
            }
            if (!prior || canonical(prior.options?.validator || {}) !== canonical(validators[collection])) actions.push('INSTALL_VALIDATOR');
            const present = prior ? await db.collection(collection).listIndexes().toArray() : [];
            for (const index of expected) {
                const previous = present.find(item => item.name === index.name);
                if (previous && (canonical(previous.key) !== canonical(index.key) || Boolean(previous.unique) !== Boolean(index.unique) || canonical(previous.partialFilterExpression || {}) !== canonical(index.partialFilterExpression || {}))) conflicts.push({ database: target.database, collection, code: 'INDEX_NAME_CONFLICT', index: index.name });
                if (!previous) {
                    if (prior && index.unique) {
                        const group = Object.fromEntries(Object.keys(index.key).map((key, i) => [`k${i}`, `$${key}`]));
                        const duplicates = await db.collection(collection).aggregate([{ $match: index.partialFilterExpression || {} }, { $group: { _id: group, count: { $sum: 1 } } }, { $match: { count: { $gt: 1 } } }, { $limit: 1 }]).toArray();
                        if (duplicates.length) conflicts.push({ database: target.database, collection, code: 'DUPLICATE_UNIQUE_KEYS', index: index.name });
                    }
                    actions.push(`CREATE_INDEX:${index.name}`);
                }
            }
            plan.push({ ...target, collection, actions, indexes: expected });
        }
    }
    return { migration: 'itzi-v2-20261026', safeToApply: !conflicts.length, conflicts, plan };
}
async function runItziMigration({ dryRun = true } = {}) {
    const result = await planItziMigration();
    if (dryRun || !result.safeToApply) return { ...result, dryRun, applied: false };
    // Preflight covers every target before the first additive DDL operation.
    // Re-running after interruption resumes safely; no drops or data rewrites.
    for (const row of result.plan) {
        const db = mongoose.connection.useDb(row.database, { useCache: true }).db;
        if (row.actions.includes('CREATE_COLLECTION')) {
            try { await db.createCollection(row.collection, { validator: validators[row.collection], validationLevel: 'strict', validationAction: 'error' }); }
            catch (error) { if (error.code !== 48) throw error; }
        }
        await db.command({ collMod: row.collection, validator: validators[row.collection], validationLevel: 'strict', validationAction: 'error' });
        if (row.indexes.length) await db.collection(row.collection).createIndexes(row.indexes);
    }
    return { ...result, dryRun: false, applied: true };
}
module.exports = { addedCollections, planItziMigration, runItziMigration };
