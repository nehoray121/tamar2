const {test,before,after}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const mongoose=require('mongoose');
const {connectTestDatabase,clearTestCollections,dropAndDisconnectTestDatabase}=require('./helpers/testDatabase.js');
const topology=require('../src/infrastructure/database/topology.js');
const {inventory,migrateEnvironmentDatabase,assertSame}=require('../src/infrastructure/database/migrations/environmentDatabase.js');
let client,source,id;
before(async()=>{await connectTestDatabase();await clearTestCollections();client=mongoose.connection.getClient();id=new mongoose.Types.ObjectId('6ac514426aa993ff96ce042e');source='tamar_env_'+id;});
after(async()=>{if(source)await client.db(source).dropDatabase();await dropAndDisconnectTestDatabase();});

test('controlled migration preserves exact BSON, indexes, validators and atomically switches one identity',async()=>{
 const db=client.db(source);
 for(const name of topology.COLLECTIONS.environment){
  await db.createCollection(name,{validator:topology.validatorFor('environment',name),validationLevel:'strict',validationAction:'error'});
  const indexes=topology.getIndexContracts('environment')[name];
  if(indexes.length)await db.collection(name).createIndexes(indexes);
 }
 const {Long,Decimal128,Double,Int32,Binary}=mongoose.mongo;
 await db.collection('settings').insertOne({_id:new mongoose.Types.ObjectId(),scopeType:'ROOM',scopeId:new mongoose.Types.ObjectId(),namespace:'fixture',value:{string:'עברית',empty:[],long:Long.fromString('9223372036854775807'),double:new Double(1),int:new Int32(2),decimal:Decimal128.fromString('1.2500'),bytes:new Binary(Buffer.from([0,1,255]),128),date:new Date('2026-01-01'),version:4}});
 const registry=client.db('tamar_management').collection('organizationRegistry');
 const row={_id:id,recordKind:'ENVIRONMENT',name:'ראשית',databaseName:source,systemId:new mongoose.Types.ObjectId(),key:'initial',connectionKey:'primary',provisioningState:'READY',schemaVersion:1,createdAt:new Date('2026-01-01'),__v:7};
 await registry.insertOne(row);
 const before=await inventory(db);
 const backup=path.join(fs.mkdtempSync(path.join(os.tmpdir(),'tamar-hebrew-migration-test-')),'snapshot');
 const result=await migrateEnvironmentDatabase({client,environmentId:String(id),expectedSource:source,backupDirectory:backup,maintenanceAcknowledged:true});
 assert.equal(result.destination,'tamar_env_ראשית_6ac51442');
 assertSame(before,await inventory(client.db(result.destination)));
 assertSame(before,await inventory(db));
 assertSame({...row,databaseName:result.destination},await registry.findOne({_id:id}));
 assert.equal(await registry.countDocuments({recordKind:'ENVIRONMENT'}),1);
 assert.ok(fs.statSync(path.join(backup,source,'settings.bson')).size>0);
 assert.throws(()=>assertSame(before,before.map(c=>c.name==='settings'?{...c,documentsSha256:'changed'}:c)),{code:'ENVIRONMENT_RECONCILIATION_FAILED'});
 await assert.rejects(migrateEnvironmentDatabase({client,environmentId:String(id),expectedSource:source,backupDirectory:backup,maintenanceAcknowledged:true}),{code:'SOURCE_REGISTRY_MISMATCH'});
});
