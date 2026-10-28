'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const appRoot=process.env.TAMAR_FIXTURE_SOURCE_ROOT||path.resolve(__dirname,'../..');
const seedSource=fs.readFileSync(path.join(appRoot,'e2e/system-users-acceptance/seed-extra.cjs'),'utf8');
const tick=()=>new Promise(resolve=>setImmediate(resolve));
function fixture(options={}){
 const calls=[],completed=[],logs=[],errors=[],writes=[],run={runId:'unit-fixture',output:'/synthetic/output'},owner={replicaSet:'owned_rs',applicationDatabasesBeforeSeed:0},processFixture={env:{TAMAR_E2E_RUN_POINTER:'/synthetic/run.json',MONGODB_URI:options.uri||'mongodb://127.0.0.1:38323/?replicaSet=owned_rs'},exitCode:undefined};
 let next=0;
 async function operation(name,value){calls.push(name);if(options.rejectAt===name)throw options.error;if(options.pauseAt===name)await options.barrier;completed.push(name);return value}
 const create=name=>async data=>operation(name,{...data,_id:String(++next)});
 const models={System:{findOne:async()=>operation('system-read',{_id:'existing'}),create:create('system-create')},Sub:{create:create('sub-create')},Room:{create:create('room-create')},User:{create:create('user-create')},Membership:{create:create('membership-create')}};
 const mongoose={connect:()=>operation('connect'),disconnect:()=>operation('disconnect'),connection:{db:{admin:()=>({command:()=>operation('hello',{setName:options.liveReplica||'owned_rs'})})}}};
 const factory={withDatabaseContext:(context,callback)=>{assert.deepEqual(JSON.parse(JSON.stringify(context)),{systemTask:'BOOTSTRAP'});return callback()},provisionEnvironment:async data=>operation('environment-provision',{...data,_id:String(++next),databaseName:'owned_env_'+next})};
 const fakeFs={readFileSync:file=>{if(file==='/synthetic/run.json')return JSON.stringify(run);assert.equal(file,path.join(run.output,'OWNERSHIP-BEFORE-SEED.json'));return JSON.stringify(owner)},writeFileSync:(file,bytes)=>writes.push({file,value:JSON.parse(bytes)})};
 const requireFixture=name=>{if(name==='fs')return fakeFs;if(name==='path')return path;if(name.endsWith('/node_modules/mongoose'))return mongoose;if(name.endsWith('/modelFactory.js'))return factory;for(const [key,value]of Object.entries(models)){const suffix=key==='Sub'?'SubEnvironment':key==='Membership'?'OrganizationMembership':key;if(name.endsWith('/'+suffix+'.js'))return value}throw Error('Unexpected require '+name)};
 const promise=vm.runInNewContext(seedSource,{require:requireFixture,process:processFixture,URL,console:{log:line=>logs.push(JSON.parse(line)),error:error=>errors.push(error)}},{timeout:1000});
 return{promise,calls,completed,logs,errors,writes,process:processFixture};
}
const expectedPhases=['connected','ownership-verified','existing-system-read','system-created',...Array(2).fill(['environment-provisioned','subenvironment-created','room-created','room-created']).flat(),...Array(3).fill(['user-created','membership-created']).flat(),'fixture-record-written'];
test('extra fixture reports each completed operation and preserves its final fixture contract',async()=>{
 const result=fixture();await result.promise;const progress=result.logs.filter(row=>row.event==='extra-fixture-progress');
 assert.deepEqual(progress.map(row=>row.phase),expectedPhases);assert.deepEqual(progress.map(row=>row.completed),expectedPhases.map((_,i)=>i+1));assert(progress.every(row=>row.runId==='unit-fixture'));
 assert.equal(result.errors.length,0);assert.equal(result.process.exitCode,undefined);assert.equal(result.writes.length,1);assert.equal(result.writes[0].value.graphs.length,2);assert.equal(result.writes[0].value.users.length,3);assert.equal(result.writes[0].value.fixtureOnly,true);assert.equal(result.completed.at(-1),'disconnect');
 assert.deepEqual(JSON.parse(JSON.stringify(result.logs.at(-1))),{event:'extra-fixtures-ready',systems:2,environments:3,additionalRooms:4,additionalUsers:3});
});
test('pending database operation emits no fabricated progress or readiness',async()=>{
 let release;const barrier=new Promise(resolve=>{release=resolve}),result=fixture({pauseAt:'environment-provision',barrier});await tick();await tick();
 assert.equal(result.calls.at(-1),'environment-provision');assert.deepEqual(result.logs.map(row=>row.phase),expectedPhases.slice(0,4));assert.equal(result.writes.length,0);
 const count=result.logs.length;await tick();assert.equal(result.logs.length,count,'No timer or heartbeat may manufacture progress');release();await result.promise;assert.equal(result.logs.filter(row=>row.event==='extra-fixture-progress').length,19);
});
test('failed fixture operation preserves original error and cannot report later completion',async()=>{
 const error=new Error('actual write failure'),result=fixture({rejectAt:'room-create',error});await result.promise;
 assert.equal(result.errors[0],error);assert.equal(result.process.exitCode,1);assert.deepEqual(result.logs.map(row=>row.phase),expectedPhases.slice(0,6));assert.equal(result.writes.length,0);assert.equal(result.completed.at(-1),'disconnect');assert(!result.logs.some(row=>row.event==='extra-fixtures-ready'));
});
test('unowned target still fails before connecting or reporting progress',async()=>{
 const result=fixture({uri:'mongodb://127.0.0.1:27017/?replicaSet=owned_rs'});await result.promise;assert.match(result.errors[0].message,/Owned fixture target mismatch/);assert.equal(result.process.exitCode,1);assert.deepEqual(result.calls,['disconnect']);assert.deepEqual(result.logs,[]);assert.deepEqual(result.writes,[]);
});
test('live replica mismatch still prevents fixture writes and success',async()=>{
 const result=fixture({liveReplica:'wrong'});await result.promise;assert.match(result.errors[0].message,/Live ownership mismatch/);assert.equal(result.process.exitCode,1);assert.deepEqual(result.logs.map(row=>row.phase),['connected']);assert.deepEqual(result.writes,[]);assert.equal(result.completed.at(-1),'disconnect');
});
for(const directory of ['system-users-acceptance','system-socket-qa'])for(const status of ['PASS','TIMED_OUT']){
 test(directory+' persists exact extra-stage '+status+' before returning or throwing',async()=>{
  const source=fs.readFileSync(path.join(appRoot,'e2e',directory,'runtime.cjs'),'utf8'),start=source.indexOf("    const extraSeed = start('extra-seed'"),end=source.indexOf('    workerEnv =',start);assert(start>=0&&end>start);
  const result={status,code:status==='PASS'?0:124,reason:status==='PASS'?null:'Meaningful progress inactivity budget exceeded',deadlineMs:45000,inactivityMs:30000},records=[],writes=[],child={synthetic:true};let options;
  const promise=vm.runInNewContext('(async()=>{'+source.slice(start,end)+'})()',{
   start:(label,executable,args,env)=>{assert.equal(label,'extra-seed');assert.equal(executable,'/node20');assert.equal(args[0],'e2e/system-users-acceptance/seed-extra.cjs');return child},
   process:{execPath:'/node20'},env:{},appRoot:'/candidate',temporary:'/owned/tmp',audit:{output:'/evidence'},path,
   superviseChild:async(actual,settings)=>{assert.equal(actual,child);options=settings;settings.onProgress?.({kind:'stage-end',status});return result},
   record:(name,value)=>records.push({name,value:JSON.parse(JSON.stringify(value))}),
   fs:{writeFileSync:(file,bytes,flags)=>writes.push({file,value:JSON.parse(bytes),flags:JSON.parse(JSON.stringify(flags))})}
  },{timeout:1000});
  if(status==='PASS')await promise;else await assert.rejects(promise,/Extra fixture preparation failed/);
  assert.equal(options.deadlineMs,45000);assert.equal(options.inactivityMs,30000);assert.equal(writes.length,1,'Actual supervisor outcome must be retained even when startup fails');assert.equal(writes[0].file,path.join('/evidence','EXTRA-SEED-STAGE.json'));assert.deepEqual(writes[0].value,result);assert.deepEqual(writes[0].flags,{flag:'wx'});assert.deepEqual(records,[{name:'extra-seed-progress',value:{kind:'stage-end',status}}]);
 });
}
