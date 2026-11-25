'use strict';
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { WebSocket } = require('../../tamar-server/node_modules/ws');
const { startAcceptanceBrowser, expect, id, navigate } = require('../itzi/acceptance-browser-runtime.cjs');
const { login, createThroughUi, browserTransfer, browserClose, showTicket, screenshots, ownedTickets, log } = require('./browser.cjs');

const origin = 'http://127.0.0.1:5173';
const ownWebSocket = (route, target) => {
    const original = new URL(route.url());
    const backend = new URL(original.pathname + original.search, target);
    backend.protocol = 'ws:';
    const server = new WebSocket(backend, { origin });
    const pending = [];
    route.onMessage(message => {
        if (server.readyState === WebSocket.OPEN) server.send(message);
        else pending.push(message);
    });
    route.onClose(() => server.close());
    server.on('open', () => { for (const message of pending.splice(0)) server.send(message); });
    server.on('message', (data, binary) => route.send(binary ? data : data.toString()));
    server.on('error', () => route.close());
    server.on('close', () => route.close());
};

async function run() {
    const env = await startAcceptanceBrowser({ loginMode: 'LOCAL', configure: false,
        fixtureOptions: { roomFields: 'none', legacyActorTokens: false } });
    const reactErrors = [], pageErrors = [], dependencyPaths = new Map();
    let responses = 0;
    try {
        env.runtime.config.clientOrigins.push(origin);
        const live = await fetch(origin, { signal: AbortSignal.timeout(5000) });
        assert.ok(live.ok && (await live.text()).includes('/@vite/client'));
        const liveBrowser = {
            origin, fixture: env.fixture,
            async createPage(options) {
                const { page, context } = await env.createPage({ ...options, go: false });
                page.on('console', message => {
                    if (/Invalid hook call|Cannot read properties of null.*useRef|error occurred in the <HashRouter>/.test(message.text())) reactErrors.push(message.text());
                });
                page.on('pageerror', error => pageErrors.push(error.message));
                page.on('request', request => {
                    const url = new URL(request.url());
                    if (url.origin !== origin || !url.pathname.includes('/.vite/deps/')) return;
                    const variants = dependencyPaths.get(url.pathname) || new Set();
                    variants.add(url.search);
                    dependencyPaths.set(url.pathname, variants);
                });
                await context.route('**/*', async route => {
                    const url = new URL(route.request().url());
                    if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/socket.io/')) {
                        const redirected = new URL(url.pathname + url.search, env.runtime.baseUrl);
                        const response = await route.fetch({ url: redirected.href, maxRedirects: 0 });
                        responses++;
                        await route.fulfill({ response });
                    } else if (url.origin === origin) await route.continue();
                    else await route.abort();
                });
                await context.routeWebSocket(/\/socket\.io\//, route => ownWebSocket(route, env.runtime.baseUrl));
                return { page, context };
            }
        };
        const [room, destination] = env.fixture.rooms.map(id);
        const source = (await login(liveBrowser, 'manager', room)).page;
        const target = (await login(liveBrowser, 'destinationManager', destination)).page;
        const label = 'בדיקת localhost ' + randomUUID().slice(0, 6);
        const ticket = await createThroughUi(source, label, false, true);
        const stored = ownedTickets(env.fixture);
        assert.equal((await stored.find(ticket)).fieldValues.customerId, 'A012345678');
        await browserTransfer(source, target, ticket, destination);
        await browserClose(target, ticket, label + ' סגירה');
        await expect(await showTicket(target, ticket, 'closed')).toContainText(label);
        assert.equal((await stored.find(ticket)).status, 'CLOSED');
        await screenshots(target, 'live-5173-transferred-and-closed');
        const combined = await createThroughUi(source, label + ' פרסום וסגירה', true);
        assert.equal((await stored.find(combined)).status, 'CLOSED');
        await navigate(source, 'dashboard');
        for (let iteration = 0; iteration < 3; iteration++) {
            await source.reload({ waitUntil: 'domcontentloaded' });
            await expect(source.locator('.dashboard-page-v4b')).toBeVisible();
        }
        await screenshots(source, 'live-5173-dashboard-after-refresh');
        assert.deepEqual(reactErrors, []);
        assert.deepEqual(pageErrors, []);
        assert.ok(responses > 0 && dependencyPaths.size > 0);
        const duplicateVersions = [...dependencyPaths].filter(([_, variants]) =>
            [...variants].filter(variant => variant.startsWith('?v=')).length > 1).map(([name]) => name);
        assert.deepEqual(duplicateVersions, []);
        log('live-react-5173.passed', { origin, responses, reactErrors, pageErrors, duplicateVersions,
            reloads: 3, isolatedDatabase: true, dependencyUrls: [...dependencyPaths].map(([name, versions]) => [name, [...versions]]) });
    } finally { await env.close(); }
}

run().catch(error => { log('live-react-5173.failed', { message: error.message, stack: error.stack }); process.exitCode = 1; });
