'use strict';

const assert = require('node:assert/strict');
const path = require('node:path');
const { startAcceptanceBrowser, navigate, expect, request, id } = require('./acceptance-browser-runtime.cjs');

async function main() {
    const report = { pageErrors: [] };
    const env = await startAcceptanceBrowser({ report, loginMode: 'LOCAL', configure: false, fixtureOptions: { roomFields: 'none' } });
    try {
        const { runtime, fixture: f } = env;
        const firstRoom = id(f.rooms[0]);
        const secondRoom = id(f.rooms[1]);
        const personalNumber = '0000415678';
        const { page: sourcePage } = await env.createPage({ actor: 'manager', roomId: firstRoom });
        await navigate(sourcePage, 'user_management');
        await sourcePage.getByRole('button', { name: 'צור משתמש חדש', exact: true }).click();
        const sourceForm = sourcePage.getByRole('form', { name: 'יצירת משתמש חדש' });
        await sourceForm.getByRole('textbox', { name: 'מספר אישי', exact: true }).fill(personalNumber);
        await sourceForm.getByRole('textbox', { name: 'שם מלא' }).fill('משתמש קיים Audit');
        const creation = sourcePage.waitForResponse(response => response.request().method() === 'POST'
            && new URL(response.url()).pathname === '/api/users');
        await sourceForm.getByRole('button', { name: 'צור משתמש', exact: true }).click();
        const created = await creation;
        assert.equal(created.status(), 201, await created.text());
        const first = await created.json();
        assert.deepEqual(first.data.memberships.map(m => m.roomId), [firstRoom]);

        const { page } = await env.createPage({ actor: 'destinationManager', roomId: secondRoom,
            viewport: { width: 390, height: 844 } });
        await navigate(page, 'user_management');
        const search = page.waitForResponse(response => {
            const url = new URL(response.url());
            return url.pathname === '/api/users' && url.searchParams.get('search') === personalNumber;
        });
        await page.getByRole('textbox', { name: 'חיפוש לפי שם או מספר אישי', exact: true }).fill(personalNumber);
        await page.getByRole('button', { name: 'חפש', exact: true }).click();
        assert.deepEqual((await (await search).json()).data.items, []);
        await page.getByRole('button', { name: 'צור משתמש חדש', exact: true }).click();
        const form = page.getByRole('form', { name: 'יצירת משתמש חדש' });
        await expect(form.getByRole('textbox', { name: 'מספר אישי', exact: true })).toHaveValue(personalNumber);
        await expect(form.getByRole('textbox', { name: 'שם מלא' })).toHaveValue('');
        const assign = form.getByRole('button', { name: 'שייך משתמש קיים לחדר', exact: true });
        const write = page.waitForResponse(response => response.request().method() === 'POST'
            && new URL(response.url()).pathname === '/api/users/room-memberships');
        await page.evaluate(() => document.fonts.ready.then(() => true));
        await expect(assign).toBeVisible();
        await page.screenshot({ path: path.join(env.output, 'membership-after-mobile.png') });
        await assign.focus();
        await assign.press('Enter');
        const response = await write;
        assert.equal(response.status(), 200, await response.text());
        const { data } = await response.json();
        assert.equal(data.id, first.data.id);
        assert.deepEqual(data.memberships.map(m => m.roomId), [secondRoom]);
        assert.deepEqual(data.assignments, []);
        assert.equal(data.primaryRole, 'ROOM_USER');
        assert.equal(data.primaryScope.roomId, secondRoom);
        assert.ok(!JSON.stringify(data).includes(firstRoom));
        await expect(form).toBeHidden();
        await expect(page.getByText(first.data.displayName, { exact: true }).first()).toBeVisible();

        const promote = await request(runtime, `/api/users/${first.data.id}/memberships`, {
            method: 'POST', personalNumber: f.users.environmentAdmin.personalNumber,
            body: { role: 'ROOM_MANAGER', scope: {
                scopeType: 'ROOM', scopeId: secondRoom, roomId: secondRoom, systemId: id(f.system),
                environmentId: id(f.environment), subEnvironmentId: id(f.subEnvironment)
            } }
        });
        assert.equal(promote.status, 200, JSON.stringify(promote.body));
        f.users.existing = { id: first.data.id, personalNumber };
        const { page: memberPage } = await env.createPage({ actor: 'existing', roomId: firstRoom, theme: 'dark' });
        const settings = memberPage.locator('aside nav').getByRole('button', { name: 'הגדרות מערכת', exact: true });
        await expect(settings).toHaveCount(0);
        const currentUrl = new URL(memberPage.url());
        currentUrl.hash = currentUrl.hash.replace('/dashboard', '/settings');
        await memberPage.goto(currentUrl.href);
        await expect(memberPage.getByText('משתמש חדר רגיל אינו רשאי לשנות את הגדרות החדר.', { exact: true })).toBeVisible();
        await expect(memberPage.locator('.tamar-settings-page')).toHaveCount(0);
        await memberPage.getByRole('button', { name: 'חזרה לבחירת חדרים', exact: true }).click();
        const destination = memberPage.getByTestId('organization-entity-card').filter({
            has: memberPage.getByRole('heading', { name: f.rooms[1].name, exact: true })
        });
        await destination.getByTestId('organization-entity-open').click();
        await memberPage.waitForURL(url => url.hash.includes('/dashboard') && url.hash.includes(secondRoom));
        await memberPage.reload();
        await expect(memberPage.locator('.dashboard-page-v4b')).toBeVisible();
        assert.ok(memberPage.url().includes(secondRoom));
        await expect(settings).toBeVisible();

        const { page: adminPage } = await env.createPage({ actor: 'super', roomId: firstRoom, theme: 'dark' });
        await navigate(adminPage, 'user_management');
        await adminPage.getByRole('button', { name: 'צור משתמש חדש', exact: true }).click();
        const adminForm = adminPage.getByRole('form', { name: 'יצירת משתמש חדש' });
        await adminForm.getByRole('textbox', { name: 'מספר אישי', exact: true }).fill(personalNumber);
        await adminForm.getByRole('combobox', { name: /^רמת הרשאה/ }).selectOption('ROOM_USER');
        const otherEnvironment = f.graphs[1];
        const thirdRoom = id(otherEnvironment.rooms[0]);
        await adminForm.getByRole('combobox', { name: /^סביבה/ }).selectOption(id(otherEnvironment.environment));
        await adminForm.getByRole('combobox', { name: /^חדר/ }).selectOption(thirdRoom);
        const crossEnvironmentWrite = adminPage.waitForResponse(result => result.request().method() === 'POST'
            && new URL(result.url()).pathname === '/api/users/room-memberships');
        await adminForm.getByRole('button', { name: 'שייך משתמש קיים לחדר', exact: true }).click();
        const addedAcrossEnvironments = await crossEnvironmentWrite;
        assert.equal(addedAcrossEnvironments.status(), 200, await addedAcrossEnvironments.text());
        const expanded = (await addedAcrossEnvironments.json()).data;
        assert.equal(expanded.id, first.data.id);
        assert.deepEqual([...new Set(expanded.memberships.map(m => m.roomId))].sort(), [firstRoom, secondRoom, thirdRoom].sort());
        assert.deepEqual(report.pageErrors, []);
        console.log(JSON.stringify({ passed: true, created: 201, attached: 200, roomsVisibleInNewSession: 2,
            roomSwitchRetainedOnReload: true, roomScopedSettings: true, deniedDirectSettingsRoute: true, crossEnvironmentAssignment: true,
            browser: report.browserVersion, node: process.version }));
    } finally { await env.close(); }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
