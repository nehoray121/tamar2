const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {audit,runtime,record,dbRead}=require('./helpers.cjs');
const mongoose=require('../../tamar-server/node_modules/mongoose');
const core=require('../../tamar-server/src/modules/sla/slaCore.js');
async function main(){
 const fixture=require(path.join(audit.output,'assertions/SLA-fixture.json'));const breached=fixture.tickets.find(t=>t.kind==='breached');
 const events=await dbRead('slaEvents',{ticketId:new mongoose.Types.ObjectId(breached.id),kind:'BREACHED'},{ticketId:1,kind:1,thresholdAt:1,processedAt:1,roomId:1});assert.equal(events.length,1);
 const cycles=fs.readFileSync(path.join(runtime.temporary,'sla-worker.log'),'utf8').trim().split(/\r?\n/).map(s=>JSON.parse(s)).filter(x=>x.message==='sla.cycle.completed');assert(cycles.some(c=>c.processed===1));const last=cycles.at(-1);assert.equal(last.processed,0);assert(cycles.length>=3);
 const intervals=cycles.slice(1).map((c,i)=>Date.parse(c.timestamp)-Date.parse(cycles[i].timestamp));assert(intervals.every(x=>x>=300000&&x<310000));
 record('SLA-05',{evidenceType:'REAL_BACKGROUND_WORKER_DB',workerIntervalConstant:core.INTERVAL_MS,cycles,intervals,events,checks:'normal startup; real due catch-up; subsequent cycles without duplicate event',limitations:'No process downtime restart injected; supported startup=true behavior covered by existing server integration tests.'});
 const now=new Date('2026-09-26T12:00:00Z'),ms=3600000;
 const cases=[['none',false,null,'LOW',false],['breached',true,-1,'LOW',true],['two-minus',true,2*ms-1,'LOW',true],['two-equal',true,2*ms,'LOW',true],['two-plus',true,2*ms+1,'LOW',false],['six-minus',true,6*ms-1,'LOW',false],['six-equal',true,6*ms,'LOW',false],['six-plus',true,6*ms+1,'LOW',false],['urgent-and-sla',true,-1,'HIGH',true],['urgent-without-sla',false,null,'MEDIUM',true],['critical',false,null,'CRITICAL',true]];
 const connection=await mongoose.createConnection(runtime.uri,{dbName:'audit_sla_boundaries_654e0396'}).asPromise();
 try{const collection=connection.db.collection('syntheticAttentionFixtures');const docs=cases.map(([label,enabled,delta,priority])=>({_id:label,status:'OPEN',priority,sla:{enabled,dueAt:delta===null?null:new Date(+now+delta)}}));await collection.insertMany(docs);
 const query={$and:[{status:'OPEN'},core.requiresAttentionMatch(now)]};const matches=await collection.find(query,{projection:{_id:1}}).toArray();assert.deepEqual(matches.map(x=>x._id).sort(),cases.filter(x=>x[4]).map(x=>x[0]).sort());assert.equal(matches.filter(x=>x._id==='urgent-and-sla').length,1);
 const results=docs.map(d=>({id:d._id,dueAt:d.sla.dueAt,attention:matches.some(x=>x._id===d._id),status:core.statusOf(d,now)}));assert.equal(results.find(x=>x.id==='six-equal').status,'near');assert.equal(results.find(x=>x.id==='six-plus').status,'within');record('SLA-04',{evidenceType:'REAL_ISOLATED_MONGO_QUERY_WITH_DETERMINISTIC_SERVER_CLOCK',now,query,results,warningMs:core.WARNING_MS,attentionMs:core.ATTENTION_MS});
 }finally{await connection.close();}
 console.log(JSON.stringify({workerEvents:events.length,realCycles:cycles.length,boundaryCases:cases.length,passed:true}));
}
main().catch(e=>{console.error(e);process.exitCode=1;});
