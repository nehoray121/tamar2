// Real HTTP, real isolated MongoDB. Never targets the user's development database.
const fs=require('node:fs'), path=require('node:path'), assert=require('node:assert/strict');
const {MongoClient,ObjectId}=require('../../tamar-server/node_modules/mongodb');
const core=require('../../tamar-server/src/modules/sla/slaCore.js');
const out=process.env.TAMAR_REPAIR_OUTPUT;
const run=JSON.parse(fs.readFileSync(path.join(out,'runtime.json'))),owner=JSON.parse(fs.readFileSync(path.join(out,'ownership.json')));
if(run.api!=='http://127.0.0.1:39422'||owner.port!==39421||!owner.emptyApplicationDatabases)throw Error('Owned isolated SLA runtime required');
const resume=process.argv.includes('--resume');
const results=resume?JSON.parse(fs.readFileSync(path.join(out,'integration-results.json'))).results:[],requests=[];let client,db,field,settings,tickets=resume?JSON.parse(fs.readFileSync(path.join(out,'fixtures.json'))).tickets:{};
const record=(name,data)=>fs.writeFileSync(path.join(out,name+'.json'),JSON.stringify(data,null,2));
async function http(url,{method='GET',body,actor='room',version,status=200}={}) {
 const response=await fetch(run.api+'/api'+url,{method,headers:{Authorization:'Bearer '+run.actors[actor].token,'Content-Type':'application/json',...(version===undefined?{}:{'If-Match':String(version)})},...(body?{body:JSON.stringify(body)}:{})});
 const payload=await response.json();requests.push({url,method,status:response.status,...(url.includes('/sla/rooms/')?{body,result:payload}: {})});
 assert.equal(response.status,status,method+' '+url+' '+JSON.stringify(payload));return payload.data;
}
const roomUrl=(index=0)=>'/sla/rooms/'+run.rooms[index].id;
const policy=(a=3,b=3,unit='hours')=>({mode:'select',fieldId:field.id,options:field.options.map((value,i)=>({value,duration:{value:i?b:a,unit}}))});
async function activate(p,index=0,actor='room') {const preview=await http(roomUrl(index)+'/preview',{method:'POST',body:{policy:p},actor});return http(roomUrl(index),{method:'PUT',actor,body:{policy:p,expectedVersion:preview.expectedVersion,settingsVersion:preview.settingsVersion,previewToken:preview.previewToken}});}
async function create(label,value,{index=0,priority='LOW'}={}) {return http('/tickets',{method:'POST',status:201,body:{roomId:run.rooms[index].id,subject:'SLA-QA '+label,description:'SLA audit synthetic test data',priority,fieldValues:{customerId:'00012345',customerName:'לקוח בדיקת SLA',phone:'0500000000',...(value===undefined?{}:{[field.id]:value})}}});}
const get=id=>http('/tickets/'+id);
async function check(name,fn){if(resume&&results.some(r=>r.name===name&&r.result==='PASS'))return;const old=results.findIndex(r=>r.name===name);if(old>=0)results.splice(old,1);try{const details=await fn();results.push({name,result:'PASS',details});console.log('PASS '+name);}catch(e){results.push({name,result:'FAIL',error:e.message,stack:e.stack});console.log('FAIL '+name+' '+e.message.slice(0,500));}record('integration-results',{results,at:new Date().toISOString()});record('http-evidence'+(resume?'-resume':''),requests);}
async function opened(ticket,at){assert.ok(ticket.subject.startsWith('SLA-QA'));await db.collection('tickets').updateOne({_id:new ObjectId(ticket.id)},{$set:{createdAt:new Date(at)}});}
(async()=>{
 client=await new MongoClient(owner.uri).connect();
 const registry=await client.db('tamar_management').collection('organizationRegistry').findOne({_id:new ObjectId(run.rooms[0].environmentId)});db=client.db(registry.databaseName);
 settings=await http('/settings/rooms/'+run.rooms[0].id);field=settings.value.fields.find(f=>f.type==='select');
 assert.equal(field.name,'שדה חדש 11');assert.deepEqual(field.options,['אפשרות 1','אפשרות 2']);
 await check('first activation version zero and identical 3 hour durations',async()=>{
   const meta=await http(roomUrl());assert.equal(meta.policy.version,0);assert.equal(meta.canManage,true);assert.deepEqual(meta.fields.find(f=>f.id===field.id).options,field.options);
   tickets.one=await create('option-1',field.options[0]);tickets.two=await create('option-2',field.options[1]);tickets.missing=await create('missing',undefined);
   const saved=await activate(policy());assert.equal(saved.policy.version,1);assert.equal(saved.affectedOpen,3);
   for(const name of ['one','two']) {const t=await get(tickets[name].id);assert.equal(new Date(t.sla.dueAt)-new Date(t.createdAt),3*3600000);assert.equal(t.sla.status,'near');}
   assert.equal((await get(tickets.missing.id)).sla.status,'missing');
   const reread=await http(roomUrl());assert.deepEqual(reread.policy.options,policy().options);
   const persisted=await db.collection('slaPolicies').findOne({_id:new ObjectId(run.rooms[0].id)});assert.equal(persisted.version,1);assert.deepEqual(persisted.policy.options,policy().options);
   return {fieldId:field.id,options:field.options,version:saved.policy.version,affectedOpen:saved.affectedOpen};
 });
 await check('server permissions, validation and stale confirmation reject without success',async()=>{
   const meta=await http(roomUrl(),{actor:'user'});assert.equal(meta.canManage,false);
   await http(roomUrl()+'/preview',{actor:'user',method:'POST',body:{policy:policy()},status:403});
   const pre=await http(roomUrl()+'/preview',{method:'POST',body:{policy:policy()}});
   const body={policy:policy(),expectedVersion:pre.expectedVersion,settingsVersion:pre.settingsVersion,previewToken:pre.previewToken};
   await http(roomUrl(),{actor:'user',method:'PUT',body,status:403});
   await http(roomUrl(),{method:'PUT',body:{...body,expectedVersion:999},status:409});
   for(const value of ['',0,-1,1.5,'3']) {const p=policy();p.options[0].duration.value=value;await http(roomUrl()+'/preview',{method:'POST',body:{policy:p},status:400});}
   await http(roomUrl()+'/preview',{method:'POST',body:{policy:{...policy(),fieldId:'other-room-field'}},status:400});
   assert.equal((await http(roomUrl())).policy.version,pre.expectedVersion);
 });
 await check('different hours, 24 hour days and 168 hour weeks update existing and newly created inquiries',async()=>{
   const evidence=[];
   for(const [a,b,unit,factor] of [[3,5,'hours',3600000],[1,2,'days',86400000],[1,2,'weeks',604800000]]) {
     const saved=await activate(policy(a,b,unit));
     for(const [name,amount] of [['one',a],['two',b]]) {const t=await get(tickets[name].id);assert.equal(new Date(t.sla.dueAt)-new Date(t.createdAt),amount*factor);assert.equal(t.sla.policyVersion,saved.policy.version);evidence.push({name,unit,amount,dueAt:t.sla.dueAt,createdAt:t.createdAt});}
     const fresh=await create('new-'+unit,field.options[1]);assert.equal(new Date(fresh.sla.dueAt)-new Date(fresh.createdAt),b*factor);
   }return evidence;
 });
 await check('thresholds ±1ms at six hours, two hours and due date agree with Mongo filters and DTOs',async()=>{
   const now=new Date('2026-10-26T12:00:00.000Z');const evidence=[];
   for(const delta of [21600001,21600000,21599999,7200001,7200000,7199999,1,0,-1]) {
     const t=await create('boundary-'+delta,field.options[0]);await opened(t,+now+delta-86400000);tickets['boundary'+delta]=t;
   }
   await activate(policy(1,1,'days'));
   for(const delta of [21600001,21600000,21599999,7200001,7200000,7199999,1,0,-1]) {
     const t=await db.collection('tickets').findOne({_id:new ObjectId(tickets['boundary'+delta].id)});
     const expected=delta<0?'breached':delta<=21600000?'near':'within';assert.equal(core.statusOf(t,now),expected);
     assert.equal(core.toSlaDto(t,now).remainingMs,delta);
     for(const state of ['within','near','breached'])assert.equal(await db.collection('tickets').countDocuments({_id:t._id,...core.slaMatch(state,now)}),Number(state===expected));
     const attention=await db.collection('tickets').countDocuments({_id:t._id,...core.requiresAttentionMatch(now)});assert.equal(attention,Number(delta<=7200000));
     evidence.push({remainingMs:delta,status:expected,attention:!!attention});
   } return evidence;
 });
 await check('missing and legacy removed option are unmeasurable; active field/options cannot be silently changed',async()=>{
   const bad=await create('legacy-unmapped',field.options[0]);await db.collection('tickets').updateOne({_id:new ObjectId(bad.id)},{$set:{['fieldValues.'+field.id]:'אפשרות שהוסרה'}});
   await activate(policy());const t=await get(bad.id);assert.equal(t.sla.status,'missing');assert.equal(t.sla.reason,'unmapped_option');
   const current=await http('/settings/rooms/'+run.rooms[0].id);
   for(const options of [['אפשרות 1'],['אפשרות 1','שם שונה']]) {const value=structuredClone(current.value);value.fields.find(f=>f.id===field.id).options=options;await http('/settings/rooms/'+run.rooms[0].id,{method:'PUT',body:{value},version:current.version,status:409});}
   return {missing:(await get(tickets.missing.id)).sla.reason,unknown:t.sla.reason};
 });
 await check('transfer A to B to another environment preserves original opening and origin policy updates',async()=>{
   for(const [index,actor] of [[1,'otherRoom'],[2,'otherEnvironment']]) {
     const current=await http('/settings/rooms/'+run.rooms[index].id,{actor});
     await http('/settings/rooms/'+run.rooms[index].id,{actor,method:'PUT',version:current.version,body:{value:{...current.value,fields:settings.value.fields}}});
     await activate(policy(9,10,'days'),index,actor);
   }
   let t=await create('chain-transfer',field.options[0]);const created=t.createdAt,due=t.sla.dueAt;
   for(const [index,actor] of [[1,'otherRoom'],[2,'otherEnvironment']]) {
     const move=await http('/tickets/'+t.id+'/transfers',{method:'POST',status:201,version:t.version,body:{destinationRoomId:run.rooms[index].id,reason:'SLA-QA repeated transfer'}});
     const accepted=await http('/ticket-transfers/'+move.transfer.id+'/accept',{method:'POST',actor,version:move.ticket.version,body:{}});t=accepted.ticket;
     assert.equal(t.createdAt,created);assert.equal(t.sla.dueAt,due);assert.equal(t.sla.policyRoomId,run.rooms[0].id);
   }
   const saved=await activate(policy(5,6));t=await get(t.id);assert.equal(t.sla.policyVersion,saved.policy.version);assert.equal(new Date(t.sla.dueAt)-new Date(created),5*3600000);
   assert.equal((await http(roomUrl(2),{actor:'otherEnvironment'})).policy.options[0].duration.value,9);
   return {createdAt:created,dueAt:t.sla.dueAt,currentRoomId:t.currentRoomId,origin:t.sla.policyRoomId};
 });
 await check('closing freezes result and excludes attention; reopening retains original clock; disabling clears live tracking',async()=>{
   let t=await create('close-reopen',field.options[1]);const openedAt=t.createdAt,due=t.sla.dueAt;
   t=await http('/tickets/'+t.id+'/close',{method:'POST',version:t.version,body:{closureSummary:'SLA-QA close'}});assert.equal(t.status,'CLOSED');const frozen=t.sla;
   await activate(policy(1,1,'weeks'));assert.deepEqual((await get(t.id)).sla.dueAt,frozen.dueAt);
   let dash=await http('/dashboard?roomId='+run.rooms[0].id);assert.ok(!dash.attention.some(row=>row.ticketId===t.id));
   t=await get(t.id);t=await http('/tickets/'+t.id+'/reopen',{method:'POST',version:t.version,body:{}});assert.equal(t.createdAt,openedAt);assert.equal(new Date(t.sla.dueAt)-new Date(openedAt),604800000);
   await activate({mode:'disabled'});assert.equal((await get(t.id)).sla?.enabled||false,false);
   await activate(policy(3,3));return {closedDue:due,reopenedBase:openedAt};
 });
 await check('dashboard counts, attention drilldown, SLA filters and list details agree',async()=>{
   const dashboard=await http('/dashboard?roomId='+run.rooms[0].id);
   const evidence={sla:dashboard.sla,attentionTotal:dashboard.attentionTotal,urgentPriorities:dashboard.definitions.urgentPriorities};
   for(const state of ['within','near','breached']) {
     const list=await http('/dashboard/sla-items?roomId='+run.rooms[0].id+'&selection='+state+'&limit=100');
     assert.equal(list.totalItems,dashboard.sla[state]);for(const t of list.items)assert.equal(t.sla.status,state);
   }
   const attention=await http('/dashboard/sla-items?roomId='+run.rooms[0].id+'&selection=attention&limit=100');
   assert.equal(attention.totalItems,dashboard.attentionTotal);assert.deepEqual(attention.items.map(t=>t.ticketId).sort(),dashboard.attention.map(t=>t.ticketId).sort());
   for(const state of ['near','breached','missing','none']) {
     const list=await http('/tickets?view=OPEN&roomId='+run.rooms[0].id+'&slaStatus='+state+'&limit=100');
     for(const t of list.items)assert.equal(t.sla?.status||'none',state);
   }return evidence;
 });
 await check('urgent priorities match existing dashboard definitions and exclude LOW without an imminent deadline',async()=>{
   const made=[];
   for(const priority of ['LOW','MEDIUM','HIGH','CRITICAL'])made.push(await create('priority-'+priority,field.options[0],{index:1,priority}));
   const dashboard=await http('/dashboard?roomId='+run.rooms[1].id),ids=new Set(dashboard.attention.map(t=>t.ticketId));
   for(const t of made)assert.equal(ids.has(t.id),t.priority!=='LOW');
   assert.deepEqual([...dashboard.definitions.urgentPriorities].sort(),['CRITICAL','HIGH','MEDIUM']);
   return made.map(t=>({priority:t.priority,requiresAttention:ids.has(t.id),dueAt:t.sla.dueAt}));
 });
 record('fixtures',{field,rooms:run.rooms,tickets});
 console.log(JSON.stringify({passed:results.filter(r=>r.result==='PASS').length,failed:results.filter(r=>r.result==='FAIL').length}));
})().catch(e=>{console.error(e);process.exitCode=1;}).finally(async()=>{record('http-evidence'+(resume?'-resume':''),requests);await client?.close();});
