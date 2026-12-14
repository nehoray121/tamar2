'use strict';
const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict');
const api = { ...require('./acceptance-browser-runtime.cjs'), ...require('./windows-fixture.cjs') };
const User = require('../../tamar-server/src/modules/users/models/User.js');
const report = { tests: [], pageErrors: [], apiResponses: [] };
let env, activePage;
async function main() {
    env = await api.startAcceptanceBrowser({ report, windowsOnly: true, loginMode: 'LOCAL' });
    const { runtime, fixture: f } = env;
    const requester = { claimedPersonalNumber: '0000000712', displayName: 'פונה ITZ ללא חשבון בתמר', phone: '0501234567' };
    assert.equal(await User.countDocuments({ personalNumber: requester.claimedPersonalNumber }), 0);
    api.ok(await api.ingest(runtime, f, api.body(f, { requester, subject: 'בדיקת זהות פונה חיצוני' })));
    const { page, context } = await env.createPage({ actor: 'manager', go: false });
    activePage = page;
    page.on('console', message => { if (message.type() === 'error') (report.consoleErrors ||= []).push(message.text()); });
    page.on('requestfailed', request => (report.failedRequests ||= []).push({ url: request.url(), error: request.failure()?.errorText }));
    await context.route('**/*', route => ['127.0.0.1', 'localhost'].includes(new URL(route.request().url()).hostname) ? route.continue() : route.abort());
    await page.goto(env.origin + '/#/dashboard?roomId=' + api.id(f.rooms[0]));
    await page.locator('[name="local-development-personal-number"]').fill(f.users.manager.personalNumber);
    await page.getByRole('button', { name: 'כניסה', exact: true }).click();
    await api.expect(page.locator('.dashboard-page-v4b')).toBeVisible();
    const tour = page.getByRole('button', { name: 'לא, תודה', exact: true });
    if (await tour.isVisible()) await tour.click();
    await api.navigate(page, 'intake');
    await page.getByTestId('board-item-row').filter({ hasText: 'בדיקת זהות פונה חיצוני' }).getByRole('button', { name: 'בדיקת בקשה', exact: true }).click();
    const dialog = page.getByTestId('intake-review-dialog');
    await api.expect(dialog).toBeVisible();
    for (const value of Object.values(requester)) await api.expect.poll(() => dialog.locator('input:visible').evaluateAll((nodes, text) => nodes.some(node => node.value === text), value)).toBe(true);
    assert.deepEqual(report.pageErrors, []);
    await page.screenshot({ path: path.join(env.output, 'external-requester-review.png'), fullPage: true });
    report.tests.push({ name: 'External requester code/name/phone visible in actual review dialog without a Tamar account', status: 'PASS' });
}
main().catch(async error => { report.tests.push({ name: 'Requester browser', status: 'FAIL', error: error.stack }); process.exitCode = 1; console.error(error);
    if (activePage) { report.failureText = await activePage.locator('body').innerText().catch(() => ''); await activePage.screenshot({ path: path.join(env.output, 'failure.png'), fullPage: true }).catch(() => {}); }
}).finally(async () => {
    fs.writeFileSync(path.join(process.env.TAMAR_ITZI_TEST_OUTPUT, 'authentication-browser-report.json'), JSON.stringify(report, null, 2));
    console.log(JSON.stringify({ pass: report.tests.filter(t => t.status === 'PASS').length, fail: report.tests.filter(t => t.status === 'FAIL').length }));
    await env?.close();
});
