'use strict';
// Visual-regression acceptance of the segmented source control and chart fix.
// Own synthetic replica only; previous polish runner remains unchanged.
const fs = require('node:fs'), path = require('node:path');
const { startAcceptanceBrowser, navigate, ok, expect, request, body, ingest, person, detail, approval, configure, id } = require('./acceptance-browser-runtime.cjs');
const output = process.env.TAMAR_ITZI_TEST_OUTPUT;
if (!output || !process.env.TAMAR_TEST_OWNERSHIP) throw Error('Use run-isolated.cjs');
const report = { tests: [], screenshots: [], downloads: [], pageErrors: [], geometry: [] };
let env, runtime, f, page, context, external, manual;
const save = () => fs.writeFileSync(path.join(output, 'visual-dashboard-report.json'), JSON.stringify(report, null, 2));
const screenshot = async name => { const file = path.join(output, name + '.png'); await page.screenshot({ path: file, animations:'disabled' }); report.screenshots.push(file); };
async function step(name, fn) {
    try { await fn(); report.tests.push({ name, status: 'PASS' }); console.log('PASS ' + name); }
    catch (error) { report.tests.push({ name, status: 'FAIL', error: error.stack }); console.error('FAIL ' + name + ': ' + error.message); await screenshot('failure-' + report.tests.length).catch(() => {}); fs.writeFileSync(path.join(output, 'failure-' + report.tests.length + '.txt'), await page.locator('body').ariaSnapshot().catch(() => '')); save(); throw error; }
    save();
}
const api = (suffix = '', actor = 'super', room = f.rooms[0]) => request(runtime, `/api/dashboard?roomId=${id(room)}${suffix}`, { token: f.users[actor].token }).then(ok);
const source = () => page.getByRole('radiogroup', { name: 'מקור הפנייה', exact: true });
const checkedSource = () => source().locator('input:checked');
const selectSource = async value => source().locator('label').filter({has:page.locator(`input[value="${value}"]`)}).click();
const edit = () => page.getByRole('button', { name: 'עריכת מדדים', exact: true });
const expand = async kind => { await page.locator(kind === 'pie' ? '.tamar-claude-dashboard-card:has(.tamar-claude-urgency-body)' : '.tamar-period-trend-v2').getByRole('button', { name: 'הרחב', exact: true }).click(); };
const closeChart = async () => page.getByRole('button', { name: 'מזער', exact: true }).click();
const chooseSource = async value => { if(!await source().count()) await expand('pie'); await selectSource(value); await expect(page.locator('.dashboard-page-v4b')).toBeVisible(); await expect(checkedSource()).toHaveValue(value); await expect.poll(async () => (await api(value === 'all' ? '' : '&source=' + value)).metrics.total).toBe(value === 'ITZI' ? 1 : value === 'TAMAR' ? 30 : 31); };
async function switchRoom(room) {
    await page.evaluate(async roomId => {
        const { useSessionStore } = await import('/src/store/session.store.js');
        const state = useSessionStore.getState();
        if (state.selectRoom) await state.selectRoom({id:roomId});
        else throw Error('Missing selectRoom');
    }, id(room));
}
async function download(kind) {
    const button = page.getByRole('button', { name: /הורדת.*Excel/u });
    await expect(button).toBeEnabled();
    const waiting = page.waitForEvent('download'); await button.click(); const file = await waiting;
    const dest = path.join(output, `${kind}-${file.suggestedFilename()}`); await file.saveAs(dest);
    const ExcelJS = require('../../tamar-front/node_modules/exceljs');
    const workbook = new ExcelJS.Workbook(); await workbook.xlsx.readFile(dest);
    const JSZip = require('../../tamar-front/node_modules/jszip'); const zip = await JSZip.loadAsync(fs.readFileSync(dest));
    const chart = await zip.file('xl/charts/chart1.xml').async('string');
    const sheets = workbook.worksheets.map(sheet => ({ name: sheet.name, rows: sheet.rowCount }));
    expect(sheets.length).toBeGreaterThanOrEqual(3);
    expect(chart).toContain(kind === 'pie' ? '<c:pieChart>' : kind === 'doughnut' ? '<c:doughnutChart>' : '<c:barChart>');
    const texts = workbook.worksheets.flatMap(sheet => { const out = []; sheet.eachRow(row => row.eachCell(cell => out.push(String(cell.value ?? '')))); return out; });
    expect(texts.some(text => text.includes('מקור: תמר'))).toBe(true);
    expect(texts.some(text => text.includes(external.ticketNumber))).toBe(false);
    expect(texts.some(text => text.includes(manual.ticketNumber))).toBe(true);
    if (kind !== 'column') for (const color of ['10B981', '3B82F6', 'F97316']) expect(chart).toContain(color);
    report.downloads.push({ kind, file: dest, bytes: fs.statSync(dest).size, sheets, source: 'TAMAR', excludedExternal: external.ticketNumber, includedManual: manual.ticketNumber });
}
async function main() {
    env = await startAcceptanceBrowser({ report }); ({ runtime, fixture: f } = env);
    await step('API empty configured destination and non-target with same room-name prefix', async () => {
        const empty = await api(); expect(empty.sourceCapability.eligible).toBe(true); expect(empty.metrics.appInquiries).toBe(0);
        expect((await api('', 'super', f.rooms[1])).sourceCapability.eligible).toBe(false);
        runtime.config.itzi.enabled = false; expect((await api()).sourceCapability.eligible).toBe(true); runtime.config.itzi.enabled = true;
        expect((await request(runtime, `/api/dashboard?roomId=${id(f.rooms[1])}`, { token: f.users.ordinary.token })).status).toBe(403);
        expect((await request(runtime, `/api/dashboard?roomId=${id(f.rooms[0])}&source=INVALID`, { token: f.users.super.token })).status).toBe(400);
    });
    await step('UI zero-count destination remains eligible while external intake is disabled', async()=>{
        runtime.config.itzi.enabled=false; const initial=await env.createPage({actor:'super',viewport:{width:1713,height:1000}}); page=initial.page;
        try { await expect(source()).toHaveCount(0); const card=page.locator('.tamar-claude-kpi').filter({hasText:'פניות מהאפליקציה'}); await expect(card).toContainText('0'); await expand('pie'); await expect(source()).toHaveCount(1); await expect(edit()).toHaveCount(0); await expect(page.getByText('אין פניות להצגה',{exact:true})).toBeVisible(); await screenshot('empty-eligible-disabled-expanded'); }
        finally {await initial.context.close(); runtime.config.itzi.enabled=true;}
    });
    const receipt = ok(await ingest(runtime, f, body(f, { subject: 'מקור חיצוני סינתטי' }), await person('dashboard-requester')));
    const approved = ok(await approval(runtime, f, ok(await detail(runtime, f, receipt))));
    external = ok(await request(runtime, `/api/tickets/${approved.linkedInquiryId}`, { token: f.users.super.token }));
    for (const priority of ['LOW', 'MEDIUM', 'HIGH']) for (let index = 0; index < 10; index++) {
        const ticket = await runtime.services.tickets.ticketService.create(f.users.super.id, {
            roomId: id(f.rooms[0]), subject: `בדיקת דשבורד ${priority} ${index + 1}`, description: 'נתונים סינתטיים לבדיקת צבעים, מקור וייצוא בלבד', priority,
            fieldValues: require('../../tamar-server/tests/helpers/ticketCustomerFields.js')()
        });
        manual ||= ticket;
    }
    await step('API source filter, pending/rejected exclusion, manual binding, KPI pages and export population', async () => {
        const bindingToken = await person('dashboard-manual');
        const binding = await request(runtime, `/api/itzi/clients/${f.client.id}/manual-inquiries/${manual.id}/binding`, {
            token: f.users.super.token, method: 'PUT', personToken: bindingToken,
            body: { expectedVersion: 0, expectedTicketVersion: manual.version, publicSubject: 'פנייה ידנית קשורה', publicDescription: 'תיאור ציבורי לבדיקה' }
        });
        expect(binding.status).toBe(200);
        const pending = ok(await ingest(runtime, f, body(f)));
        const rejected = ok(await ingest(runtime, f, body(f)));
        const rejectData = ok(await detail(runtime, f, rejected));
        ok(await request(runtime, `/api/itzi/intake-requests/${rejected.intakeRequestId}/reject`, { token: f.users.super.token, method: 'POST', body: { expectedVersion: rejectData.version, routingVersion: rejectData.routingVersion, reason: 'בדיקה סינתטית' } }));
        const all = await api('&includeExportDetails=true'); expect(all.metrics.total).toBe(31); expect(all.metrics.appInquiries).toBe(1);
        expect(all.priorityData.map(item => item.value).sort()).toEqual([10,10,11]);
        const tamar = await api('&source=TAMAR&includeExportDetails=true'); expect(tamar.metrics.total).toBe(30); expect(tamar.metrics.appInquiries).toBe(0);
        const itzi = await api('&source=ITZI'); expect(itzi.metrics.total).toBe(1); expect(itzi.metrics.appInquiries).toBe(1);
        const drilldown = ok(await request(runtime, `/api/dashboard/kpi-items?roomId=${id(f.rooms[0])}&source=TAMAR&selection=total&page=2&limit=7`, { token: f.users.super.token }));
        expect(drilldown.totalItems).toBe(30); expect(drilldown.items).toHaveLength(7); expect(drilldown.items.some(item => item.ticketId === external.id)).toBe(false);
        const app = ok(await request(runtime, `/api/dashboard/kpi-items?roomId=${id(f.rooms[0])}&selection=appInquiries`, { token: f.users.super.token }));
        expect(app.totalItems).toBe(1); expect(app.items[0].ticketId).toBe(external.id);
        report.apiCounts = { all: all.metrics, tamar: tamar.metrics, itzi: itzi.metrics, pending: pending.intakeRequestId };
    });
    ({ page, context } = await env.createPage({ actor: 'super', viewport: { width: 1713, height: 1000 } }));
    await step('UI normal destination: no source control, whole app KPI opens matching detail, authorized editing', async () => {
        await expect(source()).toHaveCount(0); await expect(edit()).toBeVisible();
        const appCard=page.locator('.tamar-claude-kpi').filter({hasText:'פניות מהאפליקציה'}); await expect(appCard).toContainText('1');
        await appCard.click({position:{x:12,y:12}}); await expect(page.getByRole('dialog')).toContainText(external.ticketNumber); await page.getByRole('dialog').getByRole('button',{name:'סגירה',exact:true}).click();
        await expect(page.getByText('פניות מהאפליקציה', { exact: true })).toBeVisible();
        await expect(page.locator('.tamar-claude-page-header__text')).toContainText('31 פניות');
        await screenshot('dashboard-normal-light');
    });
    await step('UI expanded source location, semantic colors and 11/10/10 percentages', async () => {
        await expand('pie'); await expect(edit()).toHaveCount(0); await expect(source()).toHaveCount(1);
        await expect(page.locator('.tamar-claude-page-header__actions').getByRole('radiogroup')).toHaveCount(1);
        await page.getByRole('combobox', { name: 'סוג תרשים', exact: true }).selectOption('pie');
        await expect(page.locator('.dashboard-pie-percentage')).toHaveCount(3);
        expect((await page.locator('.dashboard-pie-percentage').allTextContents()).sort()).toEqual(['32.3%', '32.3%', '35.5%']);
        for (const [key,color,count,pct] of [['LOW','#10B981','11','35.5%'],['MEDIUM','#3B82F6','10','32.3%'],['HIGH','#F97316','10','32.3%']]) {
            const segment = page.locator(`.tamar-claude-donut__segment[data-category-id="priority:${key}"]`);
            await expect(segment).toHaveAttribute('fill',color);
            const card = page.locator(`.tamar-claude-category[data-category-id="priority:${key}"]`);
            expect(await card.evaluate(el=>el.style.getPropertyValue('--category-color'))).toBe(color);
            await expect(card).toContainText(pct); await expect(card.locator('.tamar-claude-category__value')).toHaveText(count);
            await page.keyboard.press('Tab'); await segment.focus(); await expect(page.getByRole('tooltip')).toContainText(pct);
        }
        await page.getByRole('combobox', { name: 'סוג תרשים', exact: true }).focus();
        await page.locator('.tamar-claude-category[data-category-id="priority:HIGH"]').click();
        expect((await page.locator('.dashboard-pie-percentage').allTextContents()).sort()).toEqual(['32.3%', '32.3%', '35.5%']);
        await screenshot('dashboard-expanded-pie-light');
        for(const key of ['LOW','MEDIUM','HIGH']) {
            const segment=page.locator(`.tamar-claude-donut__segment[data-category-id="priority:${key}"]`); await segment.focus(); await page.keyboard.press('Enter');
            await expect(segment).toHaveAttribute('aria-pressed','true'); await expect(page.locator(`.tamar-claude-category[data-category-id="priority:${key}"]`)).toHaveAttribute('aria-pressed','true');
            expect(await segment.evaluate(el=>getComputedStyle(el).outlineStyle)).toBe('none'); await page.keyboard.press('Escape'); await expect(page.getByRole('tooltip')).toHaveCount(0); await screenshot('selection-'+key);
        }
        await chooseSource('TAMAR'); await expect(page.locator('.tamar-claude-page-header__text')).toContainText('30 פניות');
        for(const [key,color] of [['LOW','#10B981'],['MEDIUM','#3B82F6'],['HIGH','#F97316']]) await expect(page.locator(`.tamar-claude-donut__segment[data-category-id="priority:${key}"]`)).toHaveAttribute('fill',color);
        await download('pie'); await screenshot('dashboard-excel-downloaded');
        await page.getByRole('combobox', { name: 'סוג תרשים', exact: true }).selectOption('doughnut');
        await expect(checkedSource()).toHaveValue('TAMAR'); await expect(page.locator('.tamar-claude-donut__center strong')).toHaveText('30'); await download('doughnut');
        await closeChart(); await expect(source()).toHaveCount(0); await expect(page.locator('.dashboard-source-status')).toHaveText(' · מקור: תמר'); await expect(edit()).toBeVisible();
        await expect(page.locator('.tamar-claude-kpi').filter({hasText:'פניות מהאפליקציה'})).toContainText('לא כלולות');
        await expand('column'); await expect(edit()).toHaveCount(0); await download('column'); await screenshot('dashboard-expanded-column-light'); await closeChart();
    });
    await step('UI ordinary role has no metric editing but retains source capability', async () => {
        const other = await env.createPage({actor:'ordinary'}); const old = page; page = other.page;
        try { await expect(source()).toHaveCount(0); await expect(edit()).toHaveCount(0); await expand('pie'); await expect(source()).toHaveCount(1); await expect(edit()).toHaveCount(0); }
        finally { await other.context.close(); page = old; }
    });
    await step('UI single/zero category and keyboard selector keep source and denominator',async()=>{
        await chooseSource('ITZI'); await expect(page.locator('.tamar-claude-page-header__text')).toContainText('1 פניות');
        await page.getByRole('combobox',{name:'סוג תרשים',exact:true}).selectOption('pie'); await expect(page.locator('.dashboard-pie-percentage')).toHaveText('100%');
        await page.getByRole('textbox',{name:'מתאריך',exact:true}).count().catch(()=>0);
        await page.locator('input[type="date"][aria-label="מתאריך"]').fill('2099-01-01');
        await expect(page.getByText('אין פניות להצגה',{exact:true})).toBeVisible();await expect(checkedSource()).toHaveValue('ITZI');
        await page.locator('input[type="date"][aria-label="מתאריך"]').fill('');await expect(page.locator('.dashboard-pie-percentage')).toHaveText('100%');
        let release, arrived; const gate=new Promise(resolve=>release=resolve), observed=new Promise(resolve=>arrived=resolve);
        const held=async route=>{const u=new URL(route.request().url());if(u.pathname!=='/api/dashboard'||u.searchParams.get('source')!=='TAMAR')return route.continue();const response=await route.fetch();arrived();await gate;await route.fulfill({response}).catch(()=>{});};
        await page.route('**/api/dashboard?**',held);
        try {
            await checkedSource().focus(); await page.keyboard.press('ArrowRight');
            await expect(checkedSource()).toHaveValue('TAMAR'); await observed;
            await expect(checkedSource()).toBeFocused(); await page.keyboard.press('ArrowLeft');
            await expect(checkedSource()).toHaveValue('ITZI'); await expect(checkedSource()).toBeFocused();
        } finally {release();await page.unroute('**/api/dashboard?**',held);}
        await expect(checkedSource()).toBeFocused();await expect(edit()).toHaveCount(0);await page.keyboard.press('Escape');
        await expect(source()).toHaveCount(0); await expect(page.locator('.dashboard-source-status')).toContainText('מקור: אפליקציות');
        await expand('pie'); await expect(checkedSource()).toHaveValue('ITZI');
        await chooseSource('TAMAR');await closeChart();
    });
    await step('UI non-target normal/expanded, source reset and delayed old-room reply', async () => {
        await chooseSource('TAMAR');
        let release, arrived;
        const gate = new Promise(resolve=>release=resolve), observed = new Promise(resolve=>arrived=resolve);
        const delayed = async route => {
            const url=new URL(route.request().url());
            if(url.pathname!=='/api/dashboard' || url.searchParams.get('source')!=='ITZI') return route.continue();
            const response=await route.fetch(); arrived(); await gate;
            await route.fulfill({response}).catch(()=>{});
        };
        await page.route('**/api/dashboard?**',delayed);
        if(!await source().count()) await expand('pie'); await selectSource('ITZI');
        await Promise.race([observed, new Promise((_,reject)=>{const timer=setTimeout(()=>reject(Error('Expected held ITZI request')),20000);timer.unref();})]);
        await switchRoom(f.rooms[1]); release(); await page.unroute('**/api/dashboard?**',delayed);
        await expect(page.locator('.dashboard-page-v4b')).toBeVisible(); if(await page.getByRole('button',{name:'מזער',exact:true}).count()) await closeChart();
        await expect(source()).toHaveCount(0); await expect(edit()).toBeVisible(); await expect(page.getByText('פניות מהאפליקציה',{exact:true})).toHaveCount(0);
        await expand('pie'); await expect(source()).toHaveCount(0); await expect(edit()).toHaveCount(0); await screenshot('dashboard-non-target-expanded'); await closeChart();
        await switchRoom(f.rooms[0]); await expect(source()).toHaveCount(0); await expand('pie'); await expect(checkedSource()).toHaveValue('all'); await closeChart();
    });
    await step('UI dark mode and viewport/zoom layout matrix', async () => {
        await chooseSource('all');
        await page.getByRole('combobox', { name: 'סוג תרשים', exact: true }).selectOption('pie');
        await page.getByRole('button',{name:'מעבר למצב כהה',exact:true}).click();
        await expect(page.locator('html')).toHaveAttribute('data-theme','dark');
        await expect(page.locator('.dashboard-pie-percentage')).toHaveCount(3);
        await screenshot('dashboard-expanded-pie-dark');
        await page.getByRole('button',{name:'מעבר למצב בהיר',exact:true}).click();
        await closeChart();
        for (const width of [1366,1713,1920]) for (const zoom of [1,1.25,1.5]) {
            await page.setViewportSize({width:Math.round(width/zoom),height:Math.round(1000/zoom)});
            for (const expanded of [false,true]) {
                if(expanded) await expand('pie');
                const geometry = await page.evaluate(() => ({ width:innerWidth, height:innerHeight, documentWidth:document.documentElement.scrollWidth,
                    controls:[...document.querySelectorAll('.dashboard-source,.tamar-excel-button')].map(el=>{const r=el.getBoundingClientRect();return {x:r.x,right:r.right,y:r.y,bottom:r.bottom};}) }));
                expect(geometry.documentWidth).toBeLessThanOrEqual(geometry.width+1);
                for(const control of geometry.controls){expect(control.x).toBeGreaterThanOrEqual(0);expect(control.right).toBeLessThanOrEqual(geometry.width+1);}
                report.geometry.push({physicalWidth:width,zoom,expanded,...geometry});
                if(expanded) await closeChart();
            }
        }
        await page.setViewportSize({width:1713,height:1000});
    });
    await step('API date/SLA/workload source, moved historical ticket and revoked routing', async()=>{
        const Ticket=require('../../tamar-server/src/modules/tickets/models/Ticket.js');
        await Ticket.updateOne({_id:external.id},{$set:{activeAssigneeIds:[f.users.ordinary.id],sla:{enabled:true,dueAt:new Date(Date.now()-60000)}}});
        await Ticket.updateOne({_id:manual.id},{$set:{activeAssigneeIds:[f.users.ordinary.id]}});
        expect((await api('&source=ITZI&slaStatus=breached')).metrics.total).toBe(1);
        expect((await api('&source=TAMAR&slaStatus=breached')).metrics.total).toBe(0);
        expect((await api('&source=ITZI&dateFrom=2099-01-01')).metrics.total).toBe(0);
        expect((await api('&source=ITZI')).workload.find(row=>row.userId===f.users.ordinary.id).total).toBe(1);
        expect((await api('&source=TAMAR')).workload.find(row=>row.userId===f.users.ordinary.id).total).toBe(1);
        const slaItems=ok(await request(runtime,`/api/dashboard/sla-items?roomId=${id(f.rooms[0])}&source=TAMAR&selection=breached`,{token:f.users.super.token})); expect(slaItems.totalItems).toBe(0);
        await Ticket.updateOne({_id:external.id},{$set:{currentRoomId:id(f.rooms[1])},$addToSet:{visibleRoomIds:id(f.rooms[1])}});
        const nonTarget=await api('&source=ITZI','super',f.rooms[1]); expect(nonTarget.sourceCapability.eligible).toBe(false); expect(nonTarget.source).toBe('all'); expect(nonTarget.metrics.total).toBe(1);
        await Ticket.updateOne({_id:external.id},{$set:{currentRoomId:id(f.rooms[0]),sla:null,activeAssigneeIds:[]}});
        await Ticket.updateOne({_id:manual.id},{$set:{activeAssigneeIds:[]}});
        await chooseSource('TAMAR');
        ok(await configure(runtime,f,1,1));
        try {
            await expect(source()).toHaveCount(0); await expect(page.locator('.tamar-claude-page-header__text')).toContainText('31 פניות');
            expect((await api('&source=TAMAR')).source).toBe('all');
        } finally { ok(await configure(runtime,f,2,0)); }
        await expect(checkedSource()).toHaveValue('all');
    });
    await step('Chart edge cases in real browser: empty, single, tiny, reordered, many and dense accessible detail', async()=>{
        const harness=await context.newPage();
        await harness.goto(env.origin+'/tests/dashboardChartHarness.html');
        // Vite resolves the same real component as the app; only its input data is synthetic.
        await harness.waitForFunction(()=>typeof window.renderChart==='function');
        await harness.evaluate(()=>window.renderChart([])); await expect(harness.getByRole('status')).toHaveText('אין פניות להצגה');
        await harness.evaluate(()=>window.renderChart([{key:'LOW',label:'נמוכה',value:1,color:'#10B981'}])); await expect(harness.locator('.dashboard-pie-percentage')).toHaveText('100%');
        await harness.evaluate(()=>window.renderChart([{key:'HIGH',label:'גבוהה',value:10000,color:'#F97316'},{key:'LOW',label:'נמוכה',value:1,color:'#10B981'}]));
        await expect(harness.locator('.dashboard-pie-percentage')).toHaveCount(2); await expect(harness.locator('.dashboard-pie-percentage').last()).toHaveText('<0.1%');
        await harness.screenshot({path:path.join(output,'pie-tiny.png')}); report.screenshots.push(path.join(output,'pie-tiny.png'));
        await harness.evaluate(()=>window.renderChart(Array.from({length:12},(_,i)=>({key:String(i),label:'קטגוריה '+i,value:1,color:['#2563EB','#059669','#D97706'][i%3]}))));
        await expect(harness.locator('.dashboard-pie-percentage')).toHaveCount(12);
        const boxes=await harness.locator('.dashboard-pie-percentage').evaluateAll(nodes=>nodes.map(n=>{const r=n.getBoundingClientRect();return {x:r.x,y:r.y,right:r.right,bottom:r.bottom};}));
        for(let i=0;i<boxes.length;i++)for(let j=i+1;j<boxes.length;j++){const a=boxes[i],b=boxes[j];expect(a.right<=b.x||b.right<=a.x||a.bottom<=b.y||b.bottom<=a.y).toBe(true);}
        await harness.screenshot({path:path.join(output,'pie-many.png')}); report.screenshots.push(path.join(output,'pie-many.png'));
        await harness.evaluate(()=>window.renderChart(Array.from({length:30},(_,i)=>({key:String(i),label:'קטגוריה '+i,value:1,color:'#2563EB'}))));
        await harness.locator('summary').click(); await expect(harness.locator('.dashboard-pie-details li')).toHaveCount(30);
        await harness.close();
    });
    await step('Clearing destination invalidates its previous sub-environment audience',async()=>{
        const publisher=runtime.services.organizationRealtimePublisher, original=publisher.publish, emissions=[];
        publisher.publish=function(event,entity,extra){if(event==='itzi:changed')emissions.push({roomId:String(entity.roomId||''),subEnvironmentId:String(entity.subEnvironmentId||'')});return original.call(this,event,entity,extra);};
        try {
            ok(await request(runtime,`/api/itzi/environments/${id(f.environment)}/config`,{token:f.users.super.token,method:'PUT',body:{expectedVersion:3,roomId:null,subEnvironmentId:null}}));
            await expect(source()).toHaveCount(0);
            expect(emissions.some(event=>event.roomId===id(f.rooms[0]) && event.subEnvironmentId===id(f.subEnvironment))).toBe(true);
        } finally {publisher.publish=original;ok(await configure(runtime,f,4,0));}
        await expect(checkedSource()).toHaveValue('all'); await closeChart();
    });
    if(process.env.TAMAR_DASHBOARD_NATIVE_ZOOM==='1') await step('Native Chrome light/dark zoom 100/125/150/200%, desktop/narrow normal and expanded views', async()=>{
        const {chromium}=require('@playwright/test');
        const native=await chromium.launchPersistentContext(path.join(output,'chrome-owned-profile'),{channel:'chrome',headless:true,viewport:null,args:['--window-size=1713,1000'],locale:'he-IL'});
        const old=page;
        try {
            await native.addInitScript(token=>{window.__TAMAR_AUTH__={getAccessToken:async()=>token};localStorage.setItem('tamar-theme-preference','light');},f.users.super.token);
            const prefs=await native.newPage(); await prefs.goto('chrome://settings/appearance'); await prefs.locator('#zoomLevel').selectOption('1');
            page=await native.newPage(); await page.goto(env.origin+'/?roomId='+id(f.rooms[0])); await expect(page.locator('.dashboard-page-v4b')).toBeVisible(); await expect(source()).toHaveCount(0);
            const cdp=await native.newCDPSession(page),{windowId}=await cdp.send('Browser.getWindowForTarget');
            const baselineDpr=await page.evaluate(()=>devicePixelRatio);
            for(const theme of ['light','dark']) {
            if(theme==='dark') await page.getByRole('button',{name:'מעבר למצב כהה',exact:true}).click();
            await expect(page.locator('html')).toHaveAttribute('data-theme',theme);
            for(const width of [600,1366,1713,1920]) {
                await cdp.send('Browser.setWindowBounds',{windowId,bounds:{windowState:'normal'}});
                await cdp.send('Browser.setWindowBounds',{windowId,bounds:{width,height:1000}});
                for(const zoom of (width===1366?[1,1.25,1.5,2]:width===600?[1]:[1,1.25,1.5])) {
                    await prefs.locator('#zoomLevel').selectOption(String(zoom));
                    await expect.poll(()=>page.evaluate(()=>devicePixelRatio)).toBeCloseTo(baselineDpr*zoom,2);
                    for(const expanded of [false,true]) {
                        if(expanded){await expand('pie');await page.getByRole('combobox',{name:'סוג תרשים',exact:true}).selectOption('pie');}
                        const measured=await page.evaluate(()=>({width:innerWidth,height:innerHeight,outerWidth,outerHeight,dpr:devicePixelRatio,visualScale:visualViewport.scale,documentWidth:document.documentElement.scrollWidth,
                            controls:[...document.querySelectorAll('.dashboard-source,.tamar-excel-button,.tamar-claude-urgency-header-actions > .tamar-claude-toolbar-pill')].map(el=>{const r=el.getBoundingClientRect();return{x:r.x,right:r.right,y:r.y,bottom:r.bottom};})}));
                        expect(measured.outerWidth).toBe(width); expect(measured.visualScale).toBe(1); expect(measured.documentWidth).toBeLessThanOrEqual(measured.width);
                        for(const control of measured.controls){expect(control.x).toBeGreaterThanOrEqual(0);expect(control.right).toBeLessThanOrEqual(measured.width+1);}
                        const circle=await page.locator('.tamar-claude-donut > svg').boundingBox(); expect(Math.abs(circle.width-circle.height)).toBeLessThan(1);
                        if(expanded){const toggle=await source().boundingBox(),title=await page.locator('.tamar-claude-page-header__text').boundingBox(); expect(toggle.width).toBeLessThan(250); expect(toggle.x).toBeLessThan(title.x);}
                        if(expanded){await source().scrollIntoViewIfNeeded(); await expect(source()).toBeInViewport();} else await expect(source()).toHaveCount(0);
                        if(zoom===1 || (expanded && zoom>=1.5)) {
                            const capture=await cdp.send('Page.captureScreenshot',{format:'png',fromSurface:true});
                            const file=path.join(output,`native-${theme}-${width}-${zoom*100}-${expanded?'expanded':'normal'}-controls.png`);fs.writeFileSync(file,Buffer.from(capture.data,'base64'));report.screenshots.push(file);
                        }
                        if(expanded){
                            const pager=page.locator('.tamar-claude-drilldown .tamar-claude-pager');await pager.scrollIntoViewIfNeeded();await expect(pager).toBeInViewport();
                            const action=page.locator('.tamar-claude-drilldown__row button').last();await action.scrollIntoViewIfNeeded();await expect(action).toBeInViewport();
                            if(width===1366 && zoom===1.5){const next=pager.getByRole('button',{name:'הבא',exact:true});while(await next.isEnabled())await next.click();await expect(page.locator('.tamar-claude-drilldown__row').last()).toBeVisible();await pager.scrollIntoViewIfNeeded();}
                        }
                        report.geometry.push({native:true,theme,width,zoom,expanded,...measured});
                        if(width===1366 && zoom===1.5 && expanded){
                            const capture=await cdp.send('Page.captureScreenshot',{format:'png',fromSurface:true});
                            const file=path.join(output,`native-${theme}-1366-150-expanded-last-row.png`);fs.writeFileSync(file,Buffer.from(capture.data,'base64'));report.screenshots.push(file);
                        }
                        if(expanded)await closeChart();
                    }
                }
            }
            }
            await prefs.locator('#zoomLevel').selectOption('1');
        } finally {page=old;await native.close();}
    });
    expect(report.pageErrors).toEqual([]);
}
main().catch(error=>{report.fatal=error.stack; console.error(error);process.exitCode=1;}).finally(async()=>{save();await env?.close();if(report.tests.some(t=>t.status==='FAIL'))process.exitCode=1;});
