const api=require('../itzi/acceptance-browser-runtime.cjs');
const {seed}=require('./management-v2.cjs');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const dir=process.env.TAMAR_ITZI_TEST_OUTPUT;
(async()=>{
 const report={pageErrors:[]};
 const env=await api.startAcceptanceBrowser({loginMode:'LOCAL',configure:false,report});
 let page;
 try{
 await seed(env.fixture);
 for(const theme of ['light','dark']){
    const {context,page:p}=await env.createPage({actor:'super',theme,viewport:{width:1500,height:960}});page=p;
    page.setDefaultTimeout(10000);
    page.on('pageerror',e=>console.error(e.message));
    page.on('response',r=>{if(r.url().includes('control-center')&&r.status()>=400)console.error(r.status(),r.url())});
    const btn=s=>page.getByRole('button',{name:s,exact:true}).first();
    const shot=async key=>{await page.waitForTimeout(320);await page.screenshot({path:dir+'/'+theme+'-'+key+'.png'});};
    await page.locator('[data-learning-anchor="nav-super_admin"]').first().click();
    await page.waitForSelector('[data-metric="open"]',{timeout:20000});
    await shot('overview');
    assert.equal(await page.locator('[data-metric=open] strong').textContent(),'3');
    await page.locator('[data-metric=open]').click();
    await page.waitForSelector('.mc-dialog tbody tr');
    assert.equal(await page.locator('.mc-dialog tbody tr').count(),3);
    await shot('detail');
    await page.keyboard.press('Escape');
    const names=['לקוחות והיסטוריה','נוכחות ופעילות','ביצועים ותפעול','תקלות ומגמות','דוחות מפקדים'];
    for(const [i,name] of names.entries()){
        await btn(name).click();
        await page.waitForSelector(i===4?'.mc-catalog':'.mc-table');
        await shot(['customers','presence','performance','issues','reports'][i]);
        if(i<2){
            await page.locator('.mc-table tbody button').first().click();
            await page.waitForSelector('.mc-dialog dl');
            await shot('profile'+i);await page.keyboard.press('Escape');
        }
    }
    await page.locator('.mc-catalog button').first().click();
    await btn('תצוגה מקדימה').click();await page.waitForSelector('.mc-print');
    await shot('preview');
    if(theme==='light')for(const label of ['Excel','PDF']){
        const pending=page.waitForEvent('download',{timeout:30000});
        await btn(label).click();const file=await pending;
        await file.saveAs(dir+'/'+file.suggestedFilename());
    }
    await page.keyboard.press('Escape');
    const url=page.url();await page.keyboard.press('Control+k');
    await page.locator('.mc-dialog input').first().fill('0007');
    await page.waitForSelector('.mc-result');
    await shot('search');await page.keyboard.press('Escape');assert.equal(page.url(),url);
    await btn('ניהול והגדרות').click();
    for(const [i,name] of ['מבנה ארגוני','משתמשים והרשאות','בקרת מערכת','יומן שינויים'].entries()){
        await btn(name).click();await shot('settings'+i);
    }
    await btn('מידע ניהולי').click();await page.waitForSelector('[data-metric=open]');
    await page.setViewportSize({width:390,height:844});await shot('mobile');
    assert.ok(await page.locator('.mc.tamar-control-center-page').evaluate(el=>el.scrollWidth<=el.clientWidth+2));
    await context.close();
 }
 assert.deepEqual(report.pageErrors,[]);
 console.log('BROWSER PASS');
 }catch(e){if(page&&!page.isClosed())await page.screenshot({path:dir+'/failure.png'});throw e;}
 finally{fs.writeFileSync(dir+'/browser.json',JSON.stringify(report,null,2));await env.close();}
})().catch(e=>{console.error(e);process.exitCode=1});
