const api=require('../itzi/fixture.cjs');
const db=require('../../tamar-server/tests/helpers/testDatabase.js');
const assert=require('node:assert/strict');
const {modelForEnvironment,getDirectoryCollection}=require('../../tamar-server/src/infrastructure/database/modelFactory.js');
const {Types}=require('../../tamar-server/node_modules/mongoose');
const {seed}=require('./management-v2.cjs');
(async()=>{
 db.assertTestIsolation();await db.connectTestDatabase();
 const runtime=await api.application();
 try{
 const f=await api.createFixture(runtime);await seed(f);
 const model=(await modelForEnvironment('Ticket',f.environment._id)).collection;
 const ticket=await model.findOne({ticketNumber:'CC-0001'});
 const directory=getDirectoryCollection(),base=await directory.findOne({_id:ticket._id});
 const roomId=api.id(f.rooms[0]);
 const stats={};
 async function run(name,body,actor='manager'){
    const path=name==='dashboard'?'/api/dashboard?roomId='+roomId:'/api/control-center/'+name;
    const begin=performance.now();
    const r=await api.request(runtime,path,{token:f.users[actor].token,...(body?{method:'POST',body}:{headers:{Accept:'application/json; tamar-export-details=1; tamar-paged=1'}})});
    const ms=performance.now()-begin;
    console.log(JSON.stringify({name,ms,status:r.status,rss:process.memoryUsage().rss,cpu:process.cpuUsage(),rows:r.data?.rows?.total}));
    assert.equal(r.status,200);
    (stats[name]||=[]).push(ms);
    return r.data;
 }
 let n=0;
 for(const total of [10000,100000]){
    const begin=performance.now();
    for(;n<total;n+=1000){
        const rows=Array.from({length:1000},(_,i)=>({...ticket,_id:new Types.ObjectId(),sequenceNumber:n+i+500000,ticketNumber:'LOAD-'+(n+i),
            fieldValues:{...ticket.fieldValues,customerId:'U'+((n+i)%5000)},description:'טקסט סינתטי בלבד '.repeat(40)}));
        await model.insertMany(rows);
        await directory.insertMany(rows.map(r=>({...base,_id:r._id,sequenceNumber:r.sequenceNumber,ticketNumber:r.ticketNumber})));
    }
    console.log(JSON.stringify({insertMs:performance.now()-begin,total}));
    const filters={roomId};
    const config={name:'QA',list:'summary',metrics:['open'],columns:['metric','value'],filters,frequency:'',chart:'trend'};
    for(let j=0;j<2;j++){
        const view=await run('view',{filters});
        assert.equal(view.metrics.open,total+2);
        assert.equal(view.metrics.customers,5002);
        const [a,b,c,d]=await Promise.all([run('view',{filters},'super'),run('reports',{config,action:'preview'}),
            run('search',{query:'LOAD-9999'}),run('search',{query:'LOAD-8888'},'subAdmin')]);
        assert.equal(a.metrics.open,b.metrics.open);assert.equal(c.total,total===10000?1:11);assert.equal(d.total,c.total);
    }
    const roomData=await run('dashboard');
    assert.equal(roomData.metrics.open,total+2);
    if(total>=100000){
        assert.equal(roomData.paged,true);
        const bucket=roomData.trend[0];
        const drill=await api.request(runtime,'/api/dashboard/kpi-items?selection=total&roomId='+roomId+'&bucket='+bucket.label,
            {token:f.users.manager.token});
        assert.equal(drill.status,200,JSON.stringify(drill.body?.error));
        assert.equal(drill.data.totalItems,bucket.total);assert.equal(drill.data.items.length,25);
    }
    console.log(JSON.stringify({total,stats}));
 }
 }finally{await new Promise(done=>runtime.server.close(done));await db.dropAndDisconnectTestDatabase()}
})().catch(e=>{console.error(e);process.exitCode=1});
