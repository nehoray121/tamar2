'use strict';
const assert = require('node:assert/strict');
const { performance } = require('node:perf_hooks');
const fs = require('node:fs');
const path = require('node:path');
const { startAcceptanceBrowser, expect, navigate, id, request } = require('../itzi/acceptance-browser-runtime.cjs');
const { modelForEnvironment, connectionFor } = require('../../tamar-server/src/infrastructure/database/modelFactory.js');
const { Types } = require('../../tamar-server/node_modules/mongoose');

const output = process.env.TAMAR_ITZI_TEST_OUTPUT;
assert.ok(output && process.env.TAMAR_TEST_OWNERSHIP);
const report = [];
const record = row => { report.push(row); console.log(JSON.stringify(row)); };

async function seed(fixture, start, total, roomIndex=0) {
    const room = fixture.rooms[roomIndex]._id, env = fixture.environment._id, system = fixture.system._id;
    const manager = fixture.users.super.user._id;
    const tickets = (await modelForEnvironment('Ticket', env)).collection;
    const directory = connectionFor('management').db.collection('ticketDirectory');
    for (let offset = start; offset < total; offset += 1000) {
        const rows = Array.from({ length: Math.min(1000, total - offset) }, (_, j) => {
            const n = offset + j;
            const status = n % 4 ? 'OPEN' : 'CLOSED';
            const at = new Date(Date.now() - n * 1000);
            return { _id: new Types.ObjectId(), environmentId: env, systemId: system, storageEnvironmentId: env,
                subEnvironmentId: fixture.subEnvironment._id, originalRoomId: room, currentRoomId: room, visibleRoomIds: [room],
                version: 1, sequenceNumber: n + 1, ticketNumber: `QA-${String(n + 1).padStart(7, '0')}`,
                createdAt: at, updatedAt: at, subject: 'פנייה סינתטית למדידה', description: 'בדיקת ביצועים',
                priority: n % 5 ? 'LOW' : 'HIGH', status, createdBy: manager,
                activeAssigneeIds: status === 'OPEN' ? [manager] : [], activeTransferId: null, fieldValues: { customerName: 'לקוח בדיקה' },
                ...(status === 'CLOSED' && { closedBy: manager, closedAt: at, closureSummary: 'בדיקה' }) };
        });
        await tickets.insertMany(rows);
        await directory.insertMany(rows.map(({ _id, systemId, storageEnvironmentId, originalRoomId, currentRoomId, visibleRoomIds,
            activeAssigneeIds, ticketNumber, sequenceNumber, createdAt, updatedAt, status, version }) => ({
            _id, systemId, storageEnvironmentId, originalRoomId, currentRoomId, visibleRoomIds, activeAssigneeIds,
            ticketNumber, sequenceNumber, createdAt, updatedAt, status, version, activeTransferId: null,
            visibleEnvironmentIds: [env], currentEnvironmentId: env, originEnvironmentId: env
        })));
    }
    return [tickets.conn.db, connectionFor('management').db, connectionFor('users').db];
}


const {monitorEventLoopDelay}=require('node:perf_hooks');
async function measure(env,size,rounds=1){
 const room=id(env.fixture.rooms[0]);
 const databases=await seed(env.fixture,0,size);
 const histogram=monitorEventLoopDelay({resolution:20}),cpu=process.cpuUsage(),start=performance.now();
 const clients=new Set(databases.map(db=>db.client));
 let waiting=0,peak=0,failed=0,peakRSS=0;
 const listeners={connectionCheckOutStarted:()=>{peak=Math.max(++waiting,peak)},connectionCheckedOut:()=>waiting--,connectionCheckOutFailed:()=>{failed++;waiting--}};
 const sample=setInterval(()=>{peakRSS=Math.max(peakRSS,process.memoryUsage().rss)},100);
 for(const c of clients)for(const [k,v] of Object.entries(listeners))c.on(k,v);
 histogram.enable();
 const results=[];
 try{
 for(const db of databases)await db.command({profile:2});
 async function call(actor,path,body){
 const t=performance.now();
 try{
 const r=await request(env.runtime,'/api/'+path,{personalNumber:env.fixture.users[actor].personalNumber,...(body?{method:'POST',body}:{})});
 results.push({actor,path,ms:Math.round(performance.now()-t),status:r.status});
 }catch(e){results.push({actor,path,ms:Math.round(performance.now()-t),status:0,error:e.message.slice(0,100)})}
 }
 for(let round=0;round<rounds;round++)await Promise.all([
 ...Array.from({length:Number(process.env.QA_BOARDS||8)},(_,i)=>call(i%2?'manager':'ordinary','rooms/'+room+'/boards/OPEN/items?page=1&limit=7')),
 ...Array.from({length:Number(process.env.QA_MANAGERS||1)},(_,i)=>call(['manager','super','environmentAdmin','subAdmin'][i%4],'control-center/view',{filters:{roomId:room}})),
 call('super','control-center/reports',{action:'excel',config:{name:'test',filters:{roomId:room},list:'summary',columns:['metric','value'],metrics:[],chart:'none',frequency:''}}),
 call('ordinary','control-center/search',{query:'QA-00123',roomId:room})
 ]);
 }finally{
 histogram.disable();clearInterval(sample);
 for(const c of clients)for(const [k,v] of Object.entries(listeners))c.off(k,v);
 const times=results.map(r=>r.ms).sort((a,b)=>a-b),pct=n=>times[Math.ceil(times.length*n/100)-1];
 const stats={size,results,ms:performance.now()-start,cpu:process.cpuUsage(cpu),peakRSS,peak,failed,loop99:histogram.percentile(99)/1e6,loopMax:histogram.max/1e6,p95:pct(95),p99:pct(99),errors:results.filter(r=>r.status!==200).length};
 record(stats);
 for(const db of databases){
 await db.command({profile:0});
 const profile=await db.collection('system.profile').find({}).sort({millis:-1}).limit(5000).toArray();
 const groups={};
 for(const r of profile){
 const key=r.ns+' '+r.op+' '+r.planSummary;
 const g=groups[key]??={count:0,max:0,total:0,docs:0,returned:0};
 g.count++;g.max=Math.max(g.max,r.millis);g.total+=r.millis;g.docs+=r.docsExamined||0;g.returned+=r.nreturned||0;
 }
 record(Object.entries(groups).sort((a,b)=>b[1].total-a[1].total).slice(0,12));
 for(const r of profile.filter(r=>r.command?.pipeline).slice(0,2)){
 const {aggregate,pipeline}=r.command;
 const plan=await db.command({explain:{aggregate,pipeline,cursor:{}},verbosity:'queryPlanner'});
 report.push({aggregate,pipeline,plan});
 }
 }
 fs.writeFileSync(path.join(output,'benchmark.json'),JSON.stringify(report,null,2));
 assert.equal(stats.errors,0);
 }
}
module.exports={measure,seed};
if(require.main===module)(async()=>{
 const env=await startAcceptanceBrowser({loginMode:'LOCAL',configure:false,fixtureOptions:{roomFields:'none',legacyActorTokens:false}});
 try{await measure(env,50000)}finally{await env.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
