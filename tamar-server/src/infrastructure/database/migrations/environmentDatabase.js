'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { BSON, ObjectId } = require('mongoose').mongo;
const { COLLECTIONS, environmentDatabaseName } = require('../topology.js');
const { canonical } = require('./mapping.js');
const hash = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
const failure = code => Object.assign(new Error(code), { code });

async function inventory(db, directory) {
    if (directory) fs.mkdirSync(directory, { recursive: false });
    const collections = [];
    for (const info of (await db.listCollections().toArray()).sort((a,b)=>a.name.localeCompare(b.name))) {
        if (info.type !== 'collection' || info.name.startsWith('system.')) throw failure('UNSUPPORTED_MIGRATION_COLLECTION');
        const hashes = [], rawDocuments = [];
        for await (const raw of db.collection(info.name).find({}, { raw: true }).batchSize(100)) {
            hashes.push(hash(raw));
            if (directory) rawDocuments.push(raw);
        }
        // 4.2 listIndexes includes the physical namespace. Verify it here
        // and compare the portable index definitions across database names.
        const indexes = (await db.collection(info.name).indexes()).map(({ ns, ...spec }) => {
            if (ns !== undefined && ns !== db.databaseName + '.' + info.name) throw failure('INDEX_NAMESPACE_MISMATCH');
            return spec;
        }).sort((a,b)=>a.name.localeCompare(b.name));
        const row = { name: info.name, options: info.options, indexes, count: hashes.length, documentsSha256: hash(hashes.sort().join('\n')) };
        collections.push(row);
        if (directory) fs.writeFileSync(path.join(directory, info.name+'.bson'), Buffer.concat(rawDocuments), { flag: 'wx' });
    }
    if (directory) fs.writeFileSync(path.join(directory,'metadata.ejson'),BSON.EJSON.stringify(collections,{relaxed:false}),{flag:'wx'});
    return collections;
}

function assertSame(left, right, code = 'ENVIRONMENT_RECONCILIATION_FAILED') {
    if (canonical(left) !== canonical(right)) throw failure(code);
}

async function migrateEnvironmentDatabase({ client, environmentId, expectedSource, backupDirectory, maintenanceAcknowledged }) {
    if (!maintenanceAcknowledged) throw failure('MAINTENANCE_REQUIRED');
    const id = new ObjectId(environmentId);
    if (expectedSource !== 'tamar_env_' + id) throw failure('EXPLICIT_LEGACY_SOURCE_REQUIRED');
    const management = client.db('tamar_management');
    const registry = management.collection('organizationRegistry');
    const original = await registry.findOne({ _id: id, recordKind: 'ENVIRONMENT', databaseName: expectedSource, provisioningState: 'READY', connectionKey: 'primary', schemaVersion: 1 });
    if (!original) throw failure('SOURCE_REGISTRY_MISMATCH');
    const destination = environmentDatabaseName(id, original.name);
    const databases = (await client.db('admin').admin().listDatabases()).databases.map(d=>d.name);
    if (!databases.includes(expectedSource) || databases.includes(destination)
        || await registry.findOne({databaseName:destination})) throw failure('DESTINATION_NOT_FRESH');
    if (fs.existsSync(backupDirectory)) throw failure('BACKUP_ALREADY_EXISTS');
    fs.mkdirSync(backupDirectory,{recursive:false});
    const snapshots = {};
    for (const [name,scope] of [['tamar_users','users'],['tamar_management','management'],[expectedSource,'environment']]) {
        snapshots[name] = await inventory(client.db(name),path.join(backupDirectory,name));
        assertSame(snapshots[name].map(c=>c.name).sort(),[...COLLECTIONS[scope]].sort(),'SOURCE_TOPOLOGY_MISMATCH');
    }
    const receipt = {startedAt:new Date().toISOString(),environmentId:String(id),source:expectedSource,destination,backupDirectory,snapshots};
    fs.writeFileSync(path.join(backupDirectory,'snapshot.json'),JSON.stringify(receipt,null,2),{flag:'wx'});
    const source = client.db(expectedSource), target = client.db(destination);
    for (const collection of snapshots[expectedSource]) {
        await target.createCollection(collection.name,collection.options);
        let batch=[];
        for await (const raw of source.collection(collection.name).find({}, {raw:true}).batchSize(100)) {
            batch.push(BSON.deserialize(raw,{promoteValues:false}));
            if(batch.length===100){await target.collection(collection.name).insertMany(batch);batch=[];}
        }
        if(batch.length)await target.collection(collection.name).insertMany(batch);
        const indexes=collection.indexes.filter(i=>i.name!=='_id_').map(({v,...index})=>index);
        if(indexes.length)await target.collection(collection.name).createIndexes(indexes);
    }
    const copied = await inventory(target);
    assertSame(snapshots[expectedSource],copied);
    // Re-read all original stores immediately before routing: maintenance is an
    // external writer pause, not a promise that mutable source data is stable.
    for(const [name,snapshot] of Object.entries(snapshots))assertSame(snapshot,await inventory(client.db(name)),'SOURCE_CHANGED_DURING_COPY');
    const session=client.startSession();
    try {
        await session.withTransaction(async()=>{
            const current=await registry.findOne({_id:id},{session});
            assertSame(original,current,'REGISTRY_CHANGED_DURING_COPY');
            const result=await registry.updateOne({_id:id,databaseName:expectedSource,provisioningState:'READY'},{$set:{databaseName:destination}},{session});
            if(result.modifiedCount!==1)throw failure('ATOMIC_ROUTE_SWITCH_FAILED');
            await management.collection('runtime').updateMany({recordKind:'PROVISIONING',environmentId:id,databaseName:expectedSource},{$set:{databaseName:destination}},{session});
        });
    }finally{await session.endSession();}
    const completed={...receipt,switchedAt:new Date().toISOString(),reconciled:true,sourceRetained:true};
    fs.writeFileSync(path.join(backupDirectory,'switch.json'),JSON.stringify(completed,null,2),{flag:'wx'});
    return completed;
}

module.exports={inventory,assertSame,migrateEnvironmentDatabase};
