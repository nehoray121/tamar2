'use strict';
const {seed}=require('./management-mixed.cjs');
const db=require('../../tamar-server/tests/helpers/testDatabase.js');
const api=require('../itzi/fixture.cjs'),assert=require('node:assert/strict');
async function main(){
 db.assertTestIsolation();await db.connectTestDatabase();const rt=await api.application();
 try{
 const fixture=await api.createFixture(rt);
 await seed(fixture,0,12001);
 const roomId=api.id(fixture.rooms[0]);
 const config={list:'activity',name:'limits',columns:['number'],metrics:['opened'],filters:{roomId},frequency:'',chart:'none'};
 const run=async(action,page,status=200)=>{
 const r=await api.request(rt,'/api/control-center/reports',{method:'POST',token:fixture.users.manager.token,body:{config,action,page}});
 assert.equal(r.status,status,JSON.stringify(r.body?.error));return r.data};
 for(const page of [0,-1,'1.5',{},'999999999'])await run('preview',page,400);
 await run('pdf',1,400);
 const first=await run('preview',1),last=await run('preview',121);
 assert.equal(first.rows.total,12001);assert.equal(first.rows.items.length,100);
 assert.equal(last.rows.items.length,1);assert.equal(last.rows.items[0].number,'QA-0012001');
 const sheet=await run('excel');assert.equal(sheet.rows.total,12001);assert.equal(new Set(sheet.rows.items.map(t=>t.number)).size,12001);
 assert.deepEqual(sheet.rows.items.slice(0,100),first.rows.items);assert.deepEqual(sheet.rows.items.slice(12000),last.rows.items);
 for(const [action,limit] of [['pdf',12000],['email',10000],['print',10000]]){
 const stop=await run(action);assert.deepEqual(stop,{state:'LIMIT',total:12001,limit,included:0});
 assert.equal(first.limits[action],limit);console.log(action,JSON.stringify(stop))}
 console.log('Complete Excel response 12001 and exact preview ends verified');
 }finally{await new Promise(ok=>rt.server.close(ok));await db.dropAndDisconnectTestDatabase()}
}
main().catch(e=>{console.error(e);process.exitCode=1});