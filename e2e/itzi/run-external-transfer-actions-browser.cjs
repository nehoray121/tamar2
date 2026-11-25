'use strict';
const { dismissTamarWelcome, selectTransferDestination } = require('../inquiry-ui/transfer-destination.cjs');

const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { startAcceptanceBrowser, request, expect, ok, id } = require('./acceptance-browser-runtime.cjs');
const { startProductionBrowser } = require('./production-browser-runtime.cjs');
const customerFields = require('../../tamar-server/tests/helpers/ticketCustomerFields.js');

const acceptTitle = 'קבלת פנייה';
const rejectTitle = 'דחיית פנייה';
const rowFor = (page, ticket) => page.getByTestId('board-item-row').filter({ hasText: ticket.ticketNumber });
const button = (container, name) => container.getByRole('button', { name, exact: true });
const details = page => page.getByTestId('ticket-details-modal');
const mutation = (transfer, action) => `/api/ticket-transfers/${transfer.id}/${action}`;
const matchesPath = pathname => url => url.pathname === pathname;
const waitForPost = (page, pathname) => page.waitForResponse(response =>
    matchesPath(pathname)(new URL(response.url())) && response.request().method() === 'POST');

async function run() {
    const loginMode = process.argv[2];
    assert.ok(['LOCAL', 'PROD'].includes(loginMode));
    const report = { loginMode, checks: [] };
    const start = loginMode === 'PROD' ? startProductionBrowser : startAcceptanceBrowser;
    const env = await start({ loginMode, report });
    const { runtime, fixture, output } = env;
    const [sourceRoom, destinationRoom] = fixture.rooms.map(id);
    const call = (actor, pathname, options) => request(runtime, pathname, {
        personalNumber: fixture.users[actor].personalNumber, ...options
    });
    const runCheck = async (name, check) => {
        await check();
        report.checks.push(name);
        console.log(`${loginMode}: ${name}`);
    };
    const screenshot = (page, name) => page.screenshot({ path: path.join(output, `${loginMode.toLowerCase()}-${name}.png`), animations: 'disabled' });
    const login = async (actor, roomId, theme = 'light') => {
        const { page } = await env.createPage({ actor, theme, roomId, go: loginMode === 'PROD', viewport: { width: 1600, height: 900 } });
        if (loginMode === 'LOCAL') {
            await page.goto(`${env.origin}/?roomId=${roomId}`);
            await page.getByLabel('מספר אישי', { exact: true }).fill(fixture.users[actor].personalNumber);
            await button(page, 'כניסה').click();
            await expect(page.locator('.dashboard-page-v4b')).toBeVisible({ timeout: 30000 });
        }
        await dismissTamarWelcome(page);
        return page;
    };
    const board = async (page, view, ticket, tab) => {
        await page.locator('nav').getByRole('button', { name: new RegExp(`^${view}$|${view}$`) }).click();
        if (tab) await page.getByTestId(`external-board-${tab}`).click();
        const search = page.getByPlaceholder('חיפוש לפי מספר פנייה, נושא או תיאור...');
        await search.fill(ticket?.ticketNumber || '');
    };
    const received = (page, ticket) => board(page, 'פניות חיצוניות', ticket, 'received');
    const opened = (page, ticket) => board(page, 'פניות פתוחות', ticket);
    const create = (subject) => call('manager', '/api/tickets', {
        method: 'POST', body: { roomId: sourceRoom, subject, description: subject, priority: 'LOW',
            fieldValues: customerFields() }
    }).then(ok);
    const chatMessage = 'בדיקת שמירת הודעת צ׳אט בהעברה';
    const sendThroughDetails = async (page, ticket, { withChat = false } = {}) => {
        await opened(page, ticket);
        await button(rowFor(page, ticket), 'צפה בפנייה').click();
        const modal = details(page);
        if (withChat) {
            await button(modal, 'צ׳אט הפנייה').click();
            await page.getByTestId('ticket-chat-composer').fill(chatMessage);
            const posted = waitForPost(page, `/api/tickets/${ticket.id}/messages`);
            await page.getByTestId('ticket-chat-send').click();
            assert.ok((await posted).ok());
            await page.getByTestId('ticket-chat-close').click();
        }
        await selectTransferDestination(modal, destinationRoom);
        await modal.getByPlaceholder('הסיבה להעברת הפנייה').fill('בדיקת שליחה לחדר יעד');
        const posted = waitForPost(page, `/api/tickets/${ticket.id}/transfers`);
        await button(modal, 'שליחת הפנייה').click();
        const response = await posted;
        assert.equal(response.status(), 201);
        const data = (await response.json()).data;
        assert.equal(data.transfer.status, 'PENDING_ACCEPTANCE');
        await button(modal, 'סגור צפייה בפנייה').click();
        return { ...data, ticket };
    };
    const badge = (page, count) => expect(page.getByLabel(`פניות שהתקבלו: ${count}`, { exact: true })).toBeVisible();
    const status = (row, value) => expect(row.locator(`[data-workflow-status="${value}"]`)).toBeVisible();
    const noRowActions = async row => {
        await expect(button(row, acceptTitle)).toHaveCount(0);
        await expect(button(row, rejectTitle)).toHaveCount(0);
    };
    const transferRecord = transfer => call('super', `/api/ticket-transfers/${transfer.id}`).then(ok);
    const canonical = ticket => call('super', `/api/tickets/${ticket.id}`).then(ok);

    try {
        const source = await login('manager', sourceRoom);
        const destination = await login('destinationManager', destinationRoom, 'dark');
        const second = await login('super', destinationRoom);
        const badgeReads = [];
        destination.on('response', async response => {
            const url = new URL(response.url());
            const state = url.searchParams.get('externalState');
            if (!url.pathname.endsWith('/boards/EXTERNAL_RECEIVED/items') || !state) return;
            const result = await response.json().catch(() => null);
            badgeReads.push({ state, status: response.status(), total: result?.data?.pagination?.totalItems });
        });
        const accepted = await sendThroughDetails(source, await create('בדיקת קבלה מהרשימה'), { withChat: true });
        const rejected = await sendThroughDetails(source, await create('בדיקת דחייה מהרשימה'));
        const acceptRow = rowFor(destination, accepted.ticket);
        const rejectRow = rowFor(destination, rejected.ticket);
        const acceptButton = button(acceptRow, acceptTitle);
        const decline = button(rejectRow, rejectTitle);

        await runCheck('real transfer initiation, sent tab, and unauthorized actor', async () => {
            await board(source, 'פניות חיצוניות', accepted.ticket, 'sent');
            const row = rowFor(source, accepted.ticket);
            await status(row, 'pending');
            await noRowActions(row);
            const version = (await canonical(accepted.ticket)).version;
            const deniedBoard = await call('ordinary', `/api/rooms/${destinationRoom}/boards/EXTERNAL_RECEIVED/items`);
            assert.ok([403, 404].includes(deniedBoard.status));
            const denied = await call('ordinary', mutation(accepted.transfer, 'accept'), {
                method: 'POST', headers: { 'If-Match': `"${version}"` }, body: {}
            });
            assert.equal(denied.status, 404);
            assert.equal((await canonical(accepted.ticket)).version, version);
        });

        await received(destination, accepted.ticket);
        await expect(acceptButton).toBeVisible();
        await expect(button(acceptRow, rejectTitle)).toBeVisible();
        await badge(destination, 2);
        await runCheck('RTL, matching icon dimensions, and dark and light screenshots', async () => {
            await received(second, accepted.ticket);
            const lightRow = rowFor(second, accepted.ticket);
            await expect(button(lightRow, acceptTitle)).toBeVisible();
            assert.equal(await acceptRow.evaluate(row => getComputedStyle(row).direction), 'rtl');
            const dimensions = async locator => locator.evaluate(el => [el.offsetWidth, el.offsetHeight]);
            const view = button(acceptRow, 'צפה בפנייה');
            assert.deepEqual(await dimensions(acceptButton), await dimensions(view));
            assert.deepEqual(await dimensions(button(acceptRow, rejectTitle)), await dimensions(view));
            await expect(destination.locator('html')).toHaveAttribute('data-theme', 'dark');
            await expect(second.locator('html')).toHaveAttribute('data-theme', 'light');
            for (const title of [acceptTitle, rejectTitle]) {
                await expect(button(acceptRow, title)).toHaveAttribute('title', title);
                assert.equal(await button(acceptRow, title).textContent(), '');
            }
            await screenshot(destination, 'received-dark');
            await screenshot(second, 'received-light');
        });

        await runCheck('network failure keeps the row pending', async () => {
            const endpoint = matchesPath(mutation(accepted.transfer, 'accept'));
            await destination.route(endpoint, route => route.abort('failed'));
            await acceptButton.click();
            await expect(destination.getByLabel('התראות מערכת').getByRole('alert')).toBeVisible();
            await expect(acceptButton).toBeEnabled();
            await status(acceptRow, 'pending');
            await expect(details(destination)).toHaveCount(0);
            await destination.unroute(endpoint);
        });

        await runCheck('one accept request, both buttons disabled, actor and open board updated', async () => {
            const endpoint = matchesPath(mutation(accepted.transfer, 'accept'));
            let requests = 0;
            let release;
            const gate = new Promise(resolve => { release = resolve; });
            await destination.route(endpoint, async route => { requests++; await gate; await route.fallback(); });
            const height = await acceptRow.evaluate(row => row.offsetHeight);
            const saved = waitForPost(destination, mutation(accepted.transfer, 'accept'));
            try {
                await acceptButton.dblclick();
                await expect(acceptButton).toBeDisabled();
                await expect(button(acceptRow, rejectTitle)).toBeDisabled();
                await expect(details(destination)).toHaveCount(0);
            } finally { release(); }
            assert.equal((await saved).status(), 200);
            await status(acceptRow, 'processing');
            await noRowActions(acceptRow);
            assert.equal(await acceptRow.evaluate(row => row.offsetHeight), height);
            assert.equal(requests, 1);
            await expect(destination.getByText('הפנייה התקבלה ועברה לפניות הפתוחות.', { exact: true })).toBeVisible();
            await screenshot(destination, 'accepted');
            assert.equal((await transferRecord(accepted.transfer)).transfer.acceptedBy.id, fixture.users.destinationManager.id);
            await badge(destination, 2); // The existing badge counts PENDING plus PROCESSING.
            await opened(destination, accepted.ticket);
            const openRow = rowFor(destination, accepted.ticket);
            await expect(openRow).toHaveCount(1);
            await button(openRow, 'צפה בפנייה').click();
            const modal = details(destination);
            await modal.locator('summary').filter({ hasText: 'היסטוריית פעולות' }).click();
            await expect(modal.locator('details[open] li').filter({ hasText: 'קבלת פנייה' }))
                .toContainText('בודק destinationManager');
            await button(modal, 'צ׳אט הפנייה').click();
            await expect(destination.getByTestId('ticket-chat-message').filter({ hasText: chatMessage })).toHaveCount(1);
            await destination.getByTestId('ticket-chat-close').click();
            await button(modal, 'סגור צפייה בפנייה').click();
        });

        await runCheck('cancel rejection dialog, require a reason, then reject and refresh the badge', async () => {
            await received(destination, rejected.ticket);
            const dismissToast = destination.getByLabel('התראות מערכת').getByRole('button', { name: 'סגור התראה' });
            for (const _ of await dismissToast.all()) {
                await dismissToast.first().click({ timeout: 1000 }).catch(() => {});
            }
            const endpoint = mutation(rejected.transfer, 'cancel');
            let requests = 0;
            const observe = req => { if (req.method() === 'POST' && new URL(req.url()).pathname === endpoint) requests++; };
            destination.on('request', observe);
            const dialog = destination.getByTestId('app-dialog');
            await decline.click();
            await expect(dialog).toBeVisible();
            await expect(details(destination)).toHaveCount(0);
            await button(dialog, 'חזרה').click();
            await expect(dialog).toHaveCount(0);
            await status(rejectRow, 'pending');
            assert.equal(requests, 0);
            await decline.click();
            await button(dialog, 'אישור הדחייה').click();
            await expect(dialog.getByRole('alert')).toBeVisible();
            assert.equal(requests, 0);
            await dialog.getByRole('textbox', { name: 'סיבת הדחייה' }).fill('הפנייה מיועדת לחדר המקור');
            await screenshot(destination, 'reject-confirmation');
            const saved = waitForPost(destination, endpoint);
            await button(dialog, 'אישור הדחייה').click();
            assert.equal((await saved).status(), 200);
            await status(rejectRow, 'cancelled');
            await noRowActions(rejectRow);
            try {
                await badge(destination, 1);
            } catch (failure) {
                const current = await destination.locator('[aria-label^="פניות שהתקבלו:"]').allTextContents();
                console.error('Received badge:', JSON.stringify({ current, badgeReads }));
                await screenshot(destination, 'badge-failure');
                throw failure;
            }
            await screenshot(destination, 'rejected');
            assert.equal(requests, 1);
            destination.off('request', observe);
            const savedTransfer = (await transferRecord(rejected.transfer)).transfer;
            assert.equal(savedTransfer.cancelledBy.id, fixture.users.destinationManager.id);
            assert.equal(savedTransfer.cancellationReason, 'הפנייה מיועדת לחדר המקור');
            assert.equal((await canonical(rejected.ticket)).currentRoomId, sourceRoom);
            await opened(source, rejected.ticket);
            await expect(rowFor(source, rejected.ticket)).toHaveCount(1);
        });

        await runCheck('two separate users race with one committed state change', async () => {
            const raced = await sendThroughDetails(source, await create('בדיקת קבלה ודחייה במקביל'));
            await received(destination, raced.ticket);
            await received(second, raced.ticket);
            await button(rowFor(second, raced.ticket), rejectTitle).click();
            const dialog = second.getByTestId('app-dialog');
            await dialog.getByRole('textbox').fill('בדיקת בקשות מתחרות');
            const acceptPath = mutation(raced.transfer, 'accept');
            const cancelPath = mutation(raced.transfer, 'cancel');
            const versions = [];
            let release;
            const gate = new Promise(resolve => { release = resolve; });
            const hold = async route => {
                versions.push(route.request().headers()['if-match']);
                if (versions.length === 2) release();
                await gate;
                await route.fallback();
            };
            await destination.route(matchesPath(acceptPath), hold);
            await second.route(matchesPath(cancelPath), hold);
            const responses = Promise.all([waitForPost(destination, acceptPath), waitForPost(second, cancelPath)]);
            try {
                await Promise.all([button(rowFor(destination, raced.ticket), acceptTitle).click(), button(dialog, 'אישור הדחייה').click()]);
                const [acceptResponse, cancelResponse] = await responses;
                assert.deepEqual([acceptResponse.status(), cancelResponse.status()].sort(), [200, 409]);
                assert.equal(versions.length, 2);
                assert.equal(versions[0], versions[1]);
                const transfer = (await transferRecord(raced.transfer)).transfer;
                const ticket = await canonical(raced.ticket);
                assert.equal(ticket.activeTransferId, null);
                if (acceptResponse.ok()) {
                    assert.equal(transfer.acceptedBy.id, fixture.users.destinationManager.id);
                    assert.equal(transfer.cancelledBy, null);
                } else {
                    assert.equal(transfer.cancelledBy.id, fixture.users.super.id);
                    assert.equal(transfer.acceptedBy, null);
                }
            } finally { release(); }
        });

        await runCheck('direct creation to another room and existing details actions', async () => {
            const sender = await login('super', sourceRoom);
            await sender.locator('[data-learning-anchor="nav-new_complaint"]').click();
            await button(sender, 'שליחת פנייה').click();
            const target = sender.getByRole('dialog', { name: 'שליחת פנייה' });
            await target.getByRole('combobox', { name: 'חדר', exact: true }).click();
            await sender.getByRole('option', { name: fixture.rooms[1].name, exact: true }).click();
            await button(target, 'אישור בחירת יעד').click();
            const field = key => sender.locator(`[data-inquiry-system-field="${key}"] input`);
            const fields = customerFields();
            for (const [key, value] of Object.entries(fields)) await field(key).fill(value);
            const description = 'בדיקת יצירה ישירה לחדר יעד';
            await sender.locator('[data-learning-anchor="form-description"]').fill(description);
            const posted = waitForPost(sender, '/api/tickets');
            await button(sender, 'שלח פנייה').click();
            const response = await posted;
            assert.equal(response.status(), 201);
            assert.equal(response.request().postDataJSON().destinationRoomId, destinationRoom);
            const ticket = (await response.json()).data;
            assert.ok(ticket.activeTransferId);
            assert.equal(ticket.currentRoomId, destinationRoom);
            await opened(destination, ticket);
            await expect(rowFor(destination, ticket)).toHaveCount(0);
            await received(destination, ticket);
            await button(rowFor(destination, ticket), 'צפה בפנייה').click();
            const modal = details(destination);
            await expect(button(modal, acceptTitle)).toBeVisible();
            await button(modal, 'ביטול העברה').click();
            const dialog = destination.getByTestId('app-dialog');
            await expect(dialog.getByRole('textbox', { name: 'סיבת הביטול' })).toBeVisible();
            await button(dialog, 'חזרה').click();
            const saved = waitForPost(destination, mutation({ id: ticket.activeTransferId }, 'accept'));
            await button(modal, acceptTitle).click();
            assert.equal((await saved).status(), 200);
            await expect(button(modal, acceptTitle)).toHaveCount(0);
            await button(modal, 'סגור צפייה בפנייה').click();
            await opened(destination, ticket);
            await expect(rowFor(destination, ticket)).toHaveCount(1);
            const after = await canonical(ticket);
            assert.equal(after.description, description);
            assert.equal(after.fieldValues.phone, fields.phone);

            const fallback = await sendThroughDetails(source, await create('בדיקת דחייה מתוך הפרטים'));
            await received(destination, fallback.ticket);
            await button(rowFor(destination, fallback.ticket), 'צפה בפנייה').click();
            await button(modal, 'ביטול העברה').click();
            await dialog.getByRole('textbox', { name: 'סיבת הביטול' }).fill('החזרה דרך פרטי הפנייה');
            const cancelled = waitForPost(destination, mutation(fallback.transfer, 'cancel'));
            await button(dialog, 'אישור הביטול').click();
            assert.equal((await cancelled).status(), 200);
            assert.equal((await canonical(fallback.ticket)).currentRoomId, sourceRoom);
        });

        assert.deepEqual(report.pageErrors || [], []);
    } finally {
        await fs.writeFile(path.join(output, 'transfer-actions.json'), JSON.stringify({
            loginMode, checks: report.checks, browserVersion: report.browserVersion,
            pageErrors: report.pageErrors || [], build: env.receipt || null
        }, null, 2));
        await env.close();
    }
}

run().catch(error => { console.error(error); process.exitCode = 1; });
