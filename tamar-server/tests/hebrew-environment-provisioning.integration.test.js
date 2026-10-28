const {test, before, after} = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const {connectTestDatabase,clearTestCollections,dropAndDisconnectTestDatabase} = require('./helpers/testDatabase.js');
const factory = require('../src/infrastructure/database/modelFactory.js');
const topology = require('../src/infrastructure/database/topology.js');
const System = require('../src/modules/organization/models/System.js');
const Environment = require('../src/modules/organization/models/Environment.js');
const Sub = require('../src/modules/organization/models/SubEnvironment.js');
let system;
before(async()=>{await connectTestDatabase();await clearTestCollections();system=await System.create({name:'בדיקה',key:'hebrew-naming'});});
after(dropAndDisconnectTestDatabase);

test('concurrent same-prefix provisioning reserves unique databases with complete contracts', async()=>{
 const ids=['abcdef1234567890abcdef12','abcdef1234567890abcdef13'];
 const environments=await Promise.all(ids.map((_id,i)=>Environment.create({_id:new mongoose.Types.ObjectId(_id),systemId:system._id,key:'collision-'+i,name:'צפון "מרכז"'})));
 assert.equal(new Set(environments.map(e=>e.databaseName)).size,2);
 for(const env of environments){
  assert.ok(topology.isEnvironmentDatabaseName(env.databaseName,env._id));
  const db=mongoose.connection.getClient().db(env.databaseName);
  const collections=await db.listCollections().toArray();
  assert.deepEqual(collections.map(c=>c.name).sort(),[...topology.COLLECTIONS.environment].sort());
  for(const c of collections){
   assert.deepEqual(c.options.validator,topology.validatorFor('environment',c.name));
   const indexes=await db.collection(c.name).indexes();
   for(const expected of topology.getIndexContracts('environment')[c.name])assert.ok(indexes.find(i=>i.name===expected.name));
  }
 }
});

test('display rename preserves registry route, data, IDs and restart initialization',async()=>{
 const payload={_id:new mongoose.Types.ObjectId('012345678901234567890123'),systemId:system._id,key:'rename',name:'ראשית'};
 const original=await Environment.create(payload);
 const replay=await Environment.create(payload);
 assert.equal(replay.databaseName,original.databaseName);
 const sub=await Sub.create({systemId:system._id,environmentId:original._id,name:'ילד',key:'child'});
 await Environment.updateOne({_id:original._id},{$set:{name:'סביבה מרכזית',databaseName:topology.environmentDatabaseName(original._id,'אסור')}});
 const renamed=await Environment.findById(original._id).lean();
 assert.equal(renamed.name,'סביבה מרכזית');
 assert.equal(renamed.databaseName,original.databaseName);
 await factory.prepareTopology();
 await factory.withDatabaseContext({systemTask:'TEST_FIXTURE'},async()=>{
  assert.equal(String((await Sub.findById(sub._id).lean()).environmentId),String(original._id));
 });
 assert.equal(await mongoose.connection.getClient().db(original.databaseName).collection('organizationNodes').countDocuments({_id:sub._id}),1);
});

test('unregistered databases force 8, 12, 16, then 24 characters without adopting foreign data',async()=>{
 const id=new mongoose.Types.ObjectId('fedcba987654321001234567');
 const occupied=[];
 try {
  for(const suffixLength of [8,12,16]){
   const db=mongoose.connection.getClient().db(topology.environmentDatabaseName(id,'צפון',{suffixLength}));
   await db.collection('ownedTestSentinel').insertOne({_id:'retained'});occupied.push(db);
  }
  const env=await Environment.create({_id:id,systemId:system._id,key:'existing-collisions',name:'צפון'});
  assert.equal(env.databaseName,'tamar_env_צפון_'+id);
  for(const db of occupied)assert.equal(await db.collection('ownedTestSentinel').countDocuments(),1);
  const other=await Environment.findOne({_id:{$ne:id}}).lean();
  await assert.rejects(factory.connectionFor('management').collection('organizationRegistry').updateOne({_id:other._id},{$set:{databaseName:env.databaseName}}),e=>e.code===11000);
 }finally{for(const db of occupied)await db.dropDatabase();}
});
