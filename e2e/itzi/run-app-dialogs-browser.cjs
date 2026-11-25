'use strict';
const { selectTransferDestination } = require('../inquiry-ui/transfer-destination.cjs');
// Real application + owned isolated Mongo. Failure injection is limited to one
// cancellation response; successful mutations use the normal HTTP handlers.
const fs = require('node:fs'), path = require('node:path');
const { startAcceptanceBrowser, navigate, ok, expect, request, id } = require('./acceptance-browser-runtime.cjs');
const customerFields = require('../../tamar-server/tests/helpers/ticketCustomerFields.js');
const Ticket = require('../../tamar-server/src/modules/tickets/models/Ticket.js');
const output = process.env.TAMAR_ITZI_TEST_OUTPUT;
if (!output || !process.env.TAMAR_TEST_OWNERSHIP) throw Error('Use the isolated runner');
const report = { tests: [], screenshots: [], pageErrors: [], nativeDialogs: [] };
let env, page, target, cancelUrl, requests = 0;
const dialog = () => page.getByTestId('app-dialog');
const save = () => fs.writeFileSync(path.join(output, 'app-dialogs-report.json'), JSON.stringify(report, null, 2));
async function shot(name) { await page.screenshot({ path: path.join(output, name + '.png') }); report.screenshots.push(name + '.png'); }
async function step(name, fn) {
    try { await fn(); report.tests.push({ name, status: 'PASS' }); console.log('PASS ' + name); }
    catch (error) { report.tests.push({ name, status: 'FAIL', error: error.stack }); console.error('FAIL ' + name + ': ' + error.message); await shot('failure-' + report.tests.length).catch(() => {}); fs.writeFileSync(path.join(output, 'failure-' + report.tests.length + '.txt'), await page.locator('body').ariaSnapshot().catch(() => '')); }
    save();
}
const openCancel = async () => { await page.getByTestId('ticket-details-modal').getByRole('button', { name: 'ביטול העברה', exact: true }).click(); await expect(dialog()).toBeVisible(); };
const current = async () => ok(await request(env.runtime, '/api/tickets/' + target.id, { token: env.fixture.users.manager.token }));
(async () => {
    env = await startAcceptanceBrowser({ report }); const { runtime, fixture } = env;
    target = ok(await request(runtime, '/api/tickets', { token: fixture.users.manager.token, method: 'POST', body: { roomId: id(fixture.rooms[0]), subject: 'בדיקת חלון ביטול העברה', description: 'QA-DIALOGS-20261101 נתוני בדיקה מבודדים בלבד', priority: 'LOW', fieldValues: customerFields({ customerId: '0012345', customerName: 'לקוח בדיקת חלונות' }) } }));
    ({ page } = await env.createPage({ viewport: { width: 1920, height: 1080 } }));
    page.on('dialog', async event => { report.nativeDialogs.push(event.type()); await event.dismiss(); });
    await navigate(page, 'open'); await page.getByTestId('board-item-row').getByRole('button', { name: 'צפה בפנייה', exact: true }).click();
    const detail = page.getByTestId('ticket-details-modal'); await selectTransferDestination(detail, id(fixture.rooms[1]));
    await detail.getByPlaceholder('הסיבה להעברת הפנייה').fill('בדיקה סינתטית של ביטול העברה');
    const sent = page.waitForResponse(r => new URL(r.url()).pathname.endsWith('/transfers') && r.request().method() === 'POST');
    await detail.getByRole('button', { name: 'שליחת הפנייה', exact: true }).click(); expect((await sent).status()).toBe(201);
    // Reopen the outgoing request from the canonical outgoing board.
    if (await page.getByTestId('ticket-details-close').count()) await page.getByTestId('ticket-details-close').click();
    await navigate(page, 'external'); await page.getByRole('button', { name: 'פניות שנשלחו', exact: true }).click();
    const row = page.getByTestId('board-item-row').filter({ hasText: target.ticketNumber }); await expect(row).toBeVisible();
    await row.getByRole('button', { name: 'צפה בפנייה', exact: true }).click();
    page.on('request', r => { if (new URL(r.url()).pathname.endsWith('/cancel') && r.method() === 'POST') requests++; });
    await step('D01-open-back-close-escape-focus-no-mutation', async () => {
        const before = await current();
        for (const exit of ['back', 'close', 'escape']) {
            await openCancel(); await expect(dialog().getByRole('textbox', { name: 'סיבת הביטול' })).toBeFocused();
            expect(await detail.evaluate(el => Boolean(el.closest('[inert]')))).toBe(true);
            expect(await dialog().evaluate(el => getComputedStyle(el.parentElement).backgroundColor)).toBe('rgba(0, 0, 0, 0)');
            expect(await dialog().evaluate(el => getComputedStyle(el.parentElement).backdropFilter)).toBe('none');
            if (exit === 'back') await dialog().getByRole('button', { name: 'חזרה', exact: true }).click();
            else if (exit === 'close') await dialog().getByRole('button', { name: 'סגירת ביטול העברה', exact: true }).click();
            else await page.keyboard.press('Escape');
            await expect(dialog()).toHaveCount(0); await expect(detail).toBeVisible();
            await expect(detail.getByRole('button', { name: 'ביטול העברה', exact: true })).toBeFocused();
        }
        expect(requests).toBe(0); expect((await current()).version).toBe(before.version);
    });
    await step('D02-empty-whitespace-short-reason-inline-validation', async () => {
        await openCancel();
        for (const value of ['', '   ', 'אב']) {
            await dialog().getByRole('textbox', { name: 'סיבת הביטול' }).fill(value);
            await dialog().getByRole('button', { name: 'אישור הביטול', exact: true }).click();
            await expect(dialog().getByRole('alert')).toBeVisible(); await expect(dialog().getByRole('textbox')).toHaveAttribute('aria-invalid', 'true');
        }
        expect(requests).toBe(0); await dialog().getByRole('button', { name: 'חזרה', exact: true }).click();
    });
    await step('D03-server-failure-preserves-reason-and-retry', async () => {
        await openCancel(); const reason = 'סיבת בדיקה שתישמר גם לאחר שגיאת שרת';
        await dialog().getByRole('textbox').fill(reason);
        await page.route('**/api/ticket-transfers/*/cancel', route => { cancelUrl = route.request().url(); return route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ success: false, error: { code: 'SERVICE_UNAVAILABLE', message: 'שגיאת שרת סינתטית — ניתן לנסות שוב' } }) }); });
        await dialog().getByRole('button', { name: 'אישור הביטול', exact: true }).click();
        await expect(dialog().getByRole('alert')).toBeVisible(); await expect(dialog().getByRole('textbox')).toHaveValue(reason);
        await expect(dialog().getByRole('button', { name: 'אישור הביטול', exact: true })).toBeEnabled();
        expect(requests).toBe(1); expect((await current()).activeTransferId).toBeTruthy(); await shot('cancel-transfer-server-error');
        await page.unroute('**/api/ticket-transfers/*/cancel');
    });
    await step('D04-stacked-dialog-light-dark-responsive-keyboard', async () => {
        await shot('cancel-transfer-light-1920');
        await dialog().getByRole('button', { name: 'אישור הביטול', exact: true }).focus(); await page.keyboard.press('Tab');
        await expect(dialog().getByRole('button', { name: 'סגירת ביטול העברה', exact: true })).toBeFocused();
        await page.keyboard.press('Shift+Tab'); await expect(dialog().getByRole('button', { name: 'אישור הביטול', exact: true })).toBeFocused();
        await dialog().getByRole('button', { name: 'חזרה', exact: true }).click();
        await page.getByTestId('ticket-details-close').click();
        await page.getByRole('button', { name: 'מעבר למצב כהה', exact: true }).click();
        await row.getByRole('button', { name: 'צפה בפנייה', exact: true }).click();
        await openCancel(); await dialog().getByRole('textbox').fill('העברה זו נפתחה לצורך בדיקת ממשק תמר.');
        await shot('cancel-transfer-dark-1920'); await page.setViewportSize({ width: 1366, height: 768 });
        const bounds = await dialog().boundingBox(); expect(bounds.x).toBeGreaterThanOrEqual(0); expect(bounds.y).toBeGreaterThanOrEqual(0); expect(bounds.y + bounds.height).toBeLessThanOrEqual(768);
        await shot('cancel-transfer-dark-1366');
    });
    await step('D05-busy-prevents-double-submit-and-real-success-persists', async () => {
        let release, arrived;
        let deadline;
        const reached = new Promise((resolve, reject) => { deadline = setTimeout(() => reject(Error('Cancellation request was not sent')), 20000); arrived = () => { clearTimeout(deadline); resolve(); }; });
        await page.route('**/api/ticket-transfers/*/cancel', async route => { arrived(); await new Promise(resolve => { release = resolve; }); await route.continue(); });
        const before = requests, result = page.waitForResponse(r => r.url() === cancelUrl && r.request().method() === 'POST');
        await dialog().getByRole('button', { name: 'אישור הביטול', exact: true }).click(); await reached;
        await expect(dialog()).toHaveAttribute('aria-busy', 'true'); await expect(dialog().getByRole('button', { name: 'חזרה', exact: true })).toBeDisabled();
        await page.keyboard.press('Enter'); await page.keyboard.press('Escape'); await expect(dialog()).toBeVisible(); expect(requests).toBe(before + 1);
        release(); expect((await result).status()).toBe(200); await expect(dialog()).toHaveCount(0); await page.unroute('**/api/ticket-transfers/*/cancel');
        const stored = await Ticket.findById(target.id).lean(); expect(String(stored.currentRoomId)).toBe(id(fixture.rooms[0])); expect(stored.activeTransferId).toBeNull();
        await page.reload(); await expect(page.locator('.dashboard-page-v4b')).toBeVisible();
        await navigate(page, 'open'); await expect(page.getByTestId('board-item-row').filter({ hasText: target.ticketNumber })).toHaveCount(1);
        report.cancelledTicket = { id: target.id, ticketNumber: target.ticketNumber, version: stored.version, currentRoomId: String(stored.currentRoomId), attempts: requests };
    });
    await step('D06-duplicate-customer-confirm-cancel-and-create', async () => {
        await navigate(page, 'new'); await expect(page.getByRole('button', { name: /העתקת מספר פנייה/ })).toBeEnabled();
        await page.getByRole('textbox', { name: 'מספר אישי של הלקוח', exact: true }).fill('0012345'); await page.getByRole('textbox', { name: 'שם הלקוח', exact: true }).fill('לקוח בדיקת חלונות');
        await page.getByRole('textbox', { name: 'טלפון ליצירת קשר', exact: true }).fill('0501234567'); await page.locator('textarea').first().fill('בדיקת כפילות מפורשת QA-DIALOGS-20261101');
        const before = await Ticket.countDocuments(); await page.getByRole('button', { name: 'פרסם פנייה', exact: true }).click(); await expect(dialog()).toContainText('פניות פתוחות ללקוח');
        expect(await Ticket.countDocuments()).toBe(before); await dialog().getByRole('button', { name: 'חזרה', exact: true }).click(); expect(await Ticket.countDocuments()).toBe(before);
        await page.getByRole('button', { name: 'פרסם פנייה', exact: true }).click(); await dialog().getByRole('button', { name: 'יצירת פנייה נוספת', exact: true }).click();
        await expect.poll(() => Ticket.countDocuments()).toBe(before + 1);
    });
    await step('D07-field-delete-custom-confirm-cancel-and-persist', async () => {
        await navigate(page, 'settings'); await page.locator('[data-template-type="text"]').click();
        const editor = page.locator('.tamar-central-field-editor'); await editor.getByRole('textbox', { name: 'שם השדה', exact: true }).fill('שדה בדיקת מחיקה');
        await editor.getByRole('button', { name: 'שמירה', exact: true }).click(); await expect(editor).toHaveCount(0);
        const select = page.locator('[role="button"]').filter({ has: page.locator('span[title="שדה בדיקת מחיקה"]') }); await select.focus(); await page.keyboard.press('Enter');
        await editor.getByRole('button', { name: 'מחיקת שדה', exact: true }).click(); await expect(dialog()).toContainText('מחיקת שדה');
        await dialog().getByRole('button', { name: 'חזרה', exact: true }).click(); await expect(editor).toBeVisible();
        await editor.getByRole('button', { name: 'מחיקת שדה', exact: true }).click(); await dialog().getByRole('button', { name: 'מחיקת השדה', exact: true }).click();
        await expect(editor).toHaveCount(0);
        await expect.poll(async () => ok(await request(runtime, '/api/settings/rooms/' + id(fixture.rooms[0]), { token: fixture.users.manager.token })).value.fields.some(f => f.name === 'שדה בדיקת מחיקה')).toBe(false);
    });
    report.pass = report.tests.filter(t => t.status === 'PASS').length; report.fail = report.tests.length - report.pass;
    if (report.fail || report.pageErrors.length || report.nativeDialogs.length) process.exitCode = 1;
})().catch(error => { report.fatal = error.stack; console.error(error); process.exitCode = 1; }).finally(async () => { save(); await env?.close(); });
