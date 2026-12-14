'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs');
const {startAcceptanceBrowser,expect,navigate}=require('../itzi/acceptance-browser-runtime.cjs');
const {seed}=require('./management-v2.cjs');
const {modelForEnvironment}=require('../../tamar-server/src/infrastructure/database/modelFactory.js');
(async()=>{
 const report={pageErrors:[]},env=await startAcceptanceBrowser({loginMode:'LOCAL',configure:false,report});
 let page;
 const audit={};
 try{
 const f=env.fixture;await seed(f);
 const raw=await (await modelForEnvironment('Ticket',f.environment._id)).collection.find({}).toArray();
 const open=raw.filter(t=>t.status==='OPEN'),closed=raw.filter(t=>t.status==='CLOSED');
 const day=t=>new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Jerusalem'}).format(t);
 ({page}=await env.createPage({actor:'super',theme:'light',viewport:{width:1920,height:1080}}));
 page.setDefaultTimeout(18000);
 await navigate(page,'super_admin');
 const pending=page.waitForResponse(r=>r.ok()&&new URL(r.url()).pathname==='/api/control-center');
 await page.getByRole('button',{name:'תצוגה מפורטת קודמת',exact:true}).click();
 const data=(await (await pending).json()).data;
 const box=page.locator('.tamar-control-center-page');
 const tab=name=>page.getByRole('navigation',{name:'טאבי מרכז שליטה'}).getByRole('button',{name,exact:true}).click();
 const values=box.locator('div.tabular-nums[class*="24px"]');
 async function cards(key,expected){
  await expect(values).toHaveCount(expected.length);
  audit[key]={expected:expected.map(String),actual:await values.allInnerTexts()};
  assert.deepEqual(audit[key].actual,audit[key].expected);
 }
 const overview=data.overview.kpis;
 assert.equal(overview.find(t=>t.id==='open').value,open.length);
 await cards('overview',overview.map(t=>t.value));
 const dots=box.locator('svg circle title');
 await expect(dots).toHaveCount(data.overview.trend.length);
 audit.trend=await dots.allTextContents();
 for(const [i,t] of data.overview.trend.entries()){
  assert.deepEqual([t.closed,t.opened],[closed.filter(r=>day(r.closedAt)===t.label).length,raw.filter(r=>day(r.createdAt)===t.label).length]);
  assert.ok(audit.trend[i].endsWith('נסגרו '+t.closed+', נפתחו '+t.opened));
 }
 await tab('ביצועים ותפעול');
 const loads=box.locator('div.grid[class*="56px"]');
 const all=[];
 for(const [metric,field] of [['environmentLoad','environmentId'],['subEnvironmentLoad','subEnvironmentId'],['roomLoad','currentRoomId']]){
  for(const l of data.performance[metric]){
   assert.equal(l.value,open.filter(t=>String(t[field])===l.id).length,metric);
   all.push([l.name||l.label,String(l.value)]);
  }
 }
 await expect(loads).toHaveCount(all.length);
 audit.loads=await loads.evaluateAll(rows=>rows.map(r=>[r.firstElementChild.firstElementChild.innerText,r.lastElementChild.innerText]));
 assert.deepEqual(audit.loads,all);
 await box.getByRole('button',{name:'זמני טיפול ו-SLA',exact:true}).click();
 const units={hours:' ש׳',percent:'%',minutes:' דק׳',count:''};
 await cards('response',data.performance.response.map(t=>t.value==null?'אין נתונים':String(t.value)+units[t.unit]));
 const split=box.getByRole('heading',{name:'פתוחות מול סגורות'}).locator('..').locator('div[class*="28px"]');
 audit.split=await split.allInnerTexts();
 assert.deepEqual(audit.split,[String(open.length),String(closed.length)]);
 await box.getByRole('button',{name:'דחיפות',exact:true}).click();
 audit.categories=[];
 for(const c of data.performance.categories){
   const cell=box.locator('span[title]').filter({hasText:c.label}).locator('..').locator('span').last();
   await expect(cell).toHaveText(String(c.value));
   audit.categories.push([c.label,await cell.innerText()]);
 }
 await tab('משתמשים והרשאות');
 await cards('users',data.users.kpis.map(t=>t.value));
 const collection=(await modelForEnvironment('Ticket',f.environment._id)).collection;
 const room=String(f.rooms[0]._id);
 const local=open.find(t=>String(t.currentRoomId)===room);
 const add=(doc,i,extra)=>{
   const {_id,...fields}=doc;
   return {...fields,sequenceNumber:i,ticketNumber:'CC-000'+i,sla:{enabled:true,...extra}};
 };
 await collection.insertMany([add(closed[0],5,{outcome:'unmeasurable'}),add(closed[0],6,{outcome:'breached'}),add(local,7,{dueAt:null}),add(local,8,{dueAt:new Date(Date.now()+9*3600000)})]);
 const rows=await collection.find({currentRoomId:f.rooms[0]._id}).toArray();
 const planned=rows.filter(t=>t.status==='OPEN'&&t.sla.dueAt);
 const finished=rows.filter(t=>t.status==='CLOSED'&&['breached','met'].includes(t.sla.outcome));
 const met=finished.filter(t=>t.sla.outcome==='met');
 const {page:dash}=await env.createPage({actor:'manager',theme:'dark',viewport:{width:1920,height:1080}});
 const stats=dash.locator('.tamar-sla-stat'),missing=dash.locator('.tamar-sla-missing button');
 const cases={measured:finished,breached:planned.filter(t=>t.sla.dueAt<Date.now()),near:planned.filter(t=>t.sla.dueAt>Date.now()&&t.sla.dueAt-Date.now()<=21600000),missing:rows.filter(t=>t.status==='OPEN'&&!t.sla.dueAt),missing_closed:rows.filter(t=>t.sla.outcome==='unmeasurable')};
 await expect(stats.locator('strong')).toHaveText([100*met.length/finished.length+'%',String(cases.breached.length),String(cases.near.length)]);
 await expect(stats.first().locator('small')).toContainText(met.length+' מתוך '+finished.length);
 const urgent=dash.locator('.tamar-claude-count-chip--danger');
 await expect(urgent).toHaveText(String(rows.filter(t=>t.status==='OPEN'&&(t.priority!=='LOW'||(t.sla.dueAt&&t.sla.dueAt-Date.now()<=7200000))).length));
 audit.attention=await urgent.innerText();
 audit.sla=await stats.allInnerTexts();
 for(const [i,[key,picked]] of Object.entries(cases).entries()){
   const selector=i<3?stats.nth(i):missing.nth(i-3);
   if(i>=3)await expect(selector).toContainText(': '+picked.length);
   const response=dash.waitForResponse(r=>r.url().includes('/dashboard/sla-items')&&new URL(r.url()).searchParams.get('selection')===key);
   await selector.click();
   const payload=(await (await response).json()).data;
   const expected=picked.map(t=>t.ticketNumber).sort();
   assert.deepEqual(payload.items.map(t=>t.id).sort(),expected);
   const result=dash.locator('.tamar-sla-result strong');
   await expect(result).toHaveCount(expected.length);
   audit[key]={expected,ui:(await result.allInnerTexts()).sort()};
   assert.deepEqual(audit[key].ui,expected);
   await dash.keyboard.press('Escape');
   await dash.locator('.tamar-sla-modal').waitFor({state:'hidden'});
 }
 assert.deepEqual(report.pageErrors,[]);
 console.log(JSON.stringify(audit));
 }finally{
 fs.writeFileSync(process.env.TAMAR_ITZI_TEST_OUTPUT+'/rendered-legacy.json',JSON.stringify(audit,null,2));
 await env.close();
 }
})().catch(e=>{console.error(e);process.exitCode=1});
