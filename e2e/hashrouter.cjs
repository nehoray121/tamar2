'use strict';
// Real Chromium + the real API against a fresh, ownership-checked database.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { startAcceptanceBrowser, navigate, expect, id } = require('./itzi/acceptance-browser-runtime.cjs');

async function run() {
    const report = { cases: [], pageErrors: [], consoleErrors: [] };
    const env = await startAcceptanceBrowser({ report });
    const record = name => { report.cases.push(name); console.log('PASS ' + name); };
    const state = page => page.evaluate(async () => {
        const s = (await import('/src/store/session.store.js')).useSessionStore.getState();
        return { view: s.currentView, room: s.selectedRoom?.id, authorization: s.authorizationStatus, pending: s.roomAccessPending };
    });
    const ready = async (page, view) => {
        await expect.poll(async () => (await state(page)).view).toBe(view);
        await expect.poll(async () => (await state(page)).pending).toBe(false);
        await expect(page.locator('.tamar-v22-app-viewport')).toBeVisible();
    };
    try {
        const room = id(env.fixture.rooms[0]);
        const legacy = await env.createPage({ actor: 'super', go: false });
        let initialAuthCalls = 0;
        legacy.page.on('request', request => { if (new URL(request.url()).pathname === '/api/auth/me') initialAuthCalls++; });
        await legacy.page.goto(env.origin + '/?roomId=' + room);
        await ready(legacy.page, 'dashboard');
        assert.equal(initialAuthCalls, 1, 'canonicalizing a legacy entry must not duplicate authentication');
        assert.ok(legacy.page.url().includes('#/dashboard?'));
        await legacy.context.close();
        record('legacy entry converts to hash with exactly one auth request');
        const { page } = await env.createPage({ actor: 'super', go: false });
        page.on('console', message => { if (message.type() === 'error') report.consoleErrors.push(message.text()); });
        let documents = 0;
        page.on('request', request => { if (request.isNavigationRequest() && request.frame() === page.mainFrame()) documents++; });
        await page.goto(env.origin + '/?hostQuery=preserved#/open_complaints?roomId=' + room + '&filter=%D7%A9%D7%9C%D7%95%D7%9D');
        await ready(page, 'open_complaints');
        assert.equal(new URL(page.url()).search, '?hostQuery=preserved');
        assert.equal(new URLSearchParams(page.url().split('?').slice(2).join('?')).get('filter'), 'שלום');
        record('direct hash before PROD JSOM identity + real server authorization; host/query preserved');
        for (const view of ['dashboard', 'open_complaints', 'history', 'my_tasks', 'external', 'intake_requests', 'settings', 'user_management', 'access_requests', 'new_complaint']) {
            const before = documents;
            await navigate(page, view); await ready(page, view);
            assert.equal(new URL(page.url()).hash.split('?')[0], '#/' + view);
            assert.equal(documents, before, 'internal navigation cannot reload the document');
            await page.reload(); await ready(page, view);
            record('navigate + refresh ' + view);
        }
        const description = page.locator('[data-learning-anchor="form-description"]');
        await description.fill('טיוטת רגרסיה לניתוב');
        await page.reload(); await ready(page, 'new_complaint');
        await expect(description).toHaveValue('טיוטת רגרסיה לניתוב');
        await navigate(page, 'open_complaints'); await ready(page, 'open_complaints');
        await page.goBack(); await ready(page, 'new_complaint');
        await expect(description).toHaveValue('טיוטת רגרסיה לניתוב');
        await page.goForward(); await ready(page, 'open_complaints');
        record('Back/Forward and form draft survive refresh/unmount');

        // A deferred draft decision must roll back the history cursor, not
        // replace its entry (which destroys Forward). Exercise the real bridge.
        await navigate(page, 'settings'); await ready(page, 'settings');
        const settingsUrl = page.url();
        await page.evaluate(async () => {
            const { registerSettingsNavigationGuard } = await import('/src/features/settings/services/settingsNavigationGuard.js');
            window.releaseHashGuard = registerSettingsNavigationGuard(action => new Promise(resolve => {
                window.resolveHashGuard = allow => { window.releaseHashGuard(); resolve(allow ? action() : false); };
            }));
        });
        await page.goBack();
        await expect.poll(() => page.url()).toBe(settingsUrl);
        assert.equal((await state(page)).view, 'settings');
        await page.evaluate(() => window.resolveHashGuard(false));
        await page.goBack(); await ready(page, 'open_complaints');
        await page.goForward(); await ready(page, 'settings');
        record('cancel guarded Back preserves Forward history');
        await page.evaluate(async () => {
            const { registerSettingsNavigationGuard } = await import('/src/features/settings/services/settingsNavigationGuard.js');
            window.releaseHashGuard = registerSettingsNavigationGuard(action => new Promise(resolve => {
                window.resolveHashGuard = () => { window.releaseHashGuard(); resolve(action()); };
            }));
        });
        await page.goBack(); await expect.poll(() => page.url()).toBe(settingsUrl);
        await page.evaluate(() => window.resolveHashGuard());
        await ready(page, 'open_complaints');
        await page.goForward(); await ready(page, 'settings');
        record('approve guarded Back resumes original destination');

        await navigate(page, 'new_complaint'); await ready(page, 'new_complaint');
        await expect(description).toHaveValue('טיוטת רגרסיה לניתוב');
        const otherRoom = id(env.fixture.rooms[1]);
        for (const selected of [otherRoom, room]) {
            await page.evaluate(async roomId => {
                const { useSessionStore } = await import('/src/store/session.store.js');
                const s = useSessionStore.getState();
                await s.selectRoom(s.organizationHierarchy.rooms.find(room => room.id === roomId));
            }, selected);
            await ready(page, 'dashboard');
            assert.equal((await state(page)).room, selected);
            await navigate(page, 'new_complaint'); await ready(page, 'new_complaint');
            await expect(description).toHaveValue('טיוטת רגרסיה לניתוב');
        }
        record('switch authorized rooms and return without losing the form draft');

        await navigate(page, 'super_admin'); await ready(page, 'super_admin');
        for (const tab of ['overview', 'organization', 'users', 'control', 'audit', 'operations']) {
            await page.evaluate(({ tab, environment }) => { window.location.hash = '/super-admin/' + tab + '?environment=' + environment + '&extra=kept'; }, { tab, environment: id(env.fixture.environment) });
            await ready(page, 'super_admin');
            const { assertTab, tabs } = require('./remaining-audit.cjs');
            await assertTab(page, tabs.find(item => item[0] === tab));
            await page.reload(); await ready(page, 'super_admin');
            await assertTab(page, tabs.find(item => item[0] === tab));
            assert.ok(page.url().includes('#/super-admin/' + tab));
        }
        record('all control-center hash tabs refresh');
        await page.goto(env.origin + '/#/dashboard?roomId=' + room + '&display=live');
        await ready(page, 'dashboard');
        await expect(page.frameLocator('.tamar-live-board-frame').locator('.tamar-dashboard-mode-switch button[aria-pressed="true"]').first()).toHaveText('תצוגה רצה');
        await page.reload(); await ready(page, 'dashboard');
        await expect(page.frameLocator('.tamar-live-board-frame').locator('.tamar-dashboard-mode-switch button[aria-pressed="true"]').first()).toHaveText('תצוגה רצה');
        record('large-screen live dashboard direct link + refresh');

        const ordinary = await env.createPage({ actor: 'ordinary', go: false });
        ordinary.page.on('console', message => { if (message.type() === 'error') report.consoleErrors.push(message.text()); });
        await ordinary.page.goto(env.origin + '/#/settings?roomId=' + room);
        await ready(ordinary.page, 'settings');
        await expect(ordinary.page.getByText('משתמש חדר רגיל אינו רשאי לשנות את הגדרות החדר.')).toBeVisible();
        await ordinary.page.goto(env.origin + '/#/super-admin/overview');
        await ready(ordinary.page, 'super_admin');
        await expect(ordinary.page.getByText('מרכז השליטה זמין למנהלי־על בלבד.')).toBeVisible();
        record('ordinary user cannot render settings or control center');

        await page.goto(env.origin + '/#/unknown-route?roomId=' + room);
        await ready(page, 'hierarchy');
        assert.equal(new URL(page.url()).hash.split('?')[0], '#/');
        await page.goto(env.origin + '/#/settings?roomId=' + '0'.repeat(24));
        await ready(page, 'hierarchy');
        assert.equal((await state(page)).room, undefined);
        record('unknown and inaccessible room links safely canonicalized');
        assert.deepEqual(report.pageErrors, []);
        assert.deepEqual(report.consoleErrors.filter(message => !message.startsWith('Failed to load resource:')), []);
        record('no uncaught browser errors');
    } finally {
        fs.writeFileSync(path.join(env.output, 'hashrouter-result.json'), JSON.stringify(report, null, 2));
        await env.close();
    }
}
run().catch(error => { console.error(error); process.exitCode = 1; });
