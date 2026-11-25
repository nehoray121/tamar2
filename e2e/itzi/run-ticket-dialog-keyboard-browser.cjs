'use strict';
const { dismissTamarWelcome, selectTransferDestination } = require('../inquiry-ui/transfer-destination.cjs');
const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto');
const { startAcceptanceBrowser, navigate, ok, expect, request, id } = require('./acceptance-browser-runtime.cjs');
const output = process.env.TAMAR_ITZI_TEST_OUTPUT;
if (!output || !process.env.TAMAR_TEST_OWNERSHIP) throw Error('Owned isolated runner required');
const report = { tests: [], pageErrors: [], apiResponses: [], screenshots: [] };
let env, page, ticket;
const persist = () => fs.writeFileSync(path.join(output, 'ticket-dialog-keyboard-report.json'), JSON.stringify(report, null, 2));
async function shot(name) { const file = path.join(output, `${name}.png`); await page.screenshot({ path: file }); report.screenshots.push(file); }
async function step(name, action) { try { await action(); report.tests.push({ name, status: 'PASS' }); console.log('PASS ' + name); } catch (error) { report.tests.push({ name, status: 'FAIL', error: error.stack }); await shot('ticket-keyboard-failure').catch(() => {}); throw error; } finally { persist(); } }
const modal = () => page.getByTestId('ticket-details-modal');
async function wrapFocus(dialog) {
    await dialog.evaluate(element => {
        const controls = [...element.querySelectorAll('button,a[href],input,select,textarea,[tabindex]')].filter(node => !node.matches(':disabled') && node.tabIndex >= 0 && node.getClientRects().length && !node.closest('[inert],[aria-hidden="true"]'));
        window.__firstDialogControl = controls[0]; window.__lastDialogControl = controls.at(-1); controls.at(-1).focus();
    });
    await page.keyboard.press('Tab'); expect(await page.evaluate(() => document.activeElement === window.__firstDialogControl)).toBe(true);
    await page.keyboard.press('Shift+Tab');
    const after = await dialog.evaluate(element => {
        const controls = [...element.querySelectorAll('button,a[href],input,select,textarea,[tabindex]')].filter(node => !node.matches(':disabled') && node.tabIndex >= 0 && node.getClientRects().length && !node.closest('[inert],[aria-hidden="true"]'));
        return { currentLast: controls.at(-1)?.textContent, capturedLast: window.__lastDialogControl?.textContent, active: document.activeElement?.textContent, atCurrentLast: document.activeElement === controls.at(-1) };
    });
    report.focusWraps ||= []; report.focusWraps.push(after); expect(after.atCurrentLast).toBe(true);
}
async function holdPost(pathname, action, checkPending, method = 'POST') {
    const pattern = '**' + pathname;
    let release, finish, entered = false; const gate = new Promise(resolve => { release = resolve; }), complete = new Promise(resolve => { finish = resolve; });
    await page.route(pattern, async route => { if (route.request().method() !== method) return route.continue(); entered = true; try { await gate; await route.continue(); } finally { finish(); } });
    try { await action(); await expect.poll(() => entered).toBe(true); await checkPending(); }
    finally { release(); if (entered) await complete; await page.unroute(pattern); }
}
async function openBoard(view) {
    await navigate(page, view); await page.getByPlaceholder('חיפוש לפי מספר פנייה, נושא או תיאור...').fill(ticket.ticketNumber);
    await page.getByTestId('board-item-row').filter({ hasText: ticket.ticketNumber }).getByRole('button', { name: 'צפה בפנייה', exact: true }).click(); await expect(modal()).toBeVisible();
}
async function main() {
    env = await startAcceptanceBrowser({ report }); const { runtime, fixture } = env;
    runtime.services.itziOperations.realtimePublisher.setIo(env.io);
    const staff = { token: fixture.users.manager.token };
    ticket = ok(await request(runtime, '/api/tickets', { ...staff, method: 'POST', body: { roomId: id(fixture.rooms[0]), subject: 'בדיקת מקלדת פנייה ידנית', description: 'תוכן פנייה סינתטית ללא אינטגרציה', priority: 'LOW', fieldValues: { customerId: '00177123', customerName: 'לקוח מקלדת', phone: '0501234567', customerEmail: 'keyboard@example.invalid' } } }));
    ({ page } = await env.createPage());
    await dismissTamarWelcome(page);
    await step('TK01 customer history manual ticket traps focus, Escape closes only Ticket, next Escape closes history with focus return', async () => {
        await navigate(page, 'new'); await page.getByRole('textbox', { name: 'מספר אישי של הלקוח', exact: true }).fill('00177123');
        const historyButton = page.getByRole('button', { name: /היסטוריית לקוח/u }); await historyButton.click();
        const history = page.getByRole('dialog', { name: 'פניות פתוחות של הלקוח', exact: true }); await expect(history).toBeVisible();
        const view = history.locator('article').filter({ hasText: ticket.ticketNumber }).getByRole('button', { name: 'צפה', exact: true }); await view.click();
        await expect(modal()).toBeVisible(); await expect(page.getByTestId('ticket-details-close')).toBeFocused(); await expect(modal().getByTestId('operations-activity')).toHaveCount(0);
        await expect(modal().getByText('תוכן פנייה סינתטית ללא אינטגרציה', { exact: true })).toBeVisible();
        await expect(modal().getByRole('button', { name: 'רענון מצב', exact: true })).toBeEnabled();
        await wrapFocus(modal()); await shot('manual-ticket-focused');
        await page.keyboard.press('Escape'); await expect(modal()).toHaveCount(0); await expect(history).toBeVisible(); await expect(view).toBeFocused();
        await page.keyboard.press('Escape'); await expect(history).not.toBeVisible(); await expect(historyButton).toBeFocused();
    });
    await step('TK02 native report Escape preserves Ticket and priority, then Ticket Escape returns to board trigger', async () => {
        ok(await request(runtime, `/api/itzi/operations/inquiry/${ticket.id}/reports/ISSUE_REPORT`, { ...staff, method: 'POST', rawBody: '<html dir="rtl"><body><h1>דוח מקלדת סינתטי</h1></body></html>', headers: { 'Content-Type': 'text/html; charset=utf-8', 'X-ITZI-Report-Id': crypto.randomUUID(), 'X-ITZI-Report-Version': '0' } }));
        await openBoard('open'); const link = modal().getByTestId('operations-report-ISSUE_REPORT'); await link.focus(); await page.keyboard.press('Enter');
        await expect(page.getByTestId('operations-report-viewer').locator('iframe')).toBeVisible(); await shot('nested-report-focused');
        await page.keyboard.press('Escape'); await expect(page.getByTestId('operations-report-viewer')).toHaveCount(0); await expect(modal()).toBeVisible(); await expect(link).toBeFocused();
        expect(ok(await request(runtime, `/api/tickets/${ticket.id}`, staff)).priority).toBe('LOW');
        await page.keyboard.press('Escape'); await expect(modal()).toHaveCount(0); await expect(page.getByTestId('board-item-row').filter({ hasText: ticket.ticketNumber }).getByRole('button', { name: 'צפה בפנייה', exact: true })).toBeFocused();
    });
    await step('TK03 close dialog Escape cancels only close; pending close ignores Escape and commits once', async () => {
        await openBoard('open'); const closeAction = modal().getByRole('button', { name: 'סגירת פנייה', exact: true }); await closeAction.click();
        const close = page.getByTestId('close-inquiry-dialog'); await expect(close).toBeVisible(); await page.keyboard.press('Escape'); await expect(close).toHaveCount(0); await expect(modal()).toBeVisible(); await expect(closeAction).toBeFocused();
        await closeAction.click(); await close.getByPlaceholder('תארו מה בוצע ואיך נסגרה הפנייה').fill('סיכום טיפול תקין לבדיקת מקלדת');
        await holdPost(`/api/tickets/${ticket.id}/close`, () => close.getByRole('button', { name: 'סגור פנייה', exact: true }).click(), async () => {
            await page.keyboard.press('Escape'); await expect(close).toBeVisible(); await expect(modal()).toBeVisible();
        });
        await expect(close).toHaveCount(0); await expect(modal()).toHaveCount(0); expect(ok(await request(runtime, `/api/tickets/${ticket.id}`, staff)).status).toBe('CLOSED');
    });
    await step('TK04 reopen traps focus; Escape cancels only reopen; pending reopen preserves dialogs then reopens once', async () => {
        await openBoard('closed'); const reopenAction = modal().getByRole('button', { name: 'החזרה לפתוחות', exact: true }); await reopenAction.click();
        const reopen = page.getByRole('dialog', { name: 'החזרת פנייה לפתוחות', exact: true }); await expect(reopen).toBeVisible(); await expect(reopen.getByRole('button', { name: 'סגור', exact: true })).toBeFocused(); await wrapFocus(reopen);
        await page.keyboard.press('Escape'); await expect(reopen).toHaveCount(0); await expect(modal()).toBeVisible(); await expect(reopenAction).toBeFocused();
        await reopenAction.click(); await holdPost(`/api/tickets/${ticket.id}/reopen`, () => page.getByTestId('confirm-reopen-inquiry').click(), async () => {
            await page.keyboard.press('Escape'); await expect(reopen).toBeVisible(); await expect(modal()).toBeVisible(); await shot('pending-reopen-keeps-parent');
        });
        await expect(reopen).toHaveCount(0); await expect(modal()).toHaveCount(0); expect(ok(await request(runtime, `/api/tickets/${ticket.id}`, staff)).status).toBe('OPEN');
    });
    const assertPendingModal = async () => {
        await expect(page.getByTestId('ticket-details-close')).toBeDisabled();
        const tab = modal().getByRole('button', { name: 'הפנייה הנוכחית', exact: true }); await expect(tab).toBeDisabled();
        await tab.evaluate(button => button.click());
        await page.locator('[data-tamar-inquiry-layer="view"] > .inquiry-backdrop').click({ position: { x: 2, y: 2 } });
        await page.keyboard.press('Escape'); await expect(modal()).toBeVisible();
    };
    await step('TK05 pending edit retains draft and blocks Escape, close, backdrop and tab switch until saved', async () => {
        await openBoard('open'); await modal().getByRole('button', { name: 'עריכת פנייה', exact: true }).click();
        const description = modal().locator('[data-inquiry-field="description"] textarea'); await description.fill('תיאור נשמר לאחר בדיקת חסימת סגירה');
        await holdPost(`/api/tickets/${ticket.id}`, () => modal().getByRole('button', { name: 'שמור שינויים', exact: true }).click(), async () => { await assertPendingModal(); await expect(description).toHaveValue('תיאור נשמר לאחר בדיקת חסימת סגירה'); }, 'PATCH');
        await expect(page.getByTestId('ticket-details-close')).toBeEnabled(); await expect(description).toHaveCount(0);
        expect(ok(await request(runtime, `/api/tickets/${ticket.id}`, staff)).description).toBe('תיאור נשמר לאחר בדיקת חסימת סגירה');
    });
    await step('TK06 pending transfer keeps its Send tab; success returns to inquiry details once', async () => {
        await selectTransferDestination(modal(), id(fixture.rooms[1]));
        const reason = modal().getByPlaceholder('הסיבה להעברת הפנייה'); await reason.fill('העברה סינתטית לבדיקת מצב ממתין');
        // A real concurrent ticket update makes this already-prepared transfer stale.
        await holdPost(`/api/tickets/${ticket.id}/transfers`, () => modal().getByRole('button', { name: 'שליחת הפנייה', exact: true }).click(), async () => {
            await assertPendingModal();
            const current = ok(await request(runtime, `/api/tickets/${ticket.id}`, staff));
            ok(await request(runtime, `/api/tickets/${ticket.id}`, { ...staff, method: 'PATCH', headers: { 'If-Match': `"${current.version}"` }, body: { description: 'עדכון מקביל לבדיקת קונפליקט העברה' } }));
        });
        await expect(page.getByTestId('ticket-details-close')).toBeEnabled(); await expect(reason).toHaveValue('העברה סינתטית לבדיקת מצב ממתין');
        const rejected = report.apiResponses.filter(item => item.path === `/api/tickets/${ticket.id}/transfers` && item.method === 'POST'); expect(rejected).toHaveLength(1); expect(rejected[0].status).toBe(409);
        await page.keyboard.press('Escape'); await expect(modal()).toHaveCount(0);
        await openBoard('open'); await selectTransferDestination(modal(), id(fixture.rooms[1])); await reason.fill('העברה סינתטית לבדיקת מצב ממתין');
        await holdPost(`/api/tickets/${ticket.id}/transfers`, () => modal().getByRole('button', { name: 'שליחת הפנייה', exact: true }).click(), async () => { await assertPendingModal(); await expect(reason).toHaveValue('העברה סינתטית לבדיקת מצב ממתין'); });
        await expect(modal()).toBeVisible();
        await expect(reason).toHaveCount(0);
        expect(report.apiResponses.filter(item => item.path === `/api/tickets/${ticket.id}/transfers`
            && item.method === 'POST').map(item => item.status)).toEqual([409, 201]);
        await page.keyboard.press('Escape');
        await expect(modal()).toHaveCount(0);
    });
    expect(report.pageErrors).toEqual([]);
}
main().catch(error => { report.fatal = error.stack; console.error(error); process.exitCode = 1; }).finally(async () => { persist(); env?.runtime.services.itziOperations.realtimePublisher.stop(); await env?.close(); });
