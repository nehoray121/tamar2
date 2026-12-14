'use strict';
const { selectTransferDestination } = require('./inquiry-ui/transfer-destination.cjs');

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { startAcceptanceBrowser, navigate, ok, expect, request, id } = require('./itzi/acceptance-browser-runtime.cjs');
const customerFields = require('../tamar-server/tests/helpers/ticketCustomerFields.js');
function waitFor() {
    let release;
    const signal = new Promise(resolve => { release = resolve; });
    return { release, get promise() {
        return new Promise((resolve, reject) => {
            const timer = setTimeout(() => reject(Error('Timed out waiting for intercepted browser request')), 30000);
            signal.then(() => { clearTimeout(timer); resolve(); });
        });
    } };
}
const me = '**/api/auth/me';
async function monitor(page) {
    await page.evaluate(() => {
        const shell = document.querySelector('.tamar-v22-app-viewport');
        window.accessInterruptions = [];
        new MutationObserver(records => {
            if (!shell.isConnected) window.accessInterruptions.push('unmounted');
            for (const record of records) for (const node of record.addedNodes) {
                if (node.textContent?.includes('בודק גישה לתמר')) window.accessInterruptions.push('gate');
            }
        }).observe(document.body, { childList: true, subtree: true });
    });
}
const refresh = page => page.evaluate(async () => {
    const { useSessionStore } = await import('/src/store/session.store.js');
    await useSessionStore.getState().initializeRuntimeContext({ preserveAuthenticatedView: true });
});
const settled = page => expect.poll(() => page.evaluate(async () => {
    const { useSessionStore } = await import('/src/store/session.store.js');
    return useSessionStore.getState().accessRefreshing;
})).toBe(false);

async function run() {
    const output = fs.mkdtempSync(path.join(os.tmpdir(), 'tamar-access-refresh-'));
    const report = {};
    const env = await startAcceptanceBrowser({ output, report });
    try {
        const { runtime, fixture: f, origin } = env;
        const [source, dest] = f.rooms.map(id);
        const { page } = await env.createPage({ go: false });
        const seen = waitFor(), release = waitFor();
        await page.route(me, async route => { seen.release(); await release.promise; await route.continue(); }, { times: 1 });
        // Use the real periodic callback at a shorter interval only while editing the draft.
        await page.addInitScript(() => {
            const native = window.setInterval.bind(window);
            window.setInterval = (fn, delay, ...args) => delay === 60000
                ? native(() => { if (window.exercisePermissionTimer) fn(...args); }, 650)
                : native(fn, delay, ...args);
        });
        await page.goto(origin + '/?roomId=' + source);
        await seen.promise;
        await expect(page.getByText('בודק גישה לתמר…', { exact: true })).toBeVisible();
        await expect(page.locator('.tamar-v22-app-viewport')).toHaveCount(0);
        release.release();
        await expect(page.locator('.dashboard-page-v4b')).toBeVisible();
        await monitor(page);
        const ticket = ok(await request(runtime, '/api/tickets', { token: f.users.manager.token, method: 'POST',
            body: { roomId: source, subject: 'בדיקת רציפות עבודה', priority: 'LOW', description: 'תיאור לעדכון', fieldValues: customerFields() } }));
        // On navigation, use the normal application actions. API interceptors below only
        // delay or fail specific requests, all successful authorization decisions come from Tamar.
        for (const tab of ['settings', 'new', 'open']) { await navigate(page, tab); await refresh(page); }
        const filter = page.getByPlaceholder('חיפוש לפי מספר פנייה, נושא או תיאור...');
        await filter.fill(ticket.ticketNumber);
        const modal = page.getByTestId('ticket-details-modal');
        const row = page.getByTestId('board-item-row').filter({ hasText: ticket.ticketNumber });
        await row.getByRole('button', { name: 'צפה בפנייה', exact: true }).click();
        await modal.getByRole('button', { name: 'עריכת פנייה', exact: true }).click();
        const input = modal.locator('[data-inquiry-field-content="description"] textarea');
        const draft = 'טיוטה שנשארת פתוחה בזמן בדיקת גישה';
        await input.fill(draft);
        await page.evaluate(() => { window.exercisePermissionTimer = true; });
        for (let i = 0; i < 3; i++) {
            await page.waitForResponse(r => r.url().endsWith('/api/auth/me') && r.ok());
            await settled(page);
            await expect(input).toHaveValue(draft);
            await expect(filter).toHaveValue(ticket.ticketNumber);
        }
        await page.evaluate(() => { window.exercisePermissionTimer = false; });
        const otherTab = await page.context().newPage();
        await otherTab.bringToFront(); await page.bringToFront(); await otherTab.close();
        await page.evaluate(() => window.dispatchEvent(new Event('focus')));
        await settled(page);
        const slow = waitFor(), resume = waitFor();
        await page.route(me, async route => { slow.release(); await resume.promise; await route.continue(); }, { times: 1 });
        const checking = refresh(page);
        await slow.promise;
        await input.fill(draft + '!');
        await expect(input).toBeFocused(); resume.release(); await checking;
        await page.route(me, route => route.abort('connectionfailed'), { times: 1 });
        await refresh(page);
        await expect(page.getByText(/לא ניתן לרענן כעת את הרשאות הגישה/)).toBeVisible();
        await expect(input).toHaveValue(draft + '!');
        await refresh(page);
        const saved = page.waitForResponse(r => r.url().endsWith('/tickets/' + ticket.id) && r.request().method() === 'PATCH');
        await modal.getByRole('button', { name: 'שמור שינויים' }).click(); assert.equal((await saved).status(), 200);
        await selectTransferDestination(modal, dest);
        await modal.getByPlaceholder('הסיבה להעברת הפנייה').fill('בדיקת העברה בפועל');
        const sent = page.waitForResponse(r => r.url().endsWith('/transfers') && r.request().method() === 'POST');
        await modal.getByRole('button', { name: 'שליחת הפנייה', exact: true }).click(); assert.equal((await sent).status(), 201);
        const { page: receiver } = await env.createPage({ actor: 'destinationManager', roomId: dest });
        await monitor(receiver);
        await navigate(receiver, 'external');
        const receivedRow = receiver.getByTestId('board-item-row').filter({ hasText: ticket.ticketNumber });
        await receivedRow.getByRole('button', { name: 'צפה בפנייה' }).click();
        const accepted = receiver.waitForResponse(r => r.url().endsWith('/accept') && r.request().method() === 'POST');
        await receiver.getByRole('button', { name: 'קבלת פנייה', exact: true }).click(); assert.equal((await accepted).status(), 200);
        await navigate(receiver, 'open');
        await receivedRow.getByRole('button', { name: 'סגור פנייה', exact: true }).click();
        const closing = receiver.getByTestId('close-inquiry-dialog');
        await closing.locator('textarea').fill('הסתיים בהצלחה');
        const closed = receiver.waitForResponse(r => r.url().endsWith('/close') && r.request().method() === 'POST');
        await closing.getByRole('button', { name: 'סגור פנייה' }).click(); assert.equal((await closed).status(), 200);
        assert.deepEqual(await receiver.evaluate(() => window.accessInterruptions), []);
        assert.deepEqual(await page.evaluate(() => window.accessInterruptions), []);
        console.log('PASS initial decision, navigation, editing through slow and failed checks, focus, search, send/accept/close; zero gate or shell interruptions');

        const admin = (await env.createPage({ actor: 'super' })).page;
        await monitor(admin);
        const entering = waitFor(), finish = waitFor();
        await admin.route(me, async route => { entering.release(); await finish.promise; await route.continue(); }, { times: 1 });
        const switchRoom = admin.evaluate(async roomId => {
            const { useSessionStore } = await import('/src/store/session.store.js');
            const state = useSessionStore.getState();
            await state.selectRoom(state.organizationHierarchy.rooms.find(room => room.id === roomId));
        }, dest);
        await entering.promise;
        await expect(admin.getByText('מאמת את הגישה לתצוגה שנבחרה…')).toBeVisible();
        await expect(admin.locator('.dashboard-page-v4b')).toHaveCount(0);
        finish.release(); await switchRoom;
        await expect(admin.locator('.dashboard-page-v4b')).toBeVisible();
        await admin.goBack(); await settled(admin); await admin.goForward(); await settled(admin);
        assert.deepEqual(await admin.evaluate(() => window.accessInterruptions), []);
        const select = roomId => admin.evaluate(async target => {
            const { useSessionStore } = await import('/src/store/session.store.js');
            const state = useSessionStore.getState();
            await state.selectRoom(state.organizationHierarchy.rooms.find(room => room.id === target));
        }, roomId);
        const roomSeen = waitFor(), finishRoom = waitFor();
        await admin.route(me, async route => {
            const response = await route.fetch(); roomSeen.release(); await finishRoom.promise; await route.fulfill({ response });
        }, { times: 1 });
        const previousRoom = select(source);
        await roomSeen.promise;
        await select(dest);
        finishRoom.release(); await previousRoom;
        assert.equal(new URL(admin.url()).searchParams.get('roomId'), dest);
        await expect(admin.locator('.dashboard-page-v4b')).toBeVisible();
        // A refusal while loading hierarchy after a positive /me holds only scoped content.
        await admin.route('**/api/access-request-options', route => route.fulfill({ status: 403, contentType: 'application/json',
            body: JSON.stringify({ success: false, error: { code: 'FORBIDDEN', message: 'Scope denied' } }) }), { times: 1 });
        await refresh(admin);
        await expect(admin.getByText('מאמת את הגישה לתצוגה שנבחרה…')).toBeVisible();
        await expect(admin.locator('.dashboard-page-v4b')).toHaveCount(0);
        await refresh(admin);
        await expect(admin.locator('.dashboard-page-v4b')).toBeVisible();
        assert.deepEqual(await admin.evaluate(() => window.accessInterruptions), []);
        // A real scoped refusal keeps otherwise valid application authority.
        const boardStatus = await page.evaluate(async room => {
            const { authenticatedHttpClient } = await import('/src/features/tickets/boards/api/authenticatedHttpClient.js');
            try { await authenticatedHttpClient('/api/rooms/' + room + '/boards/OPEN/items'); } catch (error) { return error.status; }
        }, dest);
        assert.equal(boardStatus, 403);
        assert.deepEqual(await page.evaluate(() => window.accessInterruptions), []);
        // Even a slow regular request must remain valid across a successful same-user recheck.
        const inFlight = waitFor(), finishRead = waitFor();
        await page.route('**/api/tickets/' + ticket.id, async route => {
            const response = await route.fetch(); inFlight.release(); await finishRead.promise; await route.fulfill({ response });
        }, { times: 1 });
        const read = page.evaluate(async ticketId => {
            const { authenticatedHttpClient } = await import('/src/features/tickets/boards/api/authenticatedHttpClient.js');
            return (await authenticatedHttpClient('/api/tickets/' + ticketId)).data.id;
        }, ticket.id);
        await inFlight.promise;
        await refresh(page); finishRead.release();
        assert.equal(await read, ticket.id);
        // Make a same-document protected history entry as if revisiting a bookmarked room.
        await page.evaluate(() => history.pushState(history.state, '', location.pathname + location.search + '#history-test'));
        const member = (await runtime.services.membershipRepository.findActiveByUserId(f.users.manager.id))[0];
        await runtime.services.membershipRepository.revoke(member._id, { revokedBy: f.users.super.id, revocationReason: 'בדיקת ביטול גישה' });
        await refresh(page);
        const denied = page.getByTestId('application-access-gate');
        await expect(denied).toBeVisible();
        await page.goBack(); await expect(denied).toBeVisible();
        await page.goForward(); await expect(denied).toBeVisible();
        const freshDenied = await env.createPage({ actor: 'manager', go: false });
        await freshDenied.page.goto(origin + '/?roomId=' + source);
        await expect(freshDenied.page.getByTestId('application-access-gate')).toBeVisible();
        await expect(freshDenied.page.locator('.tamar-v22-app-viewport')).toHaveCount(0);
        console.log('PASS room validation, scope-specific 403, real membership revocation, unauthorized initial entry and browser history');

        const held = waitFor(), finishOld = waitFor();
        await receiver.route(me, async route => { const response = await route.fetch(); held.release(); await finishOld.promise; await route.fulfill({ response }); }, { times: 1 });
        const old = refresh(receiver); await held.promise;
        await receiver.evaluate(async number => {
            const { useSessionStore } = await import('/src/store/session.store.js');
            await useSessionStore.getState().logoutOrganizationalSession();
            window.__TAMAR_FIXTURE_PROFILE_NUMBER__ = number;
            await useSessionStore.getState().restoreOrganizationalSession();
        }, f.users.ordinary.personalNumber);
        finishOld.release(); await old;
        const current = await receiver.evaluate(async () => (await import('/src/store/session.store.js')).useSessionStore.getState().currentUser.id);
        assert.equal(current, f.users.ordinary.id);
        console.log('PASS stale authorized response cannot restore the previous identity after logout and login');
        assert.deepEqual(report.pageErrors || [], []);
    } finally { await env.close(); }
}
run().catch(error => { console.error(error); process.exitCode = 1; });
