'use strict';
const { readReplicaStatus } = require('../src/infrastructure/database/readReplicaStatus.js');
const { MongoClient } = require('mongoose').mongo;
const { inspectCustomerEmailStorage, upgradeCustomerEmailStorage } = require('../src/modules/customerNotifications/upgradeStorage.js');
async function main() {
    const args = Object.fromEntries(process.argv.slice(2).map(arg => {
        const split = arg.indexOf('='); return split < 0 ? [arg.replace(/^--/, ''), true] : [arg.slice(2, split), arg.slice(split + 1)];
    }));
    const uri = process.env.TAMAR_CUSTOMER_EMAIL_UPGRADE_URI;
    const mode = args.mode || 'check';
    if (!uri || !args['replica-set'] || !['check', 'apply'].includes(mode)) throw new Error('Explicit TAMAR_CUSTOMER_EMAIL_UPGRADE_URI, --replica-set and valid --mode are required');
    const parsed = new URL(uri);
    if (!['mongodb:', 'mongodb+srv:'].includes(parsed.protocol) || parsed.searchParams.get('replicaSet') !== args['replica-set']) throw new Error('Explicit replica identity required');
    const client = await MongoClient.connect(uri, { serverSelectionTimeoutMS: 8000 });
    try {
        const hello = await readReplicaStatus(client.db('admin'));
        if (hello.setName !== args['replica-set'] || !hello.isWritablePrimary) throw new Error('Replica identity mismatch');
        const result = mode === 'check' ? await inspectCustomerEmailStorage({ client }) : await upgradeCustomerEmailStorage({ client,
            expectedFingerprint: args['confirm-fingerprint'], maintenanceAcknowledged: args['maintenance-acknowledged'] === true });
        console.log(JSON.stringify(result, null, 2));
    } finally { await client.close(); }
}
if (require.main === module) main().catch(() => { console.error('Customer email storage check/upgrade failed. No documents or indexes were deleted. Check explicit target, collection counts, validators and index contracts.'); process.exitCode = 1; });
module.exports = { main };
