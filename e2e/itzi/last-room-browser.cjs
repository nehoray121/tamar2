'use strict';

const assert = require('node:assert/strict');
const { fork } = require('node:child_process');
const { once } = require('node:events');
const fs = require('node:fs/promises');
const path = require('node:path');
const { chromium } = require('@playwright/test');
const { startAcceptanceBrowser, application, request, expect, ok, id } = require('./acceptance-browser-runtime.cjs');
const { startProductionBrowser } = require('./production-browser-runtime.cjs');
const { dismissTamarWelcome, selectTransferDestination } = require('../inquiry-ui/transfer-destination.cjs');
const { modelForEnvironment } = require('../../tamar-server/src/infrastructure/database/modelFactory.js');
const customerFields = require('../../tamar-server/tests/helpers/ticketCustomerFields.js');
const { getAuthKeys } = require('../../tamar-server/tests/helpers/authFixture.js');

const mode = process.argv[2];
assert.ok(['LOCAL', 'PROD'].includes(mode));
const isProd = mode === 'PROD';
const output = process.env.TAMAR_ITZI_TEST_OUTPUT;
const report = { mode, checks: [], pageErrors: [] };
const roomKey = actor => 'tamar:last-room:v1:' + actor.personalNumber;
const card = (page, node) => page.locator(`[data-testid="organization-entity-card"][data-entity-id="${id(node)}"]`);
const open = (page, room) => card(page, room).getByTestId('organization-entity-open').click();
const environments = page => page.getByRole('dialog', { name: 'בחירת סביבה' });
const numberInput = page => page.locator('[name="local-development-personal-number"]');
const loginForm = async (page, actor) => {
    await numberInput(page).fill(actor.personalNumber);
    await page.getByRole('button', { name: 'כניסה', exact: true }).click();
};
const stored = (page, actor) => page.evaluate(key => JSON.parse(localStorage.getItem(key)), roomKey(actor));
const overwrite = (page, actor, value) => page.evaluate(({ key, value }) => {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
}, { key: roomKey(actor), value });
const preference = (actor, room, parent = room.subEnvironmentId) => ({
    personalNumber: actor.personalNumber, environmentId: id(room.environmentId), subEnvironmentId: id(parent), roomId: id(room)
});

async function main() {
    const authMode = isProd ? 'access_token' : 'personal_number';
    const start = isProd ? startProductionBrowser : startAcceptanceBrowser;
    const env = await start({
        loginMode: mode, authMode, configure: false, report, fixtureOptions: { roomFields: 'none' },
        async transformProductionSource(buildRoot) {
            // Swap the adapter's dependency in the temporary build only.
            // The owner-provided integration file is copied without edits.
            const folder = path.join(buildRoot, 'src/features/auth/sharepoint');
            const adapter = path.join(folder, 'sharePointProfile.js');
            await fs.writeFile(path.join(folder, 'fixtureSharePointEntry.js'),
                'export async function getSharePointCurrentUser() { return { personalNumber: await window.fixtureProfileNumber() }; }\n');
            const source = await fs.readFile(adapter, 'utf8');
            assert.ok(source.includes("'./sharePointCurrentUser.js'"));
            await fs.writeFile(adapter, source.replace("'./sharePointCurrentUser.js'", "'./fixtureSharePointEntry.js'"));
        }
    });
    let backend = env.runtime;
    let restartedServer;
    let context, actor, profileActor, browserAuth = true;
    const profilePath = path.join(output, 'persistent-edge-profile');
    const { fixture, origin } = env;
    const { ordinary, manager, subAdmin, environmentAdmin, super: superAdmin, destinationManager } = fixture.users;
    const [first, second] = fixture.rooms;
    const other = fixture.graphs[1].rooms[0];
    const { managementService } = backend.services.organization;
    const extraSub = await managementService.createSubEnvironment({
        systemId: first.systemId, environmentId: first.environmentId, key: 'login-extra-parent', name: 'תת־סביבה לבדיקה'
    });
    const extra = await managementService.createRoom({
        systemId: first.systemId, environmentId: first.environmentId, subEnvironmentId: extraSub._id, key: 'login-extra-room', name: 'חדר נוסף לבדיקה'
    });
    const emptySub = await managementService.createSubEnvironment({
        systemId: first.systemId, environmentId: first.environmentId, key: 'login-empty-parent', name: 'תת־סביבה ריקה'
    });
    const roomCollection = (await modelForEnvironment('Room', first.environmentId)).collection;
    const grant = (user, room, role = 'ROOM_USER') => backend.services.membershipRepository.create({
        userId: user.id, role, scopeType: 'ROOM', scopeId: room._id, roomId: room._id, systemId: room.systemId,
        environmentId: room.environmentId, subEnvironmentId: room.subEnvironmentId, isActive: true, assignedBy: superAdmin.id
    });
    const revoke = async (user, room) => {
        const memberships = await backend.services.membershipRepository.findActiveByUserId(user.id);
        const membership = memberships.find(item => id(item.scopeId) === id(room));
        await backend.services.membershipRepository.revoke(membership._id, { revokedBy: superAdmin.id, revocationReason: 'Browser fixture' });
    };
    const openBrowser = async ({ profile = profilePath, unavailable = false } = {}) => {
        context = await chromium.launchPersistentContext(profile,
            { channel: report.browserChannel, headless: true, viewport: { width: 1440, height: 900 }, locale: 'he-IL' });
        // The SharePoint profile and the gateway identity are independent.
        // The real Tamar API still verifies the gateway's signed fixture token.
        await context.exposeBinding('fixtureProfileNumber', () => (profileActor || actor).personalNumber);
        await context.addInitScript(unavailable => {
            if (unavailable) Object.defineProperty(window, 'localStorage', { get() { throw new DOMException('Blocked', 'SecurityError'); } });
            window.fixtureSawEnvironmentPicker = false;
            new MutationObserver(() => {
                if (document.querySelector('#environment-selection-title')) window.fixtureSawEnvironmentPicker = true;
            }).observe(document, { childList: true, subtree: true });
        }, unavailable);
        const requests = [];
        await context.route(/^https?:\/\/[^/]+\/api\//, async route => {
            const req = route.request(), url = new URL(req.url());
            const headers = await req.allHeaders();
            if (isProd) {
                assert.equal(headers.authorization, undefined);
                assert.equal(headers['x-tamar-personal-number'], undefined);
                if (browserAuth) headers.authorization = `Bearer ${actor.token}`;
            }
            requests.push(url.pathname + url.search);
            const target = backend;
            if (!target) return route.abort('connectionrefused');
            try {
                const response = await route.fetch({ url: target.baseUrl + url.pathname + url.search, headers });
                if (url.pathname === '/api/auth/me') (report.accessChecks ||= []).push({ status: response.status(), code: (await response.json()).error?.code });
                await route.fulfill({ response });
            } catch (error) {
                if (target === backend) throw error;
                await route.abort('connectionrefused').catch(() => {});
            }
        });
        const page = context.pages()[0];
        page.on('pageerror', error => report.pageErrors.push(error.message));
        page.on('console', message => { if (message.type() === 'error') (report.consoleErrors ||= []).push(message.text()); });
        return { page, requests };
    };
    const go = async (page, user, hash = '') => {
        actor = user;
        await page.goto('about:blank');
        await page.goto(origin + '/' + hash);
        if (!isProd && await numberInput(page).or(page.locator('.tamar-v22-app-viewport')).first().waitFor().then(() => numberInput(page).isVisible())) {
            await loginForm(page, user);
        }
    };
    const check = async (name, run) => {
        await run();
        report.checks.push(name);
        console.log(`${mode}: ${name}`);
    };
    const dashboard = async (page, room, user, { fresh = false } = {}) => {
        await expect(page.locator('.dashboard-page-v4b')).toBeVisible();
        const url = new URL(page.url()).hash;
        assert.match(url, /^#\/dashboard\?/);
        const params = new URLSearchParams(url.split('?')[1]);
        for (const [key, value] of Object.entries(preference(user, room))) {
            if (key !== 'personalNumber') assert.equal(params.get(key), value);
        }
        if (!fresh) assert.deepEqual(await stored(page, user), preference(user, room));
    };
    const directory = async (page, nodes, { sub = null, subDirectory = false } = {}) => {
        for (const node of nodes) await expect(card(page, node)).toBeVisible();
        await expect(environments(page)).toHaveCount(0);
        const params = new URLSearchParams(new URL(page.url()).hash.split('?')[1]);
        assert.equal(params.get('intent'), 'directory');
        assert.equal(params.get('subEnvironmentId'), sub && id(sub));
        assert.equal(params.get('directoryView'), subDirectory ? 'sub_envs' : null);
        assert.equal(params.has('roomId'), false);
    };
    const chooseEnvironment = async (page, node = fixture.environment) => {
        await dismissTamarWelcome(page);
        await page.locator(`[data-environment-id="${id(node)}"]`).click();
        await page.getByTestId('organization-environment-confirm').click();
    };
    const logout = async page => {
        if (!isProd) {
            await dismissTamarWelcome(page);
            await page.getByRole('button', { name: 'איפוס התחברות מקומית' }).click();
            await expect(numberInput(page)).toBeVisible();
        } else {
            // End the test gateway's session. Tamar must then reject its next
            // login and use its existing retry after the gateway signs in again.
            browserAuth = false;
            await page.goto('about:blank');
            await page.goto(origin + '/');
            await expect(page.getByRole('heading', { name: 'לא ניתן לפתוח את תמר' })).toBeVisible();
            assert.equal(report.accessChecks.at(-1).status, 401);
            browserAuth = true;
        }
    };
    const retry = page => page.getByRole('button', { name: 'ניסיון נוסף', exact: true }).click();
    const closeBrowser = async () => {
        await context?.unrouteAll({ behavior: 'ignoreErrors' });
        await context?.close();
        context = null;
    };
    try {
        let { page, requests } = await openBrowser();
        await check('Room user: first login, authorized entry, no picker flash or duplicate lookup', async () => {
            await go(page, ordinary);
            await dashboard(page, first, ordinary);
            assert.equal(await page.evaluate(() => window.fixtureSawEnvironmentPicker), false);
            const startup = requests.filter(item => /^\/api\/(auth\/me|access-request-options)/.test(item));
            assert.ok(startup.includes('/api/auth/me'));
            assert.equal(startup.length, new Set(startup).size);
            await dismissTamarWelcome(page);
        });
        await check('Refresh, browser close/reopen, logout and returning login', async () => {
            await page.reload();
            await dashboard(page, first, ordinary);
            await closeBrowser();
            ({ page, requests } = await openBrowser());
            await go(page, ordinary);
            await dashboard(page, first, ordinary);
            await logout(page);
            assert.deepEqual(await stored(page, ordinary), preference(ordinary, first));
            if (isProd) await retry(page); else await loginForm(page, ordinary);
            await dashboard(page, first, ordinary);
        });
        await check('Room manager and another user on the same browser', async () => {
            await logout(page);
            actor = destinationManager;
            if (isProd) await retry(page); else await loginForm(page, destinationManager);
            await dashboard(page, second, destinationManager);
            assert.deepEqual(await stored(page, ordinary), preference(ordinary, first));
            await logout(page);
            actor = manager;
            if (isProd) await retry(page); else await loginForm(page, manager);
            await dashboard(page, first, manager);
            await dismissTamarWelcome(page);
        });
        await check('Transfer destination selection and confirmed transfer leave the room preference intact', async () => {
            const ticket = ok(await request(backend, '/api/tickets', {
                token: manager.token, personalNumber: manager.personalNumber, method: 'POST',
                body: { roomId: id(first), subject: 'בדיקת חדר אחרון', description: 'בדיקת העברת פנייה', priority: 'LOW', fieldValues: customerFields() }
            }));
            await page.getByRole('button', { name: 'פניות פתוחות', exact: true }).click();
            await page.getByTestId('board-item-row').filter({ hasText: ticket.ticketNumber }).getByRole('button', { name: 'צפה בפנייה' }).click();
            const modal = page.getByTestId('ticket-details-modal');
            await expect(page).toHaveURL(new RegExp('ticketId=' + ticket.id));
            const link = new URL(page.url()).hash;
            await grant(manager, second);
            await overwrite(page, manager, JSON.stringify(preference(manager, second)));
            await go(page, manager, link);
            await expect(modal).toBeVisible();
            assert.deepEqual(await stored(page, manager), preference(manager, first));
            await selectTransferDestination(modal, id(second));
            assert.deepEqual(await stored(page, manager), preference(manager, first));
            await modal.getByPlaceholder('הסיבה להעברת הפנייה').fill('בדיקת חדר יעד');
            const posted = page.waitForResponse(res => res.request().method() === 'POST' && res.url().endsWith(`/api/tickets/${ticket.id}/transfers`));
            await modal.getByRole('button', { name: 'שליחת הפנייה', exact: true }).click();
            assert.equal((await posted).status(), 201);
            assert.deepEqual(await stored(page, manager), preference(manager, first));
            await modal.getByRole('button', { name: 'סגור צפייה בפנייה' }).click();
            await go(page, manager);
            await dashboard(page, first, manager);
        });
        await check('Sub-environment admin inherits room access and remembers switching rooms', async () => {
            await logout(page);
            actor = subAdmin;
            if (isProd) await retry(page); else await loginForm(page, subAdmin);
            await directory(page, [first, second], { sub: fixture.subEnvironment });
            await dismissTamarWelcome(page);
            await open(page, first);
            await dashboard(page, first, subAdmin);
            await dismissTamarWelcome(page);
            await page.getByRole('button', { name: 'חזרה לבחירת חדרים' }).click();
            await directory(page, [first, second], { sub: fixture.subEnvironment });
            await page.getByRole('button', { name: 'החלף סביבה', exact: true }).first().click();
            await expect(environments(page)).toBeVisible();
            await environments(page).getByRole('button', { name: 'סגור', exact: true }).click();
            await page.reload();
            await directory(page, [first, second], { sub: fixture.subEnvironment });
            await open(page, second);
            await dashboard(page, second, subAdmin);
            await go(page, subAdmin);
            await dashboard(page, second, subAdmin);
            await go(page, subAdmin, '#/dashboard?roomId=' + id(first));
            await dashboard(page, first, subAdmin);
        });
        await check('Environment admin inherits all its sub-environments and restores the last room', async () => {
            await logout(page);
            actor = environmentAdmin;
            if (isProd) await retry(page); else await loginForm(page, environmentAdmin);
            await directory(page, [fixture.subEnvironment, extraSub], { subDirectory: true });
            await dismissTamarWelcome(page);
            await open(page, extraSub);
            await directory(page, [extra], { sub: extraSub });
            await open(page, extra);
            await dashboard(page, extra, environmentAdmin);
            await go(page, environmentAdmin);
            await dashboard(page, extra, environmentAdmin);
        });
        await check('Super Admin sees multiple environments and can still enter administration', async () => {
            await logout(page);
            actor = superAdmin;
            if (isProd) await retry(page); else await loginForm(page, superAdmin);
            await expect(environments(page)).toBeVisible();
            await chooseEnvironment(page, fixture.graphs[1].environment);
            await open(page, other);
            await dashboard(page, other, superAdmin);
            await dismissTamarWelcome(page);
            await go(page, superAdmin);
            await dashboard(page, other, superAdmin);
            await go(page, superAdmin, '#/super-admin/overview');
            await expect(page).toHaveURL(/#\/super-admin\/overview/);
            await expect(page.locator('.dashboard-page-v4b')).toHaveCount(0);
        });
        await check('Grant, revoke and role changes are resolved against current server access', async () => {
            await logout(page);
            actor = ordinary;
            if (isProd) await retry(page); else await loginForm(page, ordinary);
            await dashboard(page, first, ordinary);
            await grant(ordinary, second);
            await go(page, ordinary);
            await dashboard(page, first, ordinary);
            await revoke(ordinary, first);
            await go(page, ordinary);
            await dashboard(page, second, ordinary);
            await grant(ordinary, extra, 'ROOM_MANAGER');
            await revoke(ordinary, second);
            await go(page, ordinary);
            await dashboard(page, extra, ordinary);
            await page.locator('[data-learning-anchor="nav-settings"]').click();
            await expect(page).toHaveURL(/#\/settings\?/);
        });
        await check('Tampered and corrupt storage, rename, room move, deactivation and deletion', async () => {
            await grant(ordinary, first);
            await overwrite(page, ordinary, JSON.stringify(preference(ordinary, other)));
            await go(page, ordinary);
            await directory(page, [fixture.subEnvironment, extraSub], { subDirectory: true });
            assert.equal(await stored(page, ordinary), null);
            await overwrite(page, ordinary, '{');
            await go(page, ordinary);
            await directory(page, [fixture.subEnvironment, extraSub], { subDirectory: true });
            assert.equal(await stored(page, ordinary), null);
            await go(page, ordinary, '#/dashboard?roomId=' + id(extra));
            await dashboard(page, extra, ordinary);
            await logout(page);
            actor = environmentAdmin;
            if (isProd) await retry(page); else await loginForm(page, environmentAdmin);
            await dashboard(page, extra, environmentAdmin);
            await roomCollection.updateOne({ _id: extra._id }, { $set: { name: 'חדר ששמו שונה', subEnvironmentId: emptySub._id } });
            const moved = { _id: extra._id, environmentId: extra.environmentId, subEnvironmentId: emptySub._id };
            await go(page, environmentAdmin);
            await dashboard(page, moved, environmentAdmin);
            await page.getByRole('button', { name: 'חזרה לבחירת חדרים' }).click();
            await directory(page, [moved], { sub: emptySub });
            await expect(card(page, moved)).toContainText('חדר ששמו שונה');
            await roomCollection.updateOne({ _id: extra._id }, { $set: { isActive: false } });
            await go(page, environmentAdmin);
            await directory(page, [first, second], { sub: fixture.subEnvironment });
            assert.equal(await stored(page, environmentAdmin), null);
            await open(page, second);
            await dashboard(page, second, environmentAdmin);
            await roomCollection.deleteOne({ _id: second._id });
            await go(page, environmentAdmin);
            await dashboard(page, first, environmentAdmin);
        });
        await check('Restarting the Tamar server preserves the validated preference', async () => {
            backend = null;
            await page.goto('about:blank');
            await new Promise(resolve => env.io.close(resolve));
            restartedServer = fork(__filename, [mode, 'restarted-server'], { windowsHide: true });
            const ready = once(restartedServer, 'message', { signal: AbortSignal.timeout(25000) });
            restartedServer.send({ origin, authMode, accessTokenJwks: isProd ? getAuthKeys().jwks : undefined });
            const [address] = await ready;
            assert.notEqual(address.pid, process.pid);
            backend = address;
            await go(page, environmentAdmin);
            await dashboard(page, first, environmentAdmin);
        });
        await check('An account with no room receives the existing access gate', async () => {
            await logout(page);
            actor = destinationManager;
            if (isProd) {
                await retry(page);
                await expect(page.getByTestId('application-access-gate')).toBeVisible();
            } else {
                await loginForm(page, destinationManager);
                await expect(page.getByRole('alert')).toContainText('אין הרשאה פעילה');
            }
            assert.equal(await stored(page, destinationManager), null);
        });
        await check('Another browser has no room preference from the first browser', async () => {
            await closeBrowser();
            ({ page } = await openBrowser({ profile: path.join(output, 'fresh-edge-profile') }));
            await go(page, superAdmin);
            await expect(environments(page)).toBeVisible();
            assert.equal(await stored(page, superAdmin), null);
        });
        await check('Unavailable Local Storage still permits entry using server access', async () => {
            await closeBrowser();
            ({ page } = await openBrowser({ profile: path.join(output, 'restricted-edge-profile'), unavailable: true }));
            await go(page, environmentAdmin);
            await dashboard(page, first, environmentAdmin, { fresh: true });
        });
        await check('Super Admin with no active rooms is sent to administration', async () => {
            for (const graph of fixture.graphs) {
                const model = await modelForEnvironment('Room', graph.environment._id);
                await model.collection.updateMany({ environmentId: graph.environment._id }, { $set: { isActive: false } });
            }
            await logout(page);
            await go(page, superAdmin);
            await expect(page).toHaveURL(/#\/super-admin\/overview/);
            await expect(environments(page)).toHaveCount(0);
        });
        if (isProd) await check('PROD rejects a SharePoint number that differs from the signed identity', async () => {
            profileActor = manager;
            await go(page, environmentAdmin);
            await expect(page.getByText(/אינו תואם לזהות שאומתה/)).toBeVisible();
            await expect(page.locator('.dashboard-page-v4b')).toHaveCount(0);
        });
        assert.deepEqual(report.pageErrors, []);
    } catch (error) {
        const page = context?.pages()[0];
        if (page) {
            report.failedHash = new URL(page.url()).hash;
            report.failedView = (await page.locator('body').innerText().catch(() => '')).slice(0, 1500);
            await page.screenshot({ path: path.join(output, 'failure.png') }).catch(() => {});
        }
        throw error;
    } finally {
        await closeBrowser();
        if (restartedServer?.exitCode === null) {
            const exited = once(restartedServer, 'exit');
            restartedServer.disconnect();
            await exited;
        }
        await env.close();
    }
}

if (process.argv[3] === 'restarted-server') {
    process.once('message', async ({ origin, authMode, accessTokenJwks }) => {
        const mongoose = require('../../tamar-server/node_modules/mongoose');
        await require('../../tamar-server/tests/helpers/testDatabase.js').connectTestDatabase();
        const runtime = await application({ authMode, accessTokenJwks });
        runtime.config.clientOrigins.push(origin);
        process.once('disconnect', async () => {
            runtime.server.closeAllConnections();
            await new Promise(resolve => runtime.server.close(resolve));
            await mongoose.disconnect();
        });
        process.send({ baseUrl: runtime.baseUrl, pid: process.pid });
    });
} else {
    main().catch(error => { report.failure = error.stack; process.exitCode = 1; console.error(error); })
        .finally(() => fs.writeFile(path.join(output, 'last-room-browser.json'), JSON.stringify(report, null, 2)));
}
