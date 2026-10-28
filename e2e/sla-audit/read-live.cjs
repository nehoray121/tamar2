// Read-only inspection of the exact room/environment from the user's screenshot.
const fs=require('node:fs'),path=require('node:path'),{createHash}=require('node:crypto');
const {MongoClient,ObjectId}=require('../../tamar-server/node_modules/mongodb');
const env=require('../../tamar-server/node_modules/dotenv').parse(fs.readFileSync(path.resolve(__dirname,'../../.env.tamar.local')));
(async()=>{const client=await new MongoClient(env.MONGODB_URI,{serverSelectionTimeoutMS:5000}).connect();try{
 const environmentId=new ObjectId('6ac514426aa993ff96ce042e'),roomId=new ObjectId('6ac5160414b50fd2b4a6b360');
 const registry=await client.db('tamar_management').collection('organizationRegistry').findOne({_id:environmentId,recordKind:'ENVIRONMENT'});
 const db=client.db(registry.databaseName),room=await db.collection('organizationNodes').findOne({_id:roomId,environmentId,recordKind:'ROOM'});if(!room)throw Error('Scope mismatch');
 const settings=await db.collection('settings').findOne({scopeId:roomId,namespace:'room-settings'});
 const policy=await db.collection('slaPolicies').findOne({_id:roomId});
 const worker=await db.collection('runtime').findOne({_id:'sla-worker-v1',recordKind:'SLA_WORKER'});
 const tickets=await db.collection('tickets').find({originalRoomId:roomId},{projection:{subject:1,description:1,fieldValues:1,sla:1,createdAt:1}}).sort({_id:1}).toArray();
 const result={at:new Date().toISOString(),room:room.name,environment:registry.name,fields:settings.value.fields.filter(f=>f.type==='select'),policy,worker,tickets:{count:tickets.length,hash:createHash('sha256').update(JSON.stringify(tickets)).digest('hex')}};
 fs.writeFileSync(path.join(process.env.TAMAR_REPAIR_OUTPUT,process.argv[2]||'live-before.json'),JSON.stringify(result,null,2));
 console.log(JSON.stringify({room:result.room,policyVersion:policy?.version||0,policyMode:policy?.policy.mode||'disabled',workerLastSuccess:worker?.lastSuccessAt,workerNextRun:worker?.nextRunAt,tickets:result.tickets}));
}finally{await client.close();}})().catch(e=>{console.error(e.message);process.exitCode=1;});
