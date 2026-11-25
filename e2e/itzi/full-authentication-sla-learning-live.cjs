'use strict';
const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict');
const { startAcceptanceBrowser, expect, navigate, id } = require('./acceptance-browser-runtime.cjs');
const output = process.env.TAMAR_ITZI_TEST_OUTPUT, report = { pageErrors: [], results: [] };
async function main() {
    const env = await startAcceptanceBrowser({ configure: false, report, fixtureOptions: { roomFields: 'none', legacyActorTokens: false } });
    try {
        const { page } = await env.createPage({ actor: 'manager' });
        await navigate(page, 'settings');
        await page.getByRole('button', { name: 'הגדרות כלליות', exact: true }).click();
        const sla = page.getByTestId('sla-settings-card');
        await expect(sla.getByTestId('sla-field-choice')).toBeEnabled();
        await sla.getByTestId('sla-field-choice').selectOption('priority');
        const values = sla.locator('input[type="number"]');
        assert.ok(await values.count() >= 3);
        for (const value of await values.all()) await value.fill('4');
        const [preview] = await Promise.all([
            page.waitForResponse(response => new URL(response.url()).pathname.endsWith('/preview') && response.request().method() === 'POST'),
            sla.getByRole('button', { name: 'תצוגה מקדימה', exact: true }).click()
        ]);
        assert.equal(preview.status(), 200);
        await expect(sla.getByTestId('sla-policy-preview')).toBeVisible();
        await sla.getByTestId('sla-policy-preview').getByRole('checkbox').check();
        const [activated] = await Promise.all([
            page.waitForResponse(response => new URL(response.url()).pathname === `/api/sla/rooms/${id(env.fixture.rooms[0])}` && response.request().method() === 'PUT'),
            sla.getByRole('button', { name: 'הפעלת מדיניות', exact: true }).click()
        ]);
        assert.equal(activated.status(), 200);
        assert.equal(activated.request().headers()['x-tamar-personal-number'], env.fixture.users.manager.personalNumber);
        await page.screenshot({ path: path.join(output, 'sla-activated.png') });
        report.results.push('Manager previews, confirms and activates a synthetic SLA rule with current identity');
        await navigate(page, 'dashboard');
        await page.locator('[data-learning-anchor="nav-learning"]').click();
        const tour = page.getByTestId('learning-tour');
        await expect(tour).toBeVisible();
        const [progress] = await Promise.all([
            page.waitForResponse(response => new URL(response.url()).pathname === '/api/learning/tour/progress' && response.request().method() === 'PUT'),
            tour.getByRole('button', { name: 'הבא', exact: false }).click()
        ]);
        assert.equal(progress.status(), 200);
        assert.equal(progress.request().headers()['x-tamar-personal-number'], env.fixture.users.manager.personalNumber);
        await page.screenshot({ path: path.join(output, 'learning-progress-saved.png') });
        await page.keyboard.press('Escape');
        await expect(tour).toHaveCount(0);
        report.results.push('Training opens and saves progress through authenticated PUT');
        await navigate(page, 'dashboard');
        await page.getByRole('button', { name: 'תצוגה רצה', exact: true }).click();
        const frame = page.frameLocator('iframe[title="לוח פניות — תצוגה רצה"]');
        await expect(frame.locator('body')).toBeVisible();
        await page.evaluate(async () => {
            await (await import('/src/store/session.store.js')).useSessionStore.getState().initializeRuntimeContext({ preserveAuthenticatedView: true });
        });
        await expect(frame.locator('body')).toBeVisible();
        const user = await page.evaluate(async () => (await import('/src/store/session.store.js')).useSessionStore.getState().currentUser.id);
        assert.equal(user, env.fixture.users.manager.id);
        await page.screenshot({ path: path.join(output, 'live-display-after-access-refresh.png') });
        report.results.push('Live/TV iframe remains visible after background access refresh with the same actor');
        assert.deepEqual(report.pageErrors, []); report.passed = true;
    } catch (error) {
        for (const context of env.browser.contexts()) for (const page of context.pages()) {
            await page.screenshot({ path: path.join(output, 'sla-learning-live-failure.png') }).catch(() => {});
            fs.writeFileSync(path.join(output, 'sla-learning-live-failure.txt'), await page.locator('body').ariaSnapshot().catch(() => ''));
        }
        throw error;
    } finally { await env.close(); }
}
main().catch(error => { report.error = error.stack; process.exitCode = 1; console.error(error); })
    .finally(() => fs.writeFileSync(path.join(output, 'full-auth-sla-learning-live.json'), JSON.stringify(report, null, 2)));
