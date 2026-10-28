const fs = require('node:fs'), path = require('node:path'), os = require('node:os');
const { chromium, expect, open, navigate, runtime, output } = require('./browser-helpers.cjs');
const run = runtime();
const before = process.argv.includes('--before');
const fields = ['נושא הפנייה', 'אזור שירות', 'איש קשר', 'תאריך יעד', 'סוג טיפול', 'צוות אחראי', 'הערות'].map((name, i) => ({ id: 'dropdown-ui-' + i, name, type: 'text', active: true, visible: true, showInRow: true, showInDetails: true, showInNewInquiry: true, width: 'חצי רוחב', group: 'room', scope: 'room', required: false }));
async function settings(patch) {
    const url = run.api + '/api/settings/rooms/' + run.rooms[0].id;
    const headers = { Authorization: 'Bearer ' + run.actors.room.token, 'Content-Type': 'application/json' };
    const response = await fetch(url, { headers }); expect(response.ok).toBe(true);
    const current = (await response.json()).data;
    if (!patch) return current.value;
    const saved = await fetch(url, { method: 'PUT', headers: { ...headers, 'If-Match': String(current.version) }, body: JSON.stringify({ value: { ...current.value, ...patch } }) });
    expect(saved.ok).toBe(true);
}
async function seed(count, source = fields) { await settings({ fields: source, sections: [], tableFields: source.slice(0, count).map(f => f.id) }); }
async function show(page) {
    await navigate(page, 'settings');
    await page.getByRole('button', { name: 'הגדרות תצוגה', exact: true }).click();
    await page.getByRole('button', { name: 'פנייה בטבלה', exact: true }).click();
    await page.evaluate(() => document.fonts.ready);
}
const editor = page => page.locator('section').filter({ has: page.getByRole('heading', { name: 'שדות בשורת פנייה', exact: true }) });
const cards = page => editor(page).locator('[draggable="true"]');
const trigger = page => page.getByRole('button', { name: 'הוסף עמודה', exact: true });
const menu = page => page.getByRole('menu', { name: 'שדות זמינים להוספה' });
async function measure(page) {
    return page.evaluate(() => {
        const rect = el => { const b = el.getBoundingClientRect(); return { x:b.x, y:b.y, right:b.right, bottom:b.bottom, width:b.width, height:b.height }; };
        const info = el => { const s = getComputedStyle(el); return { tag:el.tagName, className:el.className, ...rect(el), clientHeight:el.clientHeight, scrollHeight:el.scrollHeight, clientWidth:el.clientWidth, scrollWidth:el.scrollWidth, overflowY:s.overflowY, minHeight:s.minHeight, padding:s.padding, gap:s.gap }; };
        const workspace = document.querySelector('.tamar-display-workspace');
        const ancestors = []; for (let el = workspace; el; el = el.parentElement) ancestors.push(info(el));
        const scrollers = [...document.querySelectorAll('body *')].filter(el => /auto|scroll/.test(getComputedStyle(el).overflowY) && el.scrollHeight > el.clientHeight + 1).map(info);
        return { viewport: { width:innerWidth, height:innerHeight, dpr:devicePixelRatio, visualScale:visualViewport.scale }, ancestors, children:[...workspace.children].map(info), scrollers };
    });
}
async function capture(page, name, session) {
    if (session) {
        const {data} = await session.send('Page.captureScreenshot', {format:'png',fromSurface:true});
        fs.writeFileSync(path.join(output,name+'.png'),Buffer.from(data,'base64'));
    } else await page.screenshot({path:path.join(output,name+'.png')});
}
async function reachable(locator) {
    await locator.scrollIntoViewIfNeeded();
    expect(await locator.evaluate(el => { const b=el.getBoundingClientRect(), hit=document.elementFromPoint(b.x+b.width/2,b.y+b.height/2); return el===hit||el.contains(hit); })).toBe(true);
}
async function layout(page, count) {
    await page.locator('.tamar-display-workspace').evaluate(el=>{el.parentElement.scrollTop=0;});
    const info = await measure(page);
    await expect(cards(page)).toHaveCount(count);
    expect(info.ancestors[0].scrollWidth).toBeLessThanOrEqual(info.ancestors[0].clientWidth+1);
    const contentScrollers = info.scrollers.filter(s=>!s.className.includes('sidebar'));
    expect(contentScrollers.length).toBeLessThanOrEqual(1);
    if (info.viewport.width >= 1280 && info.viewport.height >= 720) expect(contentScrollers).toEqual([]);
    if (count<6 && info.viewport.width>=1024 && info.viewport.height>=640) expect(contentScrollers).toEqual([]);
    const main = info.ancestors[1];
    if (info.ancestors[0].height <= main.clientHeight) expect(main.scrollHeight).toBeLessThanOrEqual(main.clientHeight+1);
    const rectangles = await cards(page).evaluateAll(nodes=>nodes.map(card=>({height:card.getBoundingClientRect().height,buttons:[...card.querySelectorAll('button')].map(el=>{const b=el.getBoundingClientRect();return {x:b.x,right:b.right,y:b.y,bottom:b.bottom};})})));
    expect(Math.max(...rectangles.map(r=>r.height))-Math.min(...rectangles.map(r=>r.height))).toBeLessThan(1);
    for(const item of rectangles) {
        expect(item.buttons[0].x).toBeGreaterThan(item.buttons[1].right);
        expect(item.buttons[1].x).toBeGreaterThan(item.buttons[2].right);
        expect(item.buttons[0].y).toBe(item.buttons[2].y);
    }
    await reachable(trigger(page));
    for (const button of await cards(page).getByRole('button').all()) await reachable(button);
    await page.locator('.tamar-display-workspace').evaluate(el=>{el.parentElement.scrollTop=0;});
    return info;
}
async function menuLayout(page) {
    await expect(menu(page)).toBeVisible();
    // PortalMenu measures its final fixed width after mounting and then clamps it.
    await expect.poll(async()=>{
        const b=await menu(page).boundingBox(), size=await page.evaluate(()=>({width:innerWidth,height:innerHeight}));
        return b && b.x>=15 && b.y>=15 && b.x+b.width<=size.width-15 && b.y+b.height<=size.height-15;
    }).toBe(true);
}
async function order(page, indices) {
    await expect.poll(async()=>(await settings()).tableFields).toEqual(indices.map(i=>fields[i].id));
    await expect.poll(()=>cards(page).locator('span[title]').allTextContents()).toEqual(indices.map(i=>fields[i].name));
    expect((await page.getByTestId('live-display-preview').locator('.inquiry-muted-text').allTextContents()).slice(1)).toEqual(indices.map(i=>fields[i].name));
    await expect(page.getByText('השינויים נשמרו באופן אוטומטי',{exact:true})).toBeVisible();
}
async function choose(page, i) {
    await trigger(page).click(); await menuLayout(page);
    await menu(page).getByRole('menuitem',{name:fields[i].name,exact:true}).click();
    await expect(menu(page)).toHaveCount(0);
}
async function workflow(page) {
    await expect(editor(page).getByRole('combobox')).toHaveCount(0);
    await expect(cards(page).first().getByRole('button',{name:/הקודם$/})).toBeDisabled();
    await expect(cards(page).last().getByRole('button',{name:/הבא$/})).toBeDisabled();
    await trigger(page).focus(); await page.keyboard.press('Enter'); await menuLayout(page);
    await expect(menu(page).getByRole('menuitem').first()).toBeFocused();
    await page.keyboard.press('End'); await expect(menu(page).getByRole('menuitem').last()).toBeFocused();
    await page.keyboard.press('Home'); await expect(menu(page).getByRole('menuitem').first()).toBeFocused();
    await page.keyboard.press('Escape'); await expect(menu(page)).toHaveCount(0); await expect(trigger(page)).toBeFocused();
    await page.keyboard.press('ArrowUp'); await expect(menu(page).getByRole('menuitem').last()).toBeFocused();
    await page.keyboard.press('Tab'); await expect(menu(page)).toHaveCount(0);
    await trigger(page).click(); await page.getByRole('heading',{name:'שדות בשורת פנייה',exact:true}).click(); await expect(menu(page)).toHaveCount(0);
    await trigger(page).focus(); await page.keyboard.press('ArrowDown'); await page.keyboard.press('Enter');
    await order(page,[0,1]); await expect(trigger(page)).toBeFocused();
    const second=cards(page).filter({has:page.getByText(fields[1].name,{exact:true})});
    const initial=await second.boundingBox();
    await second.getByRole('button',{name:/הקודם$/}).click(); await order(page,[1,0]);
    expect((await second.boundingBox()).x).toBeGreaterThan(initial.x);
    await second.getByRole('button',{name:/הבא$/}).click(); await order(page,[0,1]);
    for(const i of [2,3,4,5]) await choose(page,i);
    await order(page,[0,1,2,3,4,5]); await expect(trigger(page)).toBeDisabled();
    await expect(cards(page).last().getByRole('button',{name:/^הסר/})).toBeFocused();
    await cards(page).nth(2).getByRole('button',{name:/^הסר/}).click(); await order(page,[0,1,3,4,5]);
    await choose(page,6); await order(page,[0,1,3,4,5,6]);
    await page.reload(); await expect(page.locator('.dashboard-page-v4b')).toBeVisible(); await show(page);
    await order(page,[0,1,3,4,5,6]); await expect(trigger(page)).toBeDisabled();
}
async function nativeZoom() {
    const profile=fs.mkdtempSync(path.join(os.tmpdir(),'tamar-column-dropdown-zoom-'));
    const context=await chromium.launchPersistentContext(profile,{channel:'chrome',headless:false,viewport:null,locale:'he-IL',args:['--window-size=1366,900']});
    const results=[];
    try {
        await context.addInitScript(token=>{window.__TAMAR_AUTH__={getAccessToken:async()=>token};},run.actors.room.token);
        const fonts=path.resolve(__dirname,'../responsive-viewport/font-assets');
        await context.route('https://fonts.googleapis.com/**',route=>route.fulfill({contentType:'text/css',body:fs.readFileSync(path.join(fonts,'fonts.css'),'utf8').replaceAll('/__responsive-fonts/',run.origin+'/__responsive-fonts/')}));
        await context.route('**/__responsive-fonts/*.woff2',route=>route.fulfill({contentType:'font/woff2',path:path.join(fonts,path.basename(new URL(route.request().url()).pathname))}));
        const preferences=await context.newPage(); await preferences.goto('chrome://settings/appearance'); await preferences.locator('#zoomLevel').selectOption('1');
        const page=await context.newPage(); await page.goto(run.origin+'/?roomId='+run.rooms[0].id);
        const session=await context.newCDPSession(page),{windowId}=await session.send('Browser.getWindowForTarget');
        await session.send('Browser.setWindowBounds',{windowId,bounds:{windowState:'normal'}});
        const baseDpr=await page.evaluate(()=>devicePixelRatio);
        for(const theme of ['dark','light']) for(const [width,height] of [[1366,900],[1280,720]]) for(const zoom of [1.25,1.5]) {
            await session.send('Browser.setWindowBounds',{windowId,bounds:{width,height}});
            await page.evaluate(theme=>localStorage.setItem('tamar-theme-preference',theme),theme);
            await preferences.bringToFront(); await preferences.locator('#zoomLevel').selectOption(String(zoom)); await page.bringToFront();
            for(const count of [1,3,6]) {
                await seed(count); await page.reload(); await expect(page.locator('.dashboard-page-v4b')).toBeVisible(); await show(page);
                await expect.poll(()=>page.evaluate(()=>devicePixelRatio)).toBeCloseTo(baseDpr*zoom,2);
                const info=await layout(page,count); expect(info.viewport.visualScale).toBe(1);
                const name=`native-${theme}-${width}x${height}-${zoom*100}-${count}`;
                await capture(page,name,session);
                if(count<6) {
                    await trigger(page).click(); await menuLayout(page); await capture(page,name+'-menu',session);
                    await menu(page).getByRole('menuitem').first().click();
                    await expect.poll(async()=>(await settings()).tableFields.length).toBe(count+1);
                } else {
                    await expect(trigger(page)).toBeDisabled(); await reachable(cards(page).last().getByRole('button',{name:/^הסר/}));
                    await capture(page,name+'-bottom',session);
                }
                results.push({theme,width,height,zoom,count,baseDpr,...info});
                fs.writeFileSync(path.join(output,'native-zoom-results.json'),JSON.stringify(results,null,2));
            }
            console.log(`PASS native ${theme} ${width}x${height} ${zoom*100}%: 1/3/6 columns and menu`);
        }
        await preferences.locator('#zoomLevel').selectOption('1');
    } finally {await context.close();}
}
async function main() {
    if(process.argv.includes('--native-only')) return nativeZoom();
    if(process.argv.includes('--final-button')) {
        const browser=await chromium.launch({channel:'chrome',headless:true});
        const results=[];
        try {
            for(const theme of ['dark','light']) for(const count of [1,3,6]) {
                await seed(count); const {page,context,errors}=await open(browser,'room',theme);
                await page.setViewportSize({width:1366,height:768}); await show(page);
                const info=await layout(page,count);
                const icon=await trigger(page).evaluate(button=>{
                    const range=document.createRange(); range.selectNodeContents([...button.childNodes].find(n=>n.nodeType===Node.TEXT_NODE && n.textContent.trim()));
                    const label=range.getBoundingClientRect(), svg=button.querySelector('svg'), b=svg.getBoundingClientRect();
                    return {leftOfLabel:b.right<=label.left,width:b.width,height:b.height,color:getComputedStyle(svg).color,buttonColor:getComputedStyle(button).color};
                });
                expect(icon.leftOfLabel).toBe(true); expect(icon.width).toBe(16); expect(icon.height).toBe(16); expect(icon.color).toBe(icon.buttonColor);
                await capture(page,`final-${theme}-${count}-1366x768`);
                if(count<6) {
                    await trigger(page).click(); await menuLayout(page); await capture(page,`final-menu-${theme}-${count}`);
                    await menu(page).getByRole('menuitem').first().click();
                    await order(page,Array.from({length:count+1},(_,i)=>i));
                    await page.reload(); await expect(page.locator('.dashboard-page-v4b')).toBeVisible(); await show(page);
                    await order(page,Array.from({length:count+1},(_,i)=>i));
                } else await expect(trigger(page)).toBeDisabled();
                expect(errors).toEqual([]); results.push({theme,count,icon,...info}); await context.close();
            }
        } finally {await browser.close();}
        fs.writeFileSync(path.join(output,'final-button-results.json'),JSON.stringify(results,null,2));
        console.log('PASS final plus button: RTL placement, same size/color, menu, save/reload and six-column disabled state in both themes');
        return;
    }
    if(process.argv.includes('--long-menu-only')) {
        const browser=await chromium.launch({channel:'chrome',headless:true});
        try {
            for(const theme of ['dark','light']) {
                const many=Array.from({length:35},(_,i)=>({...fields[0],id:'many-'+i,name:'שדה זמין '+i})); await seed(0,many);
                const {page,context}=await open(browser,'room',theme); await page.setViewportSize({width:390,height:640}); await show(page);
                await trigger(page).press('ArrowUp'); await menuLayout(page);
                const last=menu(page).getByRole('menuitem').last(); await expect(last).toBeFocused();
                const bounds=await menu(page).boundingBox(), item=await last.boundingBox();
                expect(item.y).toBeGreaterThanOrEqual(bounds.y); expect(item.y+item.height).toBeLessThanOrEqual(bounds.y+bounds.height);
                await capture(page,'long-menu-keyboard-'+theme);
                await page.keyboard.press('Enter'); await expect.poll(async()=>(await settings()).tableFields).toEqual(['many-34']);
                await expect(trigger(page)).toBeFocused(); await context.close();
            }
        } finally {await browser.close();}
        console.log('PASS long dropdown: ArrowUp opens with last field visibly focused, selects and saves in both themes');
        return;
    }
    const browser = await chromium.launch({channel:'chrome',headless:true});
    const results = [];
    try {
        for (const theme of ['dark','light']) for (const count of [1,3,6]) {
            await seed(count);
            const {page,context,errors} = await open(browser,'room',theme);
            await show(page);
            for(const [width,height] of before?[[1366,768]]:[[1560,1000],[1366,768],[1024,640],[390,720]]) {
                await page.setViewportSize({width,height});
                const info = before ? await measure(page) : await layout(page,count); results.push({theme,count,...info});
                await capture(page,`${before?'before':'after'}-${theme}-${count}-${width}x${height}`);
                if(!before && count<6) {
                    await trigger(page).click(); await menuLayout(page); await capture(page,`menu-${theme}-${count}-${width}x${height}`);
                    await page.keyboard.press('Escape');
                }
            }
            if(!before && count===1 && !process.argv.includes('--layout-only')) { await page.setViewportSize({width:1366,height:768}); await workflow(page); }
            expect(errors).toEqual([]);
            await context.close();
        }
    } finally { await browser.close(); }
    fs.writeFileSync(path.join(output,before?'baseline.json':'layout-results.json'),JSON.stringify(results,null,2));
    console.log(`PASS ${before?'baseline':'responsive'}: ${results.length} layouts`);
    if(process.argv.includes('--layout-only')) return;
    if(!before) {
        const browser=await chromium.launch({channel:'chrome',headless:true});
        try {
            for(const theme of ['dark','light']) {
                await seed(1,fields.slice(0,1));
                const {page,context}=await open(browser,'room',theme); await show(page);
                await trigger(page).click(); await expect(menu(page)).toContainText('אין שדות זמינים'); await menuLayout(page);
                await capture(page,'empty-'+theme); await page.keyboard.press('Escape'); await expect(trigger(page)).toBeFocused();
                await cards(page).first().getByRole('button',{name:/^הסר/}).click();
                await expect.poll(async()=>(await settings()).tableFields).toEqual([]); await expect(trigger(page)).toBeFocused();
                await choose(page,0); await order(page,[0]); await context.close();
            }
            const many=Array.from({length:35},(_,i)=>({...fields[0],id:'many-'+i,name:'שדה זמין '+i})); await seed(0,many);
            const {page,context}=await open(browser); await page.setViewportSize({width:390,height:640}); await show(page);
            await trigger(page).press('ArrowDown'); await page.keyboard.press('End'); await menuLayout(page);
            await expect(menu(page).getByRole('menuitem').last()).toBeFocused(); await reachable(menu(page).getByRole('menuitem').last());
            await page.keyboard.press('Enter'); await expect.poll(async()=>(await settings()).tableFields).toEqual(['many-34']);
            await context.close();
        } finally {await browser.close();}
        console.log('PASS keyboard, empty/zero columns and long dropdown');
        await nativeZoom();
    }
}
main().catch(error=>{console.error(error);process.exitCode=1;});
