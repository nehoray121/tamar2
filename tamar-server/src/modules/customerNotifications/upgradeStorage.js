'use strict';
const { createHash } = require('node:crypto');
const topology = require('../../infrastructure/database/topology.js');
const canonical = value => JSON.stringify(sort(value));
function sort(value) {
    if (Array.isArray(value)) return value.map(sort);
    if (!value || typeof value !== 'object') return value;
    return Object.fromEntries(Object.keys(value).sort().map(key => [key, sort(value[key])]));
}
const legacyValidator = { $jsonSchema: { bsonType: 'object', required: ['recordKind'], properties: { recordKind: { enum: ['SLA_WORKER'] } } } };
const indexContract = row => ({ key: row.key, name: row.name, ...(row.unique ? { unique: true } : {}),
    ...(row.partialFilterExpression ? { partialFilterExpression: row.partialFilterExpression } : {}),
    ...(row.expireAfterSeconds !== undefined ? { expireAfterSeconds: row.expireAfterSeconds } : {}) });
async function inspectCustomerEmailStorage({ client }) {
    const registry = await client.db(topology.DATABASES.management).collection('organizationRegistry')
        .find({ recordKind: 'ENVIRONMENT' }).sort({ _id: 1 }).toArray();
    const databases = [
        ...Object.entries(topology.DATABASES).map(([scope, database]) => ({ scope, database })),
        ...registry.map(row => {
            if (row.provisioningState !== 'READY' || row.connectionKey !== 'primary' || row.schemaVersion !== 1 || !topology.isEnvironmentDatabaseName(row.databaseName, row._id)) throw new Error('ENVIRONMENT_ROUTING_INVALID');
            return { scope: 'environment', database: row.databaseName };
        })
    ];
    const expectedValidator = topology.validatorFor('environment', 'runtime');
    // Recognize the already-installed v1 contract in read-only preflight. This
    // does not run an upgrade or rewrite existing jobs; explicit approval remains required.
    const beforeUpdates = structuredClone(expectedValidator);
    beforeUpdates.$jsonSchema.oneOf.find(row => row.properties.recordKind.enum.includes('CUSTOMER_EMAIL'))
        .properties.eventType.enum = ['OPENED', 'CLOSED'];
    const version1Validator = structuredClone(beforeUpdates);
    version1Validator.$jsonSchema.oneOf.find(row => row.properties.recordKind.enum.includes('CUSTOMER_EMAIL'))
        .properties.templateVersion.enum = [1];
    const expectedIndexes = topology.getIndexContracts('environment').runtime;
    const results = [];
    for (const target of databases) {
        const db = client.db(target.database);
        const collections = await db.listCollections({}, { nameOnly: false }).toArray();
        const names = collections.map(row => row.name).filter(name => !name.startsWith('system.')).sort();
        if (canonical(names) !== canonical([...topology.COLLECTIONS[target.scope]].sort())) throw new Error('TOPOLOGY_COLLECTION_CONFLICT');
        const result = { ...target, collections: names.length };
        if (target.scope === 'environment') {
            const metadata = collections.find(row => row.name === 'runtime').options || {};
            const validator = metadata.validator || {};
            if (![expectedValidator, beforeUpdates, version1Validator, legacyValidator].some(allowed => canonical(validator) === canonical(allowed)) ||
                metadata.validationLevel !== 'strict' || metadata.validationAction !== 'error') throw new Error('CUSTOMER_EMAIL_UNEXPECTED_VALIDATOR');
            const invalid = await db.collection('runtime').countDocuments({ $nor: [expectedValidator] });
            if (invalid) throw new Error('CUSTOMER_EMAIL_STORAGE_REQUIRES_REPAIR');
            const actualIndexes = await db.collection('runtime').listIndexes().toArray();
            if (actualIndexes.some(row => row.expireAfterSeconds !== undefined)) throw new Error('CUSTOMER_EMAIL_RUNTIME_TTL_FORBIDDEN');
            const missing = [];
            for (const expected of expectedIndexes) {
                const actual = actualIndexes.find(row => row.name === expected.name);
                if (!actual) missing.push(expected.name);
                else if (canonical(indexContract(actual)) !== canonical(indexContract(expected))) throw new Error('CUSTOMER_EMAIL_INDEX_CONFLICT');
            }
            result.validatorCurrent = canonical(validator) === canonical(expectedValidator);
            result.missingIndexes = missing;
            result.ready = result.validatorCurrent && !missing.length;
        }
        results.push(result);
    }
    return { ready: results.every(row => row.scope !== 'environment' || row.ready), databases: results,
        fingerprint: createHash('sha256').update(canonical(results)).digest('hex') };
}
async function upgradeCustomerEmailStorage({ client, expectedFingerprint, maintenanceAcknowledged = false }) {
    if (!maintenanceAcknowledged || !expectedFingerprint) throw new Error('CUSTOMER_EMAIL_UPGRADE_APPROVAL_REQUIRED');
    const before = await inspectCustomerEmailStorage({ client });
    if (before.fingerprint !== expectedFingerprint) throw new Error('CUSTOMER_EMAIL_UPGRADE_TARGET_CHANGED');
    for (const target of before.databases.filter(row => row.scope === 'environment')) {
        const db = client.db(target.database);
        await db.command({ collMod: 'runtime', validator: topology.validatorFor('environment', 'runtime'), validationLevel: 'strict', validationAction: 'error' });
        await db.collection('runtime').createIndexes(topology.getIndexContracts('environment').runtime);
    }
    return { before, after: await inspectCustomerEmailStorage({ client }) };
}
module.exports = { inspectCustomerEmailStorage, upgradeCustomerEmailStorage };
