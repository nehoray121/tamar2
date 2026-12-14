'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { startAcceptanceBrowser, expect, id, navigateThroughSidebar } = require('../itzi/acceptance-browser-runtime.cjs');
const customerFields = require('../../tamar-server/tests/helpers/ticketCustomerFields.js');

const output = process.env.TAMAR_ITZI_TEST_OUTPUT;
if (!output || !process.env.TAMAR_TEST_OWNERSHIP) throw Error('Run through the owned MongoDB runner');
const report = { identityAssurance: 'client-asserted', organizationalSharePoint: 'untested', checks: [], pageErrors: [] };
const personalNumber = '0012345';
const unknownNumber = '0099999';

// The installation owns this callback. Supply synthetic JSOM to exercise the product path.
const historicalFlow = {
    name: 'sharepoint-history-fixture',
    apply: 'serve',
    enforce: 'pre',
    transform(_code, filename) {
        const file = filename.replaceAll('\\', '/').split('?')[0];
        if (file.endsWith('/features/auth/sharepoint/sharePointCurrentUser.js')) {
            return `
                export async function getSharePointCurrentUser() {
                    const context = SP.ClientContext.get_current();
                    const profile = new SP.UserProfiles.PeopleManager(context).getMyProperties();
                    context.load(profile);
                    await new Promise((resolve, reject) => context.executeQueryAsync(resolve, reject));
                    const properties = profile.get_userProfileProperties();
                    return { personalNumber: properties.UserName, displayName: properties.PreferredName };
                }
            `;
        }
    }
};

const check = name => {
    report.checks.push(name);
    console.log('PASS ' + name);
};
const responseFor = (page, pathname, method) => page.waitForResponse(response =>
    new URL(response.url()).pathname === pathname && response.request().method() === method);
const dashboard = page => page.locator('.dashboard-page-v4b');

async function open(env, actor) {
    const { page, context } = await env.createPage({ actor, go: false });
    const auth = responseFor(page, '/api/auth/me', 'POST');
    await page.goto(env.origin + '/#/dashboard?roomId=' + id(env.fixture.rooms[0]), { waitUntil: 'domcontentloaded' });
    return { page, context, response: await auth };
}

async function main() {
    const env = await startAcceptanceBrowser({
        report, authMode: 'sharepoint_personal_number', loginMode: 'PROD', configure: false,
        browserPlugins: [historicalFlow], fixtureOptions: { roomFields: 'none', legacyActorTokens: false }
    });
    try {
        const { ordinary, super: admin } = env.fixture.users;
        const [firstRoom, secondRoom] = env.fixture.rooms;
        const User = require('../../tamar-server/src/modules/users/models/User.js');
        await User.updateOne({ _id: ordinary.user._id }, { $set: { personalNumber } });
        ordinary.personalNumber = personalNumber;
        env.fixture.users.unknown = { personalNumber: unknownNumber };

        const { page, response } = await open(env, 'ordinary');
        assert.equal(response.status(), 200);
        assert.deepEqual(response.request().postDataJSON(), { personalNumber });
        assert.equal(response.request().headers()['x-tamar-personal-number'], undefined);
        const { data } = await response.json();
        assert.equal(data.identityAssurance, 'client-asserted');
        assert.equal(data.authenticationMode, 'sharepoint_personal_number');
        assert.equal(data.user.id, ordinary.id);
        assert.equal(data.capabilities.manageSystem, false);
        assert.deepEqual(data.effectiveAccess.roomIds, [id(firstRoom)]);
        assert.deepEqual(data.effectiveAccess.environmentIds, [id(env.fixture.environment)]);
        assert.deepEqual(data.effectiveAccess.subEnvironmentIds, [id(env.fixture.subEnvironment)]);
        await expect(dashboard(page)).toBeVisible();
        await expect(page.locator('[name="local-development-personal-number"]')).toHaveCount(0);
        const rechecked = responseFor(page, '/api/auth/me', 'POST');
        await page.reload({ waitUntil: 'domcontentloaded' });
        assert.equal((await (await rechecked).json()).data.user.id, ordinary.id);
        await expect(dashboard(page)).toBeVisible();
        check('Automatic SharePoint-style entry and reload preserve the exact personal number and scoped access');

        const manager = await open(env, 'super');
        assert.equal((await manager.response.json()).data.capabilities.manageSystem, true);
        await expect(dashboard(manager.page)).toBeVisible();
        check('Ordinary user and administrator receive different stored scope and capabilities');

        for (const [actor, role, canEnterOtherRoom] of [
            ['manager', 'ROOM_MANAGER', false],
            ['environmentAdmin', 'ENVIRONMENT_ADMIN', true]
        ]) {
            const { page: actorPage, context, response: actorResponse } = await open(env, actor);
            try {
                const { data: state } = await actorResponse.json();
                assert.equal(state.status, 'AUTHORIZED');
                assert.equal(state.user.id, env.fixture.users[actor].id);
                assert.ok(state.memberships.some(membership => membership.role === role));
                assert.equal(state.effectiveAccess.roomIds.includes(id(secondRoom)), canEnterOtherRoom);
                assert.equal(state.capabilities.reviewAccessRequests, true);
                await expect(dashboard(actorPage)).toBeVisible();
                check(role + ' receives the expected room scope and access-review capability');
            } finally {
                await context.close();
            }
        }

        const ordinarySockets = () => [...env.io.sockets.sockets.values()].filter(socket =>
            socket.data.userId === ordinary.id && socket.rooms.has('room:' + id(firstRoom)));
        await expect.poll(() => ordinarySockets().length).toBe(1);
        assert.ok(ordinarySockets().every(socket => !socket.rooms.has('room:' + id(secondRoom))));
        const updates = [];
        manager.page.on('websocket', socket => socket.on('framereceived', frame => {
            if (String(frame.payload).includes('ticket:created')) updates.push(String(frame.payload));
        }));
        await manager.page.reload({ waitUntil: 'domcontentloaded' });
        await expect(dashboard(manager.page)).toBeVisible();
        await expect.poll(() => [...env.io.sockets.sockets.values()].some(socket => socket.data.userId === admin.id)).toBe(true);
        const dismiss = page.getByRole('button', { name: 'לא, תודה', exact: true });
        if (await dismiss.isVisible()) await dismiss.click();
        await navigateThroughSidebar(page, 'new');
        const fields = customerFields();
        for (const name of ['customerId', 'phone', 'customerName']) {
            await page.locator(`[data-inquiry-system-field="${name}"] input`).fill(fields[name]);
        }
        await page.locator('[data-learning-anchor="form-description"]').fill('בדיקה מקומית של תמר');
        const published = responseFor(page, '/api/tickets', 'POST');
        await page.getByRole('button', { name: 'פרסם פנייה', exact: true }).click();
        const created = await published;
        assert.equal(created.status(), 201);
        const ticket = (await created.json()).data;
        assert.equal(ticket.creator.id, ordinary.id);
        await expect.poll(() => updates.some(frame => frame.includes(ticket.id))).toBe(true);
        check('REST publishes a ticket and the other browser receives it over Socket.IO');

        const missing = await open(env, 'unknown');
        const missingState = (await missing.response.json()).data;
        assert.equal(missingState.status, 'ACCESS_REQUIRED');
        assert.equal(missingState.reason, 'USER_NOT_PROVISIONED');
        await expect(missing.page.getByTestId('application-access-gate')).toBeVisible();
        await expect(dashboard(missing.page)).toHaveCount(0);
        assert.equal(await env.runtime.services.userRepository.findByPersonalNumber(unknownNumber), null);
        check('An unknown profile opens the access request gate without creating an account');
        assert.deepEqual(report.pageErrors, []);
        report.passed = true;
    } finally {
        await env.close();
    }
}

main().catch(error => {
    report.error = error.stack;
    console.error(error);
    process.exitCode = 1;
}).finally(() => fs.writeFileSync(path.join(output, 'sharepoint-history-browser.json'), JSON.stringify(report, null, 2)));
