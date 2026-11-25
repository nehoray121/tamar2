'use strict';
const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const { startAcceptanceBrowser, expect, navigate, request, ok, id } = require('./acceptance-browser-runtime.cjs');
const output = process.env.TAMAR_ITZI_TEST_OUTPUT;
const report = { results: [], pageErrors: [], network: [] };
const check = (name, evidence = {}) => { report.results.push({ name, ...evidence }); console.log('PASS ' + name); };
const state = page => page.evaluate(async () => {
    const { useSessionStore } = await import('/src/store/session.store.js');
    const s = useSessionStore.getState();
    return { auth: s.authStatus, user: s.currentUser?.id, room: s.selectedRoom?.id, error: s.authError, view: s.currentView };
});
async function main() {
    const env = await startAcceptanceBrowser({ configure: false, report, fixtureOptions: { legacyActorTokens: false, roomFields: 'none' } });
    try {
        const roomId = id(env.fixture.rooms[0]);
        for (const delay of [1000, 3000, 5000, 10000, 30000]) {
            const { context, page } = await env.createPage({ actor: 'ordinary', go: false });
            try {
                await context.addInitScript(ms => {
                    window.__profileReady = false;
                    const ctx = window.SP.ClientContext.get_current();
                    ctx.executeQueryAsync = success => setTimeout(() => { window.__profileReady = true; success(); }, ms);
                }, delay);
                const requests = [];
                await page.exposeFunction('auditRequest', value => requests.push(value));
                await context.addInitScript(() => {
                    const original = window.fetch;
                    window.fetch = (...args) => {
                        const url = String(args[0]);
                        if (url.includes('/api/') && !url.includes('/api/health')) window.auditRequest({ path: new URL(url, location.href).pathname, profileReady: window.__profileReady });
                        return original(...args);
                    };
                });
                const began = Date.now();
                await page.goto(`${env.origin}/#/dashboard?roomId=${roomId}`);
                await expect(page.locator('.dashboard-page-v4b')).toBeVisible({ timeout: 50000 });
                assert.equal((await state(page)).user, env.fixture.users.ordinary.id);
                assert.ok(requests.length > 0);
                assert.ok(requests.every(req => req.profileReady), 'API request before SharePoint identity');
                await page.screenshot({ path: path.join(output, `delay-${delay}.png`) });
                check('SharePoint delay ' + delay + 'ms, no premature API', { elapsedMs: Date.now() - began, requests: requests.length });
            } finally { await context.close(); }
        }
        const { page, context } = await env.createPage({ actor: 'manager' });
        try {
            const calls = [];
            page.on('response', response => {
                const url = new URL(response.url());
                if (url.pathname.startsWith('/api/')) calls.push({ path: url.pathname + url.search, method: response.request().method(), status: response.status() });
            });
            await page.goto(`${env.origin}/#/open_complaints?roomId=${roomId}`);
            await expect(page.getByTestId('board-list')).toBeVisible().catch(async () => {
                assert.equal((await state(page)).view, 'open_complaints');
            });
            await navigate(page, 'dashboard');
            await page.goBack();
            await page.waitForFunction(() => location.hash.startsWith('#/open_complaints'));
            assert.equal((await state(page)).user, env.fixture.users.manager.id);
            await page.goForward();
            await expect(page.locator('.dashboard-page-v4b')).toBeVisible();
            await page.reload();
            await expect(page.locator('.dashboard-page-v4b')).toBeVisible();
            const cdp = await context.newCDPSession(page);
            await cdp.send('Network.setCacheDisabled', { cacheDisabled: true });
            await page.reload();
            await expect(page.locator('.dashboard-page-v4b')).toBeVisible();
            await cdp.detach();
            check('hash direct link, back/forward, reload, cache-disabled reload');

            const tab = await context.newPage();
            await tab.goto(`${env.origin}/#/dashboard?roomId=${roomId}`);
            await expect(tab.locator('.dashboard-page-v4b')).toBeVisible();
            assert.equal((await state(tab)).user, env.fixture.users.manager.id);
            await tab.close();
            const other = await env.createPage({ actor: 'ordinary' });
            assert.equal((await state(other.page)).user, env.fixture.users.ordinary.id);
            assert.equal((await state(page)).user, env.fixture.users.manager.id);
            await other.context.close();
            check('same-session tabs and independent users retain their identities');

            await context.setOffline(true);
            await page.evaluate(async () => {
                const { useSessionStore } = await import('/src/store/session.store.js');
                window.__recovery = useSessionStore.getState().initializeRuntimeContext({ force: true, preserveAuthenticatedView: true });
            });
            await new Promise(resolve => setTimeout(resolve, 1500));
            assert.equal((await state(page)).user, env.fixture.users.manager.id);
            await context.setOffline(false);
            await page.evaluate(() => window.__recovery);
            assert.equal((await state(page)).auth, 'authenticated');
            check('offline background identity discovery recovers without changing actor');

            let attempts = 0;
            await page.route('**/api/auth/me', route => {
                attempts++;
                return route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ success: false, error: { code: 'SERVICE_UNAVAILABLE' } }) });
            });
            await page.reload();
            await expect(page.getByRole('button', { name: 'ניסיון נוסף', exact: true })).toBeVisible({ timeout: 45000 });
            assert.equal(attempts, 5);
            await page.screenshot({ path: path.join(output, 'bounded-retry.png') });
            await page.unroute('**/api/auth/me');
            await page.getByRole('button', { name: 'ניסיון נוסף', exact: true }).click();
            await expect(page.locator('.dashboard-page-v4b')).toBeVisible();
            check('five transient failures expose retry UI and explicit retry succeeds', { attempts });
            report.network.push(...calls);
        } finally { await context.close(); }

        const managerNumber = env.fixture.users.manager.personalNumber;
        const superNumber = env.fixture.users.super.personalNumber;
        const actor = number => request(env.runtime, '/api/auth/me', { personalNumber: number, method: 'POST', body: { personalNumber: number } });
        const claimed = ok(await actor(superNumber));
        assert.equal(claimed.user.id, env.fixture.users.super.id);
        assert.equal(claimed.capabilities.manageSystem, true);
        report.securityFinding = { severity: 'CRITICAL', status: 'OPEN', code: 'CLIENT_ASSERTED_IDENTITY_IMPERSONATION',
            reproduced: true, result: 'A direct HTTP caller selects the existing super-admin account using its personal-number header/body. No SharePoint proof is required.' };
        check('security finding reproduced: client-asserted identity permits account impersonation', { status: 200 });
        const mismatch = await request(env.runtime, '/api/auth/me', { personalNumber: managerNumber, method: 'POST', body: { personalNumber: superNumber } });
        assert.equal(mismatch.status, 403);
        check('header/body mismatch denied', { status: 403 });
        const disabledUser = require('../../tamar-server/src/modules/users/models/User.js');
        await disabledUser.updateOne({ _id: env.fixture.users.ordinary.id }, { $set: { isActive: false } });
        assert.equal((await actor(env.fixture.users.ordinary.personalNumber)).status, 403);
        await disabledUser.deleteOne({ _id: env.fixture.users.ordinary.id });
        assert.equal(ok(await actor(env.fixture.users.ordinary.personalNumber)).status, 'ACCESS_REQUIRED');
        const forbidden = await request(env.runtime, `/api/settings/rooms/${id(env.fixture.graphs[1].rooms[0])}`, { personalNumber: managerNumber });
        assert.ok([403, 404].includes(forbidden.status));
        check('disabled/deleted account and foreign room cannot retain application access');
        assert.deepEqual(report.pageErrors, []);
        report.passed = true;
    } finally { await env.close(); }
}
main().catch(error => { report.error = error.stack; process.exitCode = 1; console.error(error); })
    .finally(() => fs.writeFileSync(path.join(output, 'full-auth-edge.json'), JSON.stringify(report, null, 2)));
