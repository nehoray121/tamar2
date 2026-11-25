'use strict';
const assert = require('node:assert/strict');
const path = require('node:path');
const net = require('node:net');
const { spawn } = require('node:child_process');
const { chromium, expect } = require('@playwright/test');
const { prepareRuntimeExecutables } = require('../system-e2e-remediation/runtime-executables.cjs');
async function inspectUnknownUiWithApi({ config, a, baseUrl, ticket, output }) {
    const frontendExecutable = prepareRuntimeExecutables().frontend.executable;
    const root = path.resolve(__dirname, '../..');
    
    const port = await new Promise(resolve => { const socket = net.createServer(); socket.listen(0, '127.0.0.1', () => { const port = socket.address().port; socket.close(() => resolve(port)); }); });
    const origin = `http://127.0.0.1:${port}`; config.clientOrigins.push(origin);
    const vite = spawn(frontendExecutable, [path.join(__dirname, 'fixture-preview.mjs'), String(port), baseUrl, path.join(output, 'preview-' + port)], {
        cwd: root, windowsHide: true, stdio: 'ignore', env: { ...process.env, NODE_ENV: 'production' }
    });
    let browser;
    try {
        let ready = false;
        for (let i = 0; i < 600; i++) { try { if ((await fetch(origin, { signal: AbortSignal.timeout(500) })).ok) { ready = true; break; } } catch {} await new Promise(resolve => setTimeout(resolve, 100)); }
        assert.equal(ready, true, 'Owned preview startup deadline');
        browser = await chromium.launch({ channel: 'chrome', headless: true, chromiumSandbox: true });
        const context = await browser.newContext({ viewport: { width: 1440, height: 1050 } });
        await context.addInitScript(({ personalNumber, displayName }) => {
            // Synthetic SharePoint profile only; requests use the real personal_number API.
            const clientContext = { load() {}, get_url: () => location.origin,
                executeQueryAsync(success) { setTimeout(success, 0); } };
            globalThis.SP = { ClientContext: { get_current: () => clientContext },
                UserProfiles: { PeopleManager: function () {
                    this.getMyProperties = () => ({ get_userProfileProperties: () => ({
                        USER_ID: personalNumber, PreferredName: displayName, UserName: personalNumber
                    }) });
                } } };
        }, { personalNumber: a.user.personalNumber, displayName: a.user.displayName });
        await context.route('**/*', route => ['127.0.0.1', 'localhost'].includes(new URL(route.request().url()).hostname) ? route.continue() : route.abort());
        const page = await context.newPage(); page.setDefaultTimeout(10000);
        const authenticated = page.waitForResponse(response => new URL(response.url()).pathname === '/api/auth/me');
        await page.goto(origin, { waitUntil: 'domcontentloaded', timeout: 15000 });
        const initialAccess = await authenticated; assert.equal(initialAccess.status(), 200);
        assert.equal(initialAccess.request().method(), 'POST');
        assert.deepEqual(initialAccess.request().postDataJSON(), { personalNumber: a.user.personalNumber });
        assert.equal(initialAccess.request().headers()['x-tamar-personal-number'], a.user.personalNumber);
        assert.equal(initialAccess.request().headers().authorization, undefined);
        assert.equal(await page.evaluate(() => typeof globalThis.__TAMAR_AUTH__), 'undefined');
        await expect(page.getByText('בודק גישה לתמר…', { exact: true })).toHaveCount(0);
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
        return { authMode: 'personal_number', noHostTokenProvider: true, exactProfileNumberBodyAndHeader: true, productionBuild: true, realApi: true, visibleOpeningState: 'UNKNOWN', visibleClosureState: 'QUEUED', uncertaintyExplanationVisible: true, noRetryButton: true, queuedText, dedicatedBlockingExplanation: false };
    } finally {
        await browser?.close();
        if (vite.exitCode === null && vite.signalCode === null) { const exit = new Promise(resolve => vite.once('exit', resolve)); vite.kill(); await exit; }
    }
}
// The browser exercises the current client-asserted number contract. The caller's
// separate bearer API fixture retains its legacy cryptographic regression coverage.
async function inspectUnknownUi(args) {
    const config = { ...args.config, clientOrigins: [...args.config.clientOrigins],
        auth: { mode: 'personal_number', identitySigningKey: args.config.auth.identitySigningKey,
            personalNumberPattern: args.config.auth.personalNumberPattern } };
    const logger = { info() {}, warn() {}, error() {}, debug() {} };
    const services = require('../../tamar-server/src/infrastructure/bootstrap/createServiceContainer.js')({ config, logger });
    assert.ok(services.auth.personalNumberIdentityService);
    assert.equal(services.auth.accessTokenVerifier, null);
    assert.equal(services.auth.claimsMapper, null);
    const server = require('node:http').createServer(require('../../tamar-server/src/app.js')({ config, services, logger }));
    const { initializeSocket, closeSocket } = require('../../tamar-server/src/infrastructure/socket/initializeSocket.js');
    const io = initializeSocket({ httpServer: server, config, logger, services });
    for (const publisher of [services.realtimePublisher, services.organizationRealtimePublisher,
        services.tickets?.realtimePublisher, services.tickets?.assignmentRealtimePublisher,
        services.tickets?.transferRealtimePublisher, services.tickets?.messageRealtimePublisher,
        services.tickets?.boardRealtimePublisher, services.itziOperations?.realtimePublisher]) publisher?.setIo(io);
    try {
        await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
        return await inspectUnknownUiWithApi({ ...args, config, baseUrl: `http://127.0.0.1:${server.address().port}` });
    } finally {
        await closeSocket(io);
        server.closeAllConnections();
        if (server.listening) await new Promise(resolve => server.close(resolve));
    }
}
module.exports = { inspectUnknownUi, inspectUnknownUiWithApi };
