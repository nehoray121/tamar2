const api=require('../itzi/fixture.cjs');
const db=require('../../tamar-server/tests/helpers/testDatabase.js');
const Ticket=require('../../tamar-server/src/modules/tickets/models/Ticket.js');
const History=require('../../tamar-server/src/modules/tickets/models/TicketHistory.js');
const assert=require('node:assert/strict');
async function main(){
 db.assertTestIsolation();
 await db.connectTestDatabase();
 const runtime=await api.application();
 try{
 const f=await api.createFixture(runtime);
 const roomId=api.id(f.rooms[0]),other=api.id(f.rooms[1]),uid=f.users.ordinary.id;
 const post=async(name,body,actor='manager',status=200)=>{
    const r=await api.request(runtime,'/api/control-center/'+name,{method:'POST',token:f.users[actor]?.token,body});
    assert.equal(r.status,status,name+' '+JSON.stringify(r.body).slice(0,260));
    return r.data;
 };
 await seed(f);
 await post('pulse',{tab:'1234567890ab',roomId,active:'1'},'ordinary');
 // One ticket in this room was opened three days ago and closed today.
 // The inventory is by opening date, but the activity graph counts closures by event date.
 const day=new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Jerusalem'}).format(new Date());
 const route='/api/dashboard?roomId='+roomId+'&dateFrom='+day+'&dateTo='+day;
 const loaded=await api.request(runtime,route,{token:f.users.manager.token});
 assert.equal(loaded.status,200,JSON.stringify(loaded.body?.error));
 assert.equal(loaded.data.metrics.total,2);
 assert.deepEqual(loaded.data.activityTrend,[{label:day,opened:2,closed:1}]);
 const forbidden=await api.request(runtime,route.replace(roomId,other),{token:f.users.manager.token});
 assert.equal(forbidden.status,403);
 const view=await post('view',{});
 console.log(JSON.stringify(view.metrics));
 const expected={open:2,customers:2,closed:1,opened:3,near:1,breached:1,assigned:2,openersToday:1,closersToday:1,online:1,active:1,unassigned:2,slaRate:100};
 for(const [k,v] of Object.entries(expected))assert.equal(view.metrics[k],v,k);
 await post('view',{},'ordinary',403);
 await post('view',{},'missing',401);
 await post('view',{filters:{roomId:other}},'manager',403);
 await post('view',{filters:{roomId:{$ne:null}}},'manager',400);
 for(const a of ['environmentAdmin','subAdmin','super'])assert.equal((await post('view',{},a)).metrics.open,3);
 assert.equal((await post('search',{query:'0007'},'ordinary')).total,3);
 assert.equal((await post('view',{query:{profile:'customer',id:'0007'}})).rows.total,2);
 assert.equal((await post('view',{query:{profile:'user',id:uid}})).person.opened,3);
 const config={name:'QA',list:'summary',metrics:['open'],columns:['metric','value'],filters:{roomId},frequency:'weekly',chart:'trend'};
 for(const action of ['template','schedule','preview','excel','print','pdf']){
    const data=await post('reports',{config,action});
    if(data.rows)assert.equal(data.rows.items.find(v=>v.metric==='open').value,2);
 }
 assert.equal((await post('reports',{action:'library'})).length,5);
 const Membership=require('../../tamar-server/src/modules/memberships/models/OrganizationMembership.js');
 const Environment=require('../../tamar-server/src/modules/organization/models/Environment.js');
 const {runtime:store,interval}=require('../../tamar-server/src/modules/analytics/managementScope.js');
 const {runSchedules}=require('../../tamar-server/src/modules/analytics/managementCenter.js');
 const member={userId:f.users.manager.id,systemId:f.system._id,environmentId:f.environment._id,subEnvironmentId:f.subEnvironment._id,
     scopeType:'ROOM',scopeId:other,roomId:other,role:'ROOM_USER',isActive:true,assignedBy:f.users.super.id};
 await Membership.create(member);
 assert.equal((await post('view',{})).metrics.open,2);
 await post('view',{filters:{roomId:other}},'manager',403);
 await post('reports',{config:{...config,filters:{roomId:other}},action:'preview'},'manager',403);
 const foreign=await Ticket.findOne({currentRoomId:other}).lean();
 await post('view',{query:{ticket:String(foreign._id)}},'manager',403);
 await post('search',{ticket:String(foreign._id)},'ordinary',403);
 await post('search',{query:{$gt:''}},'ordinary',400);
 assert.equal((await post('search',{query:'(.*)+'})).total,0);
 await post('pulse',{tab:'0123456789abcdef',roomId,active:'1'},'ordinary');
 await post('pulse',{tab:'1234567890ab',end:'1'},'ordinary');
 assert.equal((await post('view',{})).metrics.online,1);
 await post('pulse',{tab:'0123456789abcdef',end:'1'},'ordinary');
 assert.equal((await post('view',{})).metrics.online,0);
 for(const [from,hours] of [['2026-03-27',23],['2026-10-25',25]]){
    const p=interval({period:'day',from},new Date('2027-01-01'));
    assert.equal((p.end-p.start)/3600000,hours);
 }
 const smtp=await require('../customer-email-notifications/smtp-capture.cjs').createCapture();
 try{
    Object.assign(process.env,{CUSTOMER_EMAIL_MODE:'capture',SMTP_HOST:'127.0.0.1',SMTP_PORT:String(smtp.port),SMTP_TLS_MODE:'plain',SMTP_USER:'',SMTP_PASSWORD:'',SMTP_CA_FILE:''});
    await Environment.collection.updateOne({_id:f.environment._id},{$set:{emailSettings:{fromAddress:'qa@example.test',defaultEmailDomain:'example.test'}}});
    assert.equal((await post('reports',{action:'email',config})).state,'ACCEPTED');
    assert.equal(smtp.messages.length,1);
    const due=new Date(Date.now()+8*86400000);
    await Promise.all([runSchedules(runtime.services.analyticsService,due),runSchedules(runtime.services.analyticsService,due)]);
    assert.equal(smtp.messages.length,2);
    await Membership.updateOne({roomId:other,userId:f.users.manager.id},{$set:{role:'ROOM_MANAGER'}});
    assert.equal((await post('view',{})).metrics.open,3);
    await Membership.updateOne({roomId,userId:f.users.manager.id},{$set:{isActive:false}});
    assert.equal((await post('view',{})).metrics.open,1);
    await post('view',{filters:{roomId}},'manager',403);
    assert.equal((await post('reports',{action:'library'})).length,0);
    await post('reports',{action:'excel',config},'manager',403);
    await runSchedules(runtime.services.analyticsService,new Date(+due+8*86400000));
    assert.equal(smtp.messages.length,2);
    assert.equal((await store().findOne({recordKind:'CC_REPORT',kind:'schedule'})).state,'BLOCKED');
 }finally{await smtp.close();}
 console.log('MANAGEMENT PASS');
 }finally{await new Promise(done=>runtime.server.close(done));await db.dropAndDisconnectTestDatabase()}
}
async function seed(f){
 const roomId=api.id(f.rooms[0]),other=api.id(f.rooms[1]),uid=f.users.ordinary.id;
 const make=async(i,room=roomId)=>{
    const closed=i===3;
    const now=new Date();
    const t=await Ticket.create({systemId:f.system._id,environmentId:f.environment._id,subEnvironmentId:f.subEnvironment._id,
        currentRoomId:room,originalRoomId:room,visibleRoomIds:[room],sequenceNumber:i,ticketNumber:'CC-000'+i,
        subject:'מדפסת '+i,description:'תקלה במדפסת',createdBy:uid,createdAt:new Date(+now-(closed?3*86400000:0)),
        fieldValues:{customerId:i===2?'A009':'0007',customerName:'לקוח '+i,phone:'0500001234',treatment:'QA action'},
        ...(closed?{status:'CLOSED',closedAt:now,closedBy:uid,closureSummary:'נפתר',sla:{enabled:true,outcome:'met'}}:
        {sla:{enabled:true,dueAt:new Date(+now+(i===2?-1:1)*3600000)}})});
    const event={ticketId:t._id,ticketNumber:t.ticketNumber,systemId:f.system._id,environmentId:f.environment._id,subEnvironmentId:f.subEnvironment._id,roomId:room,actorUserId:uid,actorRoleContext:'ROOM_USER',versionBefore:0,versionAfter:1};
    await History.create({...event,eventType:'TICKET_CREATED',createdAt:t.createdAt});
    if(closed)await History.create({...event,eventType:'TICKET_CLOSED',versionBefore:1,versionAfter:2});
    return t;
 };
 for(let i=1;i<=4;i++)await make(i,i===4?other:roomId);
}
module.exports={seed};
if(require.main===module)main().catch(e=>{console.error(e);process.exitCode=1});
