'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const http = require('node:http');
const { pathToFileURL } = require('node:url');
const { startProductionBrowser } = require('./itzi/production-browser-runtime.cjs');
const { expect, id } = require('./itzi/acceptance-browser-runtime.cjs');

async function run() {
    const report = { cases: [], pageErrors: [] }, env = await startProductionBrowser({ report, configure: false });
    let staticServer, localVite;
    const record = name => { report.cases.push(name); console.log('PASS ' + name); };
    try {
        const requests = [];
        staticServer = http.createServer(async (req, res) => {
            requests.push(req.url);
            const pathname = new URL(req.url, 'http://test').pathname;
            const relative = pathname.replace(/^\/tamar\//, '/').slice(1);
            const file = relative === '' ? 'index.html' : relative;
            if (file.includes('..') || (!file.startsWith('assets/') && !['index.html', 'tamar-build.json'].includes(file))) { res.writeHead(404); res.end(); return; }
            try {
                const body = await fs.readFile(path.join(env.buildRoot, 'dist', file));
                res.setHeader('Content-Type', file.endsWith('.js') ? 'text/javascript' : file.endsWith('.css') ? 'text/css' : 'text/html');
                res.end(body);
            } catch { res.writeHead(404); res.end(); }
        });
        await new Promise(resolve => staticServer.listen(0, '127.0.0.1', resolve));
        const origin = 'http://127.0.0.1:' + staticServer.address().port;
        env.runtime.config.clientOrigins.push(origin);
        const room = id(env.fixture.rooms[0]);
        const { page } = await env.createPage({ actor: 'super', go: false });
        for (const base of ['/', '/tamar/']) {
            for (const route of ['dashboard', 'open_complaints', 'settings', 'new_complaint', 'super-admin/organization']) {
                const url = origin + base + '#/' + route + '?roomId=' + room;
                await page.goto(url); await expect(page.locator('.tamar-v22-app-viewport')).toBeVisible();
                assert.equal(new URL(page.url()).pathname, base);
                assert.equal(new URL(page.url()).hash.split('?')[0], '#/' + route);
                await page.reload(); await expect(page.locator('.tamar-v22-app-viewport')).toBeVisible();
                assert.equal(new URL(page.url()).hash.split('?')[0], '#/' + route);
            }
            record('production build direct links + refresh at ' + base + ' on static server without SPA rewrites');
        }
        assert.ok(requests.some(url => url.startsWith('/tamar/assets/')));
        assert.ok(!requests.some(url => url.includes('#') || /^\/(?:dashboard|settings|super-admin)/.test(url)));
        assert.equal((await fetch(origin + '/dashboard')).status, 404);
        record('hash routes never reach the server; subdirectory assets resolve');

        const root = path.resolve(__dirname, '..');
        const { createServer } = await import(pathToFileURL(path.join(root, 'tamar-front/node_modules/vite/dist/node/index.js')));
        const { default: react } = require('../scripts/frontend-dependencies.cjs')('@vitejs/plugin-react');
        localVite = await createServer({ configFile: false, envFile: false, root: path.join(root, 'tamar-front'),
            cacheDir: path.join(env.output, 'local-vite-cache'), plugins: [react()],
            define: { 'import.meta.env.VITE_TAMAR_LOGIN_MODE': '"LOCAL"', 'import.meta.env.VITE_API_BASE_URL': JSON.stringify(env.runtime.baseUrl) },
            server: { host: '127.0.0.1', port: 0, hmr: false, watch: null } });
        await localVite.listen();
        const localOrigin = 'http://127.0.0.1:' + localVite.httpServer.address().port;
        env.runtime.config.clientOrigins.push(localOrigin);
        const localContext = await env.browser.newContext();
        const local = await localContext.newPage();
        local.on('pageerror', error => report.pageErrors.push(error.message));
        await local.goto(localOrigin + '/#/new_complaint?roomId=' + room);
        await expect(local.getByText('כניסה מקומית לתמר', { exact: true })).toBeVisible();
        assert.equal(await local.locator('.tamar-v22-app-viewport').count(), 0);
        await local.getByRole('textbox', { name: 'מספר אישי', exact: true }).fill(env.fixture.users.manager.personalNumber);
        await local.getByRole('button', { name: 'כניסה', exact: true }).click();
        const description = local.locator('[data-learning-anchor="form-description"]');
        await expect(description).toBeVisible();
        assert.ok(local.url().includes('#/new_complaint?'));
        await local.reload(); await expect(description).toBeVisible();
        record('LOCAL login and saved identity refresh retain requested hash');
        const field = name => local.locator('[data-inquiry-system-field="' + name + '"] input');
        await field('customerName').fill('לקוח בדיקת HashRouter');
        await field('customerId').fill('001234');
        await field('phone').fill('0501234567');
        await description.fill('פנייה לבדיקת ניתוב ועדכון בזמן אמת');
        await local.evaluate(async () => {
            const { useSessionStore } = await import('/src/store/session.store.js');
            window.hashSocketEvents = [];
            const { subscribeBoardRealtime } = await import('/src/features/tickets/boards/realtime/boardSocket.js');
            window.stopHashSocket = subscribeBoardRealtime({ roomId: useSessionStore.getState().selectedRoom.id,
                boardType: 'OPEN', onConnectionChange: connected => { window.hashSocketConnected = connected; },
                onInvalidate: event => window.hashSocketEvents.push(event) });
        });
        await expect.poll(() => local.evaluate(() => window.hashSocketConnected)).toBe(true);
        const created = local.waitForResponse(response => response.url().endsWith('/api/tickets') && response.request().method() === 'POST');
        await local.getByRole('button', { name: 'פרסם פנייה', exact: true }).click();
        const response = await created; assert.equal(response.status(), 201, await response.text());
        const ticket = (await response.json()).data;
        await expect.poll(() => local.evaluate(() => window.hashSocketEvents.includes('ticket:created'))).toBe(true);
        report.socketEvents = await local.evaluate(() => window.hashSocketEvents);
        await local.evaluate(async () => { const { useSessionStore } = await import('/src/store/session.store.js'); useSessionStore.getState().navigate('open_complaints'); });
        const detail = local.getByRole('button', { name: 'צפה בפנייה', exact: true });
        await expect(detail.first()).toBeVisible(); await detail.first().click();
        await expect(local.getByTestId('ticket-details-modal')).toBeVisible();
        await local.getByTestId('ticket-details-close').click();
        record('create inquiry, receive real Socket.IO invalidation, open existing inquiry');
        assert.deepEqual(report.pageErrors, []);
    } finally {
        await fs.writeFile(path.join(env.output, 'hashrouter-production-local-result.json'), JSON.stringify(report, null, 2));
        await localVite?.close();
        if (staticServer) await new Promise(resolve => staticServer.close(resolve));
        await env.close();
    }
}
run().catch(error => { console.error(error); process.exitCode = 1; });
