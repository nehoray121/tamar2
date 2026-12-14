'use strict';

const assert = require('node:assert/strict');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { startAcceptanceBrowser, navigate, request, expect, id } = require('./acceptance-browser-runtime.cjs');
const { dismissTamarWelcome } = require('../inquiry-ui/transfer-destination.cjs');
const customerFields = require('../../tamar-server/tests/helpers/ticketCustomerFields.js');

const rowPosition = { x: 8, y: 8 };
const savedRows = page => page.getByTestId('board-item-row').and(page.locator('[data-last-viewed]'));
const measure = row => row.evaluate(element => {
    const style = getComputedStyle(element);
    return {
        border: style.border,
        background: style.backgroundColor,
        bounds: element.getBoundingClientRect().toJSON()
    };
});

async function run() {
    const env = await startAcceptanceBrowser({ loginMode: 'LOCAL', configure: false, fixtureOptions: { roomFields: 'none' } });
    const [source, target] = env.fixture.rooms.map(id);
    const ordinary = env.fixture.users.ordinary;
    const call = async (route, method, body, version) => {
        const response = await request(env.runtime, route, {
            method, body, personalNumber: env.fixture.users.super.personalNumber,
            headers: version === undefined ? {} : { 'If-Match': String(version) }
        });
        assert.ok(response.status === 200 || response.status === 201, JSON.stringify({ route, status: response.status, body: response.body }));
        return response.data;
    };
    const create = (roomId, subject, closed = false) => call('/api/tickets', 'POST', {
        roomId, subject, description: subject, priority: 'LOW', clientRequestId: randomUUID(),
        fieldValues: customerFields(),
        ...(closed ? { publishAndClose: true, closureSummary: 'Synthetic inquiry history' } : {})
    });

    try {
        for (const subject of ['Synthetic QA', 'International Service Desk – מוקד תשתיות ירושלים']) {
            const open = await create(source, subject);
            await call(`/api/tickets/${open.id}/assignees`, 'PUT', { assigneeIds: [ordinary.id] }, open.version);
            await create(source, subject, true);
            for (const [from, to] of [[source, target], [target, source]]) {
                const ticket = await create(from, subject);
                await call(`/api/tickets/${ticket.id}/transfers`, 'POST', { destinationRoomId: to, reason: 'Synthetic transfer' }, ticket.version);
            }
        }
        const targetTicket = await create(target, 'Second room');

        const openDetails = async (page, row, method) => {
            if (method === 'keyboard') await row.press('Enter');
            else if (method === 'button') await row.getByRole('button', { name: 'צפה בפנייה', exact: true }).click();
            else await row.click({ position: rowPosition });
            const dialog = page.getByTestId('ticket-details-modal');
            await expect(dialog).toBeVisible();
            if (method === 'keyboard') await page.keyboard.press('Escape');
            else await page.getByTestId('ticket-details-close').click();
            await expect(dialog).toHaveCount(0);
            await page.mouse.move(4, 4);
        };

        async function checkList(page, theme, board, listPath) {
            const rows = page.getByTestId('board-item-row');
            const first = rows.nth(0), second = rows.nth(1);
            await expect(second).toBeVisible();
            await page.evaluate(() => document.fonts.ready.then(() => true));
            await page.mouse.move(4, 4);
            await expect(savedRows(page)).toHaveCount(0);
            const resting = await measure(first);
            await first.hover({ position: rowPosition });
            const hovered = await measure(first);
            assert.notEqual(hovered.border, resting.border);
            assert.deepEqual(hovered.bounds, resting.bounds);

            await openDetails(page, first, 'row');
            await expect(savedRows(page)).toHaveCount(1);
            await expect(first).toHaveAttribute('data-last-viewed', '');
            await expect.poll(() => measure(first)).toEqual({ ...resting, border: hovered.border });
            await page.screenshot({ path: path.join(env.output, `${theme}-${board}.png`), animations: 'disabled' });

            const refresh = page.waitForResponse(response => {
                const url = new URL(response.url());
                return url.pathname === listPath && response.request().method() === 'GET' && response.ok();
            });
            await page.evaluate(() => window.dispatchEvent(new Event('online')));
            assert.equal(await (await refresh).finished(), null);
            await expect(page.locator('.tamar-ticket-rows')).toHaveAttribute('aria-busy', 'false');
            await expect(first).toHaveAttribute('data-last-viewed', '');

            await second.hover({ position: rowPosition });
            await expect(savedRows(page)).toHaveCount(0);
            assert.equal((await measure(first)).border, resting.border);
            await page.mouse.move(4, 4);
            await expect(savedRows(page)).toHaveCount(0);

            await openDetails(page, first, 'button');
            await openDetails(page, second, 'keyboard');
            await expect(savedRows(page)).toHaveCount(1);
            await expect(second).toHaveAttribute('data-last-viewed', '');
            console.log(`${theme} ${board}: hover border, geometry, refresh, handoff and reopening passed`);
        }

        for (const theme of ['light', 'dark']) {
            const { page } = await env.createPage({ actor: 'super', roomId: source, theme });
            await dismissTamarWelcome(page);
            await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
            await navigate(page, 'open');
            const boardPath = board => `/api/rooms/${source}/boards/${board}/items`;
            await checkList(page, theme, 'OPEN', boardPath('OPEN'));
            await navigate(page, 'history');
            await checkList(page, theme, 'CLOSED', boardPath('CLOSED'));
            await navigate(page, 'external');
            await checkList(page, theme, 'EXTERNAL_RECEIVED', boardPath('EXTERNAL_RECEIVED'));
            await page.getByTestId('external-board-sent').click();
            await checkList(page, theme, 'EXTERNAL_SENT', boardPath('EXTERNAL_SENT'));
            await page.getByTestId('external-board-received').click();
            await expect(page.locator('[data-board-type="EXTERNAL_RECEIVED"]').first()).toBeVisible();
            await expect(savedRows(page)).toHaveCount(0);

            await navigate(page, 'open');
            const rows = page.getByTestId('board-item-row');
            await expect(rows.nth(1)).toBeVisible();
            await expect(savedRows(page)).toHaveCount(0);
            await openDetails(page, rows.first(), 'row');
            await expect(savedRows(page)).toHaveCount(1);
            const previousRoomRow = await rows.first().getAttribute('data-board-item-id');
            for (const [roomId, ticketId] of [[target, targetTicket.id], [source, previousRoomRow]]) {
                await page.evaluate(async roomId => {
                    const { useSessionStore } = await import('/src/store/session.store.js');
                    await useSessionStore.getState().selectRoom({ id: roomId });
                }, roomId);
                await navigate(page, 'open');
                await expect(rows.and(page.locator(`[data-board-item-id="${ticketId}"]`))).toBeVisible();
                await expect(savedRows(page)).toHaveCount(0);
            }
            await page.context().close();

            const tasks = await env.createPage({ actor: 'ordinary', roomId: source, theme });
            await dismissTamarWelcome(tasks.page);
            await navigate(tasks.page, 'my_tasks');
            await checkList(tasks.page, theme, 'MY_TASKS', '/api/tickets');
            await tasks.context.close();
        }
    } finally {
        await env.close();
    }
}

run().catch(error => { console.error(error); process.exitCode = 1; });
