// Explicit browser verification of the ordinary local development environment.
const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto');
const assert = require('node:assert/strict');
const {chromium,expect} = require('@playwright/test');
const {MongoClient,ObjectId} = require('../../tamar-server/node_modules/mongodb');
const env = require('../../tamar-server/node_modules/dotenv').parse(fs.readFileSync('.env.tamar.local'));
const manifest = JSON.parse(fs.readFileSync(path.join(process.env.LOCALAPPDATA,'Tamar/Runtime/runtime.json')));
const output = path.resolve(process.env.TAMAR_LEARNING_LOCAL_OUTPUT || 'artifacts/manual-tour-20261031/local');
fs.mkdirSync(output,{recursive:true});
const report={checks:[],screens:[],walk:[],consoleErrors:[],writes:[],tourLoads:0};
const check=(name,details)=>{report.checks.push({name,details});console.log('PASS',name);};
const hash=data=>crypto.createHash('sha256').update(JSON.stringify(data)).digest('hex');
let client,browser,page,room,envRow,before,seedKey,seedValue;
async function snapshot() {
    const data=[];
    for (const [db,col,query] of [['tamar_management','runtime',{recordKind:{$in:['TICKET_SEQUENCE','NUMBER_RESERVATION']}}],['tamar_management','ticketDirectory',{}],[envRow.databaseName,'tickets',{}],[envRow.databaseName,'settings',{}]]) {
        data.push(await client.db(db).collection(col).find(query).sort({_id:1}).toArray());
    }
    return hash(data);
}
const pathname=r=>new URL(r.url()).pathname;
const url=(r,e,hash='')=>manifest.frontend+'/?roomId='+r._id+'&environmentId='+e._id+hash;
async function closed(){await expect(page.locator('.guide-overlay')).toHaveCount(0);}
async function start(){
    const reading=page.waitForResponse(r=>pathname(r)==='/api/learning/tour' && r.request().method()==='GET'&&r.ok());
    await page.getByRole('button',{name:'הדרכה',exact:true}).click();
    return (await (await reading).json()).data;
}
async function at(step) {
    report.expected=step.id;
    await expect(page.locator('.guide-overlay')).toHaveAttribute('data-step',step.id);
    await expect(page.locator('.guide-panel[aria-labelledby="guide-title"]')).toBeVisible();
    await expect(page.locator('.guide-highlight')).toBeVisible({timeout:11000});
    await expect(page.locator('.guide-panel')).toHaveCount(1);
    const pageMarker = {
        hierarchy: '[data-learning-anchor="directory-heading"]',
        user_management: '[data-learning-anchor="users-heading"]',
        super_admin: '[data-learning-anchor="admin-heading"]'
    }[step.view];
    if (step.tab === 'live') await expect(page.locator('iframe.tamar-live-board-frame')).toBeVisible();
    else if (pageMarker) await expect(page.locator(pageMarker)).toBeVisible();
    else await expect(page.locator('[data-learning-anchor="nav-' + step.view + '"]')).toHaveAttribute('data-active', 'true');
    const placement=()=>page.evaluate(s=>{
        const doc=s.tab==='live'?document.querySelector('.tamar-live-board-frame')?.contentDocument:document;
        const bounds=document.querySelector('.guide-highlight').getBoundingClientRect();
        const tip=document.querySelector('.guide-panel').getBoundingClientRect();
        const frame=doc?.defaultView.frameElement?.getBoundingClientRect();
        const a=[s.anchor,s.mobileAnchor,s.fallbackAnchor,s.emptyAnchor].filter(Boolean).find(id=>[...(doc?.querySelectorAll('[data-learning-anchor="'+CSS.escape(id)+'"]')||[])].some(el=>{
            const r=el.getBoundingClientRect(), x=frame?.left||0, y=frame?.top||0;
            return r.width>0 && r.height>0 && r.left+x<bounds.right && r.right+x>bounds.left && r.top+y<bounds.bottom && r.bottom+y>bounds.top;
        }));
        return {anchor:a,within:tip.left>=0&&tip.top>=0&&tip.right<=innerWidth+1&&tip.bottom<=innerHeight+1,apart:tip.right<=bounds.left||tip.left>=bounds.right||tip.top>=bounds.bottom||tip.bottom<=bounds.top};
    },step);
    await expect.poll(async()=>{const t=await placement();return Boolean(t.anchor && t.within && t.apart);},{timeout:10000,message:step.id}).toBe(true);
    const target=await placement();
    if(step.view==='new_complaint') {
        await expect(page.locator('.inquiry-workspace[data-guided-form="true"]')).toBeVisible();
        await expect(page.locator('[data-learning-anchor="nav-new_complaint"]')).toHaveAttribute('data-active','true');
        await expect(page.getByRole('textbox',{name:'שם הלקוח',exact:true})).toHaveValue('');
    }
    return target.anchor;
}
async function move(label,step) {
    const saved=page.waitForResponse(r=>pathname(r)==='/api/learning/tour/progress' && r.request().method()==='PUT' && r.ok());
    await page.locator('.guide-panel').getByRole('button',{name:label,exact:true}).click();
    const row=(await (await saved).json()).data;assert.equal(row.stepId,step.id);return at(step);
}
async function shot(name) {
    const opts={path:path.join(output,name),animations:'disabled',mask:[page.locator('.tamar-v22-sidebar-user .truncate').last()],maskColor:'#dee5ef'};
    await page.screenshot(opts);report.screens.push(name);
}
async function main(){
    assert(process.argv.includes('--verify-local'));assert.equal(manifest.status,'ready');assert.equal(manifest.root,process.cwd());
    for(const u of [env.MONGODB_URI,manifest.frontend,manifest.backend])assert(['127.0.0.1','localhost'].includes(new URL(u).hostname));
    assert.equal(env.MONGODB_DATABASE,'tamar_management');client=await new MongoClient(env.MONGODB_URI).connect();
    const admin=await client.db('tamar_users').collection('users').findOne({displayName:'Initial Administrator',isActive:true});assert(admin);
    const available=await client.db('tamar_management').collection('organizationRegistry').find({recordKind:'ENVIRONMENT',isActive:true,provisioningState:'READY'}).toArray();
    let pair;
    for(const e of available){const rooms=await client.db(e.databaseName).collection('organizationNodes').find({recordKind:'ROOM',isActive:true}).toArray();
        const main=rooms.find(r=>r.name==='חדר ראשי');if(main){room=main;envRow=e;}
        for(const a of rooms){const b=rooms.find(r=>!r._id.equals(a._id)&&String(r.subEnvironmentId)===String(a.subEnvironmentId));if(b)pair={e,a,b};}
    }
    assert(room && pair);before=await snapshot();browser=await chromium.launch({channel:'chrome',headless:true});
    const ctx=await browser.newContext({locale:'he-IL',viewport:{width:1440,height:960}});page=await ctx.newPage();page.setDefaultTimeout(15000);
    page.on('pageerror',e=>report.consoleErrors.push(e.message));page.on('request',r=>{
        const p=pathname(r);if(new URL(r.url()).origin!==manifest.frontend||!p.startsWith('/api/'))return;
        if(p==='/api/learning/tour')report.tourLoads++;
        if(!['GET','HEAD','OPTIONS'].includes(r.method()))report.writes.push({method:r.method(),path:p});
    });
    await page.goto(url(room,envRow,'#learning/create'),{waitUntil:'domcontentloaded'});
    await page.locator('input[name="local-development-personal-number"]').fill(admin.personalNumber);
    await page.locator('form button[type="submit"]').click();
    await expect(page.locator('[data-learning-anchor="nav-dashboard"]')).toHaveAttribute('data-active','true');await closed();
    for(const id of ['my_tasks','history','dashboard']){
        await page.locator('[data-learning-anchor="nav-'+id+'"]').click();await expect(page.locator('[data-learning-anchor="nav-'+id+'"]')).toHaveAttribute('data-active','true');await closed();
    }
    await page.reload({waitUntil:'domcontentloaded'});await expect(page.locator('[data-learning-anchor="nav-learning"]')).toBeVisible();await closed();
    await page.goto(url(pair.a,pair.e),{waitUntil:'domcontentloaded'});await page.getByRole('button',{name:'חזרה לבחירת חדרים',exact:true}).click();
    await page.locator('[data-entity-id="'+pair.b._id+'"]').getByTestId('organization-entity-open').click();
    await expect(page.locator('[data-learning-anchor="nav-dashboard"]')).toHaveAttribute('data-active','true');await closed();
    await page.goto(url(room,envRow),{waitUntil:'domcontentloaded'});await expect(page.locator('[data-learning-anchor="nav-learning"]')).toBeVisible();assert.equal(report.tourLoads,0);
    check('Login with an old learning URL, ordinary tabs, reload and real room-directory switch made zero tour requests');
    seedKey='tamar:new-inquiry-draft:'+admin._id+':'+envRow._id+':'+room.subEnvironmentId+':'+room._id;
    seedValue=JSON.stringify({schemaVersion:1,context:{},payload:{fields:{customerName:'DRAFT-SHOULD-STAY-PRIVATE'}},updatedAt:new Date().toISOString()});
    await page.evaluate(([k,v])=>localStorage.setItem(k,v),[seedKey,seedValue]);const workWrites=report.writes.length;
    let data=await start();report.version=data.version;assert(data.version>=2);
    const steps=data.steps;const byId=Object.fromEntries(steps.map(s=>[s.id,s]));report.stepCount=steps.length;report.room=data.room;
    if(data.progress.stepId!==steps[0].id && !data.progress.finished){await at(byId[data.progress.stepId]);await move('התחלה מחדש',steps[0]);}
    for(let i=0;i<steps.length;i++){
        const s=steps[i];const anchor=await at(s);report.walk.push({id:s.id,view:s.view,tab:s.tab,panel:s.panel,anchor});
        if(s.id==='fields'){
            await shot('01-real-customer-field.png');const loads=report.tourLoads;
            await page.reload({waitUntil:'domcontentloaded'});await expect(page.locator('[data-learning-anchor="nav-learning"]')).toBeVisible();await closed();
            assert.equal(report.tourLoads,loads);data=await start();assert.equal(data.progress.stepId,'fields');await at(s);
            await move('הקודם',steps[i-1]);await move('הבא',s);
            await page.keyboard.press('Escape');await closed();await expect(page.locator('[data-learning-anchor="nav-dashboard"]')).toHaveAttribute('data-active','true');
            assert.equal(await page.evaluate(k=>localStorage.getItem(k),seedKey),seedValue);
            await start();await at(s);check('Guided real form reload/close stayed closed and resumed only by button; original draft unchanged');
        }
        if(s.id==='priority')await shot('02-real-priority.png');
        if(s.id==='description'){
            await page.setViewportSize({width:1050,height:650});await at(s);
            await page.locator('.inquiry-workspace__scroll').evaluate(el=>el.scrollBy(0,100));
            await at(s);await page.setViewportSize({width:1440,height:960});await at(s);
            check('Field anchor and nonoverlapping popup stayed aligned after resize and form scrolling');
        }
        if(s.id==='publish')await shot('03-real-publication.png');
        if(s.id==='tasks'){
            // Only the heading and its guide are needed; mask business rows.
            await page.screenshot({path:path.join(output,'04-my-tasks.png'),animations:'disabled',clip:{x:0,y:0,width:1440,height:410},style:'.tamar-v22-app-main [aria-busy]{visibility:hidden!important}'});
            report.screens.push('04-my-tasks.png');
        }
        if(s.id==='general-settings'){
            await shot('05-settings-tab.png');await move('הקודם',steps[i-1]);await move('הבא',s);
        }
        if(s.id==='live-focus'){await move('הקודם',steps[i-1]);await expect(page.locator('iframe.tamar-live-board-frame')).toHaveCount(0);await move('הבא',s);}
        if(i===steps.length-1){await page.locator('.guide-panel').getByRole('button',{name:'סיום הדרכה',exact:true}).click();await closed();}
        else await move('הבא',steps[i+1]);
    }
    const loads=report.tourLoads;
    await page.reload({waitUntil:'domcontentloaded'});await expect(page.locator('[data-learning-anchor="nav-learning"]')).toBeVisible();await closed();assert.equal(report.tourLoads,loads);
    assert.equal(await page.evaluate(k=>localStorage.getItem(k),seedKey),seedValue);
    const mutations=report.writes.slice(workWrites);assert(mutations.every(w=>w.path==='/api/learning/tour/progress'&&w.method==='PUT'),JSON.stringify(mutations.filter(w=>w.path!=='/api/learning/tour/progress')));
    assert.equal(await snapshot(),before);check('Completed the actual tabs and panels with only progress PUTs; MongoDB ticket numbers, tickets and settings unchanged');
    assert.deepEqual(report.consoleErrors,[]);
    await page.getByTestId('local-development-toolbar').getByRole('button').click();
    await page.locator('input[name="local-development-personal-number"]').waitFor();
}
main().catch(e=>{report.failure=e.message;console.error('Step',report.expected,e.message.slice(0,1300));process.exitCode=1;}).finally(async()=>{
    await browser?.close();await client?.close();report.passed=!process.exitCode;
    fs.writeFileSync(path.join(output,'normal.json'),JSON.stringify(report,null,2));
});
