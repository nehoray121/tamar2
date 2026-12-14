const api=require('../itzi/fixture.cjs'),db=require('../../tamar-server/tests/helpers/testDatabase.js');
const {modelForEnvironment}=require('../../tamar-server/src/infrastructure/database/modelFactory.js');
const assert=require('node:assert/strict'),fs=require('node:fs');
(async()=>{
 db.assertTestIsolation();await db.connectTestDatabase();const rt=await api.application();
 try{
 const f=await api.createFixture(rt),roomId=api.id(f.rooms[0]),destination=api.id(f.rooms[1]);
 const call=async(path,body,actor='manager',version,method='POST')=>{
 const r=await api.request(rt,'/api/'+path,{method,token:f.users[actor].token,body,headers:version?{'If-Match':'"'+version+'"'}:{}});
 assert.ok([200,201].includes(r.status),path+' '+r.status+JSON.stringify(r.body?.error));return r.data};
 const view=(list,actor='manager')=>call('control-center/view',{query:{list}},actor);
 const form={roomId,clientRequestId:require('crypto').randomUUID(),description:'test outgoing activity',subject:'test transfer',priority:'LOW',fieldValues:{customerId:'0000000123',customerName:'QA',phone:'0501234567'}};
 const ticket=await call('tickets',form,'ordinary');
 const path='tickets/'+ticket.id;
 const sent=await call(path+'/transfers',{destinationRoomId:destination,reason:'test transfer'},'ordinary',ticket.version);
 const pendingDoc=await (await modelForEnvironment('Ticket',f.environment._id)).collection.findOne({ticketNumber:ticket.ticketNumber});
 assert.equal(String(pendingDoc.currentRoomId),destination);
 assert.equal(String(pendingDoc.activeTransferId),sent.transfer.id);
 assert.equal((await view('pending','manager')).rows.total,0);
 const before=await view('pending','destinationManager');
 assert.equal(before.rows.total,1);
 const accepted=await call('ticket-transfers/'+sent.transfer.id+'/accept',{},'destinationManager',sent.ticket.version);
 const events=(await modelForEnvironment('TicketTransfer',f.environment._id)).collection;
 const raw=await events.find({recordKind:'TRANSFER'}).toArray();
 assert.equal(raw.length,1);assert.equal(raw[0].status,'ACCEPTED');
 assert.equal(String(raw[0].ticketId),ticket.id);
 const src=await view('assigned'),dest=await view('assigned','destinationManager');
 const sender=src.rows.items.find(x=>x.id===f.users.ordinary.id),receiver=dest.rows.items.find(x=>x.id===f.users.destinationManager.id);
 assert.deepEqual([src.metrics.open,src.metrics.pending,src.metrics.received,src.metrics.openersToday],[0,0,0,1]);
 assert.deepEqual([sender.opened,sender.todayCount,sender.transferred,sender.received],[1,1,1,0]);
 assert.equal(sender.todayRooms,f.rooms[0].name+' (1)');
 assert.deepEqual([dest.metrics.open,dest.metrics.pending,dest.metrics.received,dest.metrics.openersToday],[1,0,1,0]);
 assert.deepEqual([receiver.transferred,receiver.received,receiver.treated],[0,1,1]);
 const inbound=await view('received','destinationManager');assert.equal(inbound.rows.items[0].id,ticket.id);
 const config={list:'loads',name:'QA',columns:['received','name'],filters:{},chart:'none',metrics:['received'],frequency:''};
 const report=await call('control-center/reports',{config,action:'excel'},'destinationManager');
 assert.equal(report.rows.items[0].received,1);
 await call(path+'/close',{closureSummary:'resolved'},'destinationManager',accepted.ticket.version);
 const destEnd=await view('closed','destinationManager');
 assert.equal(destEnd.metrics.closed,1);assert.equal(destEnd.metrics.open,0);assert.equal(destEnd.metrics.received,1);
 assert.equal((await view('closed')).metrics.closed,0);
 const evidence={ticket:ticket.ticketNumber,source:sender,destination:receiver,summary:destEnd.metrics};
 fs.writeFileSync(process.env.TAMAR_ITZI_TEST_OUTPUT+'/flow.json',JSON.stringify(evidence,null,2));console.log('Transfer and actor separation verified');
 }finally{await new Promise(r=>rt.server.close(r));await db.dropAndDisconnectTestDatabase()}
})().catch(e=>{console.error(e);process.exitCode=1});