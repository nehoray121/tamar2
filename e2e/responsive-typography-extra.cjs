const fs=require('fs'),path=require('path'),assert=require('assert/strict');
const {chromium,expect}=require('@playwright/test');
const output=path.resolve('Tamar-Typography-Evidence/extra');fs.mkdirSync(output,{recursive:true});process.env.TAMAR_RESPONSIVE_OUTPUT=output;
const H=require('./responsive-viewport/helpers.cjs'),{inspect}=require('./responsive-viewport/surface-audit.cjs');
const sizes=[[1366,768],[1440,900],[1920,1080],[2560,1440],[3840,2160],[1366,600]];
const report={cases:[],errors:[]};
const save=()=>fs.writeFileSync(path.join(output,'report.json'),JSON.stringify(report,null,2));
(async()=>{
 const browser=await chromium.launch({channel:'chrome'});
 try{
  for(const theme of ['light','dark']){
   const p=await browser.newPage();p.on('pageerror',e=>report.errors.push(e.message));
   await p.route('**/api/**',async route=>{
    const response=await route.fetch();let json;try{json=await response.json()}catch{return route.fulfill({response})}
    const walk=o=>{if(!o||typeof o!=='object')return;if(o.ticketNumber){o.creator={displayName:'ישראלישראלי'.repeat(14)+' Cohen מנהל משמרת'};o.subject='בדיקת חיבור Exchange 365 — תיאור ארוך בעברית ובאנגלית '.repeat(5)};for(const v of Object.values(o))if(v&&typeof v==='object')walk(v)};walk(json);
    if(route.request().url().includes('/api/settings/rooms/')&&json.data?.value){json.data.value.tableFields=['createdBy','subject','phone','priority'];}
    await route.fulfill({response,json});
   });
   await H.open(p,{width:1366,height:768,theme,populated:true,view:'open_complaints'});await p.getByTestId('board-item-row').first().waitFor();
   for(const [width,height]of sizes){await p.setViewportSize({width,height});await H.stable(p);
    const data=await p.getByTestId('board-item-row').evaluateAll(rows=>rows.map(row=>{const name=row.querySelector('[data-column-id="createdBy"] .inquiry-secondary-text'),r=row.getBoundingClientRect();return {height:r.height,name:name.textContent,title:name.title,nowrap:getComputedStyle(name).whiteSpace,overflow:getComputedStyle(name).textOverflow,inside:name.getBoundingClientRect().bottom<=r.bottom,columns:[...row.querySelectorAll('[data-column-id]')].map(c=>c.dataset.columnId)}}));
    assert.ok(data.every(r=>r.height===56&&r.nowrap==='nowrap'&&r.overflow==='ellipsis'&&r.inside&&r.title.includes('Cohen')));
    assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
    const id=`long-names-${width}-${theme}`;await p.screenshot({path:path.join(output,id+'.png')});report.cases.push({id,rows:data,pass:true});save();
   }
   await p.setViewportSize({width:1366,height:768});await p.getByRole('button',{name:'הדרכה',exact:true}).click();await p.locator('.guide-panel').waitFor();
   report.cases.push({id:'learning-'+theme,audit:await inspect(p.locator('.guide-panel'))});await p.screenshot({path:path.join(output,'learning-'+theme+'.png')});
   await p.close();
  }
  const p=await browser.newPage();p.on('pageerror',e=>report.errors.push(e.message));
  await p.goto('http://127.0.0.1:5197/comparison');await p.waitForFunction(()=>!!window.setBoardProps);
  const set=async(mode,long=false)=>p.evaluate(async({mode,long})=>{
   const {adaptLiveBoard}=await import('/src/features/dashboard/live/liveBoardModel.js');const d=await (await fetch('/approval-preview-data')).json();d.payload.liveDashboardMode=mode;
   const s=adaptLiveBoard(d.payload,d.rooms[0],d.intakes,d.transfers,d.rooms);
   if(long)for(const item of [...s.tickets,...s.pending]){item.subject='גישה למערכת Exchange 365 — תיאור בעברית ובאנגלית '.repeat(5);item.desc='תיאור ארוך בעברית ובאנגלית LongDescription '.repeat(8);item.reporter='שםישראלי'.repeat(15)+' Cohen';item.actorName='ישראל ישראלי Cohen מנהל משמרת';}
   window.setBoardProps({snapshot:s,lastOk:Date.now(),pendingKnown:true,connectionOverride:['ok','סביבת בדיקה']});
  },{mode,long});
  for(const mode of ['OPEN_ONLY','PENDING_APPROVALS'])for(const long of [false,true]){
   await set(mode,long);const f=p.frameLocator('iframe');await f.locator('#fb .num').waitFor();
   for(const [width,height]of sizes){await p.setViewportSize({width,height});await p.waitForTimeout(400);
    const geometry=await f.locator('body').evaluate(()=>{
     const failures=[];const box=e=>{const r=e.getBoundingClientRect();return {top:r.top,bottom:r.bottom,left:r.left,right:r.right,width:r.width,height:r.height}};
     for(const s of ['#fb','.sc'])for(const parent of document.querySelectorAll(s)){const bounds=box(parent);for(const e of parent.children){const r=box(e);if(r.top<bounds.top-1||r.bottom>bounds.bottom+1)failures.push({selector:s,text:e.textContent.slice(0,60),bounds,r});}}
     const app=box(document.querySelector('#app'));return {failures,app,ratio:app.width/app.height,scrollX:document.documentElement.scrollWidth>innerWidth,scrollY:document.documentElement.scrollHeight>innerHeight,subject:getComputedStyle(document.querySelector('.sub')).fontSize,body:getComputedStyle(document.body).fontSize};
    });const id=`live-${mode}-${long?'long':'normal'}-${width}x${height}`;
    await p.screenshot({path:path.join(output,id+'.png')});report.cases.push({id,...geometry});save();console.log(id,geometry.failures.length);
   }
  }
  // Advance a real browser clock across the application's timer deadlines.
  // This is accelerated longevity, not a claim of hours of wall-clock soak.
  await p.clock.install();await p.clock.fastForward(2*60*60*1000);await p.waitForTimeout(350);await p.frameLocator('iframe').locator('#fb .num').waitFor();report.cases.push({id:'accelerated-two-hours',errors:[...report.errors],pass:report.errors.length===0});
  await p.close();
  const q=await browser.newPage();await H.open(q,{width:1920,height:1080,theme:'dark',populated:true});
  for(let i=0;i<3;i++){await q.getByRole('button',{name:'תצוגה רצה',exact:true}).click();const f=q.frameLocator('iframe');await f.locator('#app').waitFor();await q.setViewportSize({width:i===1?3840:1920,height:i===1?2160:1080});await f.getByRole('button',{name:'תצוגת נתונים',exact:true}).click();await q.locator('.dashboard-page-v4b').waitFor();}
  report.cases.push({id:'desktop-TV-switch-three-cycles',pass:true});
 }finally{await browser.close();save();}
})().catch(e=>{report.errors.push(e.stack);save();console.error(e);process.exitCode=1});
