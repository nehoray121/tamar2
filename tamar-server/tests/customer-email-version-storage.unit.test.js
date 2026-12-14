'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const topology = require('../src/infrastructure/database/topology.js');
const { inspectCustomerEmailStorage, upgradeCustomerEmailStorage } = require('../src/modules/customerNotifications/upgradeStorage.js');

test('read-only storage preflight recognizes deployed v1 and current v2 without relaxing other constraints', async () => {
    const expected = topology.validatorFor('environment', 'runtime');
    const current = expected.$jsonSchema.oneOf.find(row => row.properties.recordKind.enum.includes('CUSTOMER_EMAIL'));
    assert.deepEqual(current.properties.templateVersion.enum, [1, 2]);
    // Approved IT-Zi topology adds client/directory and per-environment intake storage.
    assert.deepEqual(Object.values(topology.COLLECTIONS).map(names => names.length), [5, 8, 16]);
    const id = '000000000000000000000999';
    const databaseName = topology.environmentDatabaseName(id, 'בדיקת גרסה');
    let actual = structuredClone(expected), writes = 0;
    const client = { db: database => {
        const scope = Object.keys(topology.DATABASES).find(key => topology.DATABASES[key] === database) || 'environment';
        return {
            command: async () => { writes++; throw Error('No migration authorized'); },
            listCollections: () => ({ toArray: async () => topology.COLLECTIONS[scope].map(name => ({ name,
                options: name === 'runtime' ? { validator: actual, validationLevel: 'strict', validationAction: 'error' } : {} })) }),
            collection: name => name === 'organizationRegistry' ? { find: () => ({ sort: () => ({ toArray: async () => [{ _id: id, databaseName, provisioningState: 'READY', connectionKey: 'primary', schemaVersion: 1 }] }) }) }
                : { countDocuments: async () => 0, listIndexes: () => ({ toArray: async () => topology.getIndexContracts('environment').runtime }),
                    createIndexes: async () => { writes++; throw Error('No migration authorized'); } }
        };
    } };
    assert.equal((await inspectCustomerEmailStorage({ client })).ready, true);
    const stored = actual.$jsonSchema.oneOf.find(row => row.properties.recordKind.enum.includes('CUSTOMER_EMAIL')).properties;
    stored.eventType.enum = ['OPENED', 'CLOSED'];
    assert.equal((await inspectCustomerEmailStorage({ client })).ready, false);
    stored.templateVersion.enum = [1];
    assert.equal((await inspectCustomerEmailStorage({ client })).ready, false);
    await assert.rejects(upgradeCustomerEmailStorage({ client }), /CUSTOMER_EMAIL_UPGRADE_APPROVAL_REQUIRED/);
    actual.$jsonSchema.oneOf[1].additionalProperties = true;
    await assert.rejects(inspectCustomerEmailStorage({ client }), /CUSTOMER_EMAIL_UNEXPECTED_VALIDATOR/);
    assert.equal(writes, 0);
});
