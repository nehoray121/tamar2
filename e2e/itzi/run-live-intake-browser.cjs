'use strict';
// Real HTTP/socket/approval persistence in an owned, disposable Mongo fixture.
const fs = require('node:fs'), path = require('node:path');
const { startAcceptanceBrowser, navigate, ok, expect, request, body, id } = require('./acceptance-browser-runtime.cjs');
const { ingest } = require('./windows-fixture.cjs');
const customerFields = require('../../tamar-server/tests/helpers/ticketCustomerFields.js');
const output = process.env.TAMAR_ITZI_TEST_OUTPUT;
if (!output || !process.env.TAMAR_TEST_OWNERSHIP) throw Error('Use isolated runner');
const report = { kind: 'REAL_ISOLATED_API_SOCKET_MONGO_UI', tests: [], pageErrors: [], screenshots: [] };
let env, page;
const save = () => fs.writeFileSync(path.join(output, 'live-intake-report.json'), JSON.stringify(report, null, 2));
async function check(name, fn) { await fn(); report.tests.push({ name, status: 'PASS' }); console.log('PASS ' + name); save(); }
async function shot(name) {
    // The DOM text changes at the beginning of the approved fade transition.
    // Capture the settled card, not the intermediate nearly transparent frame.
    await expect.poll(() => page.frameLocator('iframe').locator('#fb').evaluate(el => getComputedStyle(el).opacity)).toBe('1');
    await page.screenshot({ path: path.join(output, name + '.png') }); report.screenshots.push(name + '.png');
}
(async () => {
    env = await startAcceptanceBrowser({ report, loginMode: 'LOCAL', windowsOnly: true, liveDashboardMode: 'PENDING_APPROVALS' }); const { fixture, runtime } = env;
    const receipt = ok(await ingest(runtime, fixture, body(fixture, { subject: 'בדיקת IT-Zi — גישה לתיקייה משותפת', description: 'QA-INTAKE-20261101 בקשה סינתטית בסביבת Mongo מבודדת, שנקלטה דרך שירות IT-Zi האמיתי.' })));
    ({ page } = await env.createPage({ viewport: { width: 1920, height: 1080 } }));
    const frame = page.frameLocator('iframe'), count = frame.locator('#kpi .k strong').nth(1);
    await page.getByRole('button', { name: 'תצוגה רצה', exact: true }).click();
    await check('L01-real-ITZi-pending-label-source-number-and-count', async () => {
        await expect(frame.locator('#app')).toHaveAttribute('data-live-content-mode', 'PENDING_APPROVALS');
        await expect(frame.locator('#fc')).toContainText('ממתינה לקליטה'); await expect(frame.locator('#fc')).toContainText('IT‑Zi');
        await expect(frame.locator('#fc')).toContainText('מספר בקשה'); await expect(count).toHaveText('1');
        await expect(frame.locator('#st .sc')).toHaveCount(1); await shot('pending-itzi-real-isolated-1920');
        report.itzi = { intakeRequestId: receipt.intakeRequestId, externalRequestId: receipt.externalRequestId, roomId: id(fixture.rooms[0]) };
    });
    const sourceToken = fixture.users.destinationManager.token;
    const ticket = ok(await request(runtime, '/api/tickets', { token: sourceToken, method: 'POST', body: { roomId: id(fixture.rooms[1]), subject: 'בקשת העברה — תקלה במדפסת המחלקתית', description: 'QA-INTAKE-20261101 פנייה סינתטית לצילום מקור מחדר אחר', priority: 'LOW', fieldValues: customerFields({ customerId: '0098765', customerName: 'פונה בדיקת העברה' }) } }));
    await check('L02-new-transfer-live-socket-alert-and-two-sources', async () => {
        ok(await request(runtime, '/api/tickets/' + ticket.id + '/transfers', { token: sourceToken, method: 'POST', headers: { 'If-Match': '"' + ticket.version + '"' }, body: { destinationRoomId: id(fixture.rooms[0]), reason: 'טיפול בציוד בחדר יעד מורשה' } }));
        await expect(count).toHaveText('2'); await expect(frame.locator('#st .sc')).toHaveCount(2);
        await expect(frame.locator('#toast.on')).toContainText('התקבלה בקשה חדשה לקליטה'); await expect(frame.locator('#toast.on')).toContainText('מחדר אחר');
        await shot('pending-transfer-new-alert-real-isolated');
        await expect(frame.locator('#toast.on')).toHaveCount(0, { timeout: 25000 });
        await expect(frame.locator('#fc')).toContainText(ticket.subject, { timeout: 25000 });
        await expect(frame.locator('#fc')).toContainText('ממתינה לקליטה'); await expect(frame.locator('#fc')).toContainText(fixture.rooms[1].name);
        await shot('pending-transfer-real-isolated-1920');
        report.transferTicket = { id: ticket.id, ticketNumber: ticket.ticketNumber, source: id(fixture.rooms[1]), destination: id(fixture.rooms[0]) };
    });
    const reviewer = await env.createPage();
    const review = async receiptId => { await navigate(reviewer.page, 'intake'); const row = reviewer.page.locator('[data-board-item-id="' + receiptId + '"]'); await expect(row).toBeVisible(); await row.getByRole('button', { name: 'בדיקת בקשה', exact: true }).click(); };
    await check('L03-ITZi-approval-removes-request-without-live-refresh', async () => {
        await review(receipt.intakeRequestId); await reviewer.page.getByTestId('intake-approve').click(); await expect(reviewer.page.getByTestId('intake-open-linked')).toBeVisible();
        await expect(count).toHaveText('1'); await expect(frame.locator('#st .sc')).toHaveCount(1); await expect(frame.locator('#fc')).toContainText(ticket.subject);
        await reviewer.page.getByTestId('intake-review-dialog').getByRole('button', { name: 'סגור חלונית', exact: true }).click();
    });
    await check('L04-ITZi-rejection-removes-new-pending-request', async () => {
        const next = ok(await ingest(runtime, fixture, body(fixture, { subject: 'בדיקת דחייה סינתטית QA-INTAKE' })));
        await expect(count).toHaveText('2');
        await review(next.intakeRequestId); await reviewer.page.getByTestId('intake-reject').click(); await reviewer.page.getByTestId('intake-rejection-reason').fill('בקשת בדיקה שנדחתה בממשק'); await reviewer.page.getByTestId('intake-confirm-reject').click();
        await expect(count).toHaveText('1'); await expect(frame.locator('#st .sc')).toHaveCount(1);
    });
    await check('L05-transfer-cancellation-styled-dialog-removes-last-request', async () => {
        const sender = await env.createPage({ actor: 'destinationManager', roomId: id(fixture.rooms[1]) });
        await navigate(sender.page, 'external'); await sender.page.getByRole('button', { name: 'פניות שנשלחו', exact: true }).click();
        await sender.page.getByTestId('board-item-row').filter({ hasText: ticket.ticketNumber }).getByRole('button', { name: 'צפה בפנייה', exact: true }).click();
        await sender.page.getByRole('button', { name: 'ביטול העברה', exact: true }).click();
        const dialog = sender.page.getByTestId('app-dialog'); await dialog.getByRole('textbox', { name: 'סיבת הביטול' }).fill('סיום בדיקת קבלה סינתטית'); await dialog.getByRole('button', { name: 'אישור הביטול', exact: true }).click();
        await expect(dialog).toHaveCount(0); await expect(count).toHaveText('0'); await expect(frame.locator('#st .sc')).toHaveCount(0); await expect(frame.locator('#fc')).toContainText('אין כרגע בקשות ממתינות לקליטה');
        await sender.context.close();
    });
    report.pass = report.tests.length; report.fail = 0;
    if (report.pageErrors.length) process.exitCode = 1;
})().catch(async error => { report.fail = 1; report.error = error.stack; console.error(error); process.exitCode = 1; await shot('failure').catch(() => {}); if (page) fs.writeFileSync(path.join(output, 'failure.txt'), await page.locator('body').ariaSnapshot().catch(() => '')); }).finally(async () => { save(); await env?.close(); });
