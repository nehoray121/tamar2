const { test, expect } = require('./helpers.cjs');
const path = require('node:path');
const h = require('./adapted-helpers.cjs');
const { editor, choose, save, section, name, field, login, openSettings, api, resetFixture, committed, track, databaseSnapshot } = h;
const output = path.join(require('./helpers.cjs').audit.output, 'adapted-live'); require('node:fs').mkdirSync(output,{recursive:true});
test.beforeEach(async ({ page }) => { await page.clock.install(); await login(page); await resetFixture(page); await openSettings(page); });

test("[SET-03] live properties, option rename/reorder, dependent maps: explicit save, database, GET and full reload", async ({ page }) => {
    const before = (await api(page)).data; const writes = track(page);
    await choose(page, 'עיר'); await name(page).fill('עיר מעודכנת');
    await editor(page).getByLabel('טקסט מנחה', { exact: true }).fill('לבחור עיר');
    await section(page, 'אפשרויות בחירה').click();
    await editor(page).getByRole('button', { name: 'עריכת האפשרות תל אביב', exact: true }).dblclick();
    await editor(page).getByRole('textbox', { name: 'שם האפשרות', exact: true }).fill('תל אביב יפו');
    await name(page).click();
    const tile = editor(page).getByRole('button', { name: 'עריכת האפשרות תל אביב יפו', exact: true });
    await tile.focus(); await tile.press('Space'); await tile.press('ArrowLeft'); await tile.press('Space');
    await section(page, 'אפשרויות בחירה').click(); await page.clock.runFor(1000);
    expect(writes).toEqual([]); expect((await api(page)).data).toEqual(before);
    await save(page).click(); const after = await committed(page);
    expect(writes).toHaveLength(1); expect(after.version).toBe(before.version + 1);
    expect(field(after.value, 'city')).toMatchObject({ name: 'עיר מעודכנת', placeholder: 'לבחור עיר', options: ['חיפה', 'תל אביב יפו', 'ירושלים'] });
    expect(field(after.value, 'neighborhood').dependencyMap['תל אביב יפו']).toEqual(field(before.value, 'neighborhood').dependencyMap['תל אביב']);
    expect(field(after.value, 'neighborhood').dependencyMap['תל אביב']).toBeUndefined();
    expect(after.value.fields.filter(f => !['city', 'neighborhood'].includes(f.id))).toEqual(before.value.fields.filter(f => !['city', 'neighborhood'].includes(f.id)));
    for (const key of Object.keys(before.value).filter(k => k !== 'fields')) expect(after.value[key], key).toEqual(before.value[key]);
    const db = await databaseSnapshot(); expect(db.value).toEqual(after.value); expect(db.version).toBe(after.version);
    await page.reload(); await openSettings(page); await choose(page, 'עיר מעודכנת'); await expect(name(page)).toHaveValue('עיר מעודכנת');
    await section(page, 'אפשרויות בחירה').click(); await expect(editor(page).locator('.tfe-option-label').first()).toHaveText('חיפה');
    await page.bringToFront(); await page.screenshot({ timeout: 15000, path: path.join(output, 'live-persisted-options.png') });
});

test("[SET-07] live dependency draft preview never writes settings or inquiries; saved mapping survives reload", async ({ page }) => {
    await choose(page, 'שכונה'); const before = (await api(page)).data; const initialTicketCount = (await databaseSnapshot()).ticketCount; const writes = track(page);
    await editor(page).getByRole('checkbox', { name: 'יפו', exact: true }).uncheck();
    await section(page, 'תצוגה מקדימה').click();
    const preview = editor(page).locator('.tfe-preview');
    await preview.getByRole('combobox', { name: 'עיר', exact: true }).selectOption('תל אביב');
    await expect(preview.getByRole('combobox', { name: 'שכונה', exact: true }).locator('option', { hasText: /^יפו$/ })).toHaveCount(0);
    await preview.getByRole('combobox', { name: 'שכונה', exact: true }).selectOption('פלורנטין');
    await preview.getByRole('combobox', { name: 'עיר', exact: true }).selectOption('חיפה');
    await expect(preview.getByRole('combobox', { name: 'שכונה', exact: true })).toHaveValue('');
    await page.clock.runFor(1000); expect(writes).toEqual([]); expect((await api(page)).data).toEqual(before);
    await page.bringToFront(); await page.screenshot({ timeout: 15000, path: path.join(output, 'live-draft-preview.png') });
    await save(page).click(); const after = await committed(page);
    expect(field(after.value, 'neighborhood').dependencyMap['תל אביב']).not.toContain('יפו');
    expect((await databaseSnapshot()).ticketCount).toBe(initialTicketCount);
    await page.reload(); await openSettings(page); await choose(page, 'שכונה');
    await expect(editor(page).getByRole('checkbox', { name: 'יפו', exact: true })).not.toBeChecked();
});

test("[SET-08] transport failure retains draft, blocks navigation, retry persists once; keep/discard/save navigation", async ({ page }) => {
    await choose(page, 'שכונה'); const before = (await api(page)).data;
    await name(page).fill('טיוטה נשמרת'); await choose(page, 'עיר');
    const dialog = page.getByRole('dialog', { name: 'יש שינויים שלא נשמרו' });
    await dialog.getByRole('button', { name: 'המשך עריכה', exact: true }).click();
    await expect(name(page)).toHaveValue('טיוטה נשמרת');
    await page.getByRole('button', { name: 'הגדרות תצוגה', exact: true }).click();
    // Drop one outbound PUT at the transport boundary, never fabricate an API response.
    const route = async r => r.request().method() === 'PUT' ? r.abort('failed') : r.continue();
    await page.route(`**/api/settings/rooms/${h.runtime.roomId}`, route);
    await dialog.getByRole('button', { name: 'שמירה והמשך' }).click();
    await expect(dialog.getByRole('alert')).toBeVisible(); await expect(editor(page).getByRole('textbox', { name: 'שם השדה', exact: true, includeHidden: true })).toHaveValue('טיוטה נשמרת');
    expect((await api(page)).data).toEqual(before);
    await expect(editor(page).getByText('השינויים נשמרו', { exact: true })).toHaveCount(0);
    await page.unroute(`**/api/settings/rooms/${h.runtime.roomId}`, route);
    await dialog.getByRole('button', { name: 'שמירה והמשך' }).click(); await expect(dialog).toHaveCount(0); await expect(editor(page)).toHaveCount(0);
    expect((await api(page)).data.version).toBe(before.version + 1);
    await page.getByRole('button', { name: 'הגדרות פנייה', exact: true }).click();
    await choose(page, 'עיר'); await name(page).fill('לא נשמר'); await choose(page, 'טיוטה נשמרת');
    await dialog.getByRole('button', { name: 'ביטול השינויים והמשך' }).click();
    expect(field((await api(page)).data.value, 'city').name).toBe('עיר');
    await name(page).fill('לחיצות חוזרות'); const writes = track(page);
    await save(page).dblclick();
    await committed(page); expect(writes).toHaveLength(1); expect((await api(page)).data.version).toBe(before.version + 2);
});

test("[SET-09] two actual sessions preserve unrelated edits and reject overlapping properties and mappings", async ({ page, browser }) => {
    const context = await browser.newContext(); const other = await context.newPage();
    try {
        await login(other, '990000004'); await openSettings(other);
        await choose(page, 'שכונה'); await choose(other, 'עיר');
        await name(page).fill('שכונה א'); await name(other).fill('עיר ב');
        await save(other).click(); await committed(other); await save(page).click();
        let result = await committed(page);
        expect(field(result.value, 'city').name).toBe('עיר ב'); expect(field(result.value, 'neighborhood').name).toBe('שכונה א');
        await choose(other, 'שכונה א'); await name(other).fill('שכונה ב'); await name(page).fill('שכונה ג');
        await save(other).click(); await committed(other); await save(page).click();
        await expect(editor(page).getByRole('alert')).toContainText('ההגדרה השתנתה בשרת');
        await expect(name(page)).toHaveValue('שכונה ג');
        expect(field((await api(page)).data.value, 'neighborhood').name).toBe('שכונה ב');
        page.once('dialog', d => d.accept()); await page.reload(); await openSettings(page); await choose(page, 'שכונה ב');
        await editor(page).getByRole('checkbox', { name: 'יפו', exact: true }).uncheck();
        await editor(other).getByRole('checkbox', { name: 'פלורנטין', exact: true }).uncheck();
        await save(other).click(); result = await committed(other); await save(page).click();
        await expect(editor(page).getByRole('alert')).toContainText('ההגדרה השתנתה בשרת');
        expect((await api(page)).data).toEqual(result);
        await page.bringToFront(); await page.screenshot({ timeout: 15000, path: path.join(output, 'live-mapping-conflict.png') });
    } finally { await context.close(); }
});

test("[SET-09-parent-delete] parent option rename or delete while child mapping is open rejects stale mapping", async ({ page, browser }) => {
    const context = await browser.newContext(); const other = await context.newPage();
    try {
        await login(other, '990000004'); await openSettings(other); await choose(other, 'עיר');
        await choose(page, 'שכונה'); await editor(page).getByRole('checkbox', { name: 'יפו', exact: true }).uncheck();
        await section(other, 'אפשרויות בחירה').click();
        await editor(other).getByRole('button', { name: 'מחיקת האפשרות תל אביב', exact: true }).click();
        await save(other).click(); const actual = await committed(other); await save(page).click();
        await expect(editor(page).getByRole('alert')).toContainText('ההגדרה השתנתה בשרת');
        expect((await api(page)).data).toEqual(actual);
        expect(field(actual.value, 'neighborhood').dependencyMap['תל אביב']).toBeUndefined();
    } finally { await context.close(); }
});

test("[SET-15] actual authorization denies nonmanager and absent tokens; protected controls remain disabled", async ({ page, browser }) => {
    await choose(page, 'דחיפות');
    await expect(editor(page).getByRole('checkbox', { name: 'שדה חובה' })).toBeDisabled();
    await expect(editor(page).getByRole('button', { name: 'מחיקת שדה', exact: true })).toBeDisabled();
    const before = (await api(page)).data;
    const context = await browser.newContext(); const other = await context.newPage();
    try {
        await login(other, '990000001');
        expect(await api(other, 'PUT', before.value, before.version)).toMatchObject({ ok: false, status: 403, code: 'SETTINGS_UPDATE_FORBIDDEN' });
        await expect(other.locator('aside nav').getByRole('button', { name: 'הגדרות מערכת', exact: true })).toHaveCount(0);
        await expect(editor(other)).toHaveCount(0);
        const response = await other.request.put(`${h.runtime.origin}/api/settings/rooms/${h.runtime.roomId}`, { data: { value: before.value }, headers: { 'If-Match': `"${before.version}"` } });
        expect(response.status()).toBe(401); expect((await api(page)).data).toEqual(before);
    } finally { await context.close(); }
});

test("[SET-09-new-child] parent rename cannot erase mappings of a child created by another editor session", async ({ page, browser }) => {
    const context = await browser.newContext(); const other = await context.newPage();
    try {
        await login(other, '990000004'); await openSettings(other);
        await choose(page, 'עיר'); await section(page, 'אפשרויות בחירה').click();
        await editor(page).getByRole('button', { name: 'עריכת האפשרות תל אביב', exact: true }).dblclick();
        await editor(page).getByRole('textbox', { name: 'שם האפשרות', exact: true }).fill('תל אביב יפו');
        await name(page).click();
        await other.getByRole('button', { name: /בחירת אפשרות לדוגמה/ }).click();
        await name(other).fill('ילד חדש במקביל');
        await editor(other).getByRole('radio', { name: 'תלוי בשדה אחר', exact: true }).check();
        await editor(other).getByRole('combobox', { name: 'שדה אב', exact: true }).selectOption('city');
        await editor(other).locator('.tfe-mapping input').first().check();
        await save(other).click(); const before = await committed(other);
        const child = before.value.fields.find(f => f.name === 'ילד חדש במקביל');
        expect(child.dependencyMap['תל אביב'].length).toBe(1);
        await save(page).click();
        await expect.soft(editor(page).getByRole('alert')).toContainText('ההגדרה השתנתה בשרת');
        const after = (await api(other)).data;
        expect(field(after.value, child.id).dependencyMap).toEqual(child.dependencyMap);
        expect(after.version).toBe(before.version);
    } finally { await context.close(); }
});

test("[SET-09-race] actual backend version race returns 409, retains draft and safely retries against fresh unrelated settings", async ({ page, browser }) => {
    const context = await browser.newContext(); const other = await context.newPage();
    let release;
    try {
        await login(other, '990000004'); await openSettings(other);
        await choose(page, 'שכונה'); await name(page).fill('גרסה חדשה');
        const before = (await api(page)).data;
        let observed; const intercepted = new Promise(resolve => { observed = resolve; });
        const gate = new Promise(resolve => { release = resolve; });
        const route = async r => { if (r.request().method() === 'PUT') { observed(); await gate; } await r.continue(); };
        await page.route(`**/api/settings/rooms/${h.runtime.roomId}`, route);
        const responses = []; page.on('response', r => { if (r.request().method() === 'PUT' && r.url().endsWith(h.runtime.roomId)) responses.push(r.status()); });
        await save(page).click(); await intercepted;
        before.value.general.acceptanceMetadata = 'other writer between GET and PUT';
        expect(await api(other, 'PUT', before.value, before.version)).toMatchObject({ ok: true });
        release();
        await expect(editor(page).getByRole('alert')).toContainText('ההגדרות השתנו בזמן השמירה');
        expect(responses).toEqual([409]); await expect(name(page)).toHaveValue('גרסה חדשה');
        expect((await api(page)).data.version).toBe(before.version + 1);
        await page.unroute(`**/api/settings/rooms/${h.runtime.roomId}`, route);
        await save(page).click(); const after = await committed(page);
        expect(after.version).toBe(before.version + 2); expect(after.value.general.acceptanceMetadata).toBe('other writer between GET and PUT');
        expect(responses).toEqual([409, 200]);
    } finally { release?.(); await context.close(); }
});

test("[SET-05] corrected dependency navigation fits the reference viewport and stays reachable in smaller layouts", async ({ page }) => {
    await page.setViewportSize({ width: 2008, height: 1124 }); await choose(page, 'שכונה');
    if (await page.locator('html').getAttribute('data-theme') !== 'dark') await page.getByRole('button', { name: 'מעבר למצב כהה', exact: true }).click();
    await page.bringToFront(); await page.screenshot({ timeout: 15000, path: path.join(output, 'corrected-reference-default-dark.png') });
    await resetFixture(page, true); await page.reload(); await openSettings(page); await choose(page, 'שכונה');
    const writes = track(page); const measurements = [];
    for (const viewport of [{ width: 2008, height: 1124 }, { width: 1600, height: 900 }]) {
        await page.setViewportSize(viewport);
        for (const theme of ['dark', 'light']) {
            const dark = await page.locator('html').evaluate(el => el.dataset.theme === 'dark');
            if (dark !== (theme === 'dark')) await page.getByRole('button', { name: dark ? 'מעבר למצב בהיר' : 'מעבר למצב כהה', exact: true }).click();
            const geometry = await editor(page).locator('.tfe-body').evaluate(el => ({ clientHeight: el.clientHeight, scrollHeight: el.scrollHeight, clientWidth: el.clientWidth, scrollWidth: el.scrollWidth }));
            expect(geometry.scrollHeight).toBeLessThanOrEqual(geometry.clientHeight + 1);
            expect(geometry.scrollWidth).toBeLessThanOrEqual(geometry.clientWidth + 1);
            measurements.push({ viewport, theme, ...geometry });
            await page.bringToFront(); await page.screenshot({ timeout: 15000, path: path.join(output, `corrected-dependency-${viewport.width}-${theme}.png`) });
        }
    }
    await expect(editor(page).getByRole('searchbox', { name: 'חיפוש ערכי שדה האב' })).toHaveCount(0);
    await editor(page).getByRole('checkbox', { name: 'שכונה 02', exact: true }).check();
    await editor(page).getByRole('button', { name: 'קבוצת ערכי האב הבאה', exact: true }).click();
    await expect(editor(page).getByRole('tab', { name: 'עיר 06', exact: true })).toHaveAttribute('aria-selected', 'true');
    await editor(page).getByRole('checkbox', { name: 'שכונה 03', exact: true }).check();
    await editor(page).getByRole('button', { name: 'קבוצת ערכי האב הקודמת', exact: true }).click();
    await expect(editor(page).getByRole('checkbox', { name: 'שכונה 02', exact: true })).toBeChecked();
    for (const viewport of [{ width: 1000, height: 720 }, { width: 420, height: 740 }]) {
        await page.setViewportSize(viewport);
        await save(page).scrollIntoViewIfNeeded();
        expect(await save(page).evaluate(el => { const r = el.getBoundingClientRect(); return el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)); })).toBe(true);
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1)).toBe(true);
        await section(page, 'אפשרויות בחירה').click(); await editor(page).getByRole('button', { name: /ניהול כל האפשרויות/ }).click();
        const dialog = page.getByRole('dialog', { name: 'ניהול אפשרויות: שכונה' });
        await dialog.getByRole('searchbox', { name: 'חיפוש אפשרויות', exact: true }).fill('50');
        await expect(dialog.locator('.tfe-option')).toHaveCount(1);
        await dialog.getByRole('button', { name: 'סגירה', exact: true }).click();
        await section(page, 'תלות בין שדות').click();
        await page.bringToFront(); await page.screenshot({ timeout: 15000, path: path.join(output, `corrected-small-${viewport.width}.png`) });
    }
    expect(writes).toEqual([]);
    require('node:fs').writeFileSync(path.join(output, 'corrected-layout-measurements.json'), JSON.stringify(measurements, null, 2));
    await save(page).click(); const result = await committed(page);
    expect(field(result.value, 'neighborhood').dependencyMap['עיר 01']).toContain('שכונה 02');
    expect(field(result.value, 'neighborhood').dependencyMap['עיר 06']).toContain('שכונה 03');
});
