'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const net = require('node:net');
const { spawn } = require('node:child_process');
const { chromium, expect } = require('@playwright/test');
const { prepareRuntimeExecutables } = require('../system-e2e-remediation/runtime-executables.cjs');
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
async function runBrowser({ config, worker, capture, a, baseUrl, output, request, jobs, evidence }) {
    const frontendExecutable = prepareRuntimeExecutables().frontend.executable;
    const root = path.resolve(__dirname, '../..');
    const port = await new Promise(resolve => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const n = s.address().port; s.close(() => resolve(n)); }); });
    const origin = `http://127.0.0.1:${port}`;
    config.clientOrigins.push(origin);
    const log = fs.createWriteStream(path.join(os.tmpdir(), `tamar-email-vite-${process.pid}.log`));
    if (!fs.existsSync(path.join(root, 'tamar-front/dist/index.html'))) throw Error('Build the production candidate before running connected browser acceptance');
    const vite = spawn(frontendExecutable, [path.join(root, 'tamar-front/node_modules/vite/bin/vite.js'), 'preview', path.join(root, 'tamar-front'), '--host', '127.0.0.1', '--port', String(port), '--strictPort'], {
        cwd: root, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, NODE_ENV: 'production', VITE_API_PROXY_TARGET: baseUrl, VITE_TAMAR_LOCAL_PERSONAL_NUMBER_LOGIN: 'false' }
    });
    vite.stdout.pipe(log); vite.stderr.pipe(log);
    let browser, page, creationPosts = 0; const events = [];
    const accepted = async (ticket, count) => expect.poll(async () => (await jobs(ticket)).filter(job => job.state === 'ACCEPTED').length, { timeout: 10000, intervals: [250, 500] }).toBe(count);
    const route = name => page.locator('aside nav').getByRole('button', { name, exact: true }).click();
    async function enterRoom() {
        await expect(page.getByText('מאמת את ההתחברות למערכת…', { exact: true })).toHaveCount(0, { timeout: 45000 });
        await expect(page.getByTestId('organization-context-loading')).toHaveCount(0, { timeout: 30000 });
        await expect(page.getByText('טוען מבנה ארגוני…', { exact: true })).toHaveCount(0);
        const sub = page.locator('article').filter({ has: page.getByRole('heading', { name: a.subEnvironment.name, exact: true }) });
        if (await sub.count()) await sub.getByTestId('organization-entity-open').click();
        const card = page.locator('article').filter({ has: page.getByRole('heading', { name: a.room.name, exact: true }) });
        if (await card.count()) await card.getByRole('button', { name: 'פתח חדר', exact: true }).click();
        await expect(page.locator('aside nav').getByRole('button', { name: 'פנייה חדשה', exact: true })).toBeVisible();
    }
    async function open(ticket, view = 'פניות פתוחות') {
        await route(view); await page.getByPlaceholder('חיפוש לפי מספר פנייה, נושא או תיאור...').fill(ticket.ticketNumber);
        const row = page.getByTestId('board-item-row').filter({ hasText: ticket.ticketNumber }); await expect(row).toBeVisible();
        await row.getByRole('button', { name: 'צפה בפנייה', exact: true }).click(); const modal = page.getByTestId('ticket-details-modal'); await expect(modal).toBeVisible(); return modal;
    }
    async function fill(name) {
        await expect(page.getByRole('button', { name: /העתקת מספר פנייה/ })).toBeEnabled({ timeout: 30000 });
        await page.getByRole('textbox', { name: 'מספר אישי של הלקוח', exact: true }).fill('990012345');
        await page.getByRole('textbox', { name: 'שם הלקוח', exact: true }).fill(name);
        await page.getByRole('textbox', { name: 'טלפון ליצירת קשר', exact: true }).fill('0500000000');
        await expect(page.getByRole('textbox', { name: /דוא״ל הלקוח/ })).toHaveCount(0);
        await page.locator('textarea').first().fill('INTERNAL_BROWSER_DESCRIPTION');
        const treatment = page.getByRole('textbox', { name: 'אופן טיפול בפנייה', exact: true }); if (await treatment.count()) await treatment.fill('טלפוני');
    }
    try {
        worker.start();
        for (let i = 0; i < 100; i++) { try { if ((await fetch(origin)).ok) break; } catch {} await pause(200); }
        browser = await chromium.launch({ channel: 'chrome', headless: true, chromiumSandbox: true }); const context = await browser.newContext({ viewport: { width: 1440, height: 1050 } });
        await context.addInitScript(token => { globalThis.__TAMAR_AUTH__ = { getAccessToken: () => token }; }, a.token);
        await context.route('**/*', route => { const host = new URL(route.request().url()).hostname; return ['127.0.0.1', 'localhost'].includes(host) ? route.continue() : route.abort(); });
        page = await context.newPage(); page.setDefaultTimeout(15000); page.on('dialog', dialog => dialog.accept());
        page.on('pageerror', error => events.push({ kind: 'pageerror', message: error.message }));
        page.on('requestfailed', req => events.push({ kind: 'requestfailed', path: new URL(req.url()).pathname, failure: req.failure()?.errorText }));
        page.on('response', response => { const pathname = new URL(response.url()).pathname; if (pathname.startsWith('/api/')) events.push({ kind: 'response', path: pathname, status: response.status() }); });
        page.on('request', req => { if (new URL(req.url()).pathname === '/api/tickets' && req.method() === 'POST') creationPosts++; });
        const authenticated = page.waitForResponse(r => new URL(r.url()).pathname === '/api/auth/me', { timeout: 90000 });
        await page.goto(origin, { waitUntil: 'domcontentloaded', timeout: 90000 }); assert.equal((await authenticated).status(), 200); await enterRoom(); await route('פנייה חדשה');
        const before = capture.messages.length; const email = page.getByRole('textbox', { name: /דוא״ל הלקוח/ }); await expect(email).toHaveCount(0);
        await fill('בדיקת דפדפן'); const customerName = page.getByRole('textbox', { name: 'שם הלקוח', exact: true }); await customerName.fill('');
        await page.getByRole('button', { name: 'פרסם פנייה', exact: true }).click();
        await expect(customerName).toHaveValue(''); assert.equal(creationPosts, 0); assert.equal(capture.messages.length, before);
        await customerName.fill('בדיקת דפדפן'); await route('פניות פתוחות'); await page.reload(); await enterRoom(); await route('פנייה חדשה'); await expect(customerName).toHaveValue('בדיקת דפדפן'); await expect(email).toHaveCount(0);
        await expect(page.getByRole('button', { name: /העתקת מספר פנייה/ })).toBeEnabled({ timeout: 30000 });
        await page.getByRole('button', { name: 'פרסם וסגור', exact: true }).click(); await page.getByRole('button', { name: 'ביטול', exact: true }).click(); await expect(customerName).toHaveValue('בדיקת דפדפן'); assert.equal(capture.messages.length, before);
        const createdResponse = page.waitForResponse(r => new URL(r.url()).pathname === '/api/tickets' && r.request().method() === 'POST'); await page.getByRole('button', { name: 'פרסם פנייה', exact: true }).click(); const response = await createdResponse; assert.equal(response.status(), 201); const ticket = (await response.json()).data;
        assert.equal(Object.hasOwn(response.request().postDataJSON().fieldValues, 'customerEmail'), false);
        const openingJobs = await jobs(ticket); assert.equal(openingJobs.length, 1); assert.equal(openingJobs[0].state, 'SKIPPED'); assert.equal(openingJobs[0].skipReason, 'MISSING_RECIPIENT'); assert.equal(capture.messages.length, before);
        let modal = await open(ticket); await expect(modal.getByTestId('customer-notifications').locator('[data-notification-state="SKIPPED"]')).toHaveCount(1);
        await page.screenshot({ path: path.join(output, 'browser-opening-skipped.png') });
        await modal.getByRole('button', { name: 'עריכת פנייה', exact: true }).click();
        // The current detail-field contract deliberately omits customerEmail.
        // Keep the real UI edit/reload regression on an actual system control,
        // and exercise optional legacy recipient updates through the real API.
        await expect(modal.getByRole('textbox', { name: /דוא״ל הלקוח/ })).toHaveCount(0);
        await modal.getByRole('textbox', { name: 'שם הלקוח', exact: true }).fill('לקוח מעודכן בדפדפן');
        const editResponse = page.waitForResponse(r => new URL(r.url()).pathname === `/api/tickets/${ticket.id}` && r.request().method() === 'PATCH'); await modal.getByRole('button', { name: 'שמור שינויים', exact: true }).click(); assert.equal((await editResponse).status(), 200);
        await page.reload(); await enterRoom(); modal = await open(ticket); await expect(modal.getByText('לקוח מעודכן בדפדפן', { exact: true })).toBeVisible();
        const current = await request(`/api/tickets/${ticket.id}`); assert.equal(current.status, 200);
        const invalidEmail = await request(`/api/tickets/${ticket.id}`, { method: 'PATCH', version: current.body.data.version, body: { fieldValues: { ...current.body.data.fieldValues, customerEmail: 'bad,email@example.test' } } });
        assert.equal(invalidEmail.status, 400); assert.match(JSON.stringify(invalidEmail.body), /customerEmail/);
        const afterInvalid = await request(`/api/tickets/${ticket.id}`); assert.equal(afterInvalid.body.data.version, current.body.data.version); assert.equal(afterInvalid.body.data.fieldValues.customerEmail || '', '');
        const validEmail = await request(`/api/tickets/${ticket.id}`, { method: 'PATCH', version: current.body.data.version, body: { fieldValues: { ...current.body.data.fieldValues, customerEmail: 'browser-edited@example.test' } } });
        assert.equal(validEmail.status, 200); assert.equal(validEmail.body.data.fieldValues.customerEmail, 'browser-edited@example.test');
        await page.reload(); await enterRoom(); modal = await open(ticket); await expect(modal.getByText('לקוח מעודכן בדפדפן', { exact: true })).toBeVisible();
        await expect(modal.getByRole('textbox', { name: /דוא״ל הלקוח/ })).toHaveCount(0);
        await modal.getByRole('button', { name: 'סגירת פנייה', exact: true }).click(); const close = page.locator('[data-tamar-inquiry-layer="close"]'); await close.getByRole('textbox').fill('INTERNAL_BROWSER_CLOSURE');
        const closeResponse = page.waitForResponse(r => new URL(r.url()).pathname === `/api/tickets/${ticket.id}/close` && r.request().method() === 'POST'); await close.getByRole('button', { name: 'סגור פנייה', exact: true }).click(); assert.equal((await closeResponse).status(), 200); await accepted(ticket, 1);
        await page.reload(); await enterRoom(); modal = await open(ticket, 'היסטוריית פניות'); await expect(modal.getByTestId('customer-notifications').locator('[data-notification-state="ACCEPTED"]')).toHaveCount(1); await expect(modal.getByTestId('customer-notifications').locator('[data-notification-state="SKIPPED"]')).toHaveCount(1);
        assert.equal((await request(`/api/tickets/${ticket.id}`)).body.data.status, 'CLOSED'); assert.equal((await jobs(ticket)).find(job => job.eventType === 'OPENED').state, 'SKIPPED'); assert.equal(capture.messages.filter(m => m.recipient === 'browser@example.test').length, 0); assert.equal(capture.messages.filter(m => m.recipient === 'browser-edited@example.test').length, 1);
        await page.screenshot({ path: path.join(output, 'browser-closure-after-reload.png') }); await page.getByTestId('ticket-details-close').click();
        await route('פנייה חדשה'); await fill('פרסום וסגירה');
        const dashboardBefore = await request(`/api/dashboard?roomId=${a.room._id}`); assert.equal(dashboardBefore.status, 200);
        const postsBeforeCombined = creationPosts;
        await page.getByRole('button', { name: 'פרסם וסגור', exact: true }).click();
        const summary = page.getByRole('textbox', { name: /סיכום טיפול|סיכום סגירה/ }); await summary.fill('x'); await page.getByRole('button', { name: 'אישור', exact: true }).click(); await expect(summary).toHaveValue('x'); await summary.fill('INTERNAL_PUBLISH_CLOSE_SUMMARY');
        assert.equal(creationPosts, postsBeforeCombined, 'Invalid summary issues no create request');
        await page.screenshot({ path: path.join(output, 'browser-publish-close-confirmation.png') });
        const combinedResponse = page.waitForResponse(r => new URL(r.url()).pathname === '/api/tickets' && r.request().method() === 'POST'); await page.getByRole('button', { name: 'אישור', exact: true }).dblclick();
        const combined = await combinedResponse; assert.equal(combined.status(), 201); const closedTicket = (await combined.json()).data; assert.equal(closedTicket.status, 'CLOSED');
        assert.equal(Object.hasOwn(combined.request().postDataJSON().fieldValues, 'customerEmail'), false);
        const combinedJobs = await jobs(closedTicket); assert.deepEqual(combinedJobs.map(j => j.eventType), ['OPENED', 'CLOSED']); assert.ok(combinedJobs.every(job => job.state === 'SKIPPED' && job.skipReason === 'MISSING_RECIPIENT'));
        assert.equal(capture.messages.filter(m => m.recipient === 'publish-close@example.test').length, 0); assert.equal(creationPosts, postsBeforeCombined + 1, 'Double click produces one actual POST'); await open(closedTicket, 'היסטוריית פניות');
        const dashboardAfter = await request(`/api/dashboard?roomId=${a.room._id}`); assert.equal(dashboardAfter.status, 200);
        assert.equal(dashboardAfter.body.data.metrics.closed, dashboardBefore.body.data.metrics.closed + 1); assert.equal(dashboardAfter.body.data.metrics.open, dashboardBefore.body.data.metrics.open); assert.equal(dashboardAfter.body.data.metrics.total, dashboardBefore.body.data.metrics.total + 1);
        const item = dashboardAfter.body.data.inquiries.find(item => String(item.ticketId || item.id) === closedTicket.id); assert.ok(item); assert.equal(item.status, 'closed'); assert.ok(item.closedAt);
        await page.getByTestId('ticket-details-close').click(); const dashboardResponse = page.waitForResponse(r => new URL(r.url()).pathname === '/api/dashboard' && r.ok()); await route('דשבורד'); const dashboardUi = (await (await dashboardResponse).json()).data; assert.equal(dashboardUi.metrics.closed, dashboardAfter.body.data.metrics.closed); await expect(page.getByRole('heading', { name: 'דשבורד', exact: true })).toBeVisible();
        evidence('browser-results.json', { productionBuild: true, realBrowserAndApi: true, realMongoTransactions: true, realSmtpCapture: true, invalidRequiredDraftPreserved: true, draftReload: true, cancelledPublishCloseSendsNothing: true, openingSkippedMissingRecipient: true, noEmailCreationPayload: true, noEmailDetailControl: true, detailsCustomerNameEditAndReload: true, invalidExistingEmailRejectedByApi: true, invalidEmailLeavesVersionUnchanged: true, existingEmailUpdatedThroughApi: true, closureUsesEditedRecipient: true, closureAcceptedAfterReload: true, openingRemainsSkippedAfterEdit: true, publishAndCloseStatus: closedTicket.status, publishAndCloseEvents: combinedJobs.map(j => j.eventType), publishAndCloseSkippedMissingRecipient: true, invalidSummaryNoRequest: true, doubleClickCreatesOneRequest: true, dashboardClosedCountDelta: 1, dashboardOpenCountDelta: 0, dashboardUiMatchesApi: true, noResponseMocks: true });
    } catch (error) { if (page) { await page.screenshot({ path: path.join(output, 'browser-first-failure.png') }).catch(() => {}); evidence('browser-first-failure.txt', await page.locator('body').ariaSnapshot().catch(() => 'No DOM')); evidence('browser-failure-events.json', events); } throw error; }
    finally { await worker.stop(); await browser?.close(); if (vite.exitCode === null) vite.kill(); log.end(); }
}
module.exports = { runBrowser };
