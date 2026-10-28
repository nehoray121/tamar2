const {chromium}=require('@playwright/test');
const {test,expect,runtime,login,api,shot,record,enterRoom,navigate}=require('./helpers.cjs');
test('[JOURNEY-03] production build uses real issued token, real backend data and reload through supported host adapter',async({page,browser})=>{
 const issued=page.waitForResponse(r=>new URL(r.url()).pathname==='/session/login'&&r.ok());await login(page,'990000001');const identity=await(await issued).json();
 const fixture=await api(page,'/api/tickets','POST',{roomId:runtime.ids.roomA,subject:'Built smoke '+Date.now(),description:'Synthetic independent build smoke',priority:'LOW',fieldValues:{customerId:'001234'}});expect(fixture.ok).toBe(true);
 const context=await browser.newContext({viewport:{width:1600,height:900}});await context.addInitScript(token=>{globalThis.__TAMAR_AUTH__={getAccessToken:async()=>token};},identity.accessToken);
 const built=await context.newPage();const errors=[];built.on('pageerror',e=>errors.push(e.message));
 try{const ready=built.waitForResponse(r=>new URL(r.url()).pathname==='/api/auth/me'&&r.ok());await built.goto(`http://127.0.0.1:${runtime.ports.preview}`);await ready;await enterRoom(built);await navigate(built,'פניות פתוחות');await built.getByPlaceholder('חיפוש לפי מספר פנייה, נושא או תיאור...').fill(fixture.data.ticketNumber);await expect(built.getByTestId('board-item-row')).toHaveCount(1);await expect(built.getByTestId('board-item-row')).toContainText(fixture.data.ticketNumber);await built.reload();await enterRoom(built);await navigate(built,'פניות פתוחות');await built.getByPlaceholder('חיפוש לפי מספר פנייה, נושא או תיאור...').fill(fixture.data.ticketNumber);await expect(built.getByTestId('board-item-row')).toHaveCount(1);await expect(built.getByTestId('board-item-row')).toContainText(fixture.data.ticketNumber);await expect(built.getByRole('button',{name:'איפוס התחברות מקומית',exact:true})).toHaveCount(0);expect(errors).toEqual([]);await shot(built,'JOURNEY-03-production-build-real-data');record('JOURNEY-03',{ticketId:fixture.data.id,realProviderLogin:true,supportedHostAdapter:true,realReadAndReload:true,productionResetAbsent:true,errors});}finally{await context.close();}
});
test('[VIS-BROWSERS] installed Chrome and Edge load authenticated dashboard and restore after reload',async({eventCollector})=>{
 const observations=[];
 for(const channel of ['chrome','msedge']){
  const browser=await chromium.launch({channel,headless:true,chromiumSandbox:true});await eventCollector.observeBrowser(browser);
  try{const context=await browser.newContext({viewport:{width:1600,height:900}}),page=await context.newPage();
   await login(page,'990000001');await enterRoom(page);await expect(page.locator('.dashboard-gate-v4b')).toHaveCount(0);
   await page.reload();await enterRoom(page);await expect(page.locator('.dashboard-gate-v4b')).toHaveCount(0);
   const me=await api(page,'/api/auth/me');expect(me.ok).toBe(true);
   observations.push({channel,version:browser.version(),authRestore:true});await shot(page,'VIS-BROWSERS-'+channel);await context.close();
  }finally{await browser.close();}
 }
 record('VIS-BROWSERS',observations);
});
