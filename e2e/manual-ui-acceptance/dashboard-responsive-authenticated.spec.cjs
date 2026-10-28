'use strict';
// Proposed target: e2e/manual-ui-acceptance/dashboard-responsive-authenticated.spec.cjs.
// Supplemental genuine authenticated matrix; zero credit for the original 219/282.
// Uses only the existing isolated seed's Room A. No API interception, fixture
// mutation, local-storage authentication, direct navigation, or new inquiry.
const {test,expect,login,enterRoom,api,record,shot,runtime}=require('../system-e2e-remediation/helpers.cjs');
const G=require('../responsive-viewport/dashboard-geometry.cjs');
const P=require('../dashboard-restoration/scroll-policy.cjs');
const sizes=[[390,740],[420,740],[768,600],[1024,768],[1208,588],[1280,720],[1366,768],[1600,900],[1920,1080],[1208,500]];
const scrub=value=>String(value).replace(/Bearer\s+\S+/gi,'Bearer [REDACTED]').replace(/eyJ[\w-]+\.[\w-]+\.[\w-]+/g,'[REDACTED_TOKEN]');
function stableDashboardSummary(data){
 const ticket=({ticketId,currentRoomId,priorityKey,status,createdAt,closedAt})=>({ticketId,currentRoomId,priorityKey,status,createdAt,closedAt});
 const trend=rows=>rows.map(({label,sortKey,total,items})=>({label,sortKey,total,items:items.map(ticket).sort((a,b)=>a.ticketId.localeCompare(b.ticketId))}));
 return{metrics:{total:data.metrics.total,open:data.metrics.open,closed:data.metrics.closed,urgentOpen:data.metrics.urgentOpen,unassigned:data.metrics.unassigned,averageHandlingHours:data.metrics.averageHandlingHours},trend:trend(data.trend),categoryTrend:trend(data.categoryTrend),priorityData:data.priorityData.map(({key,label,rawLabel,value,color})=>({key,label,rawLabel,value,color})).sort((a,b)=>a.key.localeCompare(b.key)),inquiries:data.inquiries.map(ticket).sort((a,b)=>a.ticketId.localeCompare(b.ticketId))};
}
async function identityAndData(page){
 const auth=await api(page,'/api/auth/me');expect(auth.ok).toBe(true);expect(auth.data.status).toBe('AUTHORIZED');
 expect(auth.data.user.id).toBe(runtime.ids.users.roomManager);
 // Read-only observation, never setState or persisted-state navigation.
 const selected=await page.evaluate(async()=>{const {useSessionStore}=await import('/src/store/session.store.js');const s=useSessionStore.getState();return{authStatus:s.authStatus,principalId:s.currentUser?.id,roomId:s.selectedRoom?.id,roomName:s.selectedRoom?.name};});
 expect(selected).toEqual({authStatus:'authenticated',principalId:runtime.ids.users.roomManager,roomId:runtime.ids.roomA,roomName:'Room A'});
 const dashboard=await api(page,`/api/dashboard?roomId=${runtime.ids.roomA}`);expect(dashboard.ok).toBe(true);
 const data=dashboard.data;
 return{principal:{id:auth.data.user.id,status:auth.data.status},selected,stableDashboard:stableDashboardSummary(data),timeDependentObservation:{evaluatedAt:data.evaluatedAt,sla:data.sla,overdue:data.metrics.overdue,recentlyHandled:data.metrics.recentlyHandled,openedToday:data.metrics.openedToday,attentionTotal:data.attentionTotal,attention:data.attention.map(({ticketId,sla})=>({ticketId,sla})),trendSla:data.trend.flatMap(row=>row.items.map(({ticketId,sla})=>({ticketId,sla})))},comparisonPolicy:'Compare stored ticket identity/status/priority/dates and canonical aggregate values. Record evaluatedAt and computed SLA separately; time advancing is not a persistence regression.'};
}
const themeOf=page=>page.locator('html').getAttribute('data-theme').then(value=>value==='dark'?'dark':'light');
async function setTheme(page,theme){
 if(await themeOf(page)===theme)return;
 const menu=page.getByRole('button',{name:'פתיחת תפריט ניווט',exact:true});
 const drawer=page.getByRole('dialog',{name:'תפריט ניווט',exact:true});
 let opened=false;
 if(await menu.isVisible()&&!(await drawer.isVisible())){await menu.click();opened=true;}
 const toggle=page.getByRole('button',{name:theme==='dark'?'מעבר למצב כהה':'מעבר למצב בהיר',exact:true});
 await toggle.scrollIntoViewIfNeeded();await toggle.click();
 await expect.poll(()=>themeOf(page)).toBe(theme);
 if(opened&&await drawer.isVisible())await drawer.getByRole('button',{name:'סגירת תפריט',exact:true}).click();
}
async function stable(page){
 await expect(page.locator('.dashboard-page-v4b')).toBeVisible();
 await expect(page.locator('.dashboard-gate-v4b')).toHaveCount(0);
 await page.evaluate(async()=>{await document.fonts.ready;let prior='',count=0;for(let n=0;n<90;n++){await new Promise(requestAnimationFrame);const current=[...document.querySelectorAll('.tamar-claude-dashboard-card')].map(el=>{const r=el.getBoundingClientRect();return[r.x,r.y,r.width,r.height].map(v=>Math.round(v*10)).join(',');}).join(';');count=current===prior?count+1:0;if(count===5)return;prior=current;}throw Error('Dashboard geometry did not stabilize');});
}
async function reach(page,locator){
 await locator.scrollIntoViewIfNeeded();await expect(locator).toBeInViewport();
 return locator.evaluate(el=>{const box=el.getBoundingClientRect(),x=box.left+box.width/2,y=box.top+box.height/2,hit=document.elementFromPoint(x,y);if(!hit||!(el===hit||el.contains(hit)))throw Error('Visible dashboard control is occluded');return{text:el.textContent.trim(),rect:{left:box.left,right:box.right,top:box.top,bottom:box.bottom},hit:true};});
}
async function verify(page,id,phase,tuple){
 await stable(page);const before=await G.measureDashboard(page);
 const authenticatedData=await identityAndData(page);
 expect(before.viewport.width).toBe(tuple.width);expect(before.viewport.height).toBe(tuple.height);
 expect(await themeOf(page)).toBe(tuple.theme);expect(before.cards).toHaveLength(4);
 expect(before.donuts).toHaveLength(1);expect(before.charts).toHaveLength(1);expect(before.kpis.length).toBeGreaterThan(0);
 expect(await page.locator('.dashboard-page-v4b').evaluate(el=>getComputedStyle(el).direction)).toBe('rtl');
 let chartScroll=null;
 if(before.failures.some(row=>['period-chart-contained-in-card','period-control-contained-in-card'].includes(row.rule)))chartScroll=await P.proveChartScroll(page);
 P.assertRestorationFailures(before,chartScroll);
 // Outer document must stay within the viewport. Tall responsive content must
 // be reachable through the actual application scroll regions, never clipped.
 expect(before.document.scrollWidth).toBeLessThanOrEqual(before.document.clientWidth+1);
 expect(before.document.scrollHeight).toBeLessThanOrEqual(before.document.clientHeight+1);
 const controls=[];
 for(const selector of ['.tamar-period-trend-v2','.tamar-claude-dashboard-card:has(.tamar-claude-donut)','[data-dashboard-panel="workload"]','[data-dashboard-panel="attention"]']){
  const card=page.locator(selector);controls.push(await reach(page,card.getByRole('button',{name:'הרחב',exact:true})));
  await expect(card.locator('.tamar-claude-card-title')).toBeVisible();
 }
 const legend=page.locator('.tamar-claude-urgency-legend button');
 for(let n=0;n<await legend.count();n++)controls.push(await reach(page,legend.nth(n)));
 // These screenshots are native browser captures, without DOM/style edits.
 await page.locator('.dashboard-page-v4b').getByRole('heading',{name:'דשבורד',exact:true}).scrollIntoViewIfNeeded();
 await shot(page,id+'-'+phase);
 const after=await G.measureDashboard(page);P.assertRestorationFailures(after,chartScroll);
 return{phase,tuple,authenticatedData,before,after,chartScroll,controls,controlReachMethod:'Browser scrollIntoView plus DOM center hit test; not wheel-interaction proof',wheelInteractionProof:chartScroll};
}
for(const [width,height]of sizes)for(const theme of ['light','dark']){
 const id=`AUTH-DASH-${width}x${height}-${theme}`;
 test(`[${id}] real seeded room dashboard geometry survives resize and reload`,async({page,browser})=>{
  // New supplemental case budget only. No original case budget is changed.
  test.setTimeout(240000);
  const originalViewport=page.viewportSize(),events={console:[],pageErrors:[],failedRequests:[],httpFailures:[],dropped:0},phases=[];
  const append=(key,row)=>events[key].length<100?events[key].push(row):events.dropped++;
  page.on('console',message=>{if(['warning','error'].includes(message.type()))append('console',{type:message.type(),text:scrub(message.text())});});
  page.on('pageerror',error=>append('pageErrors',scrub(error.message)));
  page.on('requestfailed',request=>append('failedRequests',{method:request.method(),path:new URL(request.url()).pathname,error:scrub(request.failure()?.errorText)}));
  page.on('response',response=>{if(response.status()>=400)append('httpFailures',{method:response.request().method(),path:new URL(response.url()).pathname,status:response.status()});});
  let originalTheme=null,completed=false;
  try{
   expect(runtime.origin).toBe('http://127.0.0.1:38326');
   await page.setViewportSize({width:1600,height:900});
   await login(page,'990000003');await enterRoom(page,'Room A');originalTheme=await themeOf(page);
   expect(browser.browserType().name()).toBe('chromium');
   expect(await page.evaluate(()=>navigator.userAgent)).toContain('Chrome/');
   await setTheme(page,theme);await page.setViewportSize({width,height});
   phases.push(await verify(page,id,'initial',{width,height,theme}));
   // A genuine two-way viewport change exercises resize observers in-place.
   await page.setViewportSize({width:width===1600?1280:1600,height:900});await stable(page);
   await page.setViewportSize({width,height});phases.push(await verify(page,id,'after-resize',{width,height,theme}));
   await page.reload({waitUntil:'domcontentloaded'});
   // No enterRoom, clicks, direct links or state repair after reload: selection
   // and authenticated Room A must restore through the application itself.
   await stable(page);
   expect(await page.locator('input[name="local-development-personal-number"]').count()).toBe(0);
   phases.push(await verify(page,id,'after-reload',{width,height,theme}));
   for(const phase of phases.slice(1))for(const key of ['principal','selected','stableDashboard'])expect(phase.authenticatedData[key]).toEqual(phases[0].authenticatedData[key]);
   expect(events.dropped).toBe(0);expect(events.console).toEqual([]);expect(events.pageErrors).toEqual([]);expect(events.failedRequests).toEqual([]);expect(events.httpFailures).toEqual([]);completed=true;
  }finally{
   let restorationError=null;
   try{if(originalTheme!==null)await setTheme(page,originalTheme);if(originalViewport)await page.setViewportSize(originalViewport);}catch(error){restorationError=error.stack;}
   record(id,{classification:'SUPPLEMENTAL_GENUINE_AUTHENTICATED_CHROME',original219Contribution:0,original282Contribution:0,tuple:{width,height,theme},roomId:runtime.ids.roomA,existingSeedOnly:true,newBusinessWrites:false,phases,events,completed,restorationError});
   expect(restorationError).toBe(null);
  }
 });
}
