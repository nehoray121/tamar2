const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {chromium}=require('@playwright/test');
const {test,expect,fixture,fill,navigate,openTicket,api,record}=require('../system-e2e-remediation/qa-fixtures.cjs');
const editor=require('../system-e2e-remediation/adapted-helpers.cjs');
test('[VIS-03] genuine Chrome settings zoom 125 and 150 percent with measured DPR and five usable product surfaces',async({eventCollector})=>{
 test.setTimeout(180000);
 const profile=fs.mkdtempSync(path.join(os.tmpdir(),'tamar-acceptance-native-zoom-'));
 const context=await chromium.launchPersistentContext(profile,{channel:'chrome',headless:false,viewport:null,args:['--window-size=1800,1100']});
 await eventCollector.observeBrowser(context.browser());
 try{
  const preferences=await context.newPage();await preferences.goto('chrome://settings/appearance',{waitUntil:'domcontentloaded'});await preferences.locator('#zoomLevel').waitFor();await preferences.locator('#zoomLevel').selectOption('1');
  const page=await context.newPage();const f=await fixture(page,{fields:[{id:'zoom-field',name:'שדה לבדיקת זום',type:'text'}]});
  const created=await api(page,'/api/tickets','POST',{roomId:f.room.id,subject:f.label,description:'פנייה לבדיקת תצוגה בזום אמיתי',priority:'LOW',fieldValues:{}});expect(created.ok).toBe(true);
  const metrics=()=>page.evaluate(()=>({dpr:devicePixelRatio,width:innerWidth,height:innerHeight,outerWidth,documentWidth:document.documentElement.scrollWidth,visualScale:visualViewport.scale}));
  const baseline=await metrics(),observations=[],windowRestorations=[];
  const windowSession=await context.newCDPSession(page),{windowId}=await windowSession.send('Browser.getWindowForTarget');
  const persist=()=>record('VIS-03-native-zoom',{method:'Visible native Chrome settings Page zoom select; no CSS zoom, transform, viewport emulation or device-scale override',baseline,observations,windowRestorations});
  const restoreMinimizedWindow=async()=>{
   const before=(await windowSession.send('Browser.getWindowBounds',{windowId})).bounds;
   if(before.windowState!=='minimized')return;
   await windowSession.send('Browser.setWindowBounds',{windowId,bounds:{windowState:'normal'}});await page.bringToFront();
   await expect.poll(async()=>(await windowSession.send('Browser.getWindowBounds',{windowId})).bounds.windowState).toBe('normal');
   await expect.poll(async()=>(await metrics()).outerWidth).toBe(baseline.outerWidth);
   windowRestorations.push({at:new Date().toISOString(),before,after:(await windowSession.send('Browser.getWindowBounds',{windowId})).bounds});persist();
  };
  for(const zoom of [1.25,1.5]){
   await restoreMinimizedWindow();
   await preferences.bringToFront();await preferences.locator('#zoomLevel').selectOption(String(zoom));await page.bringToFront();
   await expect.poll(async()=>(await metrics()).dpr/baseline.dpr).toBeCloseTo(zoom,2);
   const capture=async surface=>{await restoreMinimizedWindow();await expect.poll(()=>page.evaluate(()=>document.fonts.status)).toBe('loaded');const m=await metrics();expect(m.outerWidth).toBe(baseline.outerWidth);expect(m.width).toBeLessThan(baseline.width);expect(m.documentWidth).toBeLessThanOrEqual(m.width);expect(m.visualScale).toBe(1);
    const run=JSON.parse(fs.readFileSync(process.env.TAMAR_E2E_RUN_POINTER));
    const bytes=await page.screenshot({path:path.join(run.output,'screenshots',`VIS-03-native-${zoom}-${surface}.png`),timeout:15000,tamarNativeViewport:true});
    const screenshot={width:bytes.readUInt32BE(16),height:bytes.readUInt32BE(20)};
    expect(Math.abs(screenshot.width-m.width*m.dpr)).toBeLessThanOrEqual(4);expect(Math.abs(screenshot.height-m.height*m.dpr)).toBeLessThanOrEqual(4);
    observations.push({surface,zoom,...m,screenshot});persist();};
   await navigate(page,'דשבורד');await expect(page.locator('.dashboard-gate-v4b')).toHaveCount(0);await capture('dashboard');
   await navigate(page,'הגדרות מערכת');await editor.choose(page,'שדה לבדיקת זום');await editor.name(page).scrollIntoViewIfNeeded();await expect(editor.name(page)).toBeInViewport({ratio:1});await editor.save(page).scrollIntoViewIfNeeded();await expect(editor.save(page)).toBeInViewport({ratio:1});await capture('field-editor');
   await fill(page,f);const publish=page.getByRole('button',{name:'פרסם פנייה',exact:true});await publish.scrollIntoViewIfNeeded();await expect(publish).toBeInViewport({ratio:1});await capture('new-inquiry');
   await navigate(page,'פניות פתוחות');await page.getByTestId('board-category-menu').click();await page.getByTestId('board-category-create').click();const dialog=page.getByRole('dialog');await expect(dialog).toBeVisible();
   const controls=await dialog.locator('input:not([type=color]),textarea,button').evaluateAll(nodes=>nodes.filter(n=>n.checkVisibility()).map(n=>{const r=n.getBoundingClientRect();return{x:r.x,y:r.y,right:r.right,bottom:r.bottom,width:innerWidth,height:innerHeight};}));expect(controls.every(r=>r.x>=0&&r.y>=0&&r.right<=r.width&&r.bottom<=r.height)).toBe(true);await capture('category-dialog');await dialog.getByRole('button',{name:'ביטול',exact:true}).click();
   await openTicket(page,created.data);await expect(page.getByTestId('ticket-details-modal')).toContainText('פנייה לבדיקת תצוגה בזום אמיתי');await expect(page.getByTestId('ticket-details-close')).toBeInViewport({ratio:1});await capture('ticket-details');await page.getByTestId('ticket-details-close').click();
  }
  persist();
 }finally{await context.close();}
});
