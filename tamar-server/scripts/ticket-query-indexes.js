'use strict';
// Deliberately NOT registered in schemas/startup. The installer never runs this.
const indexes = [
    { key: { currentRoomId: 1, status: 1, activeTransferId: 1, createdAt: -1, _id: -1 }, name: 'ticket_room_open_created_page_v1' },
    { key: { currentRoomId: 1, status: 1, activeTransferId: 1, updatedAt: -1, _id: -1 }, name: 'ticket_room_open_updated_page_v1' }
];
async function main(args) {
    const value = name => args.find(arg => arg.startsWith(`--${name}=`))?.slice(name.length + 3);
    if (!args.includes('--apply')) { console.log(JSON.stringify({ mode: 'PLAN_ONLY', collection: 'tickets', indexes }, null, 2)); return; }
    const database = value('database'), uri = value('uri'), expectedReplica = value('expected-replica-set');
    if (!uri || !database || !/^tamar_env_/.test(database) || value('confirm-database') !== database || !expectedReplica) {
        throw Error('Explicit --uri, --database=tamar_env_..., --confirm-database=<same> and --expected-replica-set are required');
    }
    const { MongoClient } = require('mongodb');
    const client = new MongoClient(uri, { serverSelectionTimeoutMS: 5000 });
    try {
        await client.connect();
        const hello = await client.db('admin').command({ isMaster: 1 });
        if (hello.setName !== expectedReplica || !hello.ismaster) throw Error('Replica identity/primary mismatch');
        const collection = client.db(database).collection('tickets');
        const existing = await collection.indexes();
        for (const index of indexes) {
            const found = existing.find(item => item.name === index.name);
            if (found && JSON.stringify(found.key) !== JSON.stringify(index.key)) throw Error('Existing index differs: ' + index.name);
            if (!found) await collection.createIndex(index.key, { name: index.name, background: true });
            console.log(JSON.stringify({ action: found ? 'already-present' : 'created', database, index: index.name }));
        }
    } finally { await client.close(); }
}
if (require.main === module) main(process.argv.slice(2)).catch(error => { console.error(error.message); process.exitCode = 1; });
module.exports = { indexes };
