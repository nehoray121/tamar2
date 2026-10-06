'use strict';
// DRAFT: copy into e2e/system-e2e-remediation only after the current frozen run.
// Imports intentionally target that eventual location. No fake clock or worker.
const { test, expect, fixture, createRoom, createUser, settings, login, enterRoom, navigate,
    openTicket, api, responseFor, dbRead, ObjectId, record, shot } = require('./qa-fixtures.cjs');
const core = require('../../tamar-server/src/modules/sla/slaCore.js');
const MINUTE = 60000, HOUR = 60 * MINUTE;
async function good(page, path, method, body, version) {
    const result = await api(page, path, method, body, version);
    expect(result.ok, JSON.stringify({ path, code: result.code, message: result.message })).toBe(true);
    return result.data;
}
async function activateFixturePolicy(page, room, fieldId, options) {
    const policy = { mode: 'select', fieldId, options: options.map(([value, minutes]) => ({ value, duration: { value: minutes, unit: 'minutes' } })) };
    const p = await good(page, `/api/sla/rooms/${room.id}/preview`, 'POST', { policy });
    const result = await good(page, `/api/sla/rooms/${room.id}`, 'PUT', { policy, expectedVersion: p.expectedVersion,
        settingsVersion: p.settingsVersion, previewToken: p.previewToken });
    return result.policy;
}
async function seed(page, f, label, selection, priority = 'LOW') {
    return good(page, '/api/tickets', 'POST', { roomId: f.room.id, subject: `${f.label} ${label}`,
        description: `Synthetic SLA ${label}`, priority,
        fieldValues: { customerId: f.customer, phone: '0500000000', ...(selection ? { 'sla-clock-case': selection } : {}) } });
}
const snapshotProjection = { status: 1, version: 1, originalRoomId: 1, currentRoomId: 1, activeTransferId: 1, createdAt: 1,
    'sla.policyRoomId': 1, 'sla.policyVersion': 1, 'sla.dueAt': 1, 'sla.baseAt': 1, 'sla.sourceValue': 1,
    'sla.outcome': 1, 'sla.closedAt': 1, 'sla.cycle': 1, 'sla.nextCheckAt': 1 };
const snapshot = (ticketId) => dbRead('tickets', { _id: new ObjectId(ticketId) }, snapshotProjection);

test('[SLA-04] DASH-07 real warning/attention threshold sides, urgent deduplication and persisted exact predicates', async ({ page: admin, browser }) => {
    // Minimum supported duration is one minute. Allow that real minute to pass;
    // keep the application clock and the 300000ms worker cadence untouched.
    test.setTimeout(150000);
    const options = [['one-minute', 1], ['two-inside', 120], ['two-outside', 123], ['six-inside', 360], ['six-outside', 363]];
    const f = await fixture(admin, { users: ['ROOM_USER'], fields: [{ id: 'sla-clock-case', name: 'SLA clock case', type: 'select', required: false, options: options.map(([value]) => value) }] });
    await activateFixturePolicy(admin, f.room, 'sla-clock-case', options);
    const tickets = [];
    for (const [label, value, priority = 'LOW'] of [
        ['breached', 'one-minute'], ['twoInside', 'two-inside'], ['twoOutside', 'two-outside'],
        ['sixInside', 'six-inside'], ['sixOutside', 'six-outside'], ['urgentAndNear', 'two-inside', 'HIGH'],
        ['urgentMissing', null, 'HIGH'], ['missingLow', null], ['closedUrgent', 'two-inside', 'HIGH']
    ]) tickets.push({ label, ...await seed(admin, f, label, value, priority) });
    const closed = tickets.find(ticket => ticket.label === 'closedUrgent');
    await good(admin, `/api/tickets/${closed.id}/close`, 'POST', { closureSummary: 'Exclude closed urgent inquiry' }, closed.version);
    const context = await browser.newContext(), page = await context.newPage();
    try {
        await login(page, f.users[0].number); await enterRoom(page, f.room.name);
        const overdue = tickets.find(ticket => ticket.label === 'breached');
        await expect.poll(async () => (await good(page, `/api/tickets/${overdue.id}`)).sla.status,
            { timeout: 70000, intervals: [1000, 2000], message: 'A real one-minute policy becomes breached without a clock override' }).toBe('breached');
        const fresh = [];
        for (const ticket of tickets) fresh.push({ label: ticket.label, ...await good(page, `/api/tickets/${ticket.id}`) });
        record(`SLA-04-live-observations-${f.room.id}`, { roomId: f.room.id, fresh, note: 'Real server evaluatedAt/remainingMs; before assertions retained for diagnosis' });
        const byLabel = label => fresh.find(ticket => ticket.label === label);
        expect(byLabel('twoInside').sla.remainingMs).toBeLessThanOrEqual(2 * HOUR);
        expect(byLabel('twoOutside').sla.remainingMs).toBeGreaterThan(2 * HOUR);
        expect(byLabel('sixInside').sla.remainingMs).toBeLessThanOrEqual(6 * HOUR);
        expect(byLabel('sixOutside').sla.remainingMs).toBeGreaterThan(6 * HOUR);
        for (const label of ['twoInside', 'twoOutside', 'sixInside', 'urgentAndNear']) expect(byLabel(label).sla.status).toBe('near');
        expect(byLabel('sixOutside').sla.status).toBe('within');
        expect(byLabel('closedUrgent').sla.status).toBe('closed_met');
        const dashboard = await good(page, `/api/dashboard?roomId=${f.room.id}`);
        const expectedAttention = ['breached', 'twoInside', 'urgentAndNear', 'urgentMissing'].map(label => byLabel(label).id).sort();
        expect(dashboard.attentionTotal).toBe(4);
        expect(dashboard.attention.map(ticket => ticket.ticketId).sort()).toEqual(expectedAttention);
        expect(new Set(dashboard.attention.map(ticket => ticket.ticketId)).size).toBe(4);
        expect(dashboard.sla).toMatchObject({ near: 4, breached: 1, within: 1, missingOpen: 2, met: 1, measured: 1 });
        await navigate(page, 'דשבורד');
        const attention = page.locator('[data-dashboard-panel="attention"]');
        await expect(attention.locator('.tamar-claude-attention-row')).toHaveCount(4);
        for (const label of ['breached', 'twoInside', 'urgentAndNear', 'urgentMissing']) await expect(attention).toContainText(byLabel(label).ticketNumber);
        for (const label of ['twoOutside', 'sixInside', 'sixOutside', 'closedUrgent', 'missingLow']) await expect(attention).not.toContainText(byLabel(label).ticketNumber);
        await shot(page, `DASH-07-SLA-04-${f.room.id}-real-attention`);
        await navigate(page, 'פניות פתוחות');
        await page.getByRole('combobox', { name: 'סינון SLA', exact: true }).selectOption('near');
        await expect(page.getByTestId('board-item-row')).toHaveCount(4);
        await expect(page.getByTestId('board-item-row').filter({ hasText: byLabel('twoOutside').ticketNumber })).toBeVisible();
        await expect(page.getByTestId('board-item-row').filter({ hasText: byLabel('sixInside').ticketNumber })).toBeVisible();
        await shot(page, `SLA-04-${f.room.id}-warning-includes-over-two-hours`);

        // Supplementary exact equality: run unchanged production Mongo predicates
        // against an actual persisted ticket at dueAt-window +/-1ms. This is an
        // explicit predicate parameter, not an overridden server/browser clock.
        // Network requests cannot be synchronized to a chosen millisecond.
        const anchor = byLabel('sixOutside'), due = new Date(anchor.sla.dueAt).getTime(), exact = [];
        for (const [name, window, predicate] of [['warning', 6 * HOUR, now => core.slaMatch('near', now)], ['attention', 2 * HOUR, core.requiresAttentionMatch]]) {
            for (const delta of [-1, 0, 1]) {
                const evaluatedAt = new Date(due - window + delta);
                const matched = await dbRead('tickets', { $and: [{ _id: new ObjectId(anchor.id) }, predicate(evaluatedAt)] }, { _id: 1 });
                expect(matched.length).toBe(delta < 0 ? 0 : 1);
                exact.push({ boundary: name, offsetMs: delta, evaluatedAt: evaluatedAt.toISOString(), remainingMs: due - evaluatedAt.getTime(), matched: matched.length === 1 });
            }
        }
        await page.reload(); await enterRoom(page, f.room.name); await navigate(page, 'דשבורד');
        const afterReload = await good(page, `/api/dashboard?roomId=${f.room.id}`);
        expect(afterReload.attention.map(ticket => ticket.ticketId).sort()).toEqual(expectedAttention);
        await expect(page.locator('[data-dashboard-panel="attention"] .tamar-claude-attention-row')).toHaveCount(4);
        record(`SLA-04-DASH-07-${f.room.id}`, { roomId: f.room.id, tickets: fresh, dashboard: { sla: dashboard.sla, attentionTotal: dashboard.attentionTotal, attention: dashboard.attention },
            exactPredicateEvidence: exact, workerIntervalMs: core.INTERVAL_MS,
            evidenceTypes: ['REAL_UI_API_PERSISTENCE_RELOAD', 'REAL_MONGO_WITH_EXPLICIT_PRODUCTION_PREDICATE_TIME'],
            limits: 'UI/API show actual sides of 2h/6h boundaries. Exact +/-1ms/equality checks use the production query-time parameter against persisted tickets; application and worker clocks remain unchanged.' });
    } finally { await context.close(); }
});

test('[SLA-06] original SLA survives actual pending transfer acceptance, frozen closure and current-origin-policy reopen', async ({ page: admin, browser }) => {
    test.setTimeout(90000);
    const field = { id: 'sla-clock-case', name: 'SLA origin clock', type: 'select', required: false, options: ['source'] };
    const f = await fixture(admin, { users: ['ROOM_MANAGER'], fields: [field] });
    const destination = await createRoom(admin, 'sla-destination'), manager = await createUser(admin, destination, 'ROOM_MANAGER');
    await settings(admin, destination, value => { value.fields.push({ ...field, active: true, visible: true }); });
    const sourcePolicy = await activateFixturePolicy(admin, f.room, field.id, [['source', 24 * 60]]);
    const destinationPolicy = await activateFixturePolicy(admin, destination, field.id, [['source', 60]]);
    const ticket = await seed(admin, f, 'origin-continuity', 'source');
    const initial = await good(admin, `/api/tickets/${ticket.id}`);
    expect(initial.sla.baseAt).toBe(initial.createdAt);
    expect(new Date(initial.sla.dueAt) - new Date(initial.createdAt)).toBe(24 * HOUR);
    const sourceContext = await browser.newContext(), destContext = await browser.newContext();
    const source = await sourceContext.newPage(), dest = await destContext.newPage();
    const invariant = value => {
        expect(value.createdAt).toBe(initial.createdAt);
        expect(value.sla).toMatchObject({ policyRoomId: f.room.id, policyVersion: sourcePolicy.version, dueAt: initial.sla.dueAt, baseAt: initial.sla.baseAt });
    };
    try {
        await login(source, f.users[0].number); await enterRoom(source, f.room.name);
        const sourceModal = await openTicket(source, ticket);
        await sourceModal.getByRole('button', { name: 'שליחת פנייה', exact: true }).click();
        await sourceModal.getByRole('combobox', { name: 'חדר יעד *', exact: true }).selectOption(destination.id);
        await sourceModal.getByPlaceholder('הסיבה להעברת הפנייה').fill('SLA original timestamp continuity');
        const sentResponse = responseFor(source, `/api/tickets/${ticket.id}/transfers`);
        await sourceModal.getByRole('button', { name: 'שליחת הפנייה', exact: true }).click(); expect((await sentResponse).ok()).toBe(true);
        const pending = await good(source, `/api/tickets/${ticket.id}`); invariant(pending);
        expect(pending.activeTransferId).toBeTruthy(); expect(pending.currentRoomId).toBe(destination.id);
        expect(pending.capabilities.canEdit).toBe(false);
        await login(dest, manager.number); await enterRoom(dest, destination.name);
        const pendingModal = await openTicket(dest, ticket, /פניות חיצוניות$/);
        await expect(pendingModal.getByRole('button', { name: 'קבלת פנייה', exact: true })).toBeVisible();
        await shot(dest, `SLA-06-${ticket.id}-pending-with-original-target`);
        const acceptedResponse = responseFor(dest, `/api/ticket-transfers/${pending.activeTransferId}/accept`);
        await pendingModal.getByRole('button', { name: 'קבלת פנייה', exact: true }).click(); expect((await acceptedResponse).ok()).toBe(true);
        const accepted = await good(dest, `/api/tickets/${ticket.id}`); invariant(accepted);
        expect(accepted.activeTransferId).toBe(null); expect(accepted.currentRoomId).toBe(destination.id);
        const transfers = await dbRead('ticketTransfers', { _id: new ObjectId(pending.activeTransferId) }, { status: 1, ticketId: 1, sourceRoomId: 1, destinationRoomId: 1, acceptedBy: 1, acceptedAt: 1 });
        expect(transfers).toHaveLength(1); expect(transfers[0].status).toBe('ACCEPTED'); expect(String(transfers[0].acceptedBy)).toBe(manager.id);
        await dest.reload(); await enterRoom(dest, destination.name);
        let modal = await openTicket(dest, ticket); await expect(modal.locator('.tamar-sla-details')).toBeVisible();
        const acceptedDb = await snapshot(ticket.id); expect(new Date(acceptedDb[0].sla.dueAt).toISOString()).toBe(initial.sla.dueAt);
        await modal.getByRole('button', { name: 'סגירת פנייה', exact: true }).click();
        const close = dest.locator('[data-tamar-inquiry-layer="close"]'); await close.getByRole('textbox').fill('SLA destination closure');
        const closeResponse = responseFor(dest, `/api/tickets/${ticket.id}/close`);
        await close.getByRole('button', { name: 'סגור פנייה', exact: true }).click(); expect((await closeResponse).ok()).toBe(true);
        const closed = await good(dest, `/api/tickets/${ticket.id}`); invariant(closed); expect(closed.sla.status).toBe('closed_met');
        const frozen = await snapshot(ticket.id); expect(frozen[0].sla.nextCheckAt).toBeNull();
        const changedOrigin = await activateFixturePolicy(admin, f.room, field.id, [['source', 48 * 60]]);
        expect(changedOrigin.version).toBe(sourcePolicy.version + 1);
        expect(await snapshot(ticket.id)).toEqual(frozen);
        await dest.reload(); await enterRoom(dest, destination.name); modal = await openTicket(dest, ticket, 'היסטוריית פניות');
        await expect(modal.locator('.tamar-sla-details')).toBeVisible(); await shot(dest, `SLA-06-${ticket.id}-frozen-closed`);
        await modal.getByRole('button', { name: 'החזרה לפתוחות', exact: true }).click();
        const reopenResponse = responseFor(dest, `/api/tickets/${ticket.id}/reopen`);
        await dest.getByTestId('confirm-reopen-inquiry').click(); expect((await reopenResponse).ok()).toBe(true);
        const reopened = await good(dest, `/api/tickets/${ticket.id}`);
        expect(reopened.status).toBe('OPEN'); expect(reopened.createdAt).toBe(initial.createdAt);
        expect(reopened.sla).toMatchObject({ policyRoomId: f.room.id, policyVersion: changedOrigin.version, baseAt: initial.createdAt });
        expect(new Date(reopened.sla.dueAt) - new Date(initial.createdAt)).toBe(48 * HOUR);
        const reopenedDb = await snapshot(ticket.id); expect(reopenedDb[0].sla.cycle).toBe(frozen[0].sla.cycle + 1);
        const events = await dbRead('slaEvents', { ticketId: new ObjectId(ticket.id), kind: { $in: ['CLOSED', 'REOPENED'] } }, { kind: 1, policyVersion: 1, processedAt: 1,
            'details.snapshot.dueAt': 1, 'details.previousClosure.dueAt': 1, 'details.previousClosure.outcome': 1 });
        expect(events.filter(event => event.kind === 'CLOSED')).toHaveLength(1); expect(events.filter(event => event.kind === 'REOPENED')).toHaveLength(1);
        expect(new Date(events.find(event => event.kind === 'REOPENED').details.previousClosure.dueAt).toISOString()).toBe(initial.sla.dueAt);
        await dest.reload(); await enterRoom(dest, destination.name); modal = await openTicket(dest, ticket);
        await modal.getByRole('button', { name: 'היסטוריית שינויים', exact: true }).click();
        await expect(modal.getByText(/^הפנייה נסגרה ·/).first()).toBeVisible(); await expect(modal.getByText(/^הפנייה נפתחה מחדש ·/).first()).toBeVisible();
        const freshReload = await good(dest, `/api/tickets/${ticket.id}`); expect(freshReload.sla.dueAt).toBe(reopened.sla.dueAt);
        record(`SLA-06-${ticket.id}`, { ticketId: ticket.id, sourceRoomId: f.room.id, destinationRoomId: destination.id, sourcePolicy, destinationPolicy,
            initial, pending, accepted, transfers, acceptedDb, closed, frozen, changedOrigin, reopened, reopenedDb, events,
            setup: 'Fresh rooms/users/policies/ticket through authorized API; transfer, destination acceptance, closure and reopen through actual UI; source policy changed only after closure to verify frozen result and reopen basis' });
        await shot(dest, `SLA-06-${ticket.id}-reopened-origin-clock`);
    } finally { await sourceContext.close(); await destContext.close(); }
});
