'use strict';
// Read-only plans for source-derived field-copy lookups on the dedicated fixture.
const fs = require('node:fs'), path = require('node:path');
const root = path.resolve(__dirname, '../../..');
const { MongoClient, ObjectId } = require(path.join(root, 'tamar-server/node_modules/mongodb'));
(async () => {
    const run = JSON.parse(fs.readFileSync(process.env.TAMAR_E2E_RUN_POINTER));
    const runtime = JSON.parse(fs.readFileSync(path.join(run.output, 'private/runtime.json')));
    const owner = JSON.parse(fs.readFileSync(path.join(runtime.temporary, 'owner.json')));
    const fixture = JSON.parse(fs.readFileSync(path.join(run.output, 'private/system-field-copy-fixture.json')));
    const uri = new URL(runtime.uri);
    if (run.runId !== runtime.runId || owner.runId !== run.runId || fixture.runId !== run.runId
        || uri.hostname !== '127.0.0.1' || uri.port !== '38323' || !uri.searchParams.get('replicaSet')) throw Error('Foreign profile target refused');
    const client = await MongoClient.connect(runtime.uri, { serverSelectionTimeoutMS: 3000 });
    try {
        const hello = await client.db('admin').command({ hello: 1 });
        if (hello.setName !== uri.searchParams.get('replicaSet')) throw Error('Live replica mismatch');
        const room = await client.db(fixture.databaseName).collection('organizationNodes').findOne({ recordKind: 'ROOM', systemId: new ObjectId(fixture.systemId) });
        if (!room) throw Error('Dedicated profile room missing');
        const queries = [
            { db: fixture.databaseName, collection: 'organizationNodes', label: 'candidate active System Rooms', filter: { recordKind: 'ROOM', systemId: new ObjectId(fixture.systemId), isActive: true, archivedAt: null } },
            { db: fixture.databaseName, collection: 'organizationNodes', label: 'canonical single Room lineage', filter: { recordKind: 'ROOM', _id: room._id } },
            { db: fixture.databaseName, collection: 'settings', label: 'per-Room settings', filter: { scopeType: 'ROOM', scopeId: room._id, namespace: 'room-settings' } },
            { db: 'tamar_users', collection: 'memberships', label: 'actor access memberships', filter: { userId: new ObjectId(fixture.userId), isActive: true } },
            { db: 'tamar_management', collection: 'organizationRegistry', label: 'actor System Environment registry', filter: { recordKind: 'ENVIRONMENT', provisioningState: 'READY', systemId: new ObjectId(fixture.systemId) } }
        ];
        const observations = [];
        for (const query of queries) {
            const collection = client.db(query.db).collection(query.collection);
            const [indexes, plan] = await Promise.all([collection.indexes(), collection.find(query.filter).explain('executionStats')]);
            observations.push({ ...query, indexes, queryPlanner: plan.queryPlanner, executionStats: plan.executionStats });
        }
        const out = path.join(run.output, 'agents/system-field-copy-query-plans.json');
        fs.writeFileSync(out, JSON.stringify({ at: new Date().toISOString(), runId: run.runId, observations,
            caveat: 'Representative source-derived filters against the dedicated synthetic fixture; these are not claimed to be a wire capture. Index creation and schema changes are forbidden.' }, null, 2), { flag: 'wx' });
        console.log(JSON.stringify({ status: 'PASS', plans: observations.length, output: out }));
    } finally { await client.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
