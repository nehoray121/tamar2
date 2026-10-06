const { test, expect, fixture, navigate, api, record, shot, expectDenied } = require('./qa-fixtures.cjs');

async function geometry(dialog) {
    return dialog.evaluate(el => ({
        panel: el.getBoundingClientRect().toJSON(), whiteSpace: getComputedStyle(el).whiteSpace,
        padding: ['Left','Right','Top','Bottom'].reduce((out, side) => ({...out, [side.toLowerCase()]: parseFloat(getComputedStyle(el)['padding'+side]) + parseFloat(getComputedStyle(el)['border'+side+'Width'])}), {}),
        ancestors: (() => { const a=[]; for(let n=el;n;n=n.parentElement) a.push({tag:n.tagName,className:n.className,whiteSpace:getComputedStyle(n).whiteSpace}); return a; })(),
        viewport: { width: innerWidth, height: innerHeight }, documentWidth: document.documentElement.scrollWidth,
        toasts: [...document.querySelectorAll('[aria-label="התראות מערכת"] > article')].map(n=>({rect:n.getBoundingClientRect().toJSON(),text:n.textContent.trim()})),
        controls: [...el.querySelectorAll('label,input:not([type=color]),textarea,button,[role=alert]')].map(n => {
            const r = n.getBoundingClientRect(), s = getComputedStyle(n);
            return { tag: n.tagName, text: n.textContent.trim(), rect: r.toJSON(), font: s.font, whiteSpace: s.whiteSpace,
                hit: n.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)),
                hitPoints: [[r.x+r.width/2,r.y+r.height/2],[r.left+8,r.top+8],[r.right-8,r.top+8],[r.left+8,r.bottom-8],[r.right-8,r.bottom-8]].map(([x,y])=>({x,y,hit:n.contains(document.elementFromPoint(x,y))})),
                toastOverlaps: [...document.querySelectorAll('[aria-label="התראות מערכת"] > article')].map(t=>{const a=t.getBoundingClientRect();return Math.max(0,Math.min(a.right,r.right)-Math.max(a.left,r.left))*Math.max(0,Math.min(a.bottom,r.bottom)-Math.max(a.top,r.top));}) };
        })
    }));
}
function contained(g) {
    expect(g.documentWidth).toBeLessThanOrEqual(g.viewport.width);
    expect(g.panel.left).toBeGreaterThanOrEqual(16); expect(g.panel.right).toBeLessThanOrEqual(g.viewport.width - 16);
    expect(g.panel.top).toBeGreaterThanOrEqual(16); expect(g.panel.bottom).toBeLessThanOrEqual(g.viewport.height - 16);
    for (const c of g.controls) {
        expect(c.rect.left, `${c.tag} ${c.text}`).toBeGreaterThanOrEqual(g.panel.left + g.padding.left - 0.5);
        expect(c.rect.right).toBeLessThanOrEqual(g.panel.right - g.padding.right + 0.5);
        expect(c.rect.top).toBeGreaterThanOrEqual(0);
        expect(c.rect.bottom).toBeLessThanOrEqual(g.viewport.height);
        if (c.tag !== 'LABEL') {
            expect(c.hit, `${c.tag} ${c.text} reachable`).toBe(true);
            if(process.env.TAMAR_TOAST_REPRO!=='1') expect(c.hitPoints.every(p=>p.hit), `${c.tag} ${c.text} corners reachable`).toBe(true);
        }
        if(process.env.TAMAR_TOAST_REPRO!=='1') expect(c.toastOverlaps.every(area=>area===0), `${c.tag} ${c.text} fully visible above toasts`).toBe(true);
    }
}
for (const theme of ['light', 'dark']) for (const width of [420, 639, 640, 767, 768, 1280, 1600]) {
    test(`[VIS-01-${width}-${theme}] category create/edit, validation, long text and keyboard retain reachable controls`, async ({ page }) => {
        await page.setViewportSize({ width, height: width === 420 ? 740 : width === 1280 ? 800 : 900 });
        await page.emulateMedia({ colorScheme: theme });
        const f = await fixture(page); await navigate(page, 'פניות פתוחות');
        await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
        await page.getByTestId('board-category-menu').click(); await page.getByTestId('board-category-create').click();
        let dialog = page.getByRole('dialog', { name: 'יצירת קטגוריה', exact: true });
        await expect(dialog).toBeVisible(); await expect(page.getByTestId('board-category-create')).toHaveCount(0);
        await expect(dialog.getByTestId('board-category-name')).toBeFocused();
        const empty = await geometry(dialog); await shot(page, `VIS-01-${process.env.TAMAR_VIS_REPRO === '1' ? 'before-' : ''}${width}-${theme}-create`);
        if (process.env.TAMAR_VIS_REPRO === '1') {
            expect(empty.controls.filter(c => ['INPUT', 'TEXTAREA'].includes(c.tag)).every(c => c.rect.left < empty.panel.left)).toBe(width >= 640);
            record(`VIS-01-before-${width}-${theme}`, empty); return;
        }
        contained(empty);
        expect(empty.whiteSpace).toBe('normal');
        expect(empty.controls.filter(c => ['INPUT', 'TEXTAREA'].includes(c.tag)).every(c => c.font.includes('14px'))).toBe(true);
        await expect(dialog.getByTestId('board-category-submit')).toBeDisabled();
        const longName = `VIS ${width} ${theme} ${Date.now()} ` + 'א'.repeat(100);
        await dialog.getByTestId('board-category-name').fill(longName.slice(0, 100));
        await page.keyboard.press('Tab'); await expect(dialog.locator('textarea')).toBeFocused();
        await page.keyboard.type('תיאור ארוך ' .repeat(50).slice(0, 500));
        await expect(dialog.locator('textarea')).toHaveValue('תיאור ארוך '.repeat(50).slice(0, 500));
        const long = await geometry(dialog); contained(long); await shot(page, `VIS-01-${width}-${theme}-long`);
        // Real server validation: a duplicate name; no injected response or invalid product contract.
        const base = `/api/rooms/${f.room.id}/boards/OPEN/categories`;
        const name = longName.slice(0, 100);
        const seeded = await api(page, base, 'POST', { name, color: '#F97316' }); expect(seeded.ok).toBe(true);
        expectDenied(page, 'POST', base, 409, 'Explicit duplicate-category validation probe');
        await dialog.getByTestId('board-category-submit').click(); await expect(dialog.getByRole('alert')).toBeVisible();
        const validation = await geometry(dialog); contained(validation); await shot(page, `VIS-01-${width}-${theme}-validation`);
        await dialog.getByTestId('board-category-name').fill(name.slice(0, 95) + ' חדש');
        await dialog.getByTestId('board-category-submit').click(); await expect(dialog).toHaveCount(0);
        await expect(page.getByTestId('board-category-menu')).toBeFocused();
        await page.getByTestId('board-category-menu').click();
        const edit = page.locator(`[data-testid="board-category-edit"][data-category-id="${seeded.data.id}"]`);
        await edit.focus(); await page.keyboard.press('Enter');
        dialog = page.getByRole('dialog', { name: 'עריכת קטגוריה', exact: true });
        await expect(dialog).toBeVisible(); await expect(page.getByTestId('board-category-create')).toHaveCount(0);
        await expect(dialog.getByTestId('board-category-name')).toBeFocused();
        await dialog.locator('textarea').fill('שינוי תיאור ' .repeat(40));
        const edited = await geometry(dialog); contained(edited); await shot(page, `VIS-01-${width}-${theme}-edit`);
        // Traverse the real tab order until both footer actions are reached.
        await dialog.getByTestId('board-category-name').focus(); const focus = [];
        for (let i = 0; i < 12; i++) { focus.push(await page.evaluate(() => ({ tag: document.activeElement.tagName, text: document.activeElement.textContent, testId: document.activeElement.dataset.testid }))); await page.keyboard.press('Tab'); }
        expect(focus.some(f => f.testId === 'board-category-archive')).toBe(true);
        expect(focus.some(f => f.testId === 'board-category-submit')).toBe(true);
        await dialog.getByTestId('board-category-name').fill(name.slice(0, 95) + ' חדש');
        expectDenied(page, 'PATCH', `${base}/${seeded.data.id}`, 409, 'Explicit duplicate-category edit validation probe');
        const editErrorResponsePromise=page.waitForResponse(r=>new URL(r.url()).pathname===`${base}/${seeded.data.id}` && r.request().method()==='PATCH');
        await dialog.getByTestId('board-category-submit').click(); const editErrorResponse=await editErrorResponsePromise;
        const editError={status:editErrorResponse.status(),body:await editErrorResponse.json(),contract:'Expected409 BOARD_CATEGORY_DUPLICATE; separately asserted in RV-CATEGORY-EDIT-DUPLICATE'};
        await expect(dialog.getByRole('alert')).toBeVisible();
        const editValidation = await geometry(dialog);
        if(process.env.TAMAR_TOAST_REPRO==='1') {
            record(`VIS-01-toast-before-${width}-${theme}`,editValidation); await shot(page, `VIS-01-toast-before-${width}-${theme}`);
            expect(editValidation.controls.filter(c=>c.tag==='BUTTON').some(c=>c.toastOverlaps.some(area=>area>0))).toBe(true); return;
        }
        contained(editValidation); await shot(page, `VIS-01-${width}-${theme}-edit-validation`);
        const verticalFocus=[];
        if(width===420 || width===1600) {
            await page.setViewportSize({width,height:360});
            await expect.poll(() => dialog.evaluate(el => el.scrollHeight > el.clientHeight)).toBe(true);
            await dialog.getByTestId('board-category-name').focus();
            for(let i=0;i<12;i++) {
                const active=await dialog.evaluate(el => { const n=document.activeElement; return {testId:n.dataset.testid,tag:n.tagName,panel:el.getBoundingClientRect().toJSON(),rect:n.getBoundingClientRect().toJSON(),scrollTop:el.scrollTop,scrollHeight:el.scrollHeight,clientHeight:el.clientHeight}; });
                expect(active.rect.left).toBeGreaterThanOrEqual(active.panel.left+16); expect(active.rect.right).toBeLessThanOrEqual(active.panel.right-16);
                expect(active.rect.top).toBeGreaterThanOrEqual(active.panel.top); expect(active.rect.bottom).toBeLessThanOrEqual(active.panel.bottom);
                verticalFocus.push(active); await page.keyboard.press('Tab');
            }
            expect(verticalFocus.some(v=>v.testId==='board-category-submit')).toBe(true);
            await shot(page,`VIS-01-${width}-${theme}-short-height-focus`);
            await page.setViewportSize({width,height:width===420?740:900});
        }
        await dialog.getByTestId('board-category-name').fill(name);
        await dialog.getByTestId('board-category-submit').click(); await expect(dialog).toHaveCount(0);
        await expect(page.getByTestId('board-category-menu')).toBeFocused();
        const fresh = await api(page, base); expect(fresh.ok).toBe(true);
        expect(fresh.data.items.find(c => c.id === seeded.data.id).description).toBe('שינוי תיאור '.repeat(40).trim());
        record(`VIS-01-${width}-${theme}`, { empty, long, validation, edited, editValidation, editError, focus, verticalFocus, fresh, typographyUnchanged: 'No font rules changed' });
    });
}
