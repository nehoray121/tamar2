'use strict';
// Real wall-clock browser test, synthetic records, ownership-checked Mongo only.
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { setTimeout: sleep } = require('node:timers/promises');
const { startAcceptanceBrowser, expect, navigate, id, ok, request } = require('./itzi/acceptance-browser-runtime.cjs');
const output = process.env.TAMAR_ITZI_TEST_OUTPUT;
const record = (event, data = {}) => {
    const row = { at: new Date().toISOString(), event, ...data };
    fs.appendFileSync(path.join(output, 'soak.jsonl'), JSON.stringify(row) + '\n');
    console.log(JSON.stringify(row));
};
async function main() {
    const report = {};
    const env = await startAcceptanceBrowser({ configure: false, report, browserPlugins: [{
        name: 'local-soak-fixture', config: () => ({ define: { 'import.meta.env.VITE_TAMAR_LOGIN_MODE': '"LOCAL"' } })
    }] });
    let connections = 0, disconnects = 0, peak = 0;
    env.io.on('connection', socket => {
        connections++; peak = Math.max(peak, env.io.of('/').sockets.size);
        socket.on('disconnect', () => { disconnects++; });
    });
    try {
        const roomId = id(env.fixture.rooms[0]);
        ok(await request(env.runtime, '/api/tickets', {
            personalNumber: env.fixture.users.manager.personalNumber,
            method: 'POST', body: { roomId, description: 'בדיקת תצוגה חיה מבודדת', subject: 'בדיקת יציבות', priority: 'LOW',
                fieldValues: require('../tamar-server/tests/helpers/ticketCustomerFields.js')() }
        }));
        const { page } = await env.createPage({ go: false });
        await page.goto(env.origin + '/#/dashboard?roomId=' + roomId);
        await page.locator('[name="local-development-personal-number"]').fill(env.fixture.users.manager.personalNumber);
        await page.getByRole('button', { name: 'כניסה', exact: true }).click();
        await expect(page.locator('.dashboard-page-v4b')).toBeVisible();
        await navigate(page, 'new');
        const draft = page.locator('[data-learning-anchor="form-description"]');
        await draft.fill('טיוטת בדיקת השהיה של יותר משתי דקות');
        const idle = Date.now();
        record('idle.started', { pid: process.pid, browser: report.browserVersion });
        if (!process.argv.includes('--live-only')) {
            while (Date.now() - idle < 131000) await sleep(Math.min(15000, 131000 - (Date.now() - idle)));
        }
        await navigate(page, 'dashboard');
        await expect(page.locator('.dashboard-page-v4b')).toBeVisible();
        await navigate(page, 'new');
        await expect(draft).toHaveValue('טיוטת בדיקת השהיה של יותר משתי דקות');
        await navigate(page, 'dashboard');
        record(process.argv.includes('--live-only') ? 'idle.previously-tested' : 'idle.passed', { elapsedMs: Date.now() - idle });
        await page.getByRole('button', { name: 'תצוגה רצה', exact: true }).click();
        const board = page.frameLocator('iframe').locator('#app');
        await expect(board).toBeVisible();
        await expect(page.locator('aside.tamar-v22-shell-sidebar')).toHaveCount(0);
        const started = Date.now();
        let previous = started, navigations = 0;
        // HashRouter changes are same-document navigations, not a page reload.
        page.on('request', req => { if (req.isNavigationRequest() && req.frame() === page.mainFrame()) navigations++; });
        await page.screenshot({ path: path.join(output, 'live-start.png') });
        record('live.started', { targetMs: 3600000, connections, disconnects, peak });
        while (Date.now() - started < 3600000) {
            await sleep(Math.min(15000, 3600000 - (Date.now() - started)));
            const now = Date.now();
            assert.ok(now - previous < 45000, 'Machine suspension invalidates uninterrupted duration');
            previous = now;
            await expect(board).toBeVisible();
            assert.equal((await fetch(env.runtime.baseUrl + '/api/health/ready')).status, 200);
            assert.equal(report.pageErrors?.length || 0, 0);
            assert.equal(env.io.of('/').sockets.size, 1);
            record('live.sample', { elapsedMs: now - started, connections, disconnects, peak, navigations,
                errors: report.pageErrors?.length || 0, apiResponses: report.apiResponses?.length || 0 });
        }
        assert.equal(navigations, 0); assert.equal(peak, 1);
        await page.screenshot({ path: path.join(output, 'live-end.png') });
        record('passed', { elapsedMs: Date.now() - started, connections, disconnects, peak, navigations, errors: report.pageErrors || [] });
    } finally { await env.close(); }
}
main().catch(error => { record('failed', { message: error.message, stack: error.stack }); process.exitCode = 1; });
