'use strict';
const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict');
const api = require('./acceptance-browser-runtime.cjs');
const { TEMPLATE } = require('../../tamar-server/src/modules/itzi/managedFields.js');
const report = { tests: [], pageErrors: [], apiResponses: [] };
let env;
async function main() {
    env = await api.startAcceptanceBrowser({ fixtureOptions: { roomFields: 'none' }, configure: false, report });
    const { runtime, fixture: f } = env;
    const { page, context } = await env.createPage({ actor: 'super', go: false });
    await context.route('**/*', route => {
        const url = new URL(route.request().url());
        return ['127.0.0.1', 'localhost'].includes(url.hostname) ? route.continue() : route.abort();
    });
    await page.goto(env.origin + '/?roomId=' + api.id(f.rooms[0]));
    await api.expect(page.locator('.dashboard-page-v4b')).toBeVisible();
    async function open() {
        await api.navigate(page, 'super_admin');
        await page.getByRole('button', { name: 'מבנה ארגוני', exact: true }).click();
        await page.getByRole('button').filter({ hasText: f.environment.name }).first().click();
        await api.expect(page.getByTestId('itzi-environment-settings')).toBeVisible();
    }
    await open();
    const panel = page.getByTestId('itzi-environment-settings');
    await panel.getByLabel('תת־סביבת קליטה IT-Zi').selectOption(api.id(f.subEnvironment));
    await panel.getByLabel('חדר קליטה IT-Zi').selectOption(api.id(f.rooms[0]));
    await api.expect(panel.getByText(/אין שדה מתאים/)).toHaveCount(4);
    await panel.getByRole('button', { name: 'שמירת יעד קליטה', exact: true }).click();
    await api.expect(panel.getByText('היעד נשמר. הבקשות ממתינות להשלמת המיפוי ואינן מוכנות לאישור.')).toBeVisible();
    const unready = api.ok(await api.ingest(runtime, f)); assert.equal(unready.routeStatus, 'NEEDS_CONFIGURATION');
    report.tests.push({ name: 'Missing mappings are explicit; destination remains unready', status: 'PASS' });
    await page.screenshot({ path: path.join(env.output, 'p0-unmapped.png'), fullPage: true });

    const url = '/api/settings/rooms/' + api.id(f.rooms[0]);
    const old = api.ok(await api.request(runtime, url, { token: f.users.super.token }));
    assert.equal(old.value.fields.length, 0);
    const fields = TEMPLATE.map((t, i) => ({ id: 'existing-' + i, name: 'שדה חדר קיים ' + i, type: t.type, maxLength: t.maxLength,
        required: false, active: true, visible: true, showInDetails: true, showInNewInquiry: true, group: 'room', scope: 'room', width: 'חצי רוחב' }));
    const before = api.ok(await api.request(runtime, url, { token: f.users.super.token, method: 'PUT', headers: { 'If-Match': String(old.version) }, body: { value: { ...old.value, fields } } }));
    await page.reload(); await open();
    for (const [i, t] of TEMPLATE.entries()) await panel.getByLabel('מיפוי ' + t.sourceKey, { exact: true }).selectOption('existing-' + i);
    await panel.getByRole('button', { name: 'שמירת יעד קליטה', exact: true }).click();
    await api.expect(panel.getByText('מוכן', { exact: true })).toBeVisible();
    const after = api.ok(await api.request(runtime, url, { token: f.users.super.token }));
    assert.deepEqual(after.value, before.value); assert.equal(after.version, before.version);
    const receipt = api.ok(await api.request(runtime, '/api/integrations/itzi/v2/intake-requests/' + unready.intakeRequestId, { credential: f.credential }));
    assert.equal(receipt.routeStatus, 'RESOLVED');
    report.tests.push({ name: 'Explicit selection persists; field definitions and layout do not change', status: 'PASS' });
    await page.screenshot({ path: path.join(env.output, 'p0-mapped.png'), fullPage: true });
    await page.reload(); await open();
    for (const [i, t] of TEMPLATE.entries()) await api.expect(panel.getByLabel('מיפוי ' + t.sourceKey, { exact: true })).toHaveValue('existing-' + i);
    assert.deepEqual(report.pageErrors, []);
    report.tests.push({ name: 'Reload retains all four mappings; no browser exceptions', status: 'PASS' });
}
main().catch(error => { report.tests.push({ name: 'P0 browser', status: 'FAIL', error: error.stack }); process.exitCode = 1; console.error(error); }).finally(async () => {
    fs.writeFileSync(path.join(process.env.TAMAR_ITZI_TEST_OUTPUT, 'p0-browser-report.json'), JSON.stringify(report, null, 2));
    console.log(JSON.stringify({ pass: report.tests.filter(t => t.status === 'PASS').length, fail: report.tests.filter(t => t.status === 'FAIL').length }));
    await env?.close();
});
