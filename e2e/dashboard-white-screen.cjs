'use strict';

// Run only with e2e/itzi/run-isolated.cjs. --soak keeps the same LOCAL page for 15 minutes.
const fs = require('node:fs');
const path = require('node:path');
const net = require('node:net');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const { setTimeout: sleep } = require('node:timers/promises');
const { startAcceptanceBrowser, expect, navigate, request, ok, id } = require('./itzi/acceptance-browser-runtime.cjs');
const { startIsolatedServer } = require('../tamar-server/tests/helpers/isolatedServer.cjs');
const customerFields = require('../tamar-server/tests/helpers/ticketCustomerFields.js');
const output = process.env.TAMAR_ITZI_TEST_OUTPUT;
const record = (event, detail = {}) => {
    const line = JSON.stringify({ at: new Date().toISOString(), event, ...detail });
    fs.appendFileSync(path.join(output, 'dashboard.jsonl'), line + '\n');
    console.log(line);
};
const safePath = url => new URL(url).pathname.replace(/[a-f0-9]{24}/g, ':id');

async function run() {
    const probe = net.createServer().listen(0, '127.0.0.1');
    await once(probe, 'listening');
    const port = probe.address().port;
    await new Promise(resolve => probe.close(resolve));
    const api = 'http://127.0.0.1:' + port;
    const env = await startAcceptanceBrowser({
        configure: false, browserApiOrigin: api,
        browserPlugins: [{ name: 'local-login-fixture', config() {
            return { define: { 'import.meta.env.VITE_TAMAR_LOGIN_MODE': JSON.stringify('LOCAL') } };
        } }]
    });
    const room = id(env.fixture.rooms[0]);
    const call = (url, options = {}, actor = 'super') => request({ ...env.runtime, baseUrl: api }, url, {
        personalNumber: env.fixture.users[actor].personalNumber, ...options
    });
    let child, exited, starts = 0, activeSockets = new Map(), maxPerAccount = 0;
    const errors = [];
    async function start() {
        child = startIsolatedServer({
            NODE_ENV: 'test', PORT: String(port), MONGODB_DATABASE: 'tamar_management', MONGODB_URI: process.env.TEST_MONGODB_URI,
            LOG_LEVEL: 'info', CLIENT_ORIGINS: env.origin, AUTH_MODE: 'personal_number',
            IDENTITY_SIGNING_KEY: env.runtime.config.auth.identitySigningKey, ITZI_ENABLED: 'true'
        });
        exited = once(child, 'close');
        const lines = require('node:readline').createInterface({ input: child.stdout });
        // Store event kinds and process state, never credentials, bodies or actor identifiers.
        lines.on('line', line => {
            let entry;
            try { entry = JSON.parse(line); } catch { return; }
            if (entry.message === 'socket.connected') {
                const sockets = activeSockets.get(entry.userId) || new Set();
                sockets.add(entry.socketId); activeSockets.set(entry.userId, sockets);
                maxPerAccount = Math.max(maxPerAccount, sockets.size);
            }
            if (entry.message === 'socket.disconnected') activeSockets.get(entry.userId)?.delete(entry.socketId);
            fs.appendFileSync(path.join(output, 'server.jsonl'), JSON.stringify({
                at: entry.timestamp, level: entry.level, event: entry.message, pid: child?.pid,
                status: entry.status, activeSockets: [...activeSockets.values()].reduce((n, set) => n + set.size, 0)
            }) + '\n');
        });
        await expect.poll(async () => {
            if (child.exitCode !== null) throw Error('Test server exited ' + child.exitCode);
            try { return (await fetch(api + '/api/health/ready')).status; } catch { return 0; }
        }).toBe(200);
        record('server.ready', { port, pid: child.pid, starts: ++starts });
    }
    async function stop() {
        if (!child) return;
        const pid = child.pid;
        if (child.connected) child.send({ type: 'system:smoke-shutdown' });
        const [code] = await exited;
        child = null; activeSockets.clear();
        record('server.stopped', { pid, code });
        assert.equal(code, 0);
        await assert.rejects(fetch(api + '/api/health/ready'), error => error.cause?.code === 'ECONNREFUSED');
    }
    const shell = page => page.locator('.tamar-v22-app-viewport');
    const dashboard = page => page.locator('.dashboard-page-v4b');
    const errorPanel = page => page.locator('.dashboard-error-v4b');
    async function login(actor = 'super') {
        const { page, context } = await env.createPage({ actor, go: false });
        page.on('pageerror', error => { errors.push(error.message); record('page.error', { name: error.name, message: error.message }); });
        page.on('response', response => {
            if (new URL(response.url()).pathname.startsWith('/api/')) record('http', {
                path: safePath(response.url()), status: response.status(), method: response.request().method()
            });
        });
        page.on('requestfailed', req => record('request.failed', { path: safePath(req.url()), error: req.failure()?.errorText }));
        await page.goto(env.origin + '/?roomId=' + room);
        await page.locator('[name="local-development-personal-number"]').fill(env.fixture.users[actor].personalNumber);
        await page.getByRole('button', { name: 'כניסה', exact: true }).click();
        await expect(dashboard(page)).toBeVisible();
        return { page, context };
    }
    const session = page => page.evaluate(async () => {
        const state = (await import('/src/store/session.store.js')).useSessionStore.getState();
        return { user: state.currentUser?.id, room: state.selectedRoom?.id, environment: state.selectedEnvironment?.id,
            auth: state.authStatus, access: state.authorizationStatus };
    });
    async function checkpoint(page, started, label) {
        await page.getByRole('button', { name: 'דשבורד', exact: true }).click();
        await expect(dashboard(page)).toBeVisible();
        await expect(shell(page)).toBeVisible();
        assert.equal((await session(page)).access, 'AUTHORIZED');
        assert.equal(errors.length, 0);
        record('checkpoint', { label, elapsedMs: Date.now() - started, pid: child.pid, maxPerAccount });
        await page.screenshot({ path: path.join(output, label + '.png') });
        await navigate(page, 'new');
    }

    try {
        await start();
        ok(await call('/api/tickets', { method: 'POST', body: {
            roomId: room, subject: 'בדיקת יציבות דאשבורד', description: 'נתוני בדיקה מבודדים', priority: 'HIGH', fieldValues: customerFields()
        } }));
        const { page, context } = await login();
        const started = Date.now();
        const identity = await session(page);
        await navigate(page, 'new');
        const draft = page.locator('[data-learning-anchor="form-description"]');
        await draft.fill('טיוטה נשמרת לאורך בדיקת הדאשבורד');
        if (process.argv.includes('--soak')) {
            const other = await context.newPage();
            await other.bringToFront();
            const checkpoints = [130000, 300000, 600000, 900000];
            let lastSample = Date.now();
            for (const target of checkpoints) {
                while (Date.now() - started < target) {
                    await sleep(Math.min(15000, target - (Date.now() - started)));
                    const now = Date.now();
                    assert.ok(now - lastSample < 45000, 'Machine suspended during real-time verification');
                    lastSample = now;
                    assert.equal(child.exitCode, null);
                    record('time.sample', { elapsedMs: now - started, pid: child.pid });
                    if (target === 600000) {
                        await navigate(page, 'open'); await expect(page.getByTestId('board-item-row').first()).toBeVisible();
                        await navigate(page, 'new'); await expect(draft).toHaveValue('טיוטה נשמרת לאורך בדיקת הדאשבורד');
                    }
                }
                await page.bringToFront();
                await checkpoint(page, started, 'minute-' + Math.floor(target / 60000));
                await expect(draft).toHaveValue('טיוטה נשמרת לאורך בדיקת הדאשבורד');
                assert.deepEqual(await session(page), identity);
                await other.bringToFront();
            }
            await other.close();
        } else {
            await sleep(3000);
            await checkpoint(page, started, 'short-navigation');
        }
        record('timed.navigation.complete', { elapsedMs: Date.now() - started });

        // First load failures must be terminal, visible and retryable.
        for (const failure of ['http503', 'invalid-data', 'hanging']) {
            await navigate(page, 'open');
            const handler = async route => {
                if (failure === 'http503') return route.fulfill({ status: 503, json: { success: false, error: { code: 'TEST_UNAVAILABLE' } } });
                if (failure === 'invalid-data') return route.fulfill({ status: 200, json: { success: true, data: { trend: [] } } });
                // Hold until the client deadline cancels it. The route is released after the assertion.
            };
            await page.route('**/api/dashboard?*', handler);
            await navigate(page, 'dashboard');
            await expect(errorPanel(page)).toBeVisible({ timeout: 22000 });
            await expect(shell(page)).toBeVisible();
            assert.deepEqual(await session(page), identity);
            await page.unroute('**/api/dashboard?*', handler);
            await errorPanel(page).getByRole('button', { name: 'נסה שוב', exact: true }).click();
            await expect(dashboard(page)).toBeVisible();
            record('failure.recovered', { failure });
        }

        // Both a mounted dashboard and an entry while the API has no listener.
        for (const timing of ['while-open', 'during-entry']) {
            if (timing === 'during-entry') {
                await navigate(page, 'new');
                await expect(draft).toHaveValue('טיוטה נשמרת לאורך בדיקת הדאשבורד');
            }
            await stop();
            if (timing === 'during-entry') {
                await expect(draft).toHaveValue('טיוטה נשמרת לאורך בדיקת הדאשבורד');
                await navigate(page, 'dashboard');
                await expect(errorPanel(page)).toBeVisible();
            }
            await expect(page.getByTestId('server-connection')).toContainText('החיבור לשרת נותק', { timeout: 45000 });
            await expect(shell(page)).toBeVisible();
            assert.deepEqual(await session(page), identity);
            const accessCheck = page.waitForResponse(r => r.url().endsWith('/api/auth/me') && r.status() === 200, { timeout: 85000 });
            await start();
            await expect(dashboard(page)).toBeVisible({ timeout: 45000 });
            await expect(page.getByTestId('server-connection')).toHaveCount(0, { timeout: 45000 });
            await accessCheck;
            await navigate(page, 'new'); await expect(draft).toHaveValue('טיוטה נשמרת לאורך בדיקת הדאשבורד');
            await navigate(page, 'dashboard');
            record('restart.recovered', { timing });
        }
        await context.setOffline(true);
        await navigate(page, 'open'); await navigate(page, 'dashboard');
        await expect(errorPanel(page)).toBeVisible();
        await context.setOffline(false);
        await expect(dashboard(page)).toBeVisible({ timeout: 45000 });
        assert.deepEqual(await session(page), identity);
        record('network.recovered');

        await page.evaluate(async roomId => {
            const store = (await import('/src/store/session.store.js')).useSessionStore;
            await store.getState().selectRoom(store.getState().organizationHierarchy.rooms.find(room => room.id === roomId));
        }, id(env.fixture.rooms[1]));
        await expect(dashboard(page)).toBeVisible();
        await expect(page.locator('[data-learning-anchor="dashboard-header"]')).toContainText('0 פניות');
        const next = env.fixture.graphs[1];
        await page.evaluate(async ({ environmentId, roomId }) => {
            const store = (await import('/src/store/session.store.js')).useSessionStore;
            store.getState().confirmEnvironment(store.getState().organizationHierarchy.environments.find(item => item.id === environmentId));
            await store.getState().selectRoom(store.getState().organizationHierarchy.rooms.find(item => item.id === roomId));
        }, { environmentId: id(next.environment), roomId: id(next.rooms[0]) });
        await expect(dashboard(page)).toBeVisible();
        assert.equal((await session(page)).environment, id(next.environment));
        record('scope.empty-dashboard');

        const restricted = await login('manager');
        const membership = (await env.runtime.services.membershipRepository.findActiveByUserId(env.fixture.users.manager.id))[0];
        await env.runtime.services.membershipRepository.revoke(membership._id, {
            revokedBy: env.fixture.users.super.id, revocationReason: 'isolated test'
        });
        await expect.poll(async () => (await session(restricted.page)).access, { timeout: 85000 }).not.toBe('AUTHORIZED');
        await expect(shell(restricted.page)).toHaveCount(0);
        assert.equal((await call('/api/dashboard?roomId=' + room, {}, 'manager')).status, 403);
        await page.getByRole('button', { name: 'איפוס התחברות מקומית', exact: true }).click();
        await expect(page.getByRole('heading', { name: 'כניסה מקומית לתמר', exact: true })).toBeVisible();
        await page.reload();
        await expect(page.getByRole('heading', { name: 'כניסה מקומית לתמר', exact: true })).toBeVisible();
        assert.equal(errors.length, 0);
        assert.equal(maxPerAccount, 1);
        record('passed', { elapsedMs: Date.now() - started, starts, maxPerAccount, logout: true, revocation: true });
    } finally {
        try { await stop(); } finally { await env.close(); }
    }
}
run().catch(error => { console.error(error); process.exitCode = 1; });
