const { prepareLocalBrowserSession, waitForLocalBrowserSession } = require('../support/local-browser-session.cjs');
const { test, expect } = require('@playwright/test');
const fs = require('node:fs');
const path = require('node:path');
const { setup } = require('./fixtures.cjs');
const output = path.resolve('artifacts/field-input-audit/acceptance');
const general = page => page.getByRole('button', { name: 'הגדרות כלליות', exact: true });
const title = page => page.getByLabel('שם התבנית', { exact: true });
const navigate = (page, view) => page.evaluate(async view => { (await import('/src/store/session.store.js')).useSessionStore.getState().navigate(view); }, view);
const reopen = async page => { await navigate(page, 'settings'); await general(page).click(); };

test('before acceptance: autosave drafts survive tabs but are lost on navigation and reload', async ({ page }) => {
    test.skip(process.env.TAMAR_ACCEPTANCE_BEFORE !== '1');
    const state = await setup(page); await general(page).click(); const original = await title(page).inputValue();
    state.fail = true; await title(page).fill('טיוטת קבלה'); await expect(page.getByText('השמירה נכשלה', { exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'הגדרות תצוגה', exact: true }).click(); await general(page).click();
    const afterTab = await title(page).inputValue();
    await navigate(page, 'dashboard'); await reopen(page); const afterNavigation = await title(page).inputValue();
    await title(page).fill('טיוטה לפני טעינה'); await expect(page.getByText('השמירה נכשלה', { exact: true })).toBeVisible();
    let reloadPrompt = false; page.on('dialog', async dialog => { reloadPrompt = true; await dialog.accept(); });
    await page.reload(); await page.waitForFunction(async () => (await import('/src/store/session.store.js')).useSessionStore.getState().authStatus === 'authenticated'); await reopen(page);
    const afterReload = await title(page).inputValue();
    state.delay = 1500; state.fail = false; await title(page).fill('טיוטה בתור'); await navigate(page, 'dashboard'); await reopen(page);
    const pendingLost = await title(page).inputValue();
    expect(afterNavigation).toBe(original); expect(afterReload).toBe(original); expect(pendingLost).toBe(original);
    fs.writeFileSync(path.join(output, 'before-navigation.json'), JSON.stringify({ afterTab, original, afterNavigation, afterReload, reloadPrompt, pendingLost }, null, 2));
    await page.screenshot({ path: path.join(output, 'before-autosave-navigation.png') });
});

test('explicit discard cancels an unsent settings snapshot and waits for an already-sent write', async ({ page }) => {
    const state = await setup(page, { theme: 'light' }); await general(page).click(); const original = await title(page).inputValue();
    const dialog = page.getByRole('dialog', { name: 'יש שינויים שלא נשמרו' });
    // Keep this branch genuinely unsent even when browser actions are slow.
    await page.clock.install(); await page.clock.pauseAt(new Date());
    await title(page).fill('שינוי שטרם נשלח'); await navigate(page, 'dashboard');
    await dialog.getByRole('button', { name: 'ביטול השינויים והמשך', exact: true }).click(); await expect(dialog).toHaveCount(0);
    await reopen(page); await expect(title(page)).toHaveValue(original); expect(state.writes).toHaveLength(0);
    await page.clock.resume();
    state.delay = 1600; await title(page).fill('כתיבה שכבר נשלחה'); await expect.poll(() => state.writes.length).toBe(1);
    await navigate(page, 'dashboard'); await dialog.getByRole('button', { name: 'ביטול השינויים והמשך', exact: true }).click();
    await expect(dialog.getByRole('button', { name: 'ביטול השינויים והמשך', exact: true })).toBeDisabled();
    await page.screenshot({ path: path.join(output, 'autosave-pending-light.png') });
    await expect(dialog).toHaveCount(0); await reopen(page); await expect(title(page)).toHaveValue('כתיבה שכבר נשלחה');
    expect(state.writes).toHaveLength(1);
    state.fail = true; state.delay = 0; await title(page).fill('טיוטה במסך צר');
    await expect(page.getByText('השמירה נכשלה', { exact: true })).toBeVisible();
    await page.setViewportSize({ width: 420, height: 740 }); await navigate(page, 'dashboard'); await expect(dialog).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBe(0);
    const activeToast = page.getByText('אירעה תקלה פנימית בשרת. יש לנסות שוב לאחר בדיקת מצב הפעולה.').first();
    await expect(activeToast).toBeVisible();
    for (const button of await dialog.locator('footer button').all()) await expect(button).toBeInViewport();
    await page.screenshot({ path: path.join(output, 'autosave-guard-420-light.png') });
    await dialog.getByRole('button', { name: 'המשך עריכה', exact: true }).click({ timeout: 800 });
    await expect(dialog).toHaveCount(0); await expect(activeToast).toBeVisible(); await expect(title(page)).toHaveValue('טיוטה במסך צר');
    await navigate(page, 'dashboard'); await dialog.getByRole('button', { name: 'ביטול השינויים והמשך', exact: true }).click();
});

test('autosave guard protects failed drafts across tabs, navigation, room changes and reload; safe retry resumes only after success', async ({ page }) => {
    const state = await setup(page, { secondRoom: true }); await general(page).click(); state.fail = true;
    await title(page).fill('טיוטה שמורה בזיכרון'); await expect(page.getByText('השמירה נכשלה', { exact: true })).toBeVisible();
    const dialog = page.getByRole('dialog', { name: 'יש שינויים שלא נשמרו' });
    await page.getByRole('button', { name: 'הגדרות תצוגה', exact: true }).click(); await expect(dialog).toBeVisible();
    await dialog.getByRole('button', { name: 'המשך עריכה', exact: true }).click(); await expect(title(page)).toHaveValue('טיוטה שמורה בזיכרון');
    // Public room transition is the same guarded action used by the room UI.
    await page.evaluate(async () => { const store = (await import('/src/store/session.store.js')).useSessionStore.getState(); store.selectRoom(store.organizationHierarchy.rooms.find(room => room.id !== store.selectedRoom.id)); });
    await expect(dialog).toBeVisible(); await dialog.getByRole('button', { name: 'המשך עריכה', exact: true }).click();
    expect(await page.evaluate(async () => (await import('/src/store/session.store.js')).useSessionStore.getState().selectedRoom.name)).toBe('Room A');
    await expect(title(page)).toHaveValue('טיוטה שמורה בזיכרון');
    const writesBeforeReload = state.writes.length;
    await page.reload(); await waitForLocalBrowserSession(page);
    const recovery = page.getByRole('dialog', { name: 'נמצאה טיוטה שלא נשמרה' });
    await expect(recovery).toBeVisible();
    await recovery.getByRole('button', { name: 'שחזור טיוטה', exact: true }).click();
    await expect(title(page)).toHaveValue('טיוטה שמורה בזיכרון');
    expect(state.writes).toHaveLength(writesBeforeReload);
    await navigate(page, 'dashboard'); await expect(dialog).toBeVisible();
    await dialog.getByRole('button', { name: 'שמירה והמשך', exact: true }).click();
    await expect(dialog.getByRole('alert')).toBeVisible(); await expect(title(page)).toHaveValue('טיוטה שמורה בזיכרון');
    expect(state.writes.at(-1).version).toBe('"4"');
    await page.screenshot({ path: path.join(output, 'autosave-failure-guard.png') });
    state.fail = false; await dialog.getByRole('button', { name: 'שמירה והמשך', exact: true }).click(); await expect(dialog).toHaveCount(0);
    await expect.poll(() => page.evaluate(async () => (await import('/src/store/session.store.js')).useSessionStore.getState().currentView)).toBe('dashboard');
    await reopen(page); await expect(title(page)).toHaveValue('טיוטה שמורה בזיכרון');
});

test('pending autosave is drained before navigation; conflict keeps original version until explicit discard', async ({ page }) => {
    const state = await setup(page); await general(page).click(); state.delay = 800;
    await title(page).fill('שמירה ממתינה'); await navigate(page, 'dashboard');
    const dialog = page.getByRole('dialog', { name: 'יש שינויים שלא נשמרו' }); await expect(dialog).toBeVisible();
    await dialog.getByRole('button', { name: 'שמירה והמשך', exact: true }).click();
    await expect(dialog.getByRole('button', { name: 'שמירה והמשך', exact: true })).toBeDisabled();
    await expect(dialog).toHaveCount(0); expect(state.value.general.incidentDescriptionTemplates[0].title).toBe('שמירה ממתינה');
    await reopen(page); state.delay = 0; const version = state.version;
    state.value.general.incidentDescriptionTemplates[0].title = 'עדכון ממחשב אחר'; state.version++;
    await title(page).fill('טיוטה מתנגשת'); await expect(page.getByText('השמירה נכשלה', { exact: true })).toBeVisible();
    await navigate(page, 'dashboard'); await dialog.getByRole('button', { name: 'שמירה והמשך', exact: true }).click();
    await expect(dialog.getByRole('alert')).toBeVisible(); expect(state.writes.at(-1).version).toBe(`"${version}"`);
    expect(state.value.general.incidentDescriptionTemplates[0].title).toBe('עדכון ממחשב אחר');
    await dialog.getByRole('button', { name: 'ביטול השינויים והמשך', exact: true }).click(); await expect(dialog).toHaveCount(0);
    await reopen(page); await expect(title(page)).toHaveValue('עדכון ממחשב אחר');
    const count = state.writes.length; await page.waitForTimeout(650); expect(state.writes.length).toBe(count);
});

test('closure boundary validation rejects early, retains exact drafts and preserves request failures', async ({ page }) => {
    const requests = [];
    await prepareLocalBrowserSession(page);
    await page.route(url => url.pathname.startsWith('/api/'), route => {
        if (new URL(route.request().url()).pathname.endsWith('/close')) requests.push(route.request().postDataJSON());
        return route.fulfill({ status: 500, json: { success: false, error: { code: 'FIXTURE_FAILURE' } } });
    });
    await page.goto('/e2e/field-input-audit/input-audit.html'); await page.getByRole('button', { name: 'פתח closure' }).click();
    const input = page.getByLabel('סיכום טיפול / פתרון'); const submit = page.getByRole('button', { name: 'סגור פנייה', exact: true });
    for (const value of ['  ', 'א', 'אב', 'x'.repeat(5001), 'ab\ncd', 'Ⅺ']) {
        const count = requests.length; await input.fill(value); await submit.click(); await expect(page.getByRole('alert')).toBeVisible();
        expect(requests.length).toBe(count); await expect(input).toHaveValue(value);
    }
    for (const value of ['  אבג  ', 'אבגד', 'x'.repeat(4999), 'x'.repeat(5000), 'ﬃ', 'Ⅻ']) {
        const count = requests.length; await input.fill(value); await submit.click(); await expect.poll(() => requests.length).toBe(count + 1);
        await expect(page.getByRole('alert')).toBeVisible(); await expect(input).toHaveValue(value); expect(requests.at(-1).closureSummary).toBe(value.trim());
    }
    await input.fill('אב'); await submit.click(); await page.screenshot({ path: path.join(output, 'closure-minimum-validation.png') });
});
