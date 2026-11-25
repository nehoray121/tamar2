const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const {chromium,expect: playwrightExpect} = require('@playwright/test');
const expect = playwrightExpect.configure({ timeout: 30000 });
const output = path.resolve(process.env.TAMAR_LEARNING_OUTPUT || 'artifacts/manual-tour-20261031');
fs.mkdirSync(output,{recursive:true});
const report = {checks:[],screenshots:[],errors:[]};
const check = (name, details) => {report.checks.push({name,details});console.log('PASS', name);};
let runtime, browser, lastPage;
async function main() {
    runtime=await require('./runtime.cjs')(output);
    require('../../tamar-server/src/infrastructure/database/modelFactory.js').enterTestDatabaseContext();
    const f=await require('./fixture.cjs')(runtime), room=String(f.room._id), other=String(f.other._id);
    const call=async(role,roomId=room,body)=> {
        const response=await fetch(runtime.api+'/api/learning/tour'+(body?'/progress':'')+'?roomId='+roomId,{method:body?'PUT':'GET',
            headers:{...(role?{'X-Tamar-Personal-Number':f.users[role].personalNumber}:{}),'Content-Type':'application/json'},body:body&&JSON.stringify(body)});
        return {status:response.status, data:(await response.json()).data};
    };
    assert.equal((await call(null)).status,401);
    const paths={};
    for (const role of ['ROOM_USER','ROOM_MANAGER','SYSTEM_ADMIN','ENVIRONMENT_ADMIN','SUPER_ADMIN','MIXED']) {
        const res=await call(role);assert.equal(res.status,200);paths[role]=res.data.steps.map(s=>s.id);
        assert.equal(paths[role].includes('rooms'),['SYSTEM_ADMIN','ENVIRONMENT_ADMIN','SUPER_ADMIN'].includes(role));
        assert.equal(paths[role].includes('settings'),role!=='ROOM_USER');
        assert.equal(paths[role].includes('intake'),role!=='ROOM_USER');
        assert(!JSON.stringify(res.data).includes('"questions"'));
    }
    const otherSteps=(await call('MIXED',other)).data.steps.map(s=>s.id);
    report.otherRoomSteps = otherSteps;
    assert(!otherSteps.includes('settings') && !otherSteps.includes('dependent') && paths.ROOM_USER.includes('dependent'));
    const body={stepId:'settings',revision:0,version:2,finished:false};
    assert.equal((await call('ROOM_USER',room,body)).status,403);
    assert.equal((await call('ROOM_MANAGER',room,{...body,userId:f.users.SUPER_ADMIN.user._id})).status,400);
    assert.equal((await call('MIXED',other,body)).status,403);
    assert.equal((await call('MIXED',room,body)).status,200);
    assert.equal((await call('MIXED',room,body)).status,409);
    assert.equal((await call('MIXED',other)).data.progress.revision,0);
    assert.equal((await call('ROOM_MANAGER')).data.progress.revision,0);
    check('Authenticated server filters steps, prevents scope/identity injection, isolates checkpoints and rejects stale writes',paths);
    browser=await chromium.launch({channel:'chrome',headless:true});
    const open=async(role,id=room,width=1440,hash='')=>{
        const ctx=await browser.newContext({viewport:{width,height:width<500?844:960},locale:'he-IL'});
        await ctx.addInitScript(personalNumber => {
            const context = { load() {}, executeQueryAsync(done) { queueMicrotask(done); }, get_url: () => location.origin };
            window.SP = { ClientContext: { get_current: () => context }, UserProfiles: { PeopleManager: function () {
                this.getMyProperties = () => ({ get_userProfileProperties: () => ({ UserName: personalNumber }) });
            } } };
        }, f.users[role].personalNumber);
        const page=await ctx.newPage();lastPage=page;page.setDefaultTimeout(30000);
        page.on('pageerror',e=>report.errors.push(e.message));
        const writes=[];page.on('request',req=>{const url=new URL(req.url());if(url.pathname.startsWith('/api/')&&!['GET','HEAD','OPTIONS'].includes(req.method()))writes.push([req.method(),url.pathname]);});
        await page.goto(runtime.origin+'/?roomId='+id+'&environmentId='+f.environment._id+hash,{waitUntil:'domcontentloaded',timeout:90000});
        return {page,ctx,writes};
    };
    const trigger=async (page, course='full')=>{
        await expect(page.locator('[data-learning-anchor="dashboard-title"]')).toBeVisible();
        const welcome = page.getByTestId('learning-welcome');
        if (await welcome.isVisible()) await welcome.getByRole('button', {name:'לא, תודה'}).click();
        if(page.viewportSize().width<=900) await page.getByRole('button',{name:'פתיחת תפריט ניווט'}).click();
        await page.getByRole('button',{name:'הדרכה',exact:true}).click();
        await page.getByTestId('learning-center').locator(`[data-course="${course}"]`).click();
    };
    const step=async(page,id)=>{
        report.lastStep=id;
        const dialog=page.locator('.guide-panel[aria-labelledby="guide-title"]');
        await expect(dialog).toBeVisible();await expect(page.locator('.guide-overlay')).toHaveAttribute('data-step',id);
        await expect(page.locator('.guide-highlight')).toBeVisible();
        await expect.poll(()=>page.evaluate(()=>{
            const p=document.querySelector('.guide-panel')?.getBoundingClientRect(),t=document.querySelector('.guide-highlight')?.getBoundingClientRect();
            return !!(p&&t&&p.width>0&&p.height>60&&p.x>=0&&p.y>=0&&p.right<=innerWidth+1&&p.bottom<=innerHeight+1&&
              (p.right<=t.left||p.left>=t.right||p.bottom<=t.top||p.top>=t.bottom));
        })).toBe(true);
        assert.equal(await dialog.count(),1);return dialog;
    };
    const next=page=>page.getByTestId('learning-tour').getByRole('button',{name:'הבא',exact:true}).click();
    const shot=async(page,name)=>{await page.screenshot({path:path.join(output,name),animations:'disabled'});report.screenshots.push(name);};
    const assertWrites=writes=>assert(writes.every(([m,p])=>(m==='PUT'&&p==='/api/learning/tour/progress')||(m==='POST'&&p==='/api/auth/me')),JSON.stringify(writes));
    const snapshot=async()=>{
        const factory=require('../../tamar-server/src/infrastructure/database/modelFactory.js');
        const conn=factory.connectionFor('management').getClient();
        const locations=[['tamar_management','runtime'],['tamar_management','ticketDirectory'],[f.environment.databaseName,'tickets'],[f.environment.databaseName,'settings']];
        const out=[];
        for(const [db,collection] of locations) out.push(await conn.db(db).collection(collection).find({}).sort({_id:1}).toArray());
        return JSON.stringify(out);
    };
    const before=await snapshot();
    for(const role of (process.argv.includes('--scope-and-mobile') ? [] : Object.keys(paths).filter(role => role !== 'MIXED'))){
        const {page,ctx,writes}=await open(role,room,1440,'#learning');
        await expect(page.locator('[data-learning-anchor="nav-learning"]')).toBeVisible();
        await expect(page.locator('.guide-overlay')).toHaveCount(0);
        await trigger(page);
        for(const [i,id] of paths[role].entries()){
            await step(page,id);
            await expect(page.locator('.guide-meta')).toContainText('שלב '+(i+1)+' מתוך '+paths[role].length);
            if(i===0) await expect(page.getByRole('button',{name:'הקודם',exact:true})).toHaveCount(0);
            if(role==='ROOM_USER'&&id==='fields'){
                await expect(page.locator('.inquiry-workspace[data-guided-form="true"]')).toBeVisible();
                await expect(page.locator('[data-learning-anchor="nav-new_complaint"]')).toHaveAttribute('data-active','true');
                await shot(page,'04-form.png');
                await page.getByRole('button',{name:'הקודם',exact:true}).click();await step(page,'new');
                await next(page);await step(page,'fields');
                await page.keyboard.press('Escape');await expect(page.locator('.guide-overlay')).toHaveCount(0);
                await page.reload({waitUntil:'domcontentloaded'});await expect(page.locator('[data-learning-anchor="nav-learning"]')).toBeVisible();await expect(page.locator('.guide-overlay')).toHaveCount(0);
                await trigger(page);await step(page,'fields');
                await page.getByRole('button',{name:'התחלה מחדש',exact:true}).click();await step(page,'welcome');
                for(const seen of ['navigation','directory','new','fields']){await next(page);await step(page,seen);}
            }
            if(role==='ROOM_USER'&&id==='welcome') {
                // Remain on the same step across the 15-second authorization refresh.
                await page.waitForTimeout(16100);await step(page,'welcome');
                await page.keyboard.press('Tab');
                assert(await page.evaluate(()=>document.querySelector('.guide-panel').contains(document.activeElement)));
                await shot(page,'01-welcome.png');
            }
            if(role==='ROOM_USER'&&id==='new') await shot(page,'03-real-form.png');
            if(role==='ROOM_USER'&&id==='search') await shot(page,'07-search.png');
            if(role==='ROOM_USER'&&id==='live') {
                await shot(page,'10-display-mode.png');
                await page.getByRole('button',{name:'הקודם',exact:true}).click();await step(page,'dashboard-export');await next(page);await step(page,'live');
            }
            if(role==='ROOM_MANAGER'&&id==='settings') await shot(page,'manager-settings.png');
            if(role==='ROOM_MANAGER'&&id==='intake') await shot(page,'manager-intake.png');
            if(i===paths[role].length-1)await page.getByTestId('learning-tour').getByRole('button',{name:'סיום הדרכה',exact:true}).click();else await next(page);
        }
        await expect(page.locator('.guide-overlay')).toHaveCount(0);
        assert.equal((await call(role)).data.progress.finished,true);
        await trigger(page);await step(page,'welcome');await page.keyboard.press('Escape');
        assertWrites(writes);await ctx.close();
        check('Real cross-screen tour, controls, geometry, completion and replay: '+role);
    }
    const mixed=await open('MIXED');
    await trigger(mixed.page);await step(mixed.page,'settings');
    await mixed.page.getByRole('button',{name:'יציאה מההדרכה',exact:true}).click();
    await mixed.page.getByRole('button',{name:'חזרה לבחירת חדרים',exact:true}).click();
    await mixed.page.locator('.tamar-hierarchy-page-v3').getByRole('button',{name:'הדרכה',exact:true}).click();
    await mixed.page.getByTestId('learning-center').locator('[data-course="full"]').click();
    await step(mixed.page,'directory');await mixed.page.keyboard.press('Escape');
    await mixed.page.locator('[data-entity-id="'+other+'"]').getByTestId('organization-entity-open').click();
    await trigger(mixed.page);await step(mixed.page,'welcome');await expect(mixed.page.locator('.guide-meta')).toContainText('מתוך '+otherSteps.length);
    await mixed.ctx.close();check('Mixed member resumes manager step and switches rooms into ordinary tour');
    const mobile=await open('ROOM_USER',room,390);
    await mobile.page.getByTestId('learning-welcome').getByRole('button',{name:'לא, תודה'}).click();
    await mobile.page.getByRole('button',{name:'פתיחת תפריט ניווט'}).click();
    await mobile.page.getByRole('button',{name:'מעבר למצב כהה',exact:true}).click();
    await mobile.page.getByRole('button',{name:'הדרכה',exact:true}).click();
    await mobile.page.getByTestId('learning-center').locator('[data-course="full"]').click();
    await step(mobile.page,'welcome');
    for(const id of paths.ROOM_USER.slice(1)){
        await next(mobile.page);await step(mobile.page,id);
        if(id==='fields')await shot(mobile.page,'mobile-dark-form.png');
    }
    await mobile.page.keyboard.press('Escape');assertWrites(mobile.writes);await mobile.ctx.close();
    check('390px dark tour remains inside viewport and outside every highlighted control');
    assert.equal(await snapshot(),before);
    const ordinaryForm=await open('ROOM_USER');
    await ordinaryForm.page.getByTestId('learning-welcome').getByRole('button',{name:'לא, תודה'}).click();
    const reservation=ordinaryForm.page.waitForResponse(r=>r.request().method()==='POST'&&r.url().includes('/number-reservations')&&r.ok());
    await ordinaryForm.page.getByRole('button',{name:'פנייה חדשה',exact:true}).click();
    await reservation;await expect(ordinaryForm.page.locator('.inquiry-workspace')).toBeVisible();await expect(ordinaryForm.page.locator('.guide-overlay')).toHaveCount(0);
    await ordinaryForm.ctx.close();check('Ordinary working form still reserves its number in the isolated replica');
    assert.deepEqual(report.errors,[]);check('No number allocation, business writes, changed tickets/settings or uncaught browser errors');
}
main().catch(async err=>{console.error(err.stack);report.failure=err.message;console.error('Expected step:',report.lastStep);process.exitCode=1;if(lastPage&&!lastPage.isClosed())await lastPage.screenshot({path:path.join(output,'failure.png')}).catch(()=>{});}).finally(async()=>{
    await browser?.close();await runtime?.close();fs.writeFileSync(path.join(output,'acceptance.json'),JSON.stringify(report,null,2));
});
