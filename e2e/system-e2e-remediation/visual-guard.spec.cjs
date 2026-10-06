const {test,expect,runtime,login,shot,record}=require('./helpers.cjs');const h=require('./adapted-helpers.cjs');
for(const theme of ['light','dark'])for(const action of ['keep','discard','save'])test(`[VIS-02-${theme}-${action}] live autosave error toast and narrow guard actions remain visible and clickable`,async({page})=>{
    await login(page);await h.resetFixture(page);await h.openSettings(page);await page.getByRole('button',{name:'הגדרות כלליות',exact:true}).click();
    if((await page.locator('html').getAttribute('data-theme')==='dark')!==(theme==='dark'))await page.getByRole('button',{name:theme==='dark'?'מעבר למצב כהה':'מעבר למצב בהיר',exact:true}).click();
    await page.setViewportSize({width:420,height:740});const before=(await h.api(page)).data;let fail=true;
    await page.route(url=>url.pathname===`/api/settings/rooms/${runtime.roomId}`,route=>route.request().method()==='PUT'&&fail?route.fulfill({status:503,json:{success:false,error:{code:'AUDIT_INJECTED_503',message:'כשל שמירה סינתטי'}}}):route.fallback());
    const title=page.getByLabel('שם התבנית',{exact:true});await title.fill(`טיוטת התראה ${theme} ${action}`);await expect(page.getByText('השמירה נכשלה',{exact:true})).toBeVisible();
    expect((await h.api(page)).data).toEqual(before);await page.getByRole('button',{name:'הגדרות תצוגה',exact:true}).click();
    const dialog=page.getByRole('dialog',{name:'יש שינויים שלא נשמרו'}),toast=page.locator('[aria-label="התראות מערכת"] [role="alert"]').first();await expect(dialog).toBeVisible();await expect(toast).toBeVisible();
    const measures=await dialog.locator('footer button').evaluateAll(nodes=>nodes.map(node=>{const r=node.getBoundingClientRect();return{text:node.textContent,rect:r.toJSON(),unobstructed:node.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)),font:getComputedStyle(node).fontSize};}));
    expect(measures.every(m=>m.unobstructed&&m.rect.top>=0&&m.rect.bottom<=740)).toBe(true);expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
    await shot(page,`VIS-02-${theme}-${action}-active-toast`);const names={keep:'המשך עריכה',discard:'ביטול השינויים והמשך',save:'שמירה והמשך'};if(action==='save')fail=false;
    await dialog.getByRole('button',{name:names[action],exact:true}).click({timeout:800});await expect(dialog).toHaveCount(0);await expect(toast).toBeVisible();
    const fresh=(await h.api(page)).data;expect(fresh.value.general.incidentDescriptionTemplates[0].title===`טיוטת התראה ${theme} ${action}`).toBe(action==='save');
    if(action==='keep')await expect(title).toHaveValue(`טיוטת התראה ${theme} ${action}`);
    record(`VIS-02-${theme}-${action}`,{viewport:{width:420,height:740},measures,toastStillVisible:true,ordinaryClickTimeoutMs:800,realDatabaseEqual:(await h.databaseSnapshot()).value.general.incidentDescriptionTemplates[0].title===fresh.value.general.incidentDescriptionTemplates[0].title});
});
