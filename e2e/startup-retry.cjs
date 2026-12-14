'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { startAcceptanceBrowser, navigate, expect, id } = require('./itzi/acceptance-browser-runtime.cjs');
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

async function run() {
    const report = { cases: [], pageErrors: [] };
    const env = await startAcceptanceBrowser({ configure: false, report });
    const target = env.origin + '/#/open_complaints?roomId=' + id(env.fixture.rooms[0]);
    const record = (name, detail = {}) => { report.cases.push({ name, ...detail }); console.log('PASS ' + name + ' ' + JSON.stringify(detail)); };
    const state = page => page.evaluate(async () => {
        const s = (await import('/src/store/session.store.js')).useSessionStore.getState();
        return { auth: s.authStatus, authorization: s.authorizationStatus, view: s.currentView, actor: s.currentUser?.id, refreshing: s.accessRefreshing };
    });
    try {
        async function recovery(name, outageMs, failure) {
            const { page } = await env.createPage({ go: false });
            const started = Date.now(), times = [];
            let firstRequestAt = null, failedAttempts = 0;
            let documents = 0;
            page.on('request', req => { if (req.isNavigationRequest() && req.frame() === page.mainFrame()) documents++; });
            await page.route('**/api/auth/me', async route => {
                firstRequestAt ??= Date.now();
                times.push(Date.now() - started);
                if (Date.now() - firstRequestAt < outageMs || (failure === 'timeout' && times.length === 1)) {
                    failedAttempts++;
                    if (failure === 'network') return route.abort('connectionrefused');
                    if (failure === 'timeout') { await sleep(17000); return route.abort().catch(() => {}); }
                    return route.fulfill({ status: 503, json: { success: false, error: { code: 'TEMPORARILY_UNAVAILABLE' } } });
                }
                return route.continue();
            });
            await page.goto(target);
            if (outageMs || failure === 'timeout') {
                await expect(page.getByText('בודק גישה לתמר…', { exact: true })).toBeVisible();
                await expect(page.locator('.tamar-v22-app-viewport')).toHaveCount(0);
            }
            await expect(page.locator('.tamar-v22-app-viewport')).toBeVisible({ timeout: outageMs + 45000 });
            assert.equal((await state(page)).view, 'open_complaints');
            assert.equal((await state(page)).authorization, 'AUTHORIZED');
            assert.ok(page.url().includes('#/open_complaints?'));
            assert.equal(documents, 1);
            if (outageMs || failure === 'timeout') assert.ok(failedAttempts > 0);
            for (let i = 1; i < times.length; i++) assert.ok(times[i] - times[i - 1] > 900, 'no tight retry loop');
            if (outageMs >= 180000) assert.ok(times.length > 15 && times.length < 30);
            await page.reload();
            await expect(page.locator('.tamar-v22-app-viewport')).toBeVisible();
            assert.equal((await state(page)).view, 'open_complaints');
            record(name, { outageMs, failedAttempts, attempts: times.length - 1, elapsedMs: Date.now() - started, times });
            await page.context().close();
        }
        await Promise.all([
            recovery('available on first entry + F5', 0, '503'),
            recovery('HTTP 503 then 200 automatically', 2500, '503'),
            recovery('network unavailable for 30 real seconds', 30000, 'network'),
            recovery('HTTP 503 for three real minutes', 180000, '503'),
            recovery('first authentication request times out', 0, 'timeout'),
            (async () => {
                for (const status of [401, 403]) {
                    const { page } = await env.createPage({ go: false }); let calls = 0;
                    await page.route('**/api/auth/me', route => { calls++; return route.fulfill({ status, json: { success: false, error: { code: status === 401 ? 'UNAUTHORIZED' : 'USER_DISABLED' } } }); });
                    await page.goto(target);
                    await expect(page.getByText('לא ניתן לפתוח את תמר', { exact: true })).toBeVisible();
                    await sleep(3500); assert.equal(calls, 1);
                    await expect(page.locator('.tamar-v22-app-viewport')).toHaveCount(0);
                    record('terminal HTTP ' + status + ' never retries or grants access');
                    await page.context().close();
                }
            })(),
            (async () => {
                const { page, context } = await env.createPage({ go: false });
                await context.addInitScript(() => { const sp = window.SP; delete window.SP; setTimeout(() => { window.SP = sp; }, 2500); });
                await page.goto(target);
                await expect(page.getByText('בודק גישה לתמר…', { exact: true })).toBeVisible();
                await expect(page.locator('.tamar-v22-app-viewport')).toBeVisible();
                record('late SharePoint JSOM bootstrap recovers without reload');
                await context.close();
            })(),
            (async () => {
                const { page } = await env.createPage();
                await navigate(page, 'new_complaint');
                const draft = page.locator('[data-learning-anchor="form-description"]');
                await draft.fill('טיוטה נשמרת בזמן התאוששות אוטומטית');
                let fail = true, calls = 0;
                await page.route('**/api/auth/me', route => { calls++; return fail ? route.fulfill({ status: 503, json: { success: false, error: { code: 'TEMPORARY' } } }) : route.continue(); });
                await page.evaluate(async () => { const { useSessionStore } = await import('/src/store/session.store.js'); void useSessionStore.getState().initializeRuntimeContext({ force: true, preserveAuthenticatedView: true }); });
                await expect.poll(() => calls).toBeGreaterThanOrEqual(3);
                await expect(draft).toHaveValue('טיוטה נשמרת בזמן התאוששות אוטומטית');
                await expect(page.getByText('בודק גישה לתמר…', { exact: true })).toHaveCount(0);
                assert.equal((await state(page)).authorization, 'AUTHORIZED');
                fail = false;
                await expect.poll(async () => (await state(page)).refreshing).toBe(false);
                await expect(draft).toHaveValue('טיוטה נשמרת בזמן התאוששות אוטומטית');
                record('background recovery preserves authorized form and draft');
                await page.context().close();
            })()
        ]);
        assert.deepEqual(report.pageErrors, []);
    } finally {
        fs.writeFileSync(path.join(env.output, 'startup-retry-result.json'), JSON.stringify(report, null, 2));
        await env.close();
    }
}
run().catch(error => { console.error(error); process.exitCode = 1; });
