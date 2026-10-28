'use strict';
const fs = require('node:fs'), path = require('node:path');
const { startAcceptanceBrowser, navigate, ok, expect, request, id } = require('./acceptance-browser-runtime.cjs');
const output = process.env.TAMAR_ITZI_TEST_OUTPUT;
if (!output || !process.env.TAMAR_TEST_OWNERSHIP) throw Error('Run through run-isolated.cjs');
const report = { kind: 'actual Tamar settings/hierarchy browser + real HTTP + owned Mongo', tests: [], screenshots: [], pageErrors: [], apiResponses: [] };
let env, runtime, fixture, page, field, name = 'שדה קבלה ייחודי לחדר א';
const save = (file, value) => fs.writeFileSync(path.join(output, file + '.json'), JSON.stringify(value, null, 2));
const screenshot = async label => { const file = path.join(output, label + '.png'); await page.screenshot({ path: file }); report.screenshots.push(file); };
const settingsPath = room => `/api/settings/rooms/${id(room || fixture.rooms[0])}`;
const read = async (room, actor = 'manager') => ok(await request(runtime, settingsPath(room), { token: fixture.users[actor].token }));
const editor = () => page.locator('.tamar-central-field-editor');
const card = value => page.locator('[role="button"]').filter({ has: page.locator(`span[title="${value}"]`) });
async function settings() { await navigate(page, 'settings'); await expect(page.locator('[data-template-type="text"]')).toBeVisible(); }
async function commit() {
    const creating = await editor().getAttribute('data-editor-mode') === 'create';
    const response = page.waitForResponse(response => new URL(response.url()).pathname === settingsPath() && response.request().method() === 'PUT');
    await editor().getByRole('button', { name: 'שמירה', exact: true }).click();
    const result = await response, payload = await result.json();
    if (result.status() !== 200) { save('failed-settings-write', { status: result.status(), error: payload.error, input: result.request().postDataJSON() }); }
    expect(result.status(), JSON.stringify(payload.error || {})).toBe(200);
    if (creating) await expect(editor()).toHaveCount(0);
    else await expect(editor().getByRole('status')).toHaveText('השינויים נשמרו');
}
async function select(value) { const target = card(value); await expect(target).toHaveCount(1); await target.focus(); await page.keyboard.press('Enter'); await expect(editor().getByRole('textbox', { name: 'שם השדה', exact: true })).toHaveValue(value); }
async function step(label, fn) {
    try { await fn(); report.tests.push({ name: label, status: 'PASS' }); console.log('PASS ' + label); }
    catch (error) { report.tests.push({ name: label, status: 'FAIL', error: error.stack }); console.error('FAIL ' + label + ': ' + error.message); await screenshot('failure-' + report.tests.length).catch(() => {}); fs.writeFileSync(path.join(output, 'failure-' + report.tests.length + '.txt'), await page.locator('body').ariaSnapshot().catch(() => '')); }
    save('settings-browser-report', report);
}
async function switchRoom(room) {
    await page.getByRole('button', { name: 'חזרה לבחירת חדרים', exact: true }).click();
    const target = page.locator(`[data-testid="organization-entity-card"][data-entity-id="${id(room)}"]`);
    if (!await target.count()) {
        const sub = page.locator(`[data-testid="organization-entity-card"][data-entity-id="${id(fixture.subEnvironment)}"]`);
        if (await sub.count()) await sub.getByTestId('organization-entity-open').click();
    }
    await expect(target).toBeVisible(); await target.getByTestId('organization-entity-open').click(); await expect(page.locator('.dashboard-page-v4b')).toBeVisible();
}
async function main() {
    env = await startAcceptanceBrowser({ report }); ({ runtime, fixture } = env); ({ page } = await env.createPage());
    await step('S01 dynamic text field creation is explicit, saves through versioned HTTP, persists on reload and appears on New Inquiry', async () => {
        await settings(); const before = await read(); await page.locator('[data-template-type="text"]').click();
        await editor().getByRole('textbox', { name: 'שם השדה', exact: true }).fill(name);
        await editor().getByRole('textbox', { name: 'טקסט מנחה', exact: true }).fill('ערך בדיקה נשמר בחדר א בלבד');
        expect((await read()).version).toBe(before.version); await screenshot('dynamic-field-unsaved'); await commit();
        const after = await read(); field = after.value.fields.find(item => item.name === name); expect(field).toBeTruthy(); expect(field.required).toBe(false); expect(after.version).toBe(before.version + 1);
        await page.reload(); await expect(page.locator('.dashboard-page-v4b')).toBeVisible(); await settings(); await select(name); await expect(editor().getByRole('textbox', { name: 'טקסט מנחה', exact: true })).toHaveValue('ערך בדיקה נשמר בחדר א בלבד');
        await navigate(page, 'new'); await expect(page.getByRole('textbox', { name, exact: true })).toBeVisible(); save('created-field-roundtrip', { beforeVersion: before.version, afterVersion: after.version, field });
    });
    await step('S02 dirty editor guard supports keep editing and discard; cancelled creation issues no settings mutation', async () => {
        await settings(); await select(name); const before = await read();
        await editor().getByRole('textbox', { name: 'שם השדה', exact: true }).fill('טיוטה שלא תישמר');
        await navigate(page, 'dashboard'); const dialog = page.getByRole('dialog', { name: 'יש שינויים שלא נשמרו' }); await expect(dialog).toBeVisible();
        await dialog.getByRole('button', { name: 'המשך עריכה', exact: true }).click(); await expect(editor().getByRole('textbox', { name: 'שם השדה', exact: true })).toHaveValue('טיוטה שלא תישמר');
        await navigate(page, 'dashboard'); await dialog.getByRole('button', { name: 'ביטול השינויים והמשך', exact: true }).click(); await expect(page.locator('.dashboard-page-v4b')).toBeVisible();
        await settings(); await page.locator('[data-template-type="text"]').click(); await editor().getByRole('textbox', { name: 'שם השדה', exact: true }).fill('שדה מבוטל');
        await editor().getByRole('button', { name: 'ביטול יצירת שדה', exact: true }).click(); await expect(dialog).toBeVisible(); await dialog.getByRole('button', { name: 'ביטול השינויים והמשך', exact: true }).click();
        const after = await read(); expect(after.version).toBe(before.version); expect(after.value.fields).toEqual(before.value.fields); save('cancel-no-write-proof', { beforeVersion: before.version, afterVersion: after.version, fieldCount: after.value.fields.length });
    });
    await step('S03 two live settings editors conflict safely: stale draft stays visible and cannot overwrite newer server field', async () => {
        await settings(); await select(name); await editor().getByRole('textbox', { name: 'שם השדה', exact: true }).fill('שם מקומי מתנגש');
        const first = page, second = await env.createPage(); page = second.page; await settings(); await select(name);
        const nextName = 'שם שדה שנשמר מהעורך השני'; await editor().getByRole('textbox', { name: 'שם השדה', exact: true }).fill(nextName); await commit(); await second.context.close(); page = first;
        await editor().getByRole('button', { name: 'שמירה', exact: true }).click(); await expect(editor().getByRole('alert')).toContainText('ההגדרה השתנתה בשרת');
        await expect(editor().getByRole('textbox', { name: 'שם השדה', exact: true })).toHaveValue('שם מקומי מתנגש');
        const after = await read(); expect(after.value.fields.find(item => item.id === field.id).name).toBe(nextName); await screenshot('settings-conflict-preserved');
        await navigate(page, 'dashboard'); await page.getByRole('button', { name: 'ביטול השינויים והמשך', exact: true }).click(); await expect(page.locator('.dashboard-page-v4b')).toBeVisible(); name = nextName;
        await settings(); await select(name); save('settings-concurrency-proof', { fieldId: field.id, authoritativeField: after.value.fields.find(item => item.id === field.id), draftWasPreserved: true });
    });
    await step('S04 super-admin hierarchy A to B to A switches actual room settings and form values without foreign fields or lost draft', async () => {
        const previous = page, superPage = await env.createPage({ actor: 'super' }); page = superPage.page;
        await navigate(page, 'new'); await page.getByRole('textbox', { name, exact: true }).fill('ערך בטיוטת חדר א');
        await switchRoom(fixture.rooms[1]); await settings(); await expect(card(name)).toHaveCount(0); await navigate(page, 'new'); await expect(page.getByRole('textbox', { name, exact: true })).toHaveCount(0);
        await switchRoom(fixture.rooms[0]); await navigate(page, 'new'); await expect(page.getByRole('textbox', { name, exact: true })).toHaveValue('ערך בטיוטת חדר א');
        const roomA = await read(fixture.rooms[0], 'super'), roomB = await read(fixture.rooms[1], 'super'); expect(roomA.value.fields.some(item => item.id === field.id)).toBe(true); expect(roomB.value.fields.some(item => item.id === field.id)).toBe(false);
        await screenshot('hierarchy-room-return-preserves-field'); save('room-scope-proof', { roomA: id(fixture.rooms[0]), roomB: id(fixture.rooms[1]), fieldId: field.id, roomAContains: true, roomBContains: false });
        await superPage.context.close(); page = previous;
    });
    await step('S05 ordinary user cannot enter settings; manager protected definitions stay read only; super can edit display while mapping/required/delete stay protected', async () => {
        const managed = (await read()).value.fields.find(item => item.ownerIntegration === 'ITZI'); await settings(); await select(managed.name);
        await expect(editor().getByRole('textbox', { name: 'שם השדה', exact: true })).toBeDisabled(); await expect(editor().getByRole('button', { name: 'מחיקת שדה', exact: true })).toBeDisabled();
        const previous = page, ordinary = await env.createPage({ actor: 'ordinary' }); page = ordinary.page;
        await expect(page.getByRole('button', { name: 'הגדרות מערכת', exact: true })).toHaveCount(0); await navigate(page, 'settings'); await expect(page.getByText('משתמש חדר רגיל אינו רשאי לשנות את הגדרות החדר.', { exact: true })).toBeVisible();
        const current = await read(); const denied = await request(runtime, settingsPath(), { token: fixture.users.ordinary.token, method: 'PUT', headers: { 'If-Match': `"${current.version}"` }, body: { value: current.value } }); expect(denied.status).toBe(403);
        await ordinary.context.close(); const admin = await env.createPage({ actor: 'super' }); page = admin.page; await settings(); await select(managed.name);
        await expect(editor().getByRole('textbox', { name: 'שם השדה', exact: true })).toBeEnabled(); await expect(editor().getByRole('checkbox', { name: 'שדה חובה', exact: true })).toBeDisabled(); await expect(editor().getByRole('button', { name: 'מחיקת שדה', exact: true })).toBeDisabled();
        await screenshot('protected-field-super-permissions'); await admin.context.close(); page = previous;
    });
    await step('S06 required date and dependent selects created through settings enforce requiredness, clear inapplicable values and publish exact typed values', async () => {
        await settings();
        async function create(type, fieldName, required = false) {
            await page.locator(`[data-template-type="${type}"]`).click(); await editor().getByRole('textbox', { name: 'שם השדה', exact: true }).fill(fieldName);
            if (required) await editor().getByRole('checkbox', { name: 'שדה חובה', exact: true }).check();
        }
        await create('select', 'סוג בדיקה ראשי', true); await commit();
        const parent = (await read()).value.fields.find(item => item.name === 'סוג בדיקה ראשי');
        await create('select', 'סוג בדיקה משני', true); await editor().getByRole('radio', { name: 'תלוי בשדה אחר', exact: true }).check();
        await editor().getByRole('combobox', { name: 'שדה אב', exact: true }).selectOption(parent.id);
        await editor().getByRole('group', { name: 'אפשרויות למיפוי', exact: true }).getByRole('checkbox', { name: 'אפשרות 1', exact: true }).check(); await commit();
        const child = (await read()).value.fields.find(item => item.name === 'סוג בדיקה משני'); expect(child.parentId).toBe(parent.id); expect(child.dependencyMap['אפשרות 1']).toEqual(['אפשרות 1']);
        await create('date', 'תאריך בדיקה חובה', true); await commit(); const date = (await read()).value.fields.find(item => item.name === 'תאריך בדיקה חובה');
        await navigate(page, 'new'); await expect(page.getByRole('button', { name: /העתקת מספר פנייה/ })).toBeEnabled();
        await page.getByRole('textbox', { name: 'מספר אישי של הלקוח', exact: true }).fill('0012345'); await page.getByRole('textbox', { name: 'שם הלקוח', exact: true }).fill('לקוח שדות תלויים');
        await page.getByRole('textbox', { name: 'טלפון ליצירת קשר', exact: true }).fill('0501234567'); await page.locator('textarea').first().fill('בדיקת תאריך חובה ושדות תלויים בממשק אמיתי.');
        const parentControl = page.getByRole('combobox', { name: parent.name, exact: true }), childControl = page.getByRole('combobox', { name: child.name, exact: true });
        await expect(childControl).toBeDisabled(); const before = report.apiResponses.filter(item => item.path === '/api/tickets' && item.method === 'POST').length;
        await page.getByRole('button', { name: 'פרסם פנייה', exact: true }).click(); await expect(page.getByText('יש להשלים את כל שדות החובה לפני הפרסום', { exact: true }).first()).toBeVisible();
        expect(report.apiResponses.filter(item => item.path === '/api/tickets' && item.method === 'POST').length).toBe(before);
        await page.getByLabel(date.name, { exact: true }).fill('2026-11-01');
        async function choose(control, value) { if (await control.evaluate(node => node.tagName) === 'SELECT') await control.selectOption(value); else { await control.click(); await page.getByRole('option', { name: value, exact: true }).click(); } }
        await choose(parentControl, 'אפשרות 1'); await expect(childControl).toBeEnabled(); await choose(childControl, 'אפשרות 1'); await choose(parentControl, 'אפשרות 2'); await expect(childControl).toBeDisabled();
        await screenshot('required-date-and-dependent-selects');
        const published = page.waitForResponse(response => new URL(response.url()).pathname === '/api/tickets' && response.request().method() === 'POST'); await page.getByRole('button', { name: 'פרסם פנייה', exact: true }).click();
        const response = await published; expect(response.status()).toBe(201); const created = (await response.json()).data;
        expect(created.fieldValues[parent.id]).toBe('אפשרות 2'); expect(created.fieldValues[date.id]).toBe('2026-11-01'); expect(created.fieldValues[child.id] || '').toBe(''); expect(created.fieldValues[field.id] || '').toBe('');
        save('dynamic-typed-dependent-proof', { fields: { parent, child, date }, request: response.request().postDataJSON(), created });
    });
    report.pass = report.tests.filter(test => test.status === 'PASS').length; report.fail = report.tests.filter(test => test.status === 'FAIL').length; report.complete = true;
    if (report.fail || report.pageErrors.length || report.apiResponses.some(response => response.status >= 500)) process.exitCode = 1;
}
main().catch(error => { report.fatal = error.stack; console.error(error); process.exitCode = 1; }).finally(async () => { save('settings-browser-report', report); await env?.close(); });
