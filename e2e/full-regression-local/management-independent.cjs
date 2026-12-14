'use strict';
const api=require('../itzi/fixture.cjs');
const db=require('../../tamar-server/tests/helpers/testDatabase.js');
const {modelForEnvironment,connectionFor}=require('../../tamar-server/src/infrastructure/database/modelFactory.js');
const {seed}=require('./management-v2.cjs');
const assert=require('node:assert/strict'), fs=require('node:fs');
const dir=process.env.TAMAR_ITZI_TEST_OUTPUT;
const output=[],errors=[];
const check=(name,actual,expected)=>{
 const row={name,actual,expected};output.push(row);
 try{assert.deepEqual(actual,expected,name)}catch(e){errors.push(row);console.error(JSON.stringify(row).slice(0,380))}
};
const day=v=>new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Jerusalem'}).format(v);
const today=day(new Date());
const id=v=>String(v._id||v),ids=a=>a.map(t=>String(t.ticketId||t._id||t.id)).sort();
async function main(){
 db.assertTestIsolation();await db.connectTestDatabase();
 const rt=await api.application();
 try{
 const f=await api.createFixture(rt);
 const [r1,r2]=f.rooms,roomId=id(r1),other=id(r2),u=f.users.ordinary;
 const post=async(name,body,actor='super',status=200)=>{
 const r=await api.request(rt,'/api/control-center/'+name,{method:'POST',token:f.users[actor].token,body});
 assert.equal(r.status,status,name+JSON.stringify(r.body?.error));return r.data};
 const get=async(path,actor='super')=>{
 const r=await api.request(rt,'/api/'+path,{token:f.users[actor].token});
 assert.equal(r.status,200,path+JSON.stringify(r.body?.error));return r.data};
 await seed(f);
 await rt.services.membershipRepository.create({userId:u.user._id,role:'ROOM_USER',scopeType:'ROOM',scopeId:r2._id,roomId:r2._id,
 systemId:f.system._id,environmentId:f.environment._id,subEnvironmentId:f.subEnvironment._id,isActive:true,assignedBy:f.users.super.user._id});
 const collection=(await modelForEnvironment('Ticket',f.environment._id)).collection;
 const raw=await collection.find({}).sort({sequenceNumber:1}).toArray();
 const [one,two,three,four]=raw,odb=collection.conn.db;
 // Add a historical migrated document without SLA or actor events, as well as a linked technical opening.
 const {Types}=require('../../tamar-server/node_modules/mongoose');
 const legacy={...one,_id:new Types.ObjectId(),createdAt:new Date(Date.now()-19*86400000),ticketNumber:'OLD-77',sequenceNumber:77,priority:'HIGH',fieldValues:{},activeAssigneeIds:[u.user._id]};
 delete legacy.sla;delete legacy.createdBy;
 const external={...one,_id:new Types.ObjectId(),ticketNumber:'EXT-78',sequenceNumber:78,sla:{enabled:true,dueAt:new Date(Date.now()+86400000)},fieldValues:{customerId:'0007',customerName:'QA'}};
 await collection.insertMany([legacy,external]);
 const directory=connectionFor('management').db.collection('ticketDirectory');
 const base=await directory.findOne({_id:one._id});
 for(const row of [legacy,external])await directory.insertOne({...base,_id:row._id,sequenceNumber:row.sequenceNumber,ticketNumber:row.ticketNumber,createdAt:row.createdAt});
 const events=odb.collection('events'),created=await events.findOne({ticketId:one._id,eventType:'TICKET_CREATED'});
 await odb.collection('integrationTicketLinks').insertOne({ticketId:external._id,source:'ITZI',systemId:f.system._id,environmentId:f.environment._id,integrationClientId:new Types.ObjectId(),intakeRequestId:new Types.ObjectId(),publicSubject:'QA',publicDescription:'QA',isPublic:true,version:1});
 await events.insertOne({...created,_id:new Types.ObjectId(),ticketId:external._id,ticketNumber:external.ticketNumber});
 const rows=await collection.find({}).toArray();
 const links=new Set((await odb.collection('integrationTicketLinks').find({source:'ITZI'}).toArray()).map(l=>id(l.ticketId)));
 const audit=await events.find({eventType:'TICKET_CREATED'}).toArray();
 const pulse=(tab,roomId,extra={})=>post('pulse',{tab,roomId,active:'1',...extra},'ordinary');
 await pulse('aaaaaaaaaaaa',roomId);await pulse('bbbbbbbbbbbb',roomId);await pulse('cccccccccccc',other);
 const read=(list,filters={},actor='super',extra={})=>post('view',{filters,query:{list,...extra}},actor);
 const fresh=rows.filter(t=>day(t.createdAt)===today),closed=rows.filter(t=>t.status==='CLOSED'),open=rows.filter(t=>t.status==='OPEN');
 const authorizedOpeners=audit.filter(e=>!links.has(id(e.ticketId))&&day(e.createdAt)===today);
 const activeUsers=new Set(authorizedOpeners.map(t=>id(t.actorUserId)));
 const customers=new Set(fresh.map(t=>t.fieldValues.customerId)),measured=closed.filter(t=>t.sla?.outcome);
 const members=await require('../../tamar-server/src/modules/memberships/models/OrganizationMembership.js').find({scopeType:'ROOM',roomId:{$in:[r1._id,r2._id]},isActive:true}).lean();
 const roster=new Set(members.map(m=>id(m.userId)));
 const dur=closed[0].closedAt-closed[0].createdAt;
 const inPeriod=rows.filter(t=>Date.now()-t.createdAt<14*86400000);
 const firstClose=(await events.findOne({ticketId:three._id,eventType:'TICKET_CLOSED'})).createdAt;
 const expected={open:open.length,openedToday:fresh.length,closedToday:closed.length,unassigned:open.filter(t=>!t.activeAssigneeIds?.length).length,
 overdue:open.filter(t=>Date.now()-t.createdAt>=172800000).length,pending:rows.filter(t=>t.activeTransferId).length,
 near:open.filter(t=>t.sla?.dueAt>Date.now()&&t.sla.dueAt-Date.now()<=21600000).length,received:0,
 itzi:links.size,average:dur,median:dur,slaRate:100*measured.filter(t=>t.sla.outcome==='met').length/measured.length,
 customers:customers.size,served:customers.size,withOpen:customers.size,returning:1,repeat:1,multiple:1,assigned:roster.size,
 loginToday:1,online:1,active:1,openersToday:activeUsers.size,closersToday:new Set(closed.map(r=>id(r.closedBy))).size,
 treatedToday:0,inactive:roster.size-activeUsers.size,opened:inPeriod.length,closed:closed.length,openers:activeUsers.size,visited:1,noActions:roster.size-activeUsers.size,
 breached:open.filter(t=>t.sla?.dueAt<Date.now()).length,sla:[...fresh,...closed].filter(t=>t.sla?.enabled).length,reopened:0,activity:fresh.length+closed.length,inProgress:open.filter(t=>t.activeAssigneeIds?.length).length};
 const view=await read('open');
 const config={list:'summary',name:'Validation',metrics:Object.keys(expected),columns:['metric','value'],chart:'heat',frequency:'',filters:{}};
 const summary=await post('reports',{action:'preview',config});
 const sums=Object.fromEntries(summary.rows.items.map(r=>[r.metric,r.value]));
 check('catalog',Object.keys(view.metrics).sort(),Object.keys(expected).sort());
 for(const [k,v] of Object.entries(expected)){
    const detail=await read(k);
    check('V2.'+k,[view.metrics[k],sums[k],detail.rows.total],[v,v,['median','average','slaRate'].includes(k)?1:v]);
 }
 for(const d of view.trend)check('trend.'+d.date,[d.opened,d.closed],[rows.filter(t=>day(t.createdAt)===d.date).length,closed.filter(t=>day(t.closedAt)===d.date).length]);
 const heat=Array.from({length:7},()=>Array(24).fill(0));
 for(const t of inPeriod)heat[new Date(day(t.createdAt)).getUTCDay()][+new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Jerusalem',hour:'2-digit',hourCycle:'h23'}).format(t.createdAt)]++;
 check('heat.7x24',view.heat,heat);
 check('previous',view.before,{opened:1,closed:0});
 check('incident',view.issues.map(x=>[x.issue,x.count,x.affected,x.before,x.repeat,x.possible]),[['מדפסת',inPeriod.length,customers.size,1,true,false]]);
 for(const dimension of ['roomId','environmentId','subEnvironmentId','source','priority']){
 const group=t=>dimension==='roomId'?id(t.currentRoomId):dimension==='source'?links.has(id(t))?'ITZI':'TAMAR':String(t[dimension]);
 const loads=(await read('loads',{},'super',{dimension})).rows.items;
 check(dimension+'.groups',loads.map(l=>l.key).sort(),[...new Set(rows.map(group))].sort());
 for(const l of loads){
 const inGroup=t=>group(t)===l.key;
 const done=closed.filter(inGroup);
 check(dimension+'.'+l.key,[l.open,l.opened,l.closed,l.before,l.breached,l.slaRate,l.average,l.received,l.reopened,l.wait],
 [open.filter(inGroup).length,inPeriod.filter(inGroup).length,done.length,+inGroup(legacy),+inGroup(two),done.length?100:null,done.length?dur:null,0,0,done.length?firstClose-three.createdAt:null]);
 check(dimension+'.drill.'+l.key,ids((await read('group',{},'super',{dimension,group:l.key})).rows.items),ids(rows.filter(inGroup)));
 }}
 for(const [scope,actor,expectedRows] of [[{roomId},'manager',rows.filter(t=>id(t.currentRoomId)===roomId)],[{roomId:other},'destinationManager',[four]],[{environmentId:id(f.environment)},'environmentAdmin',rows],[{subEnvironmentId:id(f.subEnvironment)},'subAdmin',rows],[{priority:'HIGH'},'manager',[legacy]],[{source:'ITZI'},'manager',[external]],[{customer:'A009'},'manager',[two]],[{userId:u.id},'manager',[one,two,three,legacy]]]){
 const x=await read('open',scope,actor);check('scope.'+JSON.stringify(scope),ids(x.rows.items),ids(expectedRows.filter(t=>t.status==='OPEN')))}
 const now=await read('openersToday');
 check('day.distinct',now.rows.items.map(x=>[x.id,x.todayCount,x.opened]),[[u.id,authorizedOpeners.length,authorizedOpeners.length+1]]);
 for(const [room,actor,count] of [[r1,'manager',2],[r2,'destinationManager',1]]){
 const x=await read('openersToday',{},actor);
 check('day.room.'+actor,x.rows.items.map(v=>[v.todayCount,v.todayRooms]),[[count,room.name+' ('+count+')']])}
 const usr=(await post('view',{query:{profile:'user',id:u.id}})).person;
 check('user.profile',[usr.opened,usr.closed,usr.open,usr.todayCount,usr.slaRate,usr.actions],[4,1,1,3,100,5]);
 const client=await post('view',{query:{profile:'customer',id:'0007'}});
 check('customer.profile',[client.person.count,client.person.closed,client.person.open,client.person.repeat,client.rows.total],[4,1,3,true,4]);
 const range={period:'custom',from:day(three.createdAt),to:day(three.createdAt)};
 const past=await read('openers',range);
 check('historical.period',[past.metrics.opened,past.metrics.closed,past.rows.items[0]?.todayCount,past.rows.items[0]?.opened],[1,0,3,1]);
 await pulse('aaaaaaaaaaaa',roomId,{end:'1'});check('tabs.remaining',(await read('online',{},'manager')).rows.total,1);
 await pulse('bbbbbbbbbbbb',roomId,{end:'1'});check('tabs.other',(await read('online',{},'manager')).rows.total,0);
 check('tabs.secondRoom',(await read('online',{},'destinationManager')).rows.total,1);
 await post('view',{filters:{roomId:other}},'manager',403);
 await post('reports',{action:'preview',config:{...config,filters:{roomId:other}}},'manager',403);
 const inventory={};
 for(const [kind,rid,cohort] of [['roomId',roomId,rows.filter(r=>id(r.currentRoomId)===roomId)],['subEnvironmentId',id(f.subEnvironment),rows],['environmentId',id(f.environment),rows],['systemId',id(f.system),rows]]){
 const q=kind+'='+rid+'&grouping=daily',dash=await get('dashboard?'+q+'&groupField=priority&includeExportDetails=true');
 inventory[kind]=dash;
 const inScope=t=>cohort.some(c=>id(t)===id(c));
 const opened=open.filter(inScope);
 const kpis={total:cohort,open:opened,closed,appInquiries:cohort.filter(t=>links.has(id(t))),overdue:opened.filter(t=>Date.now()-t.createdAt>=172800000),urgent:opened.filter(t=>t.priority!=='LOW'),
 unassigned:opened.filter(t=>!t.activeAssigneeIds?.length),assignedOpen:opened.filter(t=>t.activeAssigneeIds?.length),recentlyHandled:closed,openedToday:fresh.filter(inScope),averageTime:closed};
 for(const [k,list] of Object.entries(kpis)){
 if(k!=='assignedOpen')check(kind+'.'+k,dash.metrics[({urgent:'urgentOpen',averageTime:'averageHandlingHours'})[k]||k],k==='averageTime'?72:list.length);
 const detail=await get('dashboard/kpi-items?'+q+'&selection='+k);
 check(kind+'.drill.'+k,ids(detail.items),ids(list));
 }
 for(const [k,key] of Object.entries({closureRate:'closed',overdueRate:'overdue',urgentRate:'urgent',unassignedRate:'unassigned'})){
 const detail=await get('dashboard/kpi-items?'+q+'&selection='+k);
 check(kind+'.ratio.'+k,ids(detail.items),ids(kpis[key]));}
 for(const [k,v] of Object.entries({near:opened.filter(t=>t.sla?.dueAt>Date.now()&&t.sla.dueAt-Date.now()<=21600000),within:[external],breached:[two],missing:[],closed_met:closed,closed_breached:[],measured:closed,missing_closed:[],none:[legacy]})){
 const detail=await get('dashboard/sla-items?'+q+'&selection='+k);
 check(kind+'.slaDrill.'+k,ids(detail.items),ids(v));
 if(k!=='none')check(kind+'.sla.'+k,dash.sla[({missing:'missingOpen',closed_met:'met',closed_breached:'missed',missing_closed:'missingClosed'})[k]||k],v.length)}
 check(kind+'.compliance',dash.sla.percent,100);
 check(kind+'.attention',ids(dash.attention),ids((await get('dashboard/sla-items?'+q+'&selection=attention')).items));
 check(kind+'.trendAll',ids(dash.trend.flatMap(t=>t.items)),ids(cohort));
 for(const g of dash.trend)check(kind+'.trend.'+g.label,ids(g.items),ids(cohort.filter(t=>day(t.createdAt)===g.label)));
 for(const g of dash.activityTrend)check(kind+'.activity.'+g.label,[g.opened,g.closed],[cohort.filter(t=>day(t.createdAt)===g.label).length,closed.filter(t=>day(t.closedAt)===g.label).length]);
 for(const p of dash.priorityData)check(kind+'.priority.'+p.key,p.value,cohort.filter(t=>t.priority===p.key).length);
 for(const g of dash.categoryTrend)check(kind+'.category.'+g.key,ids(g.items),ids(cohort.filter(t=>t.priority===g.key)));
 check(kind+'.categoryAll',ids(dash.categoryTrend.flatMap(t=>t.items)),ids(cohort));
 check(kind+'.inventory',ids(dash.inquiries),ids(cohort));
 check(kind+'.attentionCount',dash.attentionTotal,opened.length);
 check(kind+'.attentionRows',ids(dash.attention),ids(opened));
 for(const [table,field] of [['environments','environmentId'],['subEnvironments','subEnvironmentId'],['rooms','currentRoomId']]){
 const expectation={};for(const t of opened)expectation[t[field]]=(expectation[t[field]]||0)+1;
 check(kind+'.'+table,Object.fromEntries(dash.loads[table].map(l=>[l._id,l.value])),expectation)}
 check(kind+'.workload',dash.workload.filter(w=>w.total>0).map(w=>[w.userId,w.total,w.urgent,w.slaBreached]),[[u.id,1,1,0]]);
 const scoped=await get('dashboard?'+q+'&dateFrom='+today+'&dateTo='+today);
 check(kind+'.today',[scoped.metrics.total,scoped.metrics.closed,scoped.sla.measured,scoped.activityTrend.find(d=>d.label===today)?.closed],[fresh.filter(inScope).length,0,1,1]);
 }
 const previous=await get('control-center?roomId='+roomId);
 const direct=await get('control-center?environmentId='+id(f.environment));
 for(const [name,key] of [['environmentLoad','environmentId'],['subEnvironmentLoad','subEnvironmentId']]){
 const expectedLoads={};for(const t of open)expectedLoads[id(t[key])]=(expectedLoads[id(t[key])]||0)+1;
 check('legacy.'+name,Object.fromEntries(direct.performance[name].map(t=>[t.id,t.value])),expectedLoads);
 }
 const leases=await connectionFor('management').db.collection('runtime').find({recordKind:'CC_VISIT',owner:u.id}).toArray();
 const personal=await events.find({actorUserId:u.user._id,eventType:{$in:['TICKET_CLOSED','TICKET_CREATED']}}).toArray();
 check('profile.last',Date.parse(usr.last),Math.max(...personal.filter(t=>!links.has(id(t.ticketId))).map(e=>+e.createdAt)));
 check('profile.lastSeen',Date.parse(usr.lastSeen),Math.max(...leases.map(e=>+e.last)));
 check('profile.latest',Date.parse(client.person.latest),Math.max(...rows.filter(t=>t.fieldValues.customerId==='0007').map(t=>+t.createdAt)));
 const openedBy=await read('openers');
 for(const room of [r1,r2]){
   const count=audit.filter(t=>id(t.roomId)===id(room)&&!links.has(id(t.ticketId))).length;
   check('profile.roomCount.'+room.name,openedBy.rows.items[0].openingRooms.includes(room.name+' ('+count+')'),true);
 }
 const activityReport=await post('reports',{action:'preview',config:{...config,list:'activity',columns:['number','wait','duration']}});
 for(const row of activityReport.rows.items){
 const doc=rows.find(t=>id(t)===row.id),first=personal.find(t=>id(t.ticketId)===row.id&&t.eventType==='TICKET_CLOSED');
 check('detail.'+row.number,[row.duration,row.wait],[doc.closedAt?doc.closedAt-doc.createdAt:null,first?first.createdAt-doc.createdAt:null])}
 const slaDetail=await read('sla');
 check('sla.states',Object.fromEntries(slaDetail.rows.items.map(t=>[t.number,t.sla])),Object.fromEntries(rows.filter(t=>t.sla?.enabled).map(t=>[t.ticketNumber,t.closedAt?'closed_met':t.sla.dueAt<Date.now()?'breached':t.sla.dueAt-Date.now()>21600000?'within':'near'])));
 const immutableOpen=await read('openersToday',{},'manager');
 const originEvents=await events.find({actorUserId:u.user._id,roomId:r1._id,eventType:'TICKET_CREATED'}).toArray();
 check('profile.duplicates',immutableOpen.rows.items[0].todayCount,new Set(originEvents.filter(t=>!links.has(id(t.ticketId))&&day(t.createdAt)===today).map(t=>id(t.ticketId))).size);

 inventory.previous=previous;
 const roles=await require('../../tamar-server/src/modules/memberships/models/OrganizationMembership.js').find({isActive:true,systemId:f.system._id,
 $or:[{roomId:r1._id},{scopeType:'SYSTEM'},{scopeType:'ENVIRONMENT',scopeId:f.environment._id},{scopeType:'SUB_ENVIRONMENT',scopeId:f.subEnvironment._id}]}).lean();
 const scopedUsers=new Set(roles.map(m=>id(m.userId))).size;
 const admins=new Set(roles.filter(m=>m.role!=='ROOM_USER').map(m=>id(m.userId))).size;
 const roomOpen=open.filter(t=>id(t.currentRoomId)===roomId);
 const roomActive=roomOpen.length;
 check('legacy.kpis',Object.fromEntries(previous.overview.kpis.map(k=>[k.id,k.value])),{open:roomActive,pending:0,transferred:0,overdue:1,unassigned:roomActive-1,avg:(dur/3600000)+' ש׳',rooms:1,users:scopedUsers});
 check('legacy.users',previous.users.kpis.map(k=>k.value),[scopedUsers,scopedUsers,0,admins,'אין נתונים']);
 check('legacy.openClosed',previous.performance.openVsClosed.map(k=>k.value),[roomActive,closed.length]);
 check('legacy.categories',previous.performance.categories.map(k=>k.value).sort(),[1,roomActive].sort());
 check('legacy.workload',previous.performance.workload.map(w=>[w.userId,w.total,w.urgent,w.slaBreached]),[[u.id,1,1,0]]);
 check('legacy.roomLoad',previous.performance.roomLoad.map(w=>[w.id,w.value]),[[roomId,roomActive]]);
 check('legacy.response',previous.performance.response.map(k=>k.value),[dur/3600000,1,closed.length,1,100]);
 for(const d of previous.overview.trend)check('legacy.'+d.label,[d.opened,d.closed],[rows.filter(t=>id(t.currentRoomId)===roomId&&day(t.createdAt)===d.label).length,closed.filter(t=>day(t.closedAt)===d.label).length]);
 fs.writeFileSync(dir+'/dashboard.json',JSON.stringify(inventory,null,2));
 // Transfer the ticket out of the visible scope. The original event remains visible without disclosing the new room.
 await collection.updateOne({_id:one._id},{$set:{currentRoomId:r2._id,visibleRoomIds:[r1._id,r2._id]}});
 await directory.updateOne({_id:one._id},{$set:{currentRoomId:r2._id,visibleRoomIds:[r1._id,r2._id]}});
 const after=await read('openersToday',{},'manager');
 check('transfer.sameOrigin',[after.rows.items[0]?.todayCount,after.rows.items[0]?.todayRooms,after.metrics.open],[2,r1.name+' (2)',3]);
 await post('view',{query:{ticket:id(one)}},'manager',403);
 const log=async(eventType,roomId,n)=>events.insertOne({...created,_id:new Types.ObjectId(),roomId,createdAt:new Date(),eventType,versionBefore:n,versionAfter:n+1});
 await log('TICKET_UPDATED',r2._id,10);await log('TICKET_UPDATED',r2._id,11);
 await log('TICKET_REOPENED',r2._id,12);await log('TICKET_TRANSFER_ACCEPTED',r2._id,13);
 await collection.updateOne({_id:four._id},{$set:{'fieldValues.customerId':'XXXX'}});
 const updated=await read('assigned');
 const userRow=updated.rows.items.find(v=>v.id===u.id);
 const steps=await events.find({ticketId:one._id,actorUserId:u.user._id,roomId:r2._id}).toArray();
 const distinct=action=>new Set(steps.filter(s=>s.eventType===action).map(s=>id(s.ticketId))).size;
 check('events.edits',[userRow.edited,userRow.treated,userRow.received,userRow.reopened,updated.metrics.reopened,updated.metrics.treatedToday],
 [distinct('TICKET_UPDATED'),1,distinct('TICKET_TRANSFER_ACCEPTED'),distinct('TICKET_REOPENED'),1,1]);
 const isolated=(await read('assigned',{},'manager')).rows.items.find(v=>v.id===u.id);
 check('events.isolation',[isolated.edited,isolated.received,isolated.reopened,isolated.treated],[0,0,0,0]);
 const incident=(await read('issues')).rows.items[0];
 check('incident.positive',[incident.affected,incident.possible],[3,true]);
 console.log(JSON.stringify({checks:output.length,failed:errors.length}));assert.equal(errors.length,0);
 }finally{fs.writeFileSync(dir+'/independent.json',JSON.stringify(output,null,2));await new Promise(r=>rt.server.close(r));await db.dropAndDisconnectTestDatabase()}
}
main().catch(e=>{console.error(e);process.exitCode=1});
