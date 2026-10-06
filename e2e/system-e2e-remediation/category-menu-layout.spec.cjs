const { test, expect, fixture, navigate, api, record, shot, enterRoom } = require('./qa-fixtures.cjs');
const variants = [420, 768, 1280, 1600];
async function menuGeometry(page) {
    return page.locator('.inquiry-menu-surface').evaluate(el => {
        const list = el.querySelector('[data-testid="board-category-list"]');
        const rect = n => n?.getBoundingClientRect().toJSON();
        return { menu:rect(el), anchor:rect(document.querySelector('[data-testid="board-category-menu"]')), create:rect(el.querySelector('[data-testid="board-category-create"]')), viewport:{width:innerWidth,height:innerHeight}, documentWidth:document.documentElement.scrollWidth, list:list && {rect:rect(list),clientHeight:list.clientHeight,scrollHeight:list.scrollHeight,scrollTop:list.scrollTop,overflowY:getComputedStyle(list).overflowY}, categories:el.querySelectorAll('[data-testid="board-category-option"]').length };
    });
}
function bounded(g) {
    expect(g.menu.left).toBeGreaterThanOrEqual(15); expect(g.menu.right).toBeLessThanOrEqual(g.viewport.width - 15);
    expect(g.menu.top).toBeGreaterThanOrEqual(15); expect(g.menu.bottom).toBeLessThanOrEqual(g.viewport.height - 15);
    expect(g.documentWidth).toBeLessThanOrEqual(g.viewport.width);
    expect(g.list.overflowY).toBe('auto'); expect(g.list.scrollHeight).toBeGreaterThan(g.list.clientHeight);
    expect(g.create.top).toBeGreaterThanOrEqual(g.menu.top); expect(g.create.bottom).toBeLessThanOrEqual(g.menu.bottom);
}
async function scrollLast(page) {
    const list = page.getByTestId('board-category-list');
    await list.hover();
    for (let i=0;i<12;i++) {
        const done = await list.evaluate(el => el.scrollTop + el.clientHeight >= el.scrollHeight - 1);
        if (done) return;
        await page.mouse.wheel(0, 1000);
        await expect.poll(() => list.evaluate(el => el.scrollTop)).toBeGreaterThan(0);
    }
    await expect.poll(() => list.evaluate(el => Math.abs(el.scrollHeight - el.clientHeight - el.scrollTop))).toBeLessThan(2);
}
async function tabTo(page, target, maximum) {
    for(let i=0;i<=maximum;i++) {
        if(await target.evaluate(el => document.activeElement===el)) return i;
        await page.keyboard.press('Tab');
    }
    await expect(target).toBeFocused();
}
for (const theme of ['light','dark']) for (const width of variants) for (const count of [50,100]) {
    test(`[VIS-MENU-${count}-${width}-${theme}] long categories keep first/last, create/edit and focus reachable`, async ({ page }) => {
        test.setTimeout(150000);
        await page.setViewportSize({width,height:width===420?740:width===1280?800:900}); await page.emulateMedia({colorScheme:theme});
        const f = await fixture(page), base=`/api/rooms/${f.room.id}/boards/OPEN/categories`;
        await navigate(page,'פניות פתוחות'); await page.getByTestId('board-category-menu').click();
        const initialCount=await page.getByTestId('board-category-option').count(); await page.keyboard.press('Escape');
        // Seed while the dashboard is open to avoid100 unrelated board refreshes during setup.
        await navigate(page,'דשבורד');
        const fixtures=[];
        for(let i=0;i<count;i++) { const result=await api(page,base,'POST',{name:`קטגוריה ${String(i).padStart(3,'0')} ${'שם ארוך מאוד '.repeat(6)}`.slice(0,100),color:'#06B6D4'}); expect(result.ok,JSON.stringify(result)).toBe(true); fixtures.push(result.data); }
        await page.reload(); await enterRoom(page,f.room.name); await navigate(page,'פניות פתוחות');
        await page.getByTestId('board-category-menu').click(); await expect(page.getByTestId('board-category-option')).toHaveCount(count+initialCount);
        const before = process.env.TAMAR_VIS_REPRO==='1'; const initial=await menuGeometry(page);
        await shot(page,`VIS-MENU-${before?'before-':''}${count}-${width}-${theme}`);
        record(`VIS-MENU-${before?'before-':''}${count}-${width}-${theme}-initial`,{fixtureCount:count,initial});
        if(before) { expect(initial.menu.bottom).toBeGreaterThan(initial.viewport.height); return; }
        bounded(initial);
        await page.setViewportSize({width,height:420});
        await expect.poll(async () => { const g=await menuGeometry(page); return g.menu.top>=15 && g.menu.bottom<=405; }).toBe(true);
        const resizedOpen=await menuGeometry(page); bounded(resizedOpen); await shot(page,`VIS-MENU-${count}-${width}-${theme}-resized-open`);
        await page.setViewportSize({width,height:width===420?740:width===1280?800:900});
        await expect.poll(async () => { const g=await menuGeometry(page); return g.menu.top>=15 && g.menu.bottom<=g.viewport.height-15; }).toBe(true);
        const first=page.getByTestId('board-category-option').first(); const firstId=await first.getAttribute('data-category-id'), firstName=(await first.locator('.truncate').innerText()).trim();
        await first.click(); await expect(page.getByTestId('board-category-option')).toHaveCount(0);
        await page.getByTestId('board-category-menu').click(); await scrollLast(page);
        const last=page.getByTestId('board-category-option').last(), lastId=await last.getAttribute('data-category-id'), lastName=(await last.locator('.truncate').innerText()).trim();
        await last.click(); await expect(page.getByTestId('board-category-option')).toHaveCount(0); await expect(page.getByTestId('board-category-menu')).toContainText(lastName);
        await page.getByTestId('board-category-menu').click(); await page.getByTestId('board-category-option').first().click(); await expect(page.getByTestId('board-category-menu')).toContainText(firstName);
        await page.getByTestId('board-category-menu').click(); await scrollLast(page); await page.getByTestId('board-category-option').last().click(); await expect(page.getByTestId('board-category-menu')).toContainText(lastName);
        await page.getByTestId('board-category-menu').click(); await scrollLast(page);
        const edit=page.locator(`[data-testid="board-category-edit"][data-category-id="${lastId}"]`);
        await page.getByTestId('board-category-option').last().hover(); await edit.click();
        let dialog=page.getByRole('dialog',{name:'עריכת קטגוריה',exact:true}); await expect(dialog).toBeVisible(); await expect(page.getByTestId('board-category-option')).toHaveCount(0); await expect(dialog.getByTestId('board-category-name')).toBeFocused();
        const updatedDescription=`Menu edit ${count} ${width} ${theme}`;
        await dialog.locator('textarea').fill(updatedDescription);
        const editResponse=page.waitForResponse(r=>new URL(r.url()).pathname===`${base}/${lastId}` && r.request().method()==='PATCH');
        await dialog.getByTestId('board-category-submit').click(); expect((await editResponse).ok()).toBe(true); await expect(dialog).toHaveCount(0);
        const editedCategories=await api(page,base); expect(editedCategories.data.items.find(c=>c.id===lastId).description).toBe(updatedDescription);
        await expect(page.getByTestId('board-category-menu')).toBeFocused();
        await page.keyboard.press('Enter'); await page.getByTestId('board-category-create').click();
        dialog=page.getByRole('dialog',{name:'יצירת קטגוריה',exact:true}); await expect(dialog).toBeVisible(); await expect(page.getByTestId('board-category-option')).toHaveCount(0); await expect(dialog.getByTestId('board-category-name')).toBeFocused();
        await dialog.getByRole('button',{name:'ביטול',exact:true}).click(); await expect(page.getByTestId('board-category-menu')).toBeFocused();
        await page.keyboard.press('Enter'); const tabsToFirst=await tabTo(page,page.getByTestId('board-category-option').first(),80); await page.keyboard.press('Enter'); await expect(page.getByTestId('board-category-option')).toHaveCount(0); await expect(page.getByTestId('board-category-menu')).toContainText(firstName);
        await page.getByTestId('board-category-menu').click(); const tabsToLast=await tabTo(page,page.getByTestId('board-category-option').last(),(count+initialCount)*2+80); await page.keyboard.press('Enter'); await expect(page.getByTestId('board-category-option')).toHaveCount(0); await expect(page.getByTestId('board-category-menu')).toContainText(lastName);
        // Natural short viewport places the unchanged board anchor near its lower edge.
        await page.setViewportSize({width,height:420}); await page.getByTestId('board-category-menu').click();
        const edge=await menuGeometry(page); bounded(edge); await shot(page,`VIS-MENU-${count}-${width}-${theme}-edge`);
        await page.getByTestId('board-category-menu').focus();
        const totalTabStops=await tabTo(page,page.getByTestId('board-category-create'),count*2+80);
        await expect(page.getByTestId('board-category-create')).toBeFocused();
        await page.keyboard.press('Enter'); await expect(page.getByRole('dialog',{name:'יצירת קטגוריה',exact:true})).toBeVisible(); await expect(page.getByTestId('board-category-option')).toHaveCount(0);
        const createdName=`Menu create ${count} ${width} ${theme}`;
        dialog=page.getByRole('dialog',{name:'יצירת קטגוריה',exact:true}); await dialog.getByTestId('board-category-name').fill(createdName);
        const createResponse=page.waitForResponse(r=>new URL(r.url()).pathname===base && r.request().method()==='POST');
        await dialog.getByTestId('board-category-submit').click(); expect((await createResponse).status()).toBe(201); await expect(dialog).toHaveCount(0);
        const createdCategories=await api(page,base); expect(createdCategories.data.items.some(c=>c.name===createdName)).toBe(true);
        record(`VIS-MENU-${count}-${width}-${theme}-actions-before-reload`,{initial,resizedOpen,edge,firstId,lastId,lastName,tabsToFirst,tabsToLast,totalTabStops,updatedDescription,createdName});
        await page.setViewportSize({width,height:width===420?740:width===1280?800:900});
        await page.reload(); await enterRoom(page,f.room.name); await navigate(page,'פניות פתוחות'); await page.getByTestId('board-category-menu').click();
        await expect(page.getByTestId('board-category-option').filter({hasText:createdName})).toHaveCount(1);
        record(`VIS-MENU-${count}-${width}-${theme}`, {fixtureCount:count,initial,resizedOpen,edge,firstId,lastId,lastName,pointerFirstLast:true,pointerCreateEdit:true,editedDescriptionPersisted:updatedDescription,createdNamePersistedAndReloaded:createdName,keyboardFirstLastAndCreate:true,tabsToFirst,tabsToLast,tabStopsToCreate:totalTabStops});
    });
}
