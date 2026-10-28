const fs = require('node:fs'), path = require('node:path'), os = require('node:os');
const { chromium, expect, open, runtime, output } = require('./browser-helpers.cjs');
const run = runtime();
const defaults = ['open', 'overdue', 'urgent', 'unassigned', 'averageTime', 'recentlyHandled'];
const dialog = page => page.getByRole('dialog', { name: 'עריכת מדדי דשבורד', exact: true });
async function settings(value) {
    const url = run.api + '/api/settings/rooms/' + run.rooms[0].id;
    const headers = { Authorization: 'Bearer ' + run.actors.room.token, 'Content-Type': 'application/json' };
    const current = (await (await fetch(url, { headers })).json()).data;
    if (!value) return current;
    const response = await fetch(url, { method: 'PUT', headers: { ...headers, 'If-Match': String(current.version) }, body: JSON.stringify({ value: { ...current.value, dashboardKpiIds: value } }) });
    expect(response.ok).toBe(true);
    return (await response.json()).data;
}
async function show(page) {
    await page.getByRole('button', { name: 'עריכת מדדים', exact: true }).click();
    await expect(dialog(page).locator('.tamar-kpi-editor-card')).toHaveCount(6);
    await page.evaluate(() => document.fonts.ready);
}
async function measure(page) {
    return dialog(page).evaluate(modal => {
        const rect = node => { const b = node.getBoundingClientRect(); return { x: b.x, y: b.y, right: b.right, bottom: b.bottom, width: b.width, height: b.height }; };
        const overlap = (a,b) => Math.min(a.right,b.right)-Math.max(a.x,b.x)>1 && Math.min(a.bottom,b.bottom)-Math.max(a.y,b.y)>1;
        const body = modal.querySelector('.tamar-kpi-editor__body');
        const cards = [...modal.querySelectorAll('.tamar-kpi-editor-card')].map(card => {
            const buttons = [...card.querySelectorAll('button')].map(el => ({ label: el.getAttribute('aria-label'), rect: rect(el), position: getComputedStyle(el).position, disabled: el.disabled }));
            const collisions = buttons.flatMap((a,i) => buttons.slice(i+1).filter(b => overlap(a.rect,b.rect)).map(b => [a.label,b.label]));
            const text = [...card.querySelectorAll('strong, small, .tamar-kpi-editor-position')].map(el => ({ text: el.textContent.trim(), clipped: el.scrollWidth > el.clientWidth + 1 }));
            return { rect: rect(card), buttons, collisions, text };
        });
        const bounds = rect(modal), header = rect(modal.querySelector('header')), footer = rect(modal.querySelector('footer'));
        const unobscured = [bounds.x+8,bounds.right-8].every(x => [header.y+header.height/2,footer.y+footer.height/2].every(y => modal.contains(document.elementFromPoint(x,y))));
        return { unobscured, viewport: { width: innerWidth, height: innerHeight, dpr: devicePixelRatio, outerWidth, outerHeight, visualScale: visualViewport.scale },
            modal: rect(modal), header: rect(modal.querySelector('header')), footer: rect(modal.querySelector('footer')),
            body: { ...rect(body), width: body.clientWidth, scrollWidth: body.scrollWidth, height: body.clientHeight, scrollHeight: body.scrollHeight }, cards,
            scrollers: [...modal.querySelectorAll('*')].filter(el => /auto|scroll/.test(getComputedStyle(el).overflowY) && el.scrollHeight > el.clientHeight + 1).map(el => el.className) };
    });
}
async function reachable(locator) {
    await locator.scrollIntoViewIfNeeded();
    expect(await locator.evaluate(el => { const b = el.getBoundingClientRect(); const hit = document.elementFromPoint(b.x+b.width/2,b.y+b.height/2); return hit === el || el.contains(hit); })).toBe(true);
}
async function geometry(page) {
    const info = await measure(page);
    expect(info.unobscured).toBe(true);
    expect(info.modal.x).toBeGreaterThanOrEqual(0); expect(info.modal.right).toBeLessThanOrEqual(info.viewport.width+1);
    expect(info.modal.y).toBeGreaterThanOrEqual(0); expect(info.modal.bottom).toBeLessThanOrEqual(info.viewport.height+1);
    expect(info.body.scrollWidth).toBeLessThanOrEqual(info.body.width+1);
    expect(info.scrollers.every(name => name === 'tamar-kpi-editor__body')).toBe(true);
    const heights = info.cards.map(c => c.rect.height);
    expect(Math.max(...heights)-Math.min(...heights)).toBeLessThanOrEqual(1);
    for (const card of info.cards) {
        expect(card.collisions).toEqual([]); expect(card.text.filter(t => t.clipped)).toEqual([]);
        const centers = card.buttons.map(b => b.rect.y+b.rect.height/2);
        expect(Math.max(...centers)-Math.min(...centers)).toBeLessThanOrEqual(1);
        for (const button of card.buttons) {
            expect(['absolute','fixed'].includes(button.position)).toBe(false);
            expect(button.rect.x).toBeGreaterThanOrEqual(card.rect.x); expect(button.rect.right).toBeLessThanOrEqual(card.rect.right);
            expect(button.rect.bottom).toBeLessThanOrEqual(card.rect.bottom);
        }
    }
    const cards = dialog(page).locator('.tamar-kpi-editor-card');
    for (const card of await cards.all()) for (const button of await card.getByRole('button').all()) await reachable(button);
    await reachable(dialog(page).locator('.tamar-kpi-editor-available').last());
    await reachable(dialog(page).getByRole('button', { name: 'שמירה', exact: true }));
    await reachable(dialog(page).getByRole('button', { name: 'ביטול', exact: true }));
    await dialog(page).locator('.tamar-kpi-editor__body').evaluate(el => { el.scrollTop = 0; });
    return info;
}
async function screenshot(page, name, nativeSession) {
    if (!nativeSession) return page.screenshot({ path: path.join(output, name+'.png') });
    const capture = await nativeSession.send('Page.captureScreenshot', { format:'png', fromSurface:true });
    fs.writeFileSync(path.join(output,name+'.png'), Buffer.from(capture.data,'base64'));
}
async function exercise(page) {
    const modal = dialog(page), cards = modal.locator('.tamar-kpi-editor-card');
    await expect(cards.first().getByRole('button', { name: /למעלה$/ })).toBeDisabled();
    await expect(cards.last().getByRole('button', { name: /למטה$/ })).toBeDisabled();
    await expect(modal.locator('.tamar-kpi-editor-available:enabled')).toHaveCount(0);
    await cards.first().getByRole('button', { name: /למטה$/ }).click();
    await expect(cards.first()).toContainText('פניות באיחור');
    await expect(cards.nth(1)).toContainText('פניות פתוחות');
    await modal.getByRole('button', { name: 'הסר את טופלו לאחרונה', exact: true }).click();
    await expect(cards).toHaveCount(5);
    await modal.locator('.tamar-kpi-editor-available').filter({ hasText: 'סה״כ פניות' }).click();
    await expect(cards).toHaveCount(6);
    await expect(modal.locator('.tamar-kpi-editor-available:enabled')).toHaveCount(0);
    const response = page.waitForResponse(r => r.request().method()==='PUT' && r.url().includes('/api/settings/rooms/') && r.ok());
    await modal.getByRole('button', { name: 'שמירה', exact: true }).click(); await response;
    await expect(modal).toHaveCount(0);
    expect((await settings()).value.dashboardKpiIds).toEqual(['overdue','open','urgent','unassigned','averageTime','total']);
    await page.reload(); await show(page); await expect(dialog(page).locator('.tamar-kpi-editor-card').first()).toContainText('פניות באיחור');
    // Cancellation must leave the saved server layout untouched.
    await dialog(page).locator('.tamar-kpi-editor-card').first().getByRole('button', { name:/למטה$/ }).click();
    await dialog(page).getByRole('button', { name:'ביטול', exact:true }).click();
    expect((await settings()).value.dashboardKpiIds[0]).toBe('overdue');
    await page.getByRole('button', { name:'פתח פירוט עבור סה״כ פניות', exact:true }).click();
    await expect(page.locator('.dashboard-modal-v4b--inquiries .dashboard-count-chip-v4b strong')).toHaveText('310');
    await page.keyboard.press('Escape');
}
async function main() {
    const before = process.argv.includes('--before');
    const results = [];
    const browser = await chromium.launch({ channel:'chrome', headless:true });
    try {
        for (const theme of ['dark','light']) {
            await settings(defaults);
            const {page,context,errors} = await open(browser,'room',theme);
            await page.setViewportSize({width:1366,height:768}); await show(page);
            if (before) {
                results.push({theme,...await measure(page)}); await screenshot(page,'before-editor-'+theme);
            } else {
                for (const [width,height] of [[1920,1080],[1366,768],[1024,640],[390,720]]) {
                    await page.setViewportSize({width,height}); const info=await geometry(page);
                    await screenshot(page,`after-editor-${theme}-${width}x${height}`);
                    results.push({theme,width,height,...info});
                }
                await page.setViewportSize({width:1366,height:768}); await exercise(page);
                expect(errors).toEqual([]);
            }
            await context.close();
        }
    } finally { await browser.close(); }
    fs.writeFileSync(path.join(output, before?'baseline.json':'responsive-results.json'),JSON.stringify(results,null,2));
    if (before) { console.log('Baseline captured',results.map(r=>({theme:r.theme,collisions:r.cards.flatMap(c=>c.collisions).length}))); return; }
    console.log('PASS: 8 viewport/theme layouts, real save/reload/cancel and dashboard drilldown');
    // Real browser zoom, controlled through Chrome settings in an owned temporary profile.
    const profile=fs.mkdtempSync(path.join(os.tmpdir(),'tamar-kpi-editor-zoom-'));
    const context=await chromium.launchPersistentContext(profile,{channel:'chrome',headless:false,viewport:null,locale:'he-IL',args:['--window-size=1366,900']});
    const native=[];
    try {
        await context.addInitScript(token=>{ window.__TAMAR_AUTH__={getAccessToken:async()=>token}; },run.actors.room.token);
        const fonts=path.resolve(__dirname,'../responsive-viewport/font-assets');
        await context.route('https://fonts.googleapis.com/**',route=>route.fulfill({contentType:'text/css',body:fs.readFileSync(path.join(fonts,'fonts.css'),'utf8').replaceAll('/__responsive-fonts/',run.origin+'/__responsive-fonts/')}));
        await context.route('**/__responsive-fonts/*.woff2',route=>route.fulfill({contentType:'font/woff2',path:path.join(fonts,path.basename(new URL(route.request().url()).pathname))}));
        const preferences=await context.newPage(); await preferences.goto('chrome://settings/appearance'); await preferences.locator('#zoomLevel').selectOption('1');
        const page=await context.newPage(); await page.goto(run.origin+'/?roomId='+run.rooms[0].id);
        const session=await context.newCDPSession(page),{windowId}=await session.send('Browser.getWindowForTarget');
        await session.send('Browser.setWindowBounds',{windowId,bounds:{windowState:'normal'}});
        const baseDpr=await page.evaluate(()=>devicePixelRatio);
        for (const theme of ['dark','light']) for (const [width,height] of [[1366,900],[1280,720]]) {
            await session.send('Browser.setWindowBounds',{windowId,bounds:{width,height}});
            for (const zoom of [1.25,1.5]) {
                await settings(defaults);
                await page.evaluate(theme=>localStorage.setItem('tamar-theme-preference',theme),theme);
                await preferences.bringToFront(); await preferences.locator('#zoomLevel').selectOption(String(zoom));
                await page.bringToFront(); await page.reload();
                await expect.poll(()=>page.evaluate(()=>devicePixelRatio)).toBeCloseTo(baseDpr*zoom,2);
                await show(page); const info=await geometry(page);
                expect(info.viewport.visualScale).toBe(1);
                await screenshot(page,`after-native-${theme}-${width}x${height}-${zoom*100}`,session);
                await dialog(page).locator('.tamar-kpi-editor__body').evaluate(el=>{el.scrollTop=el.scrollHeight;});
                await screenshot(page,`after-native-bottom-${theme}-${width}x${height}-${zoom*100}`,session);
                await exercise(page);
                native.push({theme,width,height,zoom,baseDpr,...info});
                fs.writeFileSync(path.join(output,'native-zoom-results.json'),JSON.stringify(native,null,2));
                console.log(`PASS native Chrome ${theme} ${width}x${height} zoom ${zoom*100}%`);
            }
        }
        await preferences.locator('#zoomLevel').selectOption('1');
    } finally { await context.close(); }
}
main().catch(error=>{ fs.writeFileSync(path.join(output,'layout-failure-'+Date.now()+'.txt'),error.stack); console.error(error); process.exitCode=1; });
