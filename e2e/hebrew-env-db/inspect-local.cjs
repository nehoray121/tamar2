const fs = require('node:fs');
const path = require('node:path');
const { MongoClient, ObjectId } = require('../../tamar-server/node_modules/mongodb');
const root = path.resolve(__dirname, '../..');
const output = path.join(root, 'artifacts/hebrew-env-db/20261006T155900Z');
(async () => {
 const client = await MongoClient.connect('mongodb://127.0.0.1:27017/?replicaSet=rs0&directConnection=true');
 try {
  const hello = await client.db('admin').command({ hello: 1 });
  if (hello.setName !== 'rs0' || !hello.isWritablePrimary) throw Error('Normal replica identity mismatch');
  const registry = await client.db('tamar_management').collection('organizationRegistry').find({}).toArray();
  const environment = registry.find(r => String(r._id) === '6ac514426aa993ff96ce042e');
  const databases = (await client.db('admin').admin().listDatabases()).databases.map(d => d.name).sort();
  const topology = {};
  for (const name of ['tamar_users', 'tamar_management', environment?.databaseName].filter(Boolean)) {
   topology[name] = [];
   for (const info of await client.db(name).listCollections().toArray()) topology[name].push({name:info.name, options:info.options, count:await client.db(name).collection(info.name).countDocuments(), indexes:await client.db(name).collection(info.name).indexes()});
  }
  const user = await client.db('tamar_users').collection('users').findOne({personalNumber:'1234567'});
  const membership = user && await client.db('tamar_users').collection('memberships').find({userId:user._id,isActive:true}).toArray();
  const report = {at:new Date().toISOString(), replicaSet:hello.setName, databases, registry, topology, administrator:{id:user?._id,personalNumber:user?.personalNumber,type:typeof user?.personalNumber,roles:membership?.map(r=>r.role),legacyFields:!!(user?.personalNumberLookupHash || user?.personalNumberLast4)}};
  fs.writeFileSync(path.join(output,'evidence/local-preflight.json'),JSON.stringify(report,null,2),{flag:'wx'});
  console.log(JSON.stringify({...report,topology:Object.fromEntries(Object.entries(topology).map(([db,rows])=>[db,rows.map(r=>({name:r.name,count:r.count,indexes:r.indexes.length,validator:!!r.options.validator}))]))},null,2));
 } finally {await client.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
