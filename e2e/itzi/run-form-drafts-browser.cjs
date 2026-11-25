'use strict';
const fs = require('node:fs'), path = require('node:path');
const { startAcceptanceBrowser, navigate, ok, expect, request, id } = require('./acceptance-browser-runtime.cjs');
const output = process.env.TAMAR_ITZI_TEST_OUTPUT;
if (!output || !process.env.TAMAR_TEST_OWNERSHIP) throw Error('Run through run-isolated.cjs');
const report = { kind: 'draft recovery: real Tamar UI, owned isolated API/Mongo, localStorage in the same browser context', tests: [], screenshots: [], pageErrors: [], nativeDialogs: [], apiResponses: [] };
let env, fixture, runtime, page, context;
const save = () => fs.writeFileSync(path.join(output, 'form-drafts-report.json'), JSON.stringify(report, null, 2));
const editor = () => page.locator('.tamar-central-field-editor');
const dialog = () => page.getByTestId('app-dialog');
const drafts = () => page.evaluate(() => Object.keys(localStorage).filter(k => k.startsWith('tamar:form-draft:')).map(k => JSON.parse(localStorage.getItem(k)).payload));
const settingsPath = () => '/api/settings/rooms/' + id(fixture.rooms[0]);
const readSettings = () => request(runtime, settingsPath(), { token: fixture.users.super.token }).then(ok);
const shot = async name => { const file = path.join(output, name + '.png'); await page.screenshot({ path: file }); report.screenshots.push(file); };
async function step(name, fn) {
    try { await fn(); report.tests.push({ name, status: 'PASS' }); console.log('PASS ' + name); }
    catch (error) { report.tests.push({ name, status: 'FAIL', error: error.stack }); await shot('failure-' + report.tests.length).catch(() => {}); fs.writeFileSync(path.join(output, 'failure.txt'), await page.locator('body').ariaSnapshot().catch(() => '')); throw error; }
    finally { save(); }
}
async function settings() { await navigate(page, 'settings'); await expect(page.locator('[data-template-type="text"]')).toBeVisible(); }
async function loadRoom(room = fixture.rooms[0]) { await page.goto(env.origin + '/?roomId=' + id(room)); await expect(page.locator('.dashboard-page-v4b')).toBeVisible(); }
async function reloadSettings() { await page.reload(); await expect(page.locator('.dashboard-page-v4b')).toBeVisible(); await settings(); }
async function choose(action = 'שחזור טיוטה') { await expect(dialog()).toContainText('נמצאה טיוטה'); await dialog().getByRole('button', { name: action, exact: true }).click(); await expect(dialog()).toHaveCount(0); }
async function newField(type, name) { await page.locator(`[data-template-type="${type}"]`).click(); await editor().getByRole('textbox', { name: 'שם השדה', exact: true }).fill(name); }
async function closeReopen() { const url = page.url(); await page.close(); page = await context.newPage(); page.on('pageerror', e => report.pageErrors.push(e.message)); await page.goto(url); if (!url.includes('/super-admin/')) await expect(page.locator('.dashboard-page-v4b')).toBeVisible(); }
const drawer = () => page.locator('aside').filter({ has: page.getByRole('button', { name: 'סגור חלונית', exact: true }) });
async function users(target = fixture.users.ordinary.user) {
    await navigate(page, 'super_admin'); await page.getByRole('button', { name: 'משתמשים והרשאות', exact: true }).click();
    await page.getByPlaceholder('חיפוש משתמש...').fill(target.personalNumber);
    const row = page.getByRole('button').filter({ hasText: target.displayName }); await expect(row).toHaveCount(1); await row.click();
    await expect(drawer().getByRole('button', { name: 'שמור פרטי משתמש', exact: true })).toBeVisible();
}
async function main() {
    env = await startAcceptanceBrowser({ report }); ({ runtime, fixture } = env); ({ page, context } = await env.createPage({ actor: 'super', viewport: { width: 1920, height: 1080 } }));
    const observe = p => p.on('dialog', async d => { report.nativeDialogs.push(d.type()); await d.dismiss(); }); observe(page); context.on('page', observe);
    await step('D01 field refresh restores last keystroke + unfinished option without any server mutation; Escape keeps draft', async () => {
        await settings(); const before = await readSettings(); await newField('select', 'טיוטת שדה מקומית');
        await editor().getByRole('button', { name: /אפשרויות בחירה/ }).click(); await editor().getByRole('textbox', { name: 'אפשרות חדשה', exact: true }).fill('אפשרות טרם נוספה');
        expect((await drafts()).filter(d => d.context.form === 'settings-field-editor')).toHaveLength(1);
        await reloadSettings(); await expect(dialog()).toContainText('עורך השדות'); await shot('field-restore-dialog'); await page.keyboard.press('Escape');
        expect((await drafts())).toHaveLength(1); await page.getByRole('button', { name: 'בחירת טיוטה', exact: true }).click(); await choose();
        await expect(editor().getByRole('textbox', { name: 'שם השדה', exact: true })).toHaveValue('טיוטת שדה מקומית');
        await expect(editor().getByRole('textbox', { name: 'אפשרות חדשה', exact: true })).toHaveValue('אפשרות טרם נוספה');
        await editor().getByRole('button', { name: 'שמירה', exact: true }).click(); await expect(editor().getByRole('alert')).toContainText('יש לסיים');
        expect((await readSettings()).version).toBe(before.version); await shot('restored-field-unfinished-option');
    });
    await step('D02 actual tab close/reopen restores field; failed save retains draft; explicit successful save clears it once', async () => {
        await closeReopen(); await settings(); await choose();
        await editor().getByRole('button', { name: 'הוספה', exact: true }).click();
        const fail = route => route.request().method() === 'PUT' ? route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: { message: 'בדיקת כשל שמירה', code: 'TEST_FAILURE' } }) }) : route.continue();
        await page.route('**' + settingsPath(), fail); await editor().getByRole('button', { name: 'שמירה', exact: true }).click(); await expect(editor().getByRole('alert')).toBeVisible();
        expect((await drafts())).toHaveLength(1); await page.unroute('**' + settingsPath(), fail);
        await reloadSettings(); await choose(); await editor().getByRole('button', { name: 'שמירה', exact: true }).click(); await expect(editor()).toHaveCount(0);
        expect((await drafts())).toHaveLength(0); expect((await readSettings()).value.fields.filter(f => f.name === 'טיוטת שדה מקומית')).toHaveLength(1);
        await reloadSettings(); await expect(dialog()).toHaveCount(0);
    });
    await step('D03 same localStorage: other room and other actor cannot see draft; return to original context offers it; explicit discard clears only it', async () => {
        await newField('text', 'פרטי למשתמש ולחדר'); const original = (await drafts())[0];
        await loadRoom(fixture.rooms[1]); await settings(); await expect(dialog()).toHaveCount(0); await expect(editor()).toHaveCount(0);
        expect((await drafts()).some(d => d.token === original.token)).toBe(true);
        // Select another synthetic SharePoint profile in this tab, preserving the same localStorage.
        await page.addInitScript(number => { window.__TAMAR_FIXTURE_PROFILE_NUMBER__ = number; }, fixture.users.manager.personalNumber);
        await loadRoom();
        await expect.poll(() => page.evaluate(async () => (await import('/src/store/session.store.js')).useSessionStore.getState().currentUser?.id)).toBe(fixture.users.manager.id);
        await settings(); await expect(dialog()).toHaveCount(0); await newField('text', 'טיוטה נפרדת למנהל'); expect((await drafts())).toHaveLength(2);
        await page.close(); page = await context.newPage(); await loadRoom(); await settings(); await choose('השלכת טיוטה');
        const remaining = await drafts(); expect(remaining).toHaveLength(1); expect(remaining[0].context.actorId).not.toBe(original.context.actorId);
        await reloadSettings(); await expect(dialog()).toHaveCount(0);
    });
    await step('D04 autosave failure is recoverable after closing tab; restore makes no PUT, explicit save alone commits', async () => {
        await page.getByRole('button', { name: 'הגדרות כלליות', exact: true }).click(); const before = await readSettings();
        const fail = route => route.request().method() === 'PUT' ? route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: { message: 'בדיקת כשל שמירה', code: 'TEST_FAILURE' } }) }) : route.continue();
        await page.route('**' + settingsPath(), fail);
        const toggle = page.getByRole('checkbox', { name: /הפעלת שיוך משתמשים/ }); await expect(toggle).toHaveCount(1); const checked = await toggle.isChecked(); await toggle.focus(); await page.keyboard.press('Space'); expect(await toggle.isChecked()).toBe(!checked);
        await expect(page.getByText('השמירה נכשלה', { exact: true })).toBeVisible(); expect((await readSettings()).version).toBe(before.version);
        await closeReopen(); await settings(); await choose(); await expect(page.getByRole('combobox', { name: 'השדה שלפיו נקבע SLA', exact: true })).toBeVisible(); await shot('settings-restored-explicit-save');
        await expect(page.getByRole('checkbox', { name: /הפעלת שיוך משתמשים/ })).toBeChecked({ checked: !checked });
        let puts = 0; page.on('request', r => { if (new URL(r.url()).pathname === settingsPath() && r.method() === 'PUT') puts++; });
        await page.waitForTimeout(1100); expect(puts).toBe(0); expect((await readSettings()).version).toBe(before.version);
        await page.getByRole('button', { name: 'שמירת הטיוטה המשוחזרת', exact: true }).click(); await expect(page.getByRole('button', { name: 'שמירת הטיוטה המשוחזרת', exact: true })).toHaveCount(0);
        expect(puts).toBe(1); expect((await readSettings()).version).toBe(before.version + 1);
        expect((await drafts()).some(d => d.context.form === 'room-settings')).toBe(false);
    });
    await step('D05 profile refresh + actual tab close preserve input; different record has no recovery; restore never PATCHes; failure retains draft and success clears', async () => {
        await users(); const profileName = drawer().getByRole('textbox', { name: 'שם מלא', exact: true }); const original = await profileName.inputValue();
        await profileName.fill(original + ' טיוטה'); await drawer().getByRole('textbox', { name: 'דואר אלקטרוני', exact: true }).fill('draft@example.invalid');
        expect((await drafts()).filter(d => d.context.form === 'user-profile')).toHaveLength(1);
        await page.reload(); await users(fixture.users.manager.user); await expect(dialog()).toHaveCount(0);
        await page.reload(); await users(); await choose(); await expect(drawer().getByRole('textbox', { name: 'שם מלא', exact: true })).toHaveValue(original + ' טיוטה');
        await closeReopen(); await users(); await expect(dialog()).toContainText('פרופיל המשתמש'); await shot('profile-restore-dialog'); await choose();
        const userPath = '/api/users/' + id(fixture.users.ordinary.user); const before = ok(await request(runtime, userPath, { token: fixture.users.super.token })); expect(before.name || before.displayName).toBe(original);
        const fail = route => route.request().method() === 'PATCH' ? route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: { message: 'בדיקת כשל פרופיל', code: 'TEST_FAILURE' } }) }) : route.continue();
        await page.route('**' + userPath, fail); const failed = page.waitForResponse(r => new URL(r.url()).pathname === userPath && r.request().method() === 'PATCH');
        await drawer().getByRole('button', { name: 'שמור פרטי משתמש', exact: true }).click(); expect((await failed).status()).toBe(503);
        await expect(drawer().getByText('שירות ניהול המשתמשים אינו זמין כרגע. פרטי הטופס נשמרו; נסו שוב.', { exact: true })).toBeVisible();
        expect(ok(await request(runtime, userPath, { token: fixture.users.super.token })).version).toBe(before.version);
        expect((await drafts()).filter(d => d.context.form === 'user-profile')).toHaveLength(1); await page.unroute('**' + userPath, fail);
        await drawer().getByRole('button', { name: 'שמור פרטי משתמש', exact: true }).click(); await expect(drawer().getByText('פרטי המשתמש נשמרו בהצלחה.', { exact: true })).toBeVisible();
        expect((await drafts()).filter(d => d.context.form === 'user-profile')).toHaveLength(0); expect(ok(await request(runtime, userPath, { token: fixture.users.super.token })).version).toBe(before.version + 1);
    });
    await step('D06 explicit profile discard survives reload; internal navigation keep/discard remains operational', async () => {
        await drawer().getByRole('textbox', { name: 'דואר אלקטרוני', exact: true }).fill('discard@example.invalid'); await page.reload(); await users(); await choose('השלכת טיוטה');
        await expect(drawer().getByRole('textbox', { name: 'דואר אלקטרוני', exact: true })).toHaveValue('draft@example.invalid');
        await drawer().getByRole('textbox', { name: 'דואר אלקטרוני', exact: true }).fill('internal@example.invalid'); await navigate(page, 'dashboard');
        await dialog().getByRole('button', { name: 'חזרה', exact: true }).click(); expect((await drafts()).filter(d => d.context.form === 'user-profile')).toHaveLength(1);
        await navigate(page, 'dashboard'); await dialog().getByRole('button', { name: 'יציאה ללא שמירה', exact: true }).click();
        await expect(page.locator('.dashboard-page-v4b')).toBeVisible(); expect((await drafts()).filter(d => d.context.form === 'user-profile')).toHaveLength(0);
    });
    await step('D07 autosave draft can be explicitly discarded after refresh with no mutation; browser-storage quota failure leaves editable in-memory data and shows warning', async () => {
        await loadRoom(); await settings(); await page.getByRole('button', { name: 'הגדרות כלליות', exact: true }).click(); const before = await readSettings();
        await page.route('**' + settingsPath(), route => route.request().method() === 'PUT' ? route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: { message: 'בדיקת כשל', code: 'TEST_FAILURE' } }) }) : route.continue());
        const toggle = page.getByRole('checkbox', { name: /הפעלת שיוך משתמשים/ }); await toggle.focus(); await page.keyboard.press('Space');
        await reloadSettings(); await choose('השלכת טיוטה'); expect((await readSettings()).version).toBe(before.version);
        expect((await drafts()).some(d => d.context.form === 'room-settings')).toBe(false); await page.unroute('**' + settingsPath());
        await page.evaluate(() => { const original = Storage.prototype.setItem; Storage.prototype.setItem = function(k, v) { if (k.startsWith('tamar:form-draft:')) throw new DOMException('Test quota', 'QuotaExceededError'); return original.call(this, k, v); }; });
        await newField('text', 'נשאר בזיכרון כשאין מקום'); await expect(page.getByRole('alert')).toContainText('לא ניתן לשמור');
        await expect(editor().getByRole('textbox', { name: 'שם השדה', exact: true })).toHaveValue('נשאר בזיכרון כשאין מקום');
        expect((await readSettings()).version).toBe(before.version); await shot('local-storage-failure-warning');
    });
    await step('D08 no browser dialogs or unhandled application errors', async () => { expect(report.pageErrors).toEqual([]); expect(report.nativeDialogs).toEqual([]); });
}
main().catch(error => { console.error(error.stack); process.exitCode = 1; }).finally(async () => { save(); await env?.close(); });
