'use strict';
const fs = require('node:fs'), path = require('node:path'), net = require('node:net');
const { pathToFileURL } = require('node:url');
const { chromium, expect } = require('@playwright/test');
const { connectTestDatabase, dropAndDisconnectTestDatabase } = require('../../tamar-server/tests/helpers/testDatabase.js');
const { application, createFixture, body, request, ingest, configure, id } = require('./fixture.cjs');
const { Intake } = require('../../tamar-server/src/modules/itzi/models.js');
const root = path.resolve(__dirname, '../..'), output = process.env.TAMAR_ITZI_TEST_OUTPUT;
if (!output || !process.env.TAMAR_TEST_OWNERSHIP) throw Error('Run through run-isolated.cjs only');
const report = { kind: 'real managed-field browser + HTTP + owned Mongo replica', tests: [], screenshots: [], apiResponses: [], pageErrors: [], failedRequests: [] };
let runtime, fixture, browser, vite, io, origin, fields, page, ctx, activeCase = '';
const ok = response => { if (![200, 201].includes(response.status)) throw Error(JSON.stringify(response.body)); return response.data || response.body; };
const record = (name, value) => fs.writeFileSync(path.join(output, name), JSON.stringify(value, null, 2));
const freePort = () => new Promise(resolve => { const server = net.createServer(); server.listen(0, '127.0.0.1', () => { const port = server.address().port; server.close(() => resolve(port)); }); });
async function navigate(view) { const key = { new: 'new_complaint', open: 'open_complaints', intake: 'intake_requests' }[view] || view; await page.evaluate(async view => { const { useSessionStore } = await import('/src/store/session.store.js'); useSessionStore.getState().navigate(view); }, key); }
async function screenshot(name) { const file = path.join(output, name + '.png'); await page.screenshot({ path: file }); report.screenshots.push(file); }
async function managedSectionScreenshot(modal, name) {
    const dismiss = page.getByRole('button', { name: 'סגור התראה', exact: true });
    while (await dismiss.count()) await dismiss.first().click();
    const section = modal.locator('[data-inquiry-section="itzi-source"]'); await section.scrollIntoViewIfNeeded();
    const file = path.join(output, name + '.png'); await section.screenshot({ path: file }); report.screenshots.push(file);
}
async function run(name, fn) {
    activeCase = name;
    try { await fn(); report.tests.push({ name, status: 'PASS' }); console.log('PASS ' + name); }
    catch (error) { report.tests.push({ name, status: 'FAIL', error: error.stack }); console.error('FAIL ' + name + ': ' + error.message); await screenshot('failure-' + report.tests.length).catch(() => {}); fs.writeFileSync(path.join(output, 'failure-' + report.tests.length + '.txt'), await page.locator('body').ariaSnapshot().catch(() => '')); }
    record('fields-browser-report.json', report);
}
async function newManual(name, values = {}) {
    await navigate('new');
    await expect(page.getByRole('textbox', { name: 'מספר אישי של הלקוח', exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: /העתקת מספר פנייה/ })).toBeEnabled({ timeout: 30000 });
    await page.getByRole('textbox', { name: 'מספר אישי של הלקוח', exact: true }).fill('0012345');
    await page.getByRole('textbox', { name: 'שם הלקוח', exact: true }).fill(name);
    await page.getByRole('textbox', { name: 'טלפון ליצירת קשר', exact: true }).fill('0501234567');
    await page.locator('textarea').first().fill('בדיקת שדות אינטגרציה ידניים עם תיאור מלא');
    for (const field of fields) {
        const input = page.getByRole('textbox', { name: field.name, exact: true }); await expect(input).toBeVisible(); await expect(input).toBeEnabled();
        await expect(input).not.toHaveAttribute('required', /.*/);
        await input.fill(values[field.id] || '');
    }
    const treatment = page.getByRole('textbox', { name: 'אופן טיפול בפנייה', exact: true }); if (await treatment.count()) await treatment.fill('טלפוני');
}
async function publish() {
    const response = page.waitForResponse(res => new URL(res.url()).pathname === '/api/tickets' && res.request().method() === 'POST');
    await page.getByRole('button', { name: 'פרסם פנייה', exact: true }).click();
    const result = await response; expect(result.status()).toBe(201); return { ticket: (await result.json()).data, payload: result.request().postDataJSON() };
}
async function openTicket(ticket) {
    await navigate('open'); await page.getByPlaceholder('חיפוש לפי מספר פנייה, נושא או תיאור...').fill(ticket.ticketNumber);
    const row = page.getByTestId('board-item-row').filter({ hasText: ticket.ticketNumber }); await expect(row).toBeVisible();
    await row.getByRole('button', { name: 'צפה בפנייה', exact: true }).click();
    const modal = page.getByTestId('ticket-details-modal'); await expect(modal).toBeVisible();
    await expect(modal.getByRole('button', { name: 'עריכת פנייה', exact: true })).toBeVisible(); return modal;
}
async function assertDetails(modal, values) {
    for (const field of fields) {
        const content = modal.locator(`[data-inquiry-field-content="${field.id}"]`); await expect(content).toBeVisible();
        await expect(content).toContainText(values[field.id] || '—');
    }
}
async function main() {
    await connectTestDatabase(); runtime = await application(); fixture = await createFixture(runtime); ok(await configure(runtime, fixture));
    const settings = ok(await request(runtime, `/api/settings/rooms/${id(fixture.rooms[0])}`, { token: fixture.users.super.token }));
    fields = settings.value.fields.filter(field => field.ownerIntegration === 'ITZI'); expect(fields).toHaveLength(4); report.fields = fields;
    const port = await freePort(); origin = `http://127.0.0.1:${port}`; runtime.config.clientOrigins.push(origin);
    io = require('../../tamar-server/src/infrastructure/socket/initializeSocket.js').initializeSocket({ httpServer: runtime.server, config: runtime.config, logger: runtime.logger, services: runtime.services });
    for (const publisher of [runtime.services.realtimePublisher, runtime.services.organizationRealtimePublisher, ...Object.entries(runtime.services.tickets).filter(([key]) => /realtimePublisher$/i.test(key)).map(([,value]) => value)]) publisher?.setIo?.(io);
    const { createServer } = await import(pathToFileURL(path.join(root, 'tamar-front/node_modules/vite/dist/node/index.js')).href);
    const { default: react } = require('../../scripts/frontend-dependencies.cjs')('@vitejs/plugin-react');
    vite = await createServer({ configFile: false, root: path.join(root, 'tamar-front'), envFile: false, cacheDir: path.join(output, 'vite-cache'), plugins: [react()],
        define: { 'import.meta.env.VITE_TAMAR_LOCAL_PERSONAL_NUMBER_LOGIN': '"false"', 'import.meta.env.VITE_API_BASE_URL': '""', 'import.meta.env.VITE_SOCKET_URL': '""' },
        server: { host: '127.0.0.1', port, strictPort: true, watch: { ignored: ['**/artifacts/**', '**/tamar-server/**'] }, proxy: { '/api': runtime.baseUrl, '/socket.io': { target: runtime.baseUrl, ws: true } } } });
    await vite.listen(); browser = await chromium.launch({ headless: true, channel: 'msedge' }); report.browserVersion = browser.version(); report.origin = origin;
    ctx = await browser.newContext({ viewport: { width: 1440, height: 1000 }, locale: 'he-IL' });
    await ctx.addInitScript(token => { window.__TAMAR_AUTH__ = { getAccessToken: async () => token }; localStorage.setItem('tamar-theme-preference', 'light'); }, fixture.users.manager.token);
    const fonts = path.join(root, 'e2e/responsive-viewport/font-assets');
    if (fs.existsSync(path.join(fonts, 'fonts.css'))) {
        await ctx.route('https://fonts.googleapis.com/**', route => route.fulfill({ contentType: 'text/css', body: fs.readFileSync(path.join(fonts, 'fonts.css'), 'utf8').replaceAll('/__responsive-fonts/', origin + '/__responsive-fonts/') }));
        await ctx.route('**/__responsive-fonts/*.woff2', route => route.fulfill({ contentType: 'font/woff2', path: path.join(fonts, path.basename(new URL(route.request().url()).pathname)) }));
    }
    page = await ctx.newPage(); page.setDefaultTimeout(18000);
    page.on('dialog', async dialog => {
        const accepted = dialog.type() === 'confirm' && /פניות פתוחות ללקוח זה בחדר/.test(dialog.message());
        (report.dialogs ||= []).push({ type: dialog.type(), message: dialog.message(), accepted, test: activeCase });
        if (accepted) await dialog.accept(); else { report.pageErrors.push('Unexpected dialog: ' + dialog.message()); await dialog.dismiss(); }
    });
    page.on('pageerror', error => report.pageErrors.push(error.message));
    page.on('requestfailed', req => report.failedRequests.push({ path: new URL(req.url()).pathname, reason: req.failure()?.errorText, test: activeCase }));
    page.on('response', res => { if (new URL(res.url()).pathname.startsWith('/api/')) report.apiResponses.push({ path: new URL(res.url()).pathname, method: res.request().method(), status: res.status(), test: activeCase }); });
    await page.goto(origin + '/?roomId=' + id(fixture.rooms[0]), { waitUntil: 'domcontentloaded', timeout: 60000 }); await expect(page.locator('.dashboard-page-v4b')).toBeVisible({ timeout: 30000 });

    let blankTicket, populatedTicket;
    await run('manual empty create: all four fields visible optional; empty details and edit remain visible after reload', async () => {
        await newManual('בדיקת שדות ריקים'); await screenshot('manual-create-empty');
        const { ticket, payload } = await publish(); blankTicket = ticket;
        for (const field of fields) expect(payload.fieldValues[field.id] || '').toBe('');
        let modal = await openTicket(ticket); await assertDetails(modal, {}); await screenshot('manual-details-empty'); await managedSectionScreenshot(modal, 'manual-details-empty-all-four');
        await modal.getByRole('button', { name: 'עריכת פנייה', exact: true }).click();
        for (const field of fields) { const input = modal.getByRole('textbox', { name: field.name, exact: true }); await expect(input).toBeVisible(); await expect(input).toHaveValue(''); }
        await screenshot('manual-edit-empty'); await page.reload(); await expect(page.locator('.dashboard-page-v4b')).toBeVisible();
        modal = await openTicket(ticket); await assertDetails(modal, {}); await page.getByTestId('ticket-details-close').click();
        record('manual-empty-roundtrip.json', { payload, ticket: ok(await request(runtime, `/api/tickets/${ticket.id}`, { token: fixture.users.manager.token })), fourFieldsVisibleAfterReload: true });
    });
    await run('manual populated create and edit: exact existing field IDs persist across API, details and reload', async () => {
        const values = Object.fromEntries(fields.map((field, index) => [field.id, ['MANUAL-PC', 'Manual OS', '7.2.4', 'סיכום ידני לבדיקת התמדה'][index]]));
        await newManual('בדיקת שדות מלאים', values); await screenshot('manual-create-populated');
        const { ticket, payload } = await publish(); populatedTicket = ticket;
        for (const [key, value] of Object.entries(values)) expect(payload.fieldValues[key]).toBe(value);
        let modal = await openTicket(ticket); await assertDetails(modal, values); await modal.getByRole('button', { name: 'עריכת פנייה', exact: true }).click();
        const edited = { ...values, [fields[0].id]: 'EDITED-PC', [fields[3].id]: '' };
        for (const field of fields) await modal.getByRole('textbox', { name: field.name, exact: true }).fill(edited[field.id]);
        const response = page.waitForResponse(res => new URL(res.url()).pathname === `/api/tickets/${ticket.id}` && res.request().method() === 'PATCH');
        await modal.getByRole('button', { name: 'שמור שינויים', exact: true }).click(); expect((await response).status()).toBe(200);
        await page.reload(); await expect(page.locator('.dashboard-page-v4b')).toBeVisible(); modal = await openTicket(ticket); await assertDetails(modal, edited); await screenshot('manual-edited-reloaded');
        const stored = ok(await request(runtime, `/api/tickets/${ticket.id}`, { token: fixture.users.manager.token })); for (const [key,value] of Object.entries(edited)) expect(stored.fieldValues[key]).toBe(value);
        record('manual-populated-roundtrip.json', { payload, edited, stored }); await page.getByTestId('ticket-details-close').click();
    });
    await run('real intake review: edited four values reach approved Ticket; immutable original diagnostics stay unchanged', async () => {
        const payload = body(fixture), receipt = ok(await ingest(runtime, fixture, payload));
        const original = await Intake.findById(receipt.intakeRequestId).lean();
        await navigate('intake'); await expect(page.getByTestId('itzi-inbox')).toBeVisible();
        const row = page.locator(`[data-testid="board-item-row"][data-board-item-id="${receipt.intakeRequestId}"]`); await expect(row).toBeVisible(); await row.getByRole('button', { name: 'בדיקת בקשה', exact: true }).click();
        let dialog = page.getByTestId('intake-review-dialog'); await expect(dialog).toBeVisible();
        const values = Object.fromEntries(fields.map((field,index) => [field.id, ['REVIEW-PC', 'Reviewed OS', '8.6.1', 'הסיכום נבדק ונערך אנושית'][index]]));
        for (const field of fields) { const input = dialog.getByRole('textbox', { name: field.name, exact: true }); await expect(input).toBeVisible(); await input.fill(values[field.id]); }
        await dialog.getByTestId('intake-save-draft').click(); await expect(dialog.getByText('הטיוטה נשמרה.', { exact: true })).toBeVisible(); await screenshot('review-edited');
        await page.reload(); await navigate('intake'); await expect(row).toBeVisible(); await row.getByRole('button', { name: 'בדיקת בקשה', exact: true }).click(); dialog = page.getByTestId('intake-review-dialog');
        for (const field of fields) await expect(dialog.getByRole('textbox', { name: field.name, exact: true })).toHaveValue(values[field.id]);
        const approvedResponse = page.waitForResponse(res => new URL(res.url()).pathname.endsWith(`/${receipt.intakeRequestId}/approve`) && res.request().method() === 'POST');
        await dialog.getByTestId('intake-approve').click(); const response = await approvedResponse; expect(response.status()).toBe(200); const approved = (await response.json()).data;
        await dialog.getByTestId('intake-open-linked').click(); const modal = page.getByTestId('ticket-details-modal'); await expect(modal).toBeVisible(); await assertDetails(modal, values); await screenshot('approved-ticket-reviewed-values'); await managedSectionScreenshot(modal, 'approved-ticket-all-four-values');
        const ticket = ok(await request(runtime, `/api/tickets/${approved.linkedInquiryId}`, { token: fixture.users.manager.token })); for (const [key,value] of Object.entries(values)) expect(ticket.fieldValues[key]).toBe(value);
        const after = await Intake.findById(receipt.intakeRequestId).lean(); expect(after.rawPayload).toEqual(original.rawPayload); expect(after.rawPayload.diagnostics).toEqual(payload.diagnostics); expect(after.payloadFingerprint).toBe(original.payloadFingerprint);
        record('review-approval-source-proof.json', { payload, reviewedFieldValues: values, ticket, originalRawPayload: original.rawPayload, finalRawPayload: after.rawPayload, diagnosticsUnchanged: true, rawPayloadUnchanged: true });
    });
    report.pass = report.tests.filter(t => t.status === 'PASS').length; report.fail = report.tests.length - report.pass; report.complete = true;
    if (report.fail || report.pageErrors.length || report.apiResponses.some(r => r.status >= 500)) process.exitCode = 1;
}
main().catch(error => { report.fatal = error.stack; console.error(error); process.exitCode = 1; }).finally(async () => {
    record('fields-browser-report.json', report); await browser?.close(); await vite?.close();
    if (io) await new Promise(resolve => io.close(resolve)); else if (runtime?.server?.listening) await new Promise(resolve => runtime.server.close(resolve));
    await dropAndDisconnectTestDatabase();
});
