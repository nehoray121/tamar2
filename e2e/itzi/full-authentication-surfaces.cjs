'use strict';
const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict');
const { startAcceptanceBrowser, expect, navigate, id } = require('./acceptance-browser-runtime.cjs');
const output = process.env.TAMAR_ITZI_TEST_OUTPUT;
const report = { pageErrors: [], surfaces: [], credentialViolations: [], deniedReads: [] };
async function main() {
    const env = await startAcceptanceBrowser({ configure: false, report, fixtureOptions: { roomFields: 'none', legacyActorTokens: false } });
    try {
        for (const actor of ['ordinary', 'manager', 'subAdmin', 'environmentAdmin', 'super']) {
            const { page, context } = await env.createPage({ actor });
            try {
                page.on('request', req => {
                    const pathname = new URL(req.url()).pathname;
                    if (!pathname.startsWith('/api/') || pathname.startsWith('/api/health')) return;
                    const h = req.headers();
                    const number = h['x-tamar-personal-number-encoded'] ? decodeURIComponent(h['x-tamar-personal-number-encoded']) : h['x-tamar-personal-number'];
                    if (number !== env.fixture.users[actor].personalNumber) report.credentialViolations.push({ actor, pathname });
                });
                const views = ['dashboard', 'open', 'history', 'my_tasks', 'external', 'new'];
                if (actor !== 'ordinary') views.push('settings', 'user_management');
                for (const view of views) {
                    await navigate(page, view);
                    const approved = { open: 'open_complaints', new: 'new_complaint' }[view] || view;
                    await page.waitForFunction(async expected => {
                        const s = (await import('/src/store/session.store.js')).useSessionStore.getState();
                        return s.authStatus === 'authenticated' && s.authorizationStatus === 'AUTHORIZED' && s.currentView === expected;
                    }, approved);
                    await expect(page.locator('main').first()).toBeVisible();
                    if (view === 'settings') {
                        for (const tab of ['הגדרות פנייה', 'הגדרות תצוגה', 'הגדרות כלליות']) {
                            await page.getByRole('button', { name: tab, exact: true }).click();
                            await expect(page.locator('.tamar-settings-content')).toBeVisible();
                            report.surfaces.push({ actor, view: 'settings', tab, action: 'opened' });
                        }
                    }
                    report.surfaces.push({ actor, view, action: 'rendered', buttons: await page.getByRole('button').count() });
                    await page.screenshot({ path: path.join(output, `${actor}-${view}.png`) });
                }
                if (actor === 'super') {
                    for (const tab of ['overview', 'operations', 'organization', 'users', 'control', 'audit']) {
                        await page.goto(`${env.origin}/#/super-admin/${tab}`);
                        await expect(page.locator('nav[aria-label="טאבי מרכז שליטה"]')).toBeVisible();
                        assert.equal(await page.locator('nav[aria-label="טאבי מרכז שליטה"] button[aria-current="page"]').count(), 1);
                        report.surfaces.push({ actor, view: 'super_admin', tab, action: 'opened' });
                        await page.screenshot({ path: path.join(output, `super-${tab}.png`) });
                    }
                }
                console.log('PASS surfaces ' + actor);
            } catch (error) {
                await page.screenshot({ path: path.join(output, `${actor}-surface-failure.png`) }).catch(() => {});
                fs.writeFileSync(path.join(output, `${actor}-surface-failure.txt`), await page.locator('body').ariaSnapshot());
                throw error;
            } finally { await context.close(); }
        }
        assert.deepEqual(report.pageErrors, []); assert.deepEqual(report.credentialViolations, []);
        report.passed = true;
    } finally { await env.close(); }
}
main().catch(error => { report.error = error.stack; process.exitCode = 1; console.error(error); })
    .finally(() => fs.writeFileSync(path.join(output, 'full-auth-surfaces.json'), JSON.stringify(report, null, 2)));
