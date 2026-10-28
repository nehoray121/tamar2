'use strict';
const assert = require('node:assert/strict');
const path = require('node:path');
const net = require('node:net');
const { spawn } = require('node:child_process');
const { chromium, expect } = require('@playwright/test');
const { prepareRuntimeExecutables } = require('../system-e2e-remediation/runtime-executables.cjs');
async function inspectUnknownUi({ config, a, baseUrl, ticket, output }) {
    const frontendExecutable = prepareRuntimeExecutables().frontend.executable;
    const root = path.resolve(__dirname, '../..');
    const port = await new Promise(resolve => { const socket = net.createServer(); socket.listen(0, '127.0.0.1', () => { const port = socket.address().port; socket.close(() => resolve(port)); }); });
    const origin = `http://127.0.0.1:${port}`; config.clientOrigins.push(origin);
    const vite = spawn(frontendExecutable, [path.join(root, 'tamar-front/node_modules/vite/bin/vite.js'), 'preview', path.join(root, 'tamar-front'), '--host', '127.0.0.1', '--port', String(port), '--strictPort'], {
        cwd: root, windowsHide: true, stdio: 'ignore', env: { ...process.env, NODE_ENV: 'production', VITE_API_PROXY_TARGET: baseUrl, VITE_TAMAR_LOCAL_PERSONAL_NUMBER_LOGIN: 'false' }
    });
    let browser;
    try {
        let ready = false;
        for (let i = 0; i < 50; i++) { try { if ((await fetch(origin, { signal: AbortSignal.timeout(500) })).ok) { ready = true; break; } } catch {} await new Promise(resolve => setTimeout(resolve, 100)); }
        assert.equal(ready, true, 'Owned preview startup deadline');
        browser = await chromium.launch({ channel: 'chrome', headless: true, chromiumSandbox: true });
        const context = await browser.newContext({ viewport: { width: 1440, height: 1050 } });
        await context.addInitScript(token => { globalThis.__TAMAR_AUTH__ = { getAccessToken: () => token }; }, a.token);
        await context.route('**/*', route => ['127.0.0.1', 'localhost'].includes(new URL(route.request().url()).hostname) ? route.continue() : route.abort());
        const page = await context.newPage(); page.setDefaultTimeout(10000);
        const authenticated = page.waitForResponse(response => new URL(response.url()).pathname === '/api/auth/me');
        await page.goto(origin, { waitUntil: 'domcontentloaded', timeout: 15000 }); assert.equal((await authenticated).status(), 200);
        await expect(page.getByText('מאמת את ההתחברות למערכת…', { exact: true })).toHaveCount(0);
        await expect(page.getByTestId('organization-context-loading')).toHaveCount(0);
        await expect(page.getByText('טוען מבנה ארגוני…', { exact: true })).toHaveCount(0);
        const sub = page.locator('article').filter({ has: page.getByRole('heading', { name: a.subEnvironment.name, exact: true }) });
        if (await sub.count()) await sub.getByTestId('organization-entity-open').click();
        const room = page.locator('article').filter({ has: page.getByRole('heading', { name: a.room.name, exact: true }) });
        if (await room.count()) await room.getByRole('button', { name: 'פתח חדר', exact: true }).click();
        await page.locator('aside nav').getByRole('button', { name: 'היסטוריית פניות', exact: true }).click();
        await page.getByPlaceholder('חיפוש לפי מספר פנייה, נושא או תיאור...').fill(ticket.ticketNumber);
        const row = page.getByTestId('board-item-row').filter({ hasText: ticket.ticketNumber });
        await row.getByRole('button', { name: 'צפה בפנייה', exact: true }).click();
        const panel = page.getByTestId('customer-notifications');
        await expect(panel.locator('[data-notification-state="UNKNOWN"]')).toHaveCount(1);
        await expect(panel.locator('[data-notification-state="QUEUED"]')).toHaveCount(1);
        await expect(panel.getByText('ייתכן שההודעה התקבלה בשרת. נדרשת בדיקה לפני שליחה נוספת.', { exact: true })).toBeVisible();
        await expect(panel.getByRole('button', { name: 'ניסיון נוסף', exact: true })).toHaveCount(0);
        const queuedText = await panel.locator('[data-notification-state="QUEUED"]').innerText(); assert.match(queuedText, /ממתינה לשליחה/);
        await panel.scrollIntoViewIfNeeded(); await panel.screenshot({ path: path.join(output, 'review-unknown-ui.png') });
        return { productionBuild: true, realApi: true, visibleOpeningState: 'UNKNOWN', visibleClosureState: 'QUEUED', uncertaintyExplanationVisible: true, noRetryButton: true, queuedText, dedicatedBlockingExplanation: false };
    } finally {
        await browser?.close();
        if (vite.exitCode === null && vite.signalCode === null) { const exit = new Promise(resolve => vite.once('exit', resolve)); vite.kill(); await exit; }
    }
}
module.exports = { inspectUnknownUi };
