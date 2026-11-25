'use strict';
const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict');
const { startAcceptanceBrowser, expect, id } = require('./acceptance-browser-runtime.cjs');
const output = process.env.TAMAR_ITZI_TEST_OUTPUT, report = { pageErrors: [], results: [] };
const actorState = page => page.evaluate(async () => {
    const s = (await import('/src/store/session.store.js')).useSessionStore.getState();
    return { user: s.currentUser?.id, auth: s.authStatus, access: s.authorizationStatus };
});
async function main() {
    const env = await startAcceptanceBrowser({ loginMode: 'LOCAL', configure: false, report, fixtureOptions: { legacyActorTokens: false, roomFields: 'none' } });
    try {
        const { page, context } = await env.createPage({ go: false });
        await context.addInitScript(() => {
            if (!localStorage.getItem('audit:stale-seeded')) {
                localStorage.setItem('tamar:local-personal-number:v2', JSON.stringify({ contextKey: 'old-server-and-mode', personalNumber: 'obsolete-synthetic-identity' }));
                localStorage.setItem('audit:stale-seeded', '1');
            }
        });
        await page.goto(`${env.origin}/#/dashboard?roomId=${id(env.fixture.rooms[0])}`);
        const input = page.locator('[name="local-development-personal-number"]');
        await expect(input).toBeVisible();
        assert.notEqual((await actorState(page)).access, 'AUTHORIZED');
        await input.fill(env.fixture.users.ordinary.personalNumber);
        await page.getByRole('button', { name: 'כניסה', exact: true }).click();
        await expect(page.locator('.dashboard-page-v4b')).toBeVisible();
        assert.equal((await actorState(page)).user, env.fixture.users.ordinary.id);
        report.results.push('A stale LOCAL identity for a different API/mode never gains application access');
        // A new tab shares the confirmed candidate, but validates access itself.
        const tab = await context.newPage();
        await tab.goto(`${env.origin}/#/dashboard?roomId=${id(env.fixture.rooms[0])}`);
        await expect(tab.locator('.dashboard-page-v4b')).toBeVisible();
        assert.equal((await actorState(tab)).user, env.fixture.users.ordinary.id);
        report.results.push('A second LOCAL tab performs automatic access validation for the confirmed user');
        await page.evaluate(async number => {
            await (await import('/src/store/session.store.js')).useSessionStore.getState().loginLocally(number);
        }, env.fixture.users.manager.personalNumber);
        for (const target of [page, tab]) {
            await target.waitForFunction(async userId => {
                const s = (await import('/src/store/session.store.js')).useSessionStore.getState();
                return s.currentUser?.id === userId && s.authorizationStatus === 'AUTHORIZED';
            }, env.fixture.users.manager.id);
        }
        await tab.screenshot({ path: path.join(output, 'local-tabs-current-actor.png') });
        report.results.push('LOCAL actor change fences old context and revalidates the new account in both tabs');
        assert.deepEqual(report.pageErrors, []); report.passed = true;
    } finally { await env.close(); }
}
main().catch(error => { report.error = error.stack; process.exitCode = 1; console.error(error); })
    .finally(() => fs.writeFileSync(path.join(output, 'full-auth-local-tabs.json'), JSON.stringify(report, null, 2)));
