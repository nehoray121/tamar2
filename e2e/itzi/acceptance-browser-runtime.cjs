'use strict';
// Real app/browser fixture. Only run inside the ownership-checked isolated Mongo runner.
const fs = require('node:fs'), path = require('node:path'), net = require('node:net');
const { pathToFileURL } = require('node:url');
const { chromium, expect: playwrightExpect } = require('@playwright/test');
const expect = playwrightExpect.configure({ timeout: 20000 });
const { connectTestDatabase, dropAndDisconnectTestDatabase } = require('../../tamar-server/tests/helpers/testDatabase.js');
const fixtureApi = require('./fixture.cjs');
const root = path.resolve(__dirname, '../..');
const ok = response => {
    if (![200, 201].includes(response.status)) throw Error(JSON.stringify({ status: response.status, body: response.body }));
    return response.data || response.body;
};
const freePort = () => new Promise(resolve => { const server = net.createServer(); server.listen(0, '127.0.0.1', () => { const port = server.address().port; server.close(() => resolve(port)); }); });
async function navigate(page, view) {
    const key = { new: 'new_complaint', open: 'open_complaints', closed: 'history', intake: 'intake_requests' }[view] || view;
    await page.evaluate(async value => { const { useSessionStore } = await import('/src/store/session.store.js'); useSessionStore.getState().navigate(value); }, key);
}
async function startAcceptanceBrowser({ output = process.env.TAMAR_ITZI_TEST_OUTPUT, fixtureOptions = {}, configure = true, report = {} } = {}) {
    if (!output || !process.env.TAMAR_TEST_OWNERSHIP) throw Error('Run through run-isolated.cjs only');
    let runtime, vite, io, browser;
    const close = async () => {
        await browser?.close(); await vite?.close();
        if (io) await new Promise(resolve => io.close(resolve));
        else if (runtime?.server?.listening) await new Promise(resolve => runtime.server.close(resolve));
        await dropAndDisconnectTestDatabase();
    };
    try {
        await connectTestDatabase(); runtime = await fixtureApi.application(); const fixture = await fixtureApi.createFixture(runtime, fixtureOptions);
        if (configure) ok(await fixtureApi.configure(runtime, fixture));
        const port = await freePort(), origin = `http://127.0.0.1:${port}`; runtime.config.clientOrigins.push(origin);
        io = require('../../tamar-server/src/infrastructure/socket/initializeSocket.js').initializeSocket({ httpServer: runtime.server, config: runtime.config, logger: runtime.logger, services: runtime.services });
        for (const publisher of [runtime.services.realtimePublisher, runtime.services.organizationRealtimePublisher, ...Object.entries(runtime.services.tickets).filter(([key]) => /realtimePublisher$/i.test(key)).map(([, value]) => value)]) publisher?.setIo?.(io);
        const { createServer } = await import(pathToFileURL(path.join(root, 'tamar-front/node_modules/vite/dist/node/index.js')).href);
        const { default: react } = require('../../scripts/frontend-dependencies.cjs')('@vitejs/plugin-react');
        vite = await createServer({ configFile: false, root: path.join(root, 'tamar-front'), envFile: false, cacheDir: path.join(output, 'vite-cache'), plugins: [react()],
            define: { 'import.meta.env.VITE_TAMAR_LOCAL_PERSONAL_NUMBER_LOGIN': '"false"', 'import.meta.env.VITE_API_BASE_URL': '""', 'import.meta.env.VITE_SOCKET_URL': '""' },
            server: { host: '127.0.0.1', port, strictPort: true, watch: { ignored: ['**/artifacts/**', '**/tamar-server/**'] }, proxy: { '/api': runtime.baseUrl, '/socket.io': { target: runtime.baseUrl, ws: true } } } });
        await vite.listen(); browser = await chromium.launch({ headless: true, channel: 'msedge' });
        report.browserVersion = browser.version(); report.origin = origin;
        async function createPage({ actor = 'manager', token = fixture.users[actor]?.token, theme = 'light', viewport = { width: 1440, height: 1000 }, roomId = fixtureApi.id(fixture.rooms[0]), go = true } = {}) {
            const context = await browser.newContext({ viewport, locale: 'he-IL' });
            await context.addInitScript(({ token, theme }) => { if (window !== window.top) return; window.__TAMAR_AUTH__ = { getAccessToken: async () => token }; localStorage.setItem('tamar-theme-preference', theme); }, { token, theme });
            const fonts = path.join(root, 'e2e/responsive-viewport/font-assets');
            if (fs.existsSync(path.join(fonts, 'fonts.css'))) {
                await context.route('https://fonts.googleapis.com/**', route => route.fulfill({ contentType: 'text/css', body: fs.readFileSync(path.join(fonts, 'fonts.css'), 'utf8').replaceAll('/__responsive-fonts/', origin + '/__responsive-fonts/') }));
                await context.route('**/__responsive-fonts/*.woff2', route => route.fulfill({ contentType: 'font/woff2', path: path.join(fonts, path.basename(new URL(route.request().url()).pathname)) }));
            }
            const page = await context.newPage(); page.setDefaultTimeout(20000);
            page.on('pageerror', error => (report.pageErrors ||= []).push(error.message));
            page.on('response', response => { const pathname = new URL(response.url()).pathname; if (pathname.startsWith('/api/')) (report.apiResponses ||= []).push({ path: pathname, method: response.request().method(), status: response.status() }); });
            if (go) { await page.goto(origin + '/?roomId=' + roomId, { waitUntil: 'domcontentloaded', timeout: 60000 }); await expect(page.locator('.dashboard-page-v4b')).toBeVisible({ timeout: 30000 }); }
            return { page, context };
        }
        return { runtime, fixture, origin, browser, io, createPage, close, output };
    } catch (error) { await close(); throw error; }
}
module.exports = { startAcceptanceBrowser, navigate, ok, expect, ...fixtureApi };
