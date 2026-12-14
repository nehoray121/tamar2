const api=require('../itzi/acceptance-browser-runtime.cjs');
const {seed}=require('./management-v2.cjs');
const {modelForEnvironment}=require('../../tamar-server/src/infrastructure/database/modelFactory.js');
const assert=require('node:assert/strict'),fs=require('node:fs');
const dir=process.env.TAMAR_ITZI_TEST_OUTPUT;
(async()=>{
 const report={pageErrors:[]},env=await api.startAcceptanceBrowser({loginMode:'LOCAL',configure:false,report});
 let page;
 try{
 const f=env.fixture;await seed(f);
 const tickets=(await modelForEnvironment('Ticket',f.environment._id)).collection;
 const rows=await tickets.find({currentRoomId:f.rooms[0]._id}).toArray();
 const day=t=>new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Jerusalem'}).format(t);
 const open=rows.filter(t=>t.status==='OPEN'),opened=rows.filter(t=>day(t.createdAt)===day(Date.now())),closed=rows.filter(t=>t.closedAt&&day(t.closedAt)===day(Date.now()));
 ({page}=await env.createPage({actor:'manager',theme:'dark',viewport:{width:1920,height:1080}}));
 page.setDefaultTimeout(24000);

 const kpis={open,overdue:open.filter(t=>Date.now()-t.createdAt>=172800000),urgent:open.filter(t=>t.priority!=='LOW'),unassigned:open.filter(t=>!t.activeAssigneeIds?.length),averageTime:closed,recentlyHandled:closed,total:rows,closed,openedToday:opened,closureRate:closed,unassignedRate:open,overdueRate:[],urgentRate:open,assignedOpen:open.filter(t=>t.activeAssigneeIds?.length)};
 const roomId=api.id(f.rooms[0]);
 const checks=[];
 for(let n=0;n<14;n+=6){
 const keys=Object.keys(kpis).slice(n,n+6);
 if(n){
 await page.evaluate(async({keys,roomId})=>{
 const {settingsRepository:store}=await import('/src/features/settings/services/settingsRepository.js');
 const r=await store.load(roomId);await store.save(roomId,{...r.settings,dashboardKpiIds:keys},r.version);
 },{keys,roomId});
 }
 const cards=page.locator('.tamar-claude-kpi-row .tamar-claude-kpi');
 await api.expect(cards).toHaveCount(keys.length);
 await api.expect(cards.first().locator('strong')).toHaveText(n===0?'2':n===6?'3':'100%');
 for(const [j,k] of keys.entries()){
 const card=cards.nth(j),v=await card.locator('strong').innerText();
 const want=k==='averageTime'?(closed[0].closedAt-closed[0].createdAt)/3600000:k.endsWith('Rate')?Math.round(kpis[k].length*100/(k==='closureRate'?rows:open).length)+'%':kpis[k].length;
 assert.equal(v,String(want),k);
 const request=page.waitForResponse(r=>r.url().includes('/dashboard/kpi-items')&&new URL(r.url()).searchParams.get('selection')===k);
 await card.locator('.tamar-kpi-open').click();
 const response=(await (await request).json()).data;
 const dlg=page.locator('[aria-labelledby="dashboard-inquiry-modal-title"]');
 await dlg.waitFor();await dlg.locator('[role=status]').waitFor({state:'hidden'});
 const ids=kpis[k].map(t=>t.ticketNumber).sort();
 assert.deepEqual(response.items.map(t=>t.id).sort(),ids,k);
 if(!ids.length)await api.expect(dlg).toContainText('אין פניות המתאימות');
 else for(const id of ids)await api.expect(dlg).toContainText(id);
 checks.push({k,v,ids});console.log(JSON.stringify({k,v,ids}));
 await page.keyboard.press('Escape');await dlg.waitFor({state:'hidden'});
 }
 }
 fs.writeFileSync(dir+'/kpis.json',JSON.stringify(checks,null,2));assert.deepEqual(report.pageErrors,[]);
 }finally{if(page)await page.screenshot({path:dir+'/end.png'}).catch(()=>{});await env.close()}
})().catch(e=>{console.error(e);process.exitCode=1});