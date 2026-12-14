'use strict';
const api=require('../itzi/acceptance-browser-runtime.cjs'),{ingest}=require('../itzi/windows-fixture.cjs');
const {modelForEnvironment}=require('../../tamar-server/src/infrastructure/database/modelFactory.js');
const assert=require('node:assert/strict'),fs=require('node:fs');
const dir=process.env.TAMAR_ITZI_TEST_OUTPUT;
(async()=>{
 const report={pageErrors:[]},env=await api.startAcceptanceBrowser({loginMode:'LOCAL',windowsOnly:true,liveDashboardMode:'PENDING_APPROVALS',report});
 let page;
 try{
 const f=env.fixture,rt=env.runtime,roomId=api.id(f.rooms[0]);
 const receipt=api.ok(await ingest(rt,f)),pending=api.ok(await ingest(rt,f));
 assert.notEqual(receipt.intakeRequestId,pending.intakeRequestId);
 const approved=api.ok(await api.approval(rt,f,api.ok(await api.detail(rt,f,receipt)),{reviewDraft:{description:'בדיקת אינטגרציית לוח'}}));
 const tickets=(await modelForEnvironment('Ticket',f.environment._id)).collection;
 const rows=await tickets.find({currentRoomId:f.rooms[0]._id}).toArray();
 const intakes=await tickets.conn.db.collection('intakeRequests').find({status:'PENDING'}).toArray();
 assert.equal(rows.length,1);assert.equal(intakes.length,1);
 const row=rows[0],customer=row.fieldValues.customerId;
 assert.equal(String(row._id),approved.linkedInquiryId);
 const view=async(name,body)=>api.ok(await api.request(rt,'/api/control-center/'+name,{method:'POST',body,personalNumber:f.users.manager.personalNumber}));
 const data=await view('view',{query:{list:'itzi'}});
 assert.equal(data.metrics.itzi,1);assert.equal(data.metrics.openersToday,0);
 const profile=await view('view',{query:{profile:'customer',id:customer}});
 assert.equal(profile.rows.items[0].id,approved.linkedInquiryId);
 const config={list:'activity',name:'IT-Zi',filters:{roomId,source:'ITZI'},columns:['number','source','room'],metrics:['itzi'],frequency:'',chart:'trend'};
 for(const action of ['preview','excel','pdf']){
 const report=await view('reports',{config,action});
 assert.deepEqual(report.rows.items.map(t=>[t.number,t.source]),[[row.ticketNumber,'ITZI']]);}
 ({page}=await env.createPage({actor:'manager',roomId,viewport:{width:1920,height:1080}}));
 const cards=page.locator('.tamar-claude-kpi');
 await api.expect(cards).toHaveCount(7,{timeout:16000});
 const kpis=await cards.evaluateAll(els=>els.map(e=>[e.querySelector('.tamar-claude-kpi__title').innerText,e.querySelector('strong').innerText]));
 console.log(JSON.stringify(kpis));assert.equal(kpis.find(([t])=>/אפליקציה|יישומון|IT.Zi/i.test(t))?.[1],'1');
 await page.locator('.tamar-dashboard-mode-switch:visible button:visible').last().click();
 const tv=page.frameLocator('iframe.tamar-live-board-frame');
 await api.expect(tv.locator('#kpi strong').nth(1)).toHaveText('1',{timeout:25000});
 const values=await tv.locator('#kpi strong').allTextContents();
 assert.deepEqual(values.map(Number),[rows.length,intakes.length,rows.length,0]);assert.equal(await tv.locator('#ad .ar').count(),1);
 await page.screenshot({path:dir+'/tv-pending.png'});
 const result={receipt:receipt.intakeRequestId,accepted:row.ticketNumber,pending:pending.intakeRequestId,values,kpis};
 fs.writeFileSync(dir+'/evidence.json',JSON.stringify(result,null,2));console.log(JSON.stringify(result));
 assert.deepEqual(report.pageErrors,[]);
 }finally{if(page)await page.screenshot({path:dir+'/end.png'}).catch(()=>{});await env.close()}
})().catch(e=>{console.error(e);process.exitCode=1});