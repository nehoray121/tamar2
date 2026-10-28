const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),{fork}=require('node:child_process');
const {MongoClient,ObjectId}=require('../../tamar-server/node_modules/mongodb');
const out=process.env.TAMAR_REPAIR_OUTPUT,run=JSON.parse(fs.readFileSync(path.join(out,'runtime.json'))),owner=JSON.parse(fs.readFileSync(path.join(out,'ownership.json')));
if(run.api!=='http://127.0.0.1:39422'||owner.port!==39421)throw Error('Owned QA instance required');
const delay=ms=>new Promise(r=>setTimeout(r,ms));let worker,client;
const events=[];const record=()=>fs.writeFileSync(path.join(out,'background-results.json'),JSON.stringify({events},null,2));
async function waitFor(fn,timeout=20000){const end=Date.now()+timeout;while(Date.now()<end){const value=await fn();if(value)return value;await delay(500);}throw Error('Timed out waiting for observable worker result');}
async function http(url,method='GET',body){const r=await fetch(run.api+'/api'+url,{method,headers:{Authorization:'Bearer '+run.actors.otherEnvironment.token,'Content-Type':'application/json'},...(body?{body:JSON.stringify(body)}:{})});const j=await r.json();assert.ok(r.ok,JSON.stringify(j));return j.data;}
async function start(){worker=fork(path.join(__dirname,'worker.cjs'),[],{windowsHide:true,stdio:['ignore','pipe','pipe','ipc']});worker.stdout.on('data',b=>fs.appendFileSync(path.join(out,'worker-stdout.log'),b));worker.stderr.on('data',b=>fs.appendFileSync(path.join(out,'worker-stdout.log'),b));await new Promise((resolve,reject)=>{worker.once('message',resolve);worker.once('exit',code=>reject(Error('Worker exited '+code)));});events.push({event:'start',pid:worker.pid,at:new Date().toISOString()});record();}
async function stop(){const pid=worker.pid;worker.send('stop');await new Promise(resolve=>worker.once('exit',resolve));events.push({event:'stop',pid,at:new Date().toISOString()});record();}
(async()=>{
 client=await new MongoClient(owner.uri).connect();const reg=await client.db('tamar_management').collection('organizationRegistry').findOne({_id:new ObjectId(run.rooms[2].environmentId)});const db=client.db(reg.databaseName),roomId=run.rooms[2].id;
 const request={action:'stop',id:Date.now()};fs.writeFileSync(path.join(out,'worker-control.json'),JSON.stringify(request));await waitFor(()=>{const file=path.join(out,'worker-control-result.json');return fs.existsSync(file)&&JSON.parse(fs.readFileSync(file)).id===request.id;});
 const meta=await http('/sla/rooms/'+roomId);const field=meta.fields.find(f=>f.name==='שדה חדש 11');
 const target=await http('/tickets','POST',{roomId,subject:'SLA-QA background without browser',description:'Synthetic process lifecycle and real five-minute cadence',priority:'LOW',fieldValues:{customerId:'00012345',customerName:'בדיקת רקע',phone:'0500000000',[field.id]:field.options[0]}});
 const due=new Date(Date.now()+90000);await db.collection('tickets').updateOne({_id:new ObjectId(target.id)},{$set:{createdAt:new Date(+due-3*3600000)}});
 const policy={mode:'select',fieldId:field.id,options:field.options.map(value=>({value,duration:{value:3,unit:'hours'}}))};
 const preview=await http('/sla/rooms/'+roomId+'/preview','POST',{policy});const saved=await http('/sla/rooms/'+roomId,'PUT',{policy,expectedVersion:preview.expectedVersion,settingsVersion:preview.settingsVersion,previewToken:preview.previewToken});
 const filter={ticketId:new ObjectId(target.id),recordKind:'SLA_EVENT',policyVersion:saved.policy.version};
 await start();await waitFor(()=>db.collection('events').findOne({...filter,kind:'NEAR_DEADLINE'}));
 const initial=await waitFor(async()=>{const r=await db.collection('runtime').findOne({_id:'sla-worker-v1'});return r?.lastSuccessAt&&r;});
 events.push({event:'first-cycle',runtime:initial,ticketId:target.id,dueAt:due});record();console.log('First real worker cycle completed; waiting for unchanged five-minute cadence.');
 const breached=await waitFor(()=>db.collection('events').findOne({...filter,kind:'BREACHED'}),330000);
 const next=await waitFor(async()=>{const r=await db.collection('runtime').findOne({_id:'sla-worker-v1'});return r?.lastSuccessAt>initial.lastSuccessAt&&r;});
 const elapsed=new Date(next.startedAt)-new Date(initial.startedAt);assert.ok(elapsed>=299000&&elapsed<320000,'Five minute cadence '+elapsed);assert.equal(new Date(breached.thresholdAt).toISOString(),due.toISOString());
 events.push({event:'scheduled-cycle',elapsedMs:elapsed,breached,next});record();console.log('Five-minute schedule and breach passed.');
 await stop();
 const pending=await http('/tickets','POST',{roomId,subject:'SLA-QA downtime catch-up',description:'Synthetic overdue while worker stopped',priority:'LOW',fieldValues:{customerId:'00012345',customerName:'בדיקת התאוששות',phone:'0500000000',[field.id]:field.options[1]}});
 const row=await db.collection('tickets').findOne({_id:new ObjectId(pending.id)});const past=new Date(Date.now()-1000);
 // Isolated fixture simulates a deadline crossed while the worker process was down.
 await db.collection('tickets').updateOne({_id:row._id},{$set:{createdAt:new Date(+past-3*3600000),'sla.baseAt':new Date(+past-3*3600000),'sla.dueAt':past,'sla.nextCheckAt':past}});
 const catchFilter={ticketId:row._id,recordKind:'SLA_EVENT',kind:'BREACHED'};
 const started=Date.now();await start();const caught=await waitFor(()=>db.collection('events').findOne(catchFilter));
 assert.ok(Date.now()-started<30000);assert.equal(new Date(caught.thresholdAt).toISOString(),past.toISOString());
 await waitFor(async()=>{const r=await db.collection('runtime').findOne({_id:'sla-worker-v1'});return r?.lastSuccessAt&&new Date(r.lastSuccessAt)>=started;});
 await stop();await start();await waitFor(async()=>{const r=await db.collection('runtime').findOne({_id:'sla-worker-v1'});return r?.lastSuccessAt&&new Date(r.lastSuccessAt)>new Date(caught.processedAt);});
 assert.equal(await db.collection('events').countDocuments(catchFilter),1);
 events.push({event:'restart-catch-up-and-idempotence',ticketId:pending.id,caught,result:'PASS'});record();await stop();console.log('Process restart catch-up and event deduplication passed.');
})().catch(e=>{events.push({event:'failure',message:e.message,stack:e.stack});record();console.error(e);process.exitCode=1;}).finally(async()=>{if(worker?.connected)await stop();await client?.close();});
