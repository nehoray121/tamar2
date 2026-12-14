'use strict';

const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { mock } = require('node:test');
const { setTimeout: sleep } = require('node:timers/promises');
const path = require('node:path');
const { startAcceptanceBrowser, expect, navigate, id, request, ok, detail, approval, configure } = require('../itzi/acceptance-browser-runtime.cjs');
const { ingest } = require('../itzi/windows-fixture.cjs');
const { showTicket } = require('./browser.cjs');
const Worker = require('../../tamar-server/src/modules/sla/SlaWorker.js');
const { modelForEnvironment } = require('../../tamar-server/src/infrastructure/database/modelFactory.js');
const { INTERVAL_MS } = require('../../tamar-server/src/modules/sla/slaCore.js');

const HOUR = 3_600_000;
const record = (check, evidence = {}) => console.log(JSON.stringify({ check, ...evidence }));
const policyFor = hours => ({ mode: 'select', fieldId: 'priority', options: ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL']
    .map((value, index) => ({ value, duration: { value: hours + index, unit: 'hours' } })) });

async function main() {
    const env = await startAcceptanceBrowser({ loginMode: 'LOCAL', windowsOnly: true, configure: false });
    const reportError = env.runtime.logger.error;
    env.runtime.logger.error = (event, context = {}) => console.error(event, context.error?.name, context.error?.message);
    const timers = new Map();
    const originalSet = global.setTimeout, originalClear = global.clearTimeout;
    let worker;
    try {
        const [room, destination] = env.fixture.rooms.map(id);
        const environmentId = id(env.fixture.environment);
        const route = `/api/sla/rooms/${room}`;
        const api = (url, options = {}, actor = 'super') => request(env.runtime, url, { personalNumber: env.fixture.users[actor].personalNumber, ...options });
        const data = (url, options, actor) => api(url, options, actor).then(ok);
        const activate = async (roomRoute, policy) => {
            const p = await data(`${roomRoute}/preview`, { method: 'POST', body: { policy } });
            const { expectedVersion, settingsVersion, previewToken } = p;
            return data(roomRoute, { method: 'PUT', body: { expectedVersion, settingsVersion, previewToken, policy } });
        };
        const create = (fieldValues = {}) => data('/api/tickets', { method: 'POST', body: { roomId: room, clientRequestId: randomUUID(),
            description: 'פנייה סינתטית לבדיקת SLA', subject: 'פנייה סינתטית לבדיקת SLA', priority: 'LOW',
            fieldValues: { customerId: '0000000123', customerName: 'לקוח בדיקה', phone: '0501234567', ...fieldValues } } });
        const start = Date.now();
        mock.timers.enable({ apis: ['Date'], now: start });
        const goTo = time => mock.timers.tick(time - Date.now());

        global.setTimeout = (callback, delay, ...args) => {
            if (!callback.toString().includes('cycle(false)')) return originalSet(callback, delay, ...args);
            const handle = { unref() {} };
            timers.set(handle, { at: Date.now() + delay, callback });
            return handle;
        };
        global.clearTimeout = handle => { if (!timers.delete(handle)) originalClear(handle); };
        const runtime = await modelForEnvironment('TamarSlaRuntime', environmentId);
        const getRuntime = () => runtime.findById('sla-worker-v1').lean().exec();
        worker = new Worker({ environmentId, logger: env.runtime.logger });
        assert.equal(env.io.of('/').sockets.size, 0);
        worker.start();
        await expect.poll(async () => (await getRuntime())?.lastSuccessAt?.getTime()).toBe(start);
        await expect.poll(() => timers.size).toBe(1);
        const [timer] = timers.values();
        assert.equal(timer.at, start + INTERVAL_MS);
        goTo(timer.at - 1);
        assert.equal((await getRuntime()).lastSuccessAt.getTime(), start);
        goTo(timer.at); timer.callback();
        await expect.poll(async () => (await getRuntime())?.lastSuccessAt?.getTime()).toBe(timer.at);
        assert.equal(env.io.of('/').sockets.size, 0);
        await worker.stop();
        const completed = timer.at;
        goTo(completed + 3 * INTERVAL_MS);
        assert.equal((await data(route)).worker.stale, false);
        goTo(Date.now() + 1);
        assert.equal((await data(route)).worker.stale, true);
        record('Worker schedules at five minutes without browser sockets; health crosses fifteen minutes at +1ms');

        const before = await create();
        assert.ok(!before.sla || before.sla.status === 'none');
        const first = await activate(route, policyFor(8));
        assert.equal(first.affectedOpen, 1);
        const ticketRoute = `/api/tickets/${before.id}`;
        const initial = await data(ticketRoute);
        assert.equal(Date.parse(initial.sla.dueAt) - Date.parse(initial.createdAt), 8 * HOUR);
        assert.equal((await data(`/api/sla/rooms/${destination}`)).policy.version, 0);
        const { page } = await env.createPage({ actor: 'manager', roomId: room });
        await page.clock.install();
        await navigate(page, 'settings');
        await page.getByRole('button', { name: 'הגדרות כלליות', exact: true }).click();
        const card = page.getByTestId('sla-settings-card');
        await expect(card.getByText(/בודק הרקע לא דיווח על הצלחה/)).toBeVisible();
        const choice = card.getByTestId('sla-field-choice');
        await expect(choice).toHaveValue('priority');
        await card.getByRole('button', { name: 'תצוגה מקדימה', exact: true }).click();
        const preview = card.getByTestId('sla-policy-preview');
        await preview.getByRole('checkbox').check();
        worker = new Worker({ environmentId, logger: env.runtime.logger });
        await worker.runOnce({ startup: true });
        await page.clock.fastForward(INTERVAL_MS + 10);
        await expect(card.getByText(/בודק הרקע לא דיווח על הצלחה/)).toHaveCount(0);
        await expect(preview.getByRole('checkbox')).toBeChecked();
        await expect(choice).toHaveValue('priority');
        record('Visible warning clears via existing refresh clock after worker success and preserves confirmed preview');

        await navigate(page, 'open');
        const row = page.getByTestId('board-item-row').filter({ hasText: initial.ticketNumber });
        await expect(row.locator('[data-sla-state="within"]')).toBeVisible();
        const boardRefresh = page.waitForResponse(res => new URL(res.url()).pathname.endsWith('/boards/OPEN/items') && res.ok());
        const changed = await activate(route, policyFor(9));
        await boardRefresh;
        const ticket = await data(ticketRoute);
        assert.equal(ticket.sla.policyVersion, changed.policy.version);
        assert.equal(Date.parse(ticket.sla.dueAt) - Date.parse(ticket.createdAt), 9 * HOUR);
        const due = Date.parse(ticket.sla.dueAt);
        const dashboard = () => data(`/api/dashboard?roomId=${room}`);
        const isAttention = async () => (await dashboard()).attention.some(item => item.ticketId === ticket.id);
        const board = () => data(`/api/rooms/${room}/boards/OPEN/items?slaStatus=near`);
        goTo(due - 6 * HOUR - 1);
        assert.equal((await data(ticketRoute)).sla.status, 'within');
        goTo(due - 6 * HOUR);
        assert.equal((await data(ticketRoute)).sla.status, 'near');
        assert.equal((await dashboard()).sla.near, 1);
        assert.equal((await board()).items.length, 1);
        assert.equal(await isAttention(), false);
        await worker.runOnce({ startup: true });
        await page.clock.fastForward(INTERVAL_MS + 10);
        await expect(row.locator('[data-sla-state="near"]')).toBeVisible();
        const modal = await showTicket(page, ticket, 'open');
        await expect(modal.locator('[data-sla-state="near"]')).toBeVisible();
        await modal.getByTestId('ticket-details-close').click();

        const tv = await env.createPage({ actor: 'manager', roomId: room });
        await tv.page.clock.install();
        await navigate(tv.page, 'dashboard');
        await tv.page.getByRole('button', { name: 'תצוגה רצה', exact: true }).click();
        const frame = tv.page.frameLocator('iframe[title="לוח פניות — תצוגה רצה"]');
        await expect(frame.getByText(/עד 6 שעות לסיום/)).toBeVisible();
        await tv.page.screenshot({ path: path.join(env.output, 'tv-sla-near.png') });
        goTo(due - 2 * HOUR - 1);
        assert.equal(await isAttention(), false);
        await tv.page.clock.fastForward(18000);
        await expect(frame.getByText('עד שעתיים לסיום SLA', { exact: true })).toHaveCount(0);
        goTo(due - 2 * HOUR);
        assert.equal(await isAttention(), true);
        assert.equal((await data(ticketRoute)).sla.dueWithinAttentionWindow, true);
        await tv.page.clock.fastForward(18000);
        await expect(frame.getByText('עד שעתיים לסיום SLA', { exact: true })).toBeVisible();
        goTo(due);
        assert.equal((await data(ticketRoute)).sla.status, 'near');
        goTo(due + 1);
        assert.equal((await data(ticketRoute)).sla.status, 'breached');
        await worker.runOnce({ startup: true });
        await worker.runOnce({ startup: true });
        const eventsPath = `/api/sla/tickets/${ticket.id}/events`;
        const events = () => data(eventsPath).then(value => value.items);
        const eventsBefore = await events();
        assert.equal(eventsBefore.filter(event => event.kind === 'BREACHED').length, 1);
        assert.equal(eventsBefore.filter(event => event.kind === 'NEAR_DEADLINE').length, 1);
        await tv.page.clock.fastForward(18000);
        await expect(frame.getByText('⏱ חריגת SLA', { exact: true })).toBeVisible();
        await tv.page.screenshot({ path: path.join(env.output, 'tv-sla-breached.png') });
        record('Real dashboard, cached board refresh, detail and TV agree at SLA boundaries; worker deduplicates history');

        const mutation = (url, version, body) => data(url, { method: 'POST', headers: { 'If-Match': `"${version}"` }, body });
        const moved = await mutation(`${ticketRoute}/transfers`, (await data(ticketRoute)).version,
            { destinationRoomId: destination, reason: 'העברה בבדיקת SLA' });
        const accepted = await mutation(`/api/ticket-transfers/${moved.transfer.id}/accept`, moved.ticket.version, {});
        const inDestination = await data(ticketRoute);
        assert.equal(inDestination.sla.dueAt, ticket.sla.dueAt);
        const closed = await mutation(`${ticketRoute}/close`, accepted.ticket.version, { closureSummary: 'סיום בדיקת SLA' });
        assert.equal((closed.ticket || closed).sla.status, 'closed_breached');
        assert.ok((await events()).some(event => event.kind === 'CLOSED'));
        const receiving = await env.createPage({ actor: 'destinationManager', roomId: destination });
        const closedModal = await showTicket(receiving.page, ticket, 'closed');
        await expect(closedModal.locator('[data-sla-state="closed_breached"]')).toBeVisible();
        await closedModal.getByRole('button', { name: 'היסטוריית SLA', exact: true }).click();
        await expect(closedModal.locator('.tamar-sla-events')).toContainText('נסגרה פנייה');

        // The Windows proof verifier captures the real clock at app startup.
        mock.timers.reset();
        await configure(env.runtime, env.fixture).then(ok);
        const receipt = await ingest(env.runtime, env.fixture).then(ok);
        assert.equal(receipt.routeStatus, 'RESOLVED');
        const acceptedIntake = await approval(env.runtime, env.fixture, await detail(env.runtime, env.fixture, receipt).then(ok), {
            reviewDraft: { description: 'תיאור סינתטי של בקשת IT-Zi לבדיקת SLA' }
        }).then(ok);
        const integrated = await data(`/api/tickets/${acceptedIntake.linkedInquiryId}`);
        assert.equal(integrated.sla.policyVersion, changed.policy.version);
        assert.ok(Date.parse(integrated.sla.dueAt) > Date.parse(integrated.createdAt));
        const removed = await activate(route, { mode: 'disabled' });
        assert.equal(removed.policy.mode, 'disabled');
        const inactiveSla = (await data(`/api/tickets/${integrated.id}`)).sla;
        assert.ok(inactiveSla === null || inactiveSla.status === 'none');
        assert.equal((await data(ticketRoute)).sla.status, 'closed_breached');
        record('Transfer retains the origin due date; SLA history survives closure and disabling; IT-Zi approved intake uses the origin SLA');

        // The date policy uses the ticket field as its calendar anchor. Submit
        // historical date inputs with the normal process clock for both Mongo versions.
        const settingsRoute = `/api/settings/rooms/${room}`;
        const settings = await data(settingsRoute);
        const dateField = { id: 'qa-dst-date', name: 'תאריך מעבר שעון', type: 'date', active: true, visible: true, showInNewInquiry: true };
        await data(settingsRoute, { method: 'PUT', headers: { 'If-Match': `"${settings.version}"` },
            body: { value: { ...settings.value, fields: [...settings.value.fields, dateField] } } });
        await activate(route, { mode: 'date', fieldId: dateField.id, duration: { value: 1, unit: 'days' } });
        const tickets = await modelForEnvironment('Ticket', environmentId);
        for (const [base, due, elapsedHours] of [
            ['2026-03-26T06:00:00.000Z', '2026-03-27T05:00:00.000Z', 23],
            ['2026-10-24T05:00:00.000Z', '2026-10-25T06:00:00.000Z', 25]
        ]) {
            const created = await create({ [dateField.id]: base.slice(0, 10) });
            const persisted = await tickets.findById(created.id).lean().exec();
            assert.equal(persisted.sla.baseAt.toISOString(), base);
            assert.equal(persisted.sla.dueAt.toISOString(), due);
            assert.equal((persisted.sla.dueAt - persisted.sla.baseAt) / HOUR, elapsedHours);
            assert.equal((await data(`/api/tickets/${created.id}`)).sla.dueAt, due);
        }
        record('Spring and autumn SLA dates keep 08:00 Asia/Jerusalem with 23/25-hour durations, persisted in MongoDB');
    } finally {
        await worker?.stop();
        global.setTimeout = originalSet;
        global.clearTimeout = originalClear;
        mock.timers.reset();
        env.runtime.logger.error = reportError;
        await env.close();
    }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
