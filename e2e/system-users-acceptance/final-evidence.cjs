'use strict';
// Read-only final physical topology and sanitized owned-runtime logs. No seeding.
const fs=require('fs'),path=require('path'),assert=require('assert/strict'),crypto=require('crypto');
const {MongoClient}=require('../../tamar-server/node_modules/mongodb');
const run=JSON.parse(fs.readFileSync(process.env.TAMAR_E2E_RUN_POINTER||path.join(__dirname,'active-run.json')));
const runtime=JSON.parse(fs.readFileSync(path.join(run.output,'private/runtime.json')));
require('../full-system-acceptance/ownership.cjs')(run,runtime);
const {COLLECTIONS,isEnvironmentDatabaseName}=require(path.join(run.candidate,'tamar-server/src/infrastructure/database/topology.js'));
const client=new MongoClient(runtime.uri,{serverSelectionTimeoutMS:3000});
const equal=(a,b)=>JSON.stringify([...a].sort())===JSON.stringify([...b].sort());
const result={at:new Date().toISOString(),runId:run.runId,aggregate:run.aggregate,readOnly:true,script:{file:__filename,sha256:crypto.createHash('sha256').update(fs.readFileSync(__filename)).digest('hex')},regularMongoQueried:false,databases:[],status:'RUNNING'};
(async()=>{
 await client.connect();const admin=client.db('admin');const hello=await admin.command({hello:1});assert.equal(hello.setName,new URL(runtime.uri).searchParams.get('replicaSet'));assert.equal(hello.isWritablePrimary,true);
 const options=await admin.command({getCmdLineOpts:1});assert.equal(options.parsed.net.port,runtime.ports.mongo);assert.equal(path.resolve(options.parsed.storage.dbPath),path.resolve(runtime.temporary,'mongo'));
 const registry=await client.db('tamar_management').collection('organizationRegistry').find({recordKind:'ENVIRONMENT'},{projection:{_id:1,systemId:1,name:1,databaseName:1,provisioningState:1,isActive:1}}).toArray();
 const systems=await client.db('tamar_management').collection('organizationRegistry').countDocuments({recordKind:'SYSTEM'});
 const databases=(await admin.admin().listDatabases()).databases.filter(d=>!['admin','config','local'].includes(d.name));
 for(const db of databases){const central=db.name==='tamar_users'?'users':db.name==='tamar_management'?'management':null,entry=registry.find(r=>r.databaseName===db.name),scope=central||'environment';const cols=(await client.db(db.name).listCollections({}, {nameOnly:true}).toArray()).map(c=>c.name).filter(n=>!n.startsWith('system.'));const validScope=Boolean(central||entry&&isEnvironmentDatabaseName(db.name,entry._id));result.databases.push({name:db.name,scope,registryId:entry?String(entry._id):null,provisioningState:entry?.provisioningState||null,collections:cols,expectedCount:COLLECTIONS[scope].length,exactCollections:equal(cols,COLLECTIONS[scope]),validRegistryRoute:validScope});}
 result.systems=systems;result.environments=registry.map(e=>({...e,_id:String(e._id),systemId:String(e.systemId),nameValid:isEnvironmentDatabaseName(e.databaseName,e._id)}));
 result.hebrewNamedEnvironments=registry.filter(e=>/[\u0590-\u05ff]/.test(e.databaseName)).length;
 result.rooms=[];for(const e of registry){result.rooms.push({environmentId:String(e._id),count:await client.db(e.databaseName).collection('organizationNodes').countDocuments({recordKind:'ROOM'})});}
 result.assertions={centralDatabasesPresent:['tamar_users','tamar_management'].every(name=>result.databases.some(d=>d.name===name)),systemsAtLeastTwo:systems>=2,environmentsAtLeastThree:registry.length>=3,hebrewNamingDemonstrated:result.hebrewNamedEnvironments>=2,everyRegistryRouteValid:result.environments.every(e=>e.nameValid),exactAllCollections:result.databases.every(d=>d.exactCollections&&d.validRegistryRoute),allRegisteredDatabasesPresent:registry.every(e=>result.databases.some(d=>d.name===e.databaseName))};
 result.status=Object.values(result.assertions).every(Boolean)?'PASS':'FAIL';
 if(result.status!=='PASS')process.exitCode=1;
 const selectedLogs={at:new Date().toISOString(),runId:run.runId,method:'Read owned runtime logs; project explicit diagnostic fields only. Raw logs retained in owned temporary directory.',logs:[]};
 for(const label of ['backend','sla-worker']){const file=path.join(runtime.temporary,label+'.log'),bytes=fs.readFileSync(file);const rows=bytes.toString('utf8').split('\n').flatMap(line=>{try{return[JSON.parse(line)];}catch{return[];}});const relevant=rows.filter(row=>row.level==='error'||row.level==='warn'||/start|restart|cycle.completed/.test(row.message||row.event||''));const selected=relevant.slice(-100).map(row=>Object.fromEntries(['timestamp','level','message','event','label','startedAt','requestId','method','path','statusCode','code','processed','backlog','durationMs'].filter(key=>row[key]!==undefined).map(key=>[key,row[key]])));selectedLogs.logs.push({label,source:file,sourceSha256:crypto.createHash('sha256').update(bytes).digest('hex'),totalJsonRows:rows.length,relevantRows:relevant.length,selectedRows:selected});}
 fs.writeFileSync(path.join(run.output,'logs/runtime-selected.json'),JSON.stringify(selectedLogs,null,2),{flag:'wx'});
})().catch(e=>{result.status='FAIL';result.error={name:e.name,message:e.message};process.exitCode=1;}).finally(async()=>{await client.close();fs.writeFileSync(path.join(run.output,'database/final-topology.json'),JSON.stringify(result,null,2),{flag:'wx'});console.log(JSON.stringify({status:result.status,databases:result.databases.length,systems:result.systems,environments:result.environments?.length,evidence:'database/final-topology.json'}));});
