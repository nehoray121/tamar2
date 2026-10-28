'use strict';
// New optional/replacement policy only. Never run against the ordinary instance.
const fs = require('node:fs'), path = require('node:path');
const { startAcceptanceBrowser, navigate, ok, expect, request, body, ingest, detail, approval, id } = require('./acceptance-browser-runtime.cjs');
const { SupportReportClient } = require('./operations-professional-client.cjs');
const output = process.env.TAMAR_ITZI_TEST_OUTPUT;
if (!output || !process.env.TAMAR_TEST_OWNERSHIP) throw Error('Use the owned run-isolated.cjs runner');
const report = { policy: 'optional current-only CAS-replaceable reports; treatment prepared before explicit closure', tests: [], screenshots: [], pageErrors: [], apiResponses: [], limitations: ['Synthetic signed identity only', 'Real Operations and organizational IdP not connected'] };
let env, runtime, fixture, page, context, inquiry, treatmentTicket;
const persist = () => fs.writeFileSync(path.join(output, 'report-replacement-browser.json'), JSON.stringify(report, null, 2));
const screenshot = async name => { const filename = path.join(output, name + '.png'); await page.screenshot({ path: filename }); report.screenshots.push(filename); };
async function step(name, fn) { try { await fn(); report.tests.push({ name, status: 'PASS' }); console.log('PASS ' + name); } catch (error) { report.tests.push({ name, status: 'FAIL', error: error.stack }); await screenshot('replacement-failure-' + report.tests.length).catch(() => {}); fs.writeFileSync(path.join(output, 'replacement-failure.txt'), await page.locator('body').ariaSnapshot().catch(() => '')); throw error; } finally { persist(); } }
const staff = () => ({ token: fixture.users.manager.token });
const html = text => `<!doctype html><html dir="rtl"><head><title>דוח בדיקה</title></head><body><h1>${text}</h1><script>parent.__unsafeReport=true</script></body></html>`;
const inputFile = text => ({ name: 'synthetic.html', mimeType: 'text/html', buffer: Buffer.from(html(text), 'utf8') });
const metadata = ticket => request(runtime, `/api/itzi/operations/inquiry/${ticket.id}/reports`, staff()).then(ok);
const getTicket = ticket => request(runtime, `/api/tickets/${ticket.id}`, staff()).then(ok);
async function manual(subject) { return ok(await request(runtime, '/api/tickets', { ...staff(), method: 'POST', body: { roomId: id(fixture.rooms[0]), subject, description: 'תיאור סינתטי לשינוי מדיניות דוחות', priority: 'LOW', fieldValues: { customerId: '0013377', customerName: 'לקוח בדיקת החלפה', phone: '0501234567' } } })); }
async function openTicket(ticket, view = 'open') {
    await navigate(page, view); await page.getByPlaceholder('חיפוש לפי מספר פנייה, נושא או תיאור...').fill(ticket.ticketNumber);
    const row = page.getByTestId('board-item-row').filter({ hasText: ticket.ticketNumber }); await expect(row).toBeVisible();
    await row.getByRole('button', { name: 'צפה בפנייה', exact: true }).click(); const modal = page.getByTestId('ticket-details-modal'); await expect(modal).toBeVisible(); return modal;
}
async function dismissTicket() { if (await page.getByTestId('ticket-details-close').count()) await page.getByTestId('ticket-details-close').click(); }
async function openClose(ticket) { const modal = await openTicket(ticket); await modal.getByRole('button', { name: 'סגירת פנייה', exact: true }).click(); const dialog = page.getByTestId('close-inquiry-dialog'); await expect(dialog).toBeVisible(); return dialog; }
const uploader = kind => page.getByTestId(`operations-upload-${kind}`);
async function upload(kind, text) { const control = uploader(kind); await expect(control).toBeVisible(); await control.locator('input[type=file]').setInputFiles(inputFile(text)); await expect(control.getByRole('status')).toContainText('הקובץ נשמר'); }
async function assertPreviewWidth(label) {
    const bounds = await page.getByTestId('operations-report-viewer').boundingBox(), viewport = page.viewportSize();
    expect(bounds.width).toBeGreaterThanOrEqual(Math.min(1100, viewport.width - 32) - 2);
    expect(bounds.x).toBeGreaterThanOrEqual(0); expect(bounds.x + bounds.width).toBeLessThanOrEqual(viewport.width);
    expect(bounds.y).toBeGreaterThanOrEqual(0); expect(bounds.y + bounds.height).toBeLessThanOrEqual(viewport.height);
    report.previewDimensions ||= []; report.previewDimensions.push({ label, viewport, bounds });
}
async function preview(kind, text) {
    await page.getByTestId(`operations-report-${kind}`).last().click(); const viewer = page.getByTestId('operations-report-viewer');
    await expect(viewer.frameLocator('iframe').getByText(text, { exact: true })).toBeVisible(); expect(await page.evaluate(() => Boolean(window.__unsafeReport))).toBe(false);
    await assertPreviewWidth('desktop');
    if (!report.previewDesktopCaptured) {
        await screenshot('replacement-preview-wide-light'); const original = page.viewportSize();
        await page.setViewportSize({ width: Math.floor(original.width / 2), height: Math.floor(original.height / 2) });
        await assertPreviewWidth('half-size CSS viewport (200% desktop zoom layout equivalent)'); await screenshot('replacement-preview-zoom-layout-light');
        await page.setViewportSize(original); report.previewDesktopCaptured = true;
    }
    await page.getByRole('button', { name: 'סגירת הדוח', exact: true }).click();
}
async function closeSubmit(dialog, summary) {
    if (summary !== undefined) await dialog.getByPlaceholder('תארו מה בוצע ואיך נסגרה הפנייה').fill(summary);
    await dialog.getByRole('button', { name: 'סגור פנייה', exact: true }).click(); await expect(dialog).toHaveCount(0);
}
async function reopen(ticket) { const modal = await openTicket(ticket, 'closed'); await modal.getByRole('button', { name: 'החזרה לפתוחות', exact: true }).click(); await page.getByTestId('confirm-reopen-inquiry').click(); await expect(page.getByTestId('ticket-details-modal')).toHaveCount(0); return getTicket(ticket); }
async function main() {
    env = await startAcceptanceBrowser({ report }); ({ runtime, fixture } = env); runtime.services.itziOperations.realtimePublisher.setIo(env.io);
    ({ page, context } = await env.createPage());
    await step('R01 current dashboard loads; intake and approval without files remain valid, and short summary closes without a file', async () => {
        await expect(page.locator('.dashboard-page-v4b')).toBeVisible(); await screenshot('replacement-current-dashboard');
        const received = ok(await ingest(runtime, fixture, body(fixture, { subject: 'פנייה ללא דוחות — בדיקת רשות' })));
        const approved = ok(await approval(runtime, fixture, ok(await detail(runtime, fixture, received))));
        inquiry = await getTicket({ id: approved.linkedInquiryId }); const modal = await openTicket(inquiry);
        await expect(modal.locator('.operations-report-link')).toHaveCount(0); await screenshot('replacement-no-files');
        await modal.getByRole('button', { name: 'סגירת פנייה', exact: true }).click(); const dialog = page.getByTestId('close-inquiry-dialog');
        await dialog.getByRole('button', { name: 'סגור פנייה', exact: true }).click(); await expect(dialog.getByRole('alert')).toContainText('נדרש');
        await closeSubmit(dialog, 'טיפול קצר ללא קובץ — תקין'); expect((await getTicket(inquiry)).status).toBe('CLOSED');
        expect((await metadata(inquiry)).items).toHaveLength(0);
    });
    await step('R02 narrow Support credential uploads and replaces its own intake ISSUE slot without another intake', async () => {
        const registered = await runtime.services.itziService.registerClient(fixture.users.super.id, { name: 'Support narrow replacement browser', environmentIds: [id(fixture.environment)], scopes: ['intake:write', 'intake:read', 'intake:reports'] });
        const receipt = ok(await ingest(runtime, { ...fixture, credential: registered.credential }, body(fixture, { subject: 'Support וקובץ רשות' })));
        const a = path.join(output, 'support-input-a.html'), b = path.join(output, 'support-input-b.html'); fs.writeFileSync(a, html('Support A')); fs.writeFileSync(b, html('Support B'));
        const client = new SupportReportClient({ baseUrl: runtime.baseUrl, credential: registered.credential, id: receipt.intakeRequestId, stateFile: path.join(output, 'support-client-state.json') });
        const empty = await client.reportMetadata(); expect(empty.items).toHaveLength(0);
        const first = await client.report('ISSUE_REPORT', a, { expectedVersion: 0 }); const second = await client.replaceReport('ISSUE_REPORT', b, { expectedVersion: first.current.version });
        expect(first.current.id).toBe(second.current.id); expect(second.current.version).toBe(2); expect((await client.reportMetadata()).items).toHaveLength(1);
        const old = await client.retryReport(first.operation.id); expect(old.superseded).toBe(true); expect(old.operation.version).toBe(1); expect(old.current.version).toBe(2);
        const approved = ok(await approval(runtime, fixture, ok(await detail(runtime, fixture, receipt)))); const linked = await getTicket({ id: approved.linkedInquiryId });
        expect((await metadata(linked)).items[0].id).toBe(first.current.id); await openTicket(linked); await preview('ISSUE_REPORT', 'Support B'); await dismissTicket();
        report.support = { intakeId: receipt.intakeRequestId, inquiryId: linked.id, reportId: first.current.id, oldOperationVersion: old.operation.version, currentVersion: old.current.version };
    });
    await step('R03 staff manual inquiry ISSUE create and replacement preserve draft, reject invalid content, and pin old preview versions', async () => {
        inquiry = await manual('פנייה ידנית — דוח תקלה מוחלף'); const modal = await openTicket(inquiry); await modal.getByRole('button', { name: 'עריכת פנייה', exact: true }).click();
        const draft = modal.locator('[data-inquiry-field="description"] textarea'); await draft.fill('טיוטה מקומית שאסור לאבד בעת החלפה');
        await upload('ISSUE_REPORT', 'תקלה A'); const first = (await metadata(inquiry)).items[0]; await preview('ISSUE_REPORT', 'תקלה A'); await expect(draft).toHaveValue('טיוטה מקומית שאסור לאבד בעת החלפה');
        await uploader('ISSUE_REPORT').locator('input[type=file]').setInputFiles({ name: 'invalid.html', mimeType: 'text/html', buffer: Buffer.from('<html>bad\u0000content</html>') });
        await expect(uploader('ISSUE_REPORT').getByRole('alert')).toContainText('הקובץ הקודם נשאר'); await expect(draft).toHaveValue('טיוטה מקומית שאסור לאבד בעת החלפה'); expect((await metadata(inquiry)).items[0].version).toBe(1);
        await upload('ISSUE_REPORT', 'תקלה B'); const second = (await metadata(inquiry)).items[0]; expect(second.id).toBe(first.id); expect(second.version).toBe(2);
        const stale = await request(runtime, `/api/itzi/operations/inquiry/${inquiry.id}/reports/${first.id}/view?version=1`, staff()); expect(stale.status).toBe(409);
        await modal.getByRole('button', { name: 'ביטול', exact: true }).click(); await dismissTicket(); await page.reload(); await expect(page.locator('.dashboard-page-v4b')).toBeVisible(); await openTicket(inquiry); await preview('ISSUE_REPORT', 'תקלה B'); await screenshot('replacement-issue-current-light'); await dismissTicket();
    });
    await step('R04 summary then treatment upload; pending blocks close, failed replacement preserves both, cancel leaves OPEN with file', async () => {
        treatmentTicket = await manual('פנייה ידנית — טיפול לפני סגירה'); const dialog = await openClose(treatmentTicket), summary = dialog.getByPlaceholder('תארו מה בוצע ואיך נסגרה הפנייה');
        await summary.fill('סיכום הוכן לפני הקובץ');
        let release, finish, entered = false; const gate = new Promise(resolve => { release = resolve; }), completed = new Promise(resolve => { finish = resolve; }); const pattern = `**/api/itzi/operations/inquiry/${treatmentTicket.id}/reports/TREATMENT_REPORT`;
        await page.route(pattern, async route => {
            try {
                if (route.request().method() !== 'POST') { await route.continue(); return; }
                entered = true; await gate;
                const committed = await route.fetch(); report.lostUploadResponseStatus = committed.status();
                report.lostUploadOperationId = await route.request().headerValue('x-itzi-report-id');
                await route.abort('failed');
            } finally { finish(); }
        });
        try { await uploader('TREATMENT_REPORT').locator('input[type=file]').setInputFiles(inputFile('טיפול A')); await expect(dialog.getByRole('button', { name: 'סגור פנייה', exact: true })).toBeDisabled(); await expect(dialog.getByRole('status').last()).toContainText('להמתין'); }
        finally { release(); if (entered) await completed; await page.unroute(pattern); }
        await expect(uploader('TREATMENT_REPORT').getByRole('alert')).toContainText('תוצאת ההעלאה אינה ידועה');
        const retried = page.waitForRequest(request => request.method() === 'POST' && new URL(request.url()).pathname.endsWith(`/inquiry/${treatmentTicket.id}/reports/TREATMENT_REPORT`));
        await uploader('TREATMENT_REPORT').getByRole('button', { name: 'ניסיון חוזר של אותה העלאה', exact: true }).click();
        expect(await (await retried).headerValue('x-itzi-report-id')).toBe(report.lostUploadOperationId);
        await expect(uploader('TREATMENT_REPORT').getByRole('status')).toContainText('הקובץ נשמר'); await expect(summary).toHaveValue('סיכום הוכן לפני הקובץ'); expect((await getTicket(treatmentTicket)).status).toBe('OPEN');
        await uploader('TREATMENT_REPORT').locator('input[type=file]').setInputFiles({ name: 'invalid.html', mimeType: 'text/html', buffer: Buffer.from('<html>\u0000</html>') });
        await expect(uploader('TREATMENT_REPORT').getByRole('alert')).toContainText('הקובץ הקודם נשאר'); await expect(summary).toHaveValue('סיכום הוכן לפני הקובץ'); expect((await metadata(treatmentTicket)).items[0].version).toBe(1);
        await screenshot('replacement-summary-preserved-after-rejection'); await dialog.getByRole('button', { name: 'ביטול', exact: true }).click(); await dismissTicket(); expect((await getTicket(treatmentTicket)).status).toBe('OPEN'); expect((await metadata(treatmentTicket)).items).toHaveLength(1);
    });
    await step('R05 file then summary; file alone does not close, explicit exact-version checkbox binds one closure', async () => {
        const dialog = await openClose(treatmentTicket); await expect(dialog.getByTestId('operations-report-TREATMENT_REPORT')).toBeVisible();
        await dialog.getByRole('button', { name: 'סגור פנייה', exact: true }).click(); await expect(dialog.getByRole('alert')).toContainText('נדרש'); expect((await getTicket(treatmentTicket)).status).toBe('OPEN');
        await dialog.getByRole('checkbox').check(); const summary = dialog.getByPlaceholder('תארו מה בוצע ואיך נסגרה הפנייה'); await summary.fill('הקובץ כבר נשמר; כעת סיכום תקין');
        const prior = report.apiResponses.filter(item => item.path === `/api/tickets/${treatmentTicket.id}/close`).length;
        await dialog.getByRole('button', { name: 'סגור פנייה', exact: true }).evaluate(button => { button.click(); button.click(); }); await expect(dialog).toHaveCount(0);
        expect(report.apiResponses.filter(item => item.path === `/api/tickets/${treatmentTicket.id}/close`).length - prior).toBe(1);
        expect((await getTicket(treatmentTicket)).status).toBe('CLOSED'); await openTicket(treatmentTicket, 'closed'); await preview('TREATMENT_REPORT', 'טיפול A'); await dismissTicket();
    });
    await step('R06 reopen keeps old cycle historical; valid summary closes new cycle without automatically linking old file', async () => {
        treatmentTicket = await reopen(treatmentTicket); const meta = await metadata(treatmentTicket); expect(meta.currentCycle).toBeGreaterThan(0); expect(meta.items[0].isCurrentTreatmentCycle).toBe(false);
        const dialog = await openClose(treatmentTicket); await expect(dialog.getByText(/מחזור טיפול קודם/u).first()).toBeVisible(); await expect(dialog.getByRole('checkbox')).toHaveCount(0);
        await closeSubmit(dialog, 'מחזור חדש נסגר במפורש ללא קובץ חדש'); const events = ok(await request(runtime, `/api/tickets/${treatmentTicket.id}/history`, staff()));
        const closures = events.items.filter(item => item.eventType === 'TICKET_CLOSED'); expect(closures.some(item => !item.metadata?.treatmentReport)).toBe(true);
    });
    await step('R07 replacement after reopen stays in one slot; concurrent replacement invalidates selected closure reference without losing summary', async () => {
        treatmentTicket = await reopen(treatmentTicket); const before = await metadata(treatmentTicket); const dialog = await openClose(treatmentTicket);
        await upload('TREATMENT_REPORT', 'טיפול B במחזור חדש'); const after = await metadata(treatmentTicket); expect(after.items).toHaveLength(1); expect(after.items[0].id).toBe(before.items[0].id); expect(after.items[0].version).toBe(2);
        await expect(dialog.getByRole('checkbox')).toBeChecked(); const summary = dialog.getByPlaceholder('תארו מה בוצע ואיך נסגרה הפנייה'); await summary.fill('סיכום נשמר גם כאשר מישהו החליף את הקובץ');
        const result = await request(runtime, `/api/itzi/operations/inquiry/${treatmentTicket.id}/reports/TREATMENT_REPORT`, { ...staff(), method: 'POST', rawBody: html('טיפול C מקביל'), headers: { 'Content-Type': 'text/html; charset=utf-8', 'X-ITZI-Report-Id': crypto.randomUUID(), 'X-ITZI-Report-Version': '2', 'X-ITZI-Treatment-Cycle': String(after.currentCycle) } }); ok(result);
        await expect(dialog.getByText('גרסת הדוח שנבחרה השתנתה. אין החלפה אוטומטית של הבחירה.')).toBeVisible(); await expect(summary).toHaveValue('סיכום נשמר גם כאשר מישהו החליף את הקובץ');
        await dialog.getByRole('button', { name: 'סגור פנייה', exact: true }).click(); await expect(dialog.getByText(/גרסת קובץ הטיפול שבחרתם השתנתה/u)).toBeVisible(); expect((await getTicket(treatmentTicket)).status).toBe('OPEN');
        await dialog.getByRole('checkbox').check(); await closeSubmit(dialog); await openTicket(treatmentTicket, 'closed'); await preview('TREATMENT_REPORT', 'טיפול C מקביל');
        await page.getByText('דוחות סגירה שהוחלפו', { exact: true }).click(); await expect(page.getByText(/הוחלפה ותוכנה אינו זמין/u)).toBeVisible(); await screenshot('replacement-current-and-historical-note'); await dismissTicket();
    });
    await step('R08 dark RTL narrow optional upload/replace and keyboard preview remain usable on current integrated UI', async () => {
        await context.close(); ({ page, context } = await env.createPage({ theme: 'dark', viewport: { width: 390, height: 844 } }));
        treatmentTicket = await reopen(treatmentTicket); const dialog = await openClose(treatmentTicket); await expect(uploader('TREATMENT_REPORT')).toBeVisible();
        const bounds = await dialog.boundingBox(); expect(bounds.x).toBeGreaterThanOrEqual(0); expect(bounds.x + bounds.width).toBeLessThanOrEqual(390);
        await screenshot('replacement-optional-close-narrow-dark'); const link = dialog.getByTestId('operations-report-TREATMENT_REPORT'); await link.focus(); await page.keyboard.press('Enter');
        await expect(page.getByTestId('operations-report-viewer').locator('iframe')).toBeVisible(); await assertPreviewWidth('390px narrow dark'); await screenshot('replacement-preview-narrow-dark'); await page.keyboard.press('Escape'); await expect(dialog).toBeVisible();
        await dialog.getByRole('button', { name: 'ביטול', exact: true }).click(); await dismissTicket(); await navigate(page, 'dashboard'); await expect(page.locator('.dashboard-page-v4b')).toBeVisible();
    });
    expect(report.pageErrors).toEqual([]);
}
const crypto = require('node:crypto');
main().catch(error => { report.fatal = error.stack; console.error(error); process.exitCode = 1; }).finally(async () => { persist(); runtime?.services.itziOperations?.realtimePublisher.stop(); await env?.close(); });
