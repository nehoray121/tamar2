'use strict';
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { startProductionBrowser } = require('./itzi/production-browser-runtime.cjs');
const { expect } = require('./itzi/acceptance-browser-runtime.cjs');
(async () => {
    const report = {};
    const env = await startProductionBrowser({ configure: false, report });
    const result = { built: true, cases: [] };
    try {
        const { page } = await env.createPage();
        const dashboard = page.locator('.dashboard-page-v4b');
        await expect(dashboard).toBeVisible();
        for (const kind of ['unavailable', 'incomplete', 'render-failure']) {
            await page.getByRole('button', { name: 'פניות פתוחות', exact: true }).click();
            const handler = route => kind === 'unavailable'
                ? route.fulfill({ status: 503, json: { success: false, error: { code: 'TEST_UNAVAILABLE' } } })
                : route.fulfill({ status: 200, json: { success: true, data: kind === 'incomplete' ? { trend: [] } : {
                    metrics: { total: 1 }, trend: [], priorityData: [{ key: 'HIGH', value: 1, label: { invalid: true } }]
                } } });
            await page.route('**/api/dashboard?*', handler);
            await page.getByRole('button', { name: 'דשבורד', exact: true }).click();
            const error = page.locator('.dashboard-error-v4b');
            await expect(error).toBeVisible();
            await expect(page.locator('.tamar-v22-app-viewport')).toBeVisible();
            await expect(error).toContainText(kind === 'render-failure' ? 'לא ניתן להציג' : 'לא ניתן לטעון');
            await page.unroute('**/api/dashboard?*', handler);
            await error.getByRole('button', { name: 'נסה שוב', exact: true }).click();
            await expect(dashboard).toBeVisible();
            result.cases.push({ kind, shellPreserved: true, retry: true });
        }
        await page.screenshot({ path: path.join(env.output, 'production-dashboard.png') });
        // React's caught render failure is expected only in the explicit boundary scenario.
        assert.ok((report.pageErrors || []).every(message => message.includes('replace')));
        fs.writeFileSync(path.join(env.output, 'production-result.json'), JSON.stringify(result, null, 2));
        console.log(JSON.stringify(result));
    } finally { await env.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });