'use strict';
const { randomUUID, randomInt } = require('node:crypto');
const { Types: { ObjectId } } = require('../../tamar-server/node_modules/mongoose');
const { test, expect, runtime, login, api, dbRead, record, shot, enterRoom, navigate } = require('./helpers.cjs');

const ticketProjection = { status: 1, version: 1, 'sla.enabled': 1, 'sla.policyVersion': 1, 'sla.dueAt': 1,
    'sla.baseAt': 1, 'sla.timeZone': 1, 'sla.baseTime': 1, 'sla.outcome': 1, 'sla.closedAt': 1, 'sla.nextCheckAt': 1 };
const responseFor = (page, pathname, method) => page.waitForResponse(response => new URL(response.url()).pathname === pathname && response.request().method() === method);
async function good(page, url, method, body, version) {
    const result = await api(page, url, method, body, version);
    expect(result.ok, JSON.stringify({ url, status: result.status, code: result.code, message: result.message })).toBe(true);
    return result.data;
}
async function settings(page) {
    await navigate(page, 'הגדרות מערכת');
    await page.getByRole('button', { name: 'הגדרות כלליות', exact: true }).click();
    const card = page.getByTestId('sla-settings-card');
    await expect(card.getByRole('button', { name: 'תצוגה מקדימה', exact: true })).toBeEnabled();
    return card;
}
async function preview(page, card, roomId, status = 200) {
    const response = responseFor(page, `/api/sla/rooms/${roomId}/preview`, 'POST');
    await card.getByRole('button', { name: 'תצוגה מקדימה', exact: true }).click();
    const received = await response; expect(received.status()).toBe(status);
    return (await received.json()).data;
}
async function activate(page, card, roomId, status = 200) {
    await card.getByRole('checkbox').check();
    const response = responseFor(page, `/api/sla/rooms/${roomId}`, 'PUT');
    await card.getByRole('button', { name: 'הפעלת מדיניות', exact: true }).click();
    const received = await response; expect(received.status()).toBe(status);
    return { body: await received.json(), outgoing: received.request().postDataJSON() };
}
function day(offset) {
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jerusalem', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
    const value = new Date(today + 'T12:00:00Z'); value.setUTCDate(value.getUTCDate() + offset);
    return value.toISOString().slice(0, 10);
}
async function fixture(admin) {
    await login(admin, '990000005');
    const room = await good(admin, `/api/sub-environments/${runtime.ids.subEnvironment}/rooms`, 'POST', {
        name: `SLA remediation ${randomUUID().slice(0, 8)}`, description: 'Synthetic isolated SLA activation regression'
    });
    const scope = { scopeType: 'ROOM', scopeId: room.id, systemId: room.systemId, environmentId: room.environmentId,
        subEnvironmentId: room.subEnvironmentId, roomId: room.id };
    const managerNumber = '73' + String(randomInt(10000000)).padStart(7, '0');
    const readerNumber = '74' + String(randomInt(10000000)).padStart(7, '0');
    for (const [personalNumber, role] of [[managerNumber, 'ROOM_MANAGER'], [readerNumber, 'ROOM_USER']]) {
        await good(admin, '/api/users', 'POST', { personalNumber, displayName: 'SLA ' + role, role, scope });
    }
    const saved = await good(admin, `/api/settings/rooms/${room.id}`);
    saved.value.fields.push(
        { id: 'remediation-sla-date', name: 'תאריך SLA לבדיקת תיקון', type: 'date', active: true, visible: true, required: false },
        { id: 'remediation-sla-kind', name: 'סוג SLA לבדיקת תיקון', type: 'select', options: ['קצר', 'ארוך'], active: true, visible: true, required: false }
    );
    await good(admin, `/api/settings/rooms/${room.id}`, 'PUT', { value: saved.value }, saved.version);
    const tickets = [];
    for (const [kind, date] of [['breached', day(-3)], ['within', day(14)], ['missing', ''], ['closed', day(-4)]]) {
        const created = await good(admin, '/api/tickets', 'POST', { roomId: room.id, subject: `SLA ${kind}`, description: `Synthetic ${kind} ${randomUUID()}`, priority: 'LOW',
            fieldValues: { customerId: '001234', treatment: 'הפנייה בטיפול', 'remediation-sla-date': date, 'remediation-sla-kind': 'קצר' } });
        tickets.push({ kind, ...created });
        if (kind === 'closed') await good(admin, `/api/tickets/${created.id}/close`, 'POST', { closureSummary: 'Synthetic already closed fixture' }, created.version);
    }
    return { room, managerNumber, readerNumber, tickets };
}

test('[SLA-F03] manager preview, stale rejection, explicit activation, reload, dashboard and real five-minute worker', async ({ page: admin, browser }) => {
    // One real 300000ms worker cycle plus bounded setup/render allowance. This is
    // scheduled by the integration owner; there is no shortened test worker.
    test.setTimeout(420000);
    const f = await fixture(admin), roomId = f.room.id;
    const context = await browser.newContext(), page = await context.newPage();
    const readerContext = await browser.newContext(), reader = await readerContext.newPage();
    try {
        await login(page, f.managerNumber); await enterRoom(page, f.room.name);
        let card = await settings(page);
        const requests = [];
        page.on('request', request => { if (new URL(request.url()).pathname === `/api/sla/rooms/${roomId}` && request.method() === 'PUT') requests.push(request); });
        await expect(card.getByRole('button', { name: 'הפעלת מדיניות', exact: true })).toBeDisabled();
        const initialPolicy = await good(page, `/api/sla/rooms/${roomId}`);
        expect(initialPolicy).toMatchObject({ canManage: true, intervalMs: 300000, baseTime: '08:00', timeZone: 'Asia/Jerusalem' });
        const ids = f.tickets.map(ticket => new ObjectId(ticket.id));
        const before = await dbRead('tickets', { _id: { $in: ids } }, ticketProjection);
        const policyBefore = await dbRead('slaPolicies', { _id: new ObjectId(roomId) }, { version: 1, policy: 1, fence: 1 });
        await card.getByTestId('sla-field-choice').selectOption('remediation-sla-date');
        const duration = card.getByRole('spinbutton', { name: 'משך SLA — תאריך', exact: true });
        await duration.fill('0'); await preview(page, card, roomId, 400);
        await expect(card.getByRole('alert')).toBeVisible();
        await expect(duration).toHaveValue('0'); expect(requests).toHaveLength(0);
        await duration.fill('1');
        const firstPreview = await preview(page, card, roomId);
        expect(firstPreview).toMatchObject({ affectedOpen: 3, within: 1, breached: 1, missing: 1 });
        await expect(card.getByTestId('sla-policy-preview')).toBeVisible();
        await expect(card.getByRole('button', { name: 'הפעלת מדיניות', exact: true })).toBeDisabled();
        expect(await dbRead('tickets', { _id: { $in: ids } }, ticketProjection)).toEqual(before);
        expect(await dbRead('slaPolicies', { _id: new ObjectId(roomId) }, { version: 1, policy: 1, fence: 1 })).toEqual(policyBefore);
        expect((await good(page, `/api/sla/rooms/${roomId}`)).policy).toEqual(initialPolicy.policy);
        expect(requests).toHaveLength(0);
        await shot(page, 'SLA-F03-read-only-preview');

        // A real concurrent ticket update invalidates the token without changing
        // the local preview or manufacturing a server response.
        const within = f.tickets.find(ticket => ticket.kind === 'within');
        await good(admin, `/api/tickets/${within.id}`, 'PATCH', { subject: 'SLA concurrent update' }, within.version);
        const conflict = await activate(page, card, roomId, 409);
        expect(conflict.body.error.code).toBe('SLA_VERSION_CONFLICT');
        await expect(card.getByRole('alert')).toBeVisible();
        await expect(duration).toHaveValue('1');
        await expect(card.getByTestId('sla-policy-preview')).toHaveCount(0);
        await expect(card.getByRole('button', { name: 'הפעלת מדיניות', exact: true })).toBeDisabled();
        expect((await good(page, `/api/sla/rooms/${roomId}`)).policy.version).toBe(initialPolicy.policy.version);
        const currentPreview = await preview(page, card, roomId);
        const activated = await activate(page, card, roomId);
        expect(activated.outgoing).toMatchObject({ policy: { mode: 'date', fieldId: 'remediation-sla-date', duration: { value: 1, unit: 'days' } },
            expectedVersion: currentPreview.expectedVersion, settingsVersion: currentPreview.settingsVersion, previewToken: currentPreview.previewToken });
        expect(activated.body.data.affectedOpen).toBe(3);
        const version = activated.body.data.policy.version;
        expect(version).toBe(initialPolicy.policy.version + 1);
        await expect(card.getByTestId('sla-policy-version')).toContainText(`גרסה ${version}`);
        await expect(card.getByRole('button', { name: 'הפעלת מדיניות', exact: true })).toBeDisabled();
        expect(requests).toHaveLength(2); // rejected stale request, then confirmed activation
        const fresh = [];
        for (const ticket of f.tickets) {
            const read = await good(page, `/api/tickets/${ticket.id}`); fresh.push(read);
            if (ticket.kind === 'closed') expect(read.sla).toBeNull();
            else {
                expect(read.sla.status).toBe(ticket.kind);
                expect(read.sla).toMatchObject({ policyVersion: version, timeZone: 'Asia/Jerusalem', baseTime: '08:00' });
                if (read.sla.dueAt) expect(new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Jerusalem', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(read.sla.dueAt))).toBe('08:00');
            }
        }
        const persisted = await dbRead('tickets', { _id: { $in: ids } }, ticketProjection);
        expect(persisted.filter(ticket => ticket.status === 'OPEN').every(ticket => ticket.sla.policyVersion === version)).toBe(true);
        const persistedPolicy = await dbRead('slaPolicies', { _id: new ObjectId(roomId) }, { version: 1, policy: 1 });
        expect(persistedPolicy[0].version).toBe(version);
        await page.reload(); await enterRoom(page, f.room.name); card = await settings(page);
        await expect(card.getByTestId('sla-field-choice')).toHaveValue('remediation-sla-date');
        await expect(card.getByRole('spinbutton', { name: 'משך SLA — תאריך', exact: true })).toHaveValue('1');
        await expect(card.getByTestId('sla-policy-version')).toContainText(`גרסה ${version}`);
        await shot(page, 'SLA-F03-persisted-after-reload');

        await navigate(page, 'דשבורד');
        const dashboard = await good(page, `/api/dashboard?roomId=${roomId}`);
        expect(dashboard.sla).toMatchObject({ enabled: true, within: 1, breached: 1, missingOpen: 1 });
        const summary = page.getByRole('region', { name: 'מדדי SLA' });
        await expect(summary.getByRole('button', { name: /בחריגה עכשיו/ })).toContainText('1');
        await summary.getByRole('button', { name: /בחריגה עכשיו/ }).click();
        const breached = f.tickets.find(ticket => ticket.kind === 'breached');
        await expect(page.locator('.tamar-sla-result')).toHaveCount(1);
        await expect(page.locator('.tamar-sla-result')).toContainText(breached.ticketNumber);
        await shot(page, 'SLA-F03-dashboard-drilldown');
        await page.getByRole('button', { name: 'סגירת חלון SLA', exact: true }).click();

        await login(reader, f.readerNumber);
        expect((await good(reader, `/api/sla/rooms/${roomId}`)).canManage).toBe(false);
        const deniedPreview = await api(reader, `/api/sla/rooms/${roomId}/preview`, 'POST', { policy: activated.outgoing.policy });
        const deniedActivation = await api(reader, `/api/sla/rooms/${roomId}`, 'PUT', activated.outgoing);
        expect(deniedPreview.status).toBe(403); expect(deniedActivation.status).toBe(403);

        const workerFilter = { ticketId: new ObjectId(breached.id), kind: 'BREACHED', policyVersion: version };
        await expect.poll(async () => (await dbRead('slaEvents', workerFilter, { kind: 1, policyVersion: 1, thresholdAt: 1, processedAt: 1 })).length,
            { timeout: 330000, intervals: [1000, 2000, 5000], message: 'Unmodified five-minute SLA worker processes the UI-activated policy' }).toBe(1);
        const workerEvents = await dbRead('slaEvents', workerFilter, { kind: 1, policyVersion: 1, thresholdAt: 1, processedAt: 1 });
        const workerTicket = await dbRead('tickets', { _id: new ObjectId(breached.id) }, { 'sla.nextCheckAt': 1, 'sla.dueAt': 1, 'sla.policyVersion': 1 });
        expect(workerTicket[0].sla.nextCheckAt).toBeNull();
        expect(new Date(workerEvents[0].thresholdAt).toISOString()).toBe(fresh.find(ticket => ticket.id === breached.id).sla.dueAt);
        await page.reload(); await enterRoom(page, f.room.name); await navigate(page, 'דשבורד');
        const afterWorker = await good(page, `/api/dashboard?roomId=${roomId}`);
        expect(afterWorker.sla).toMatchObject({ within: 1, breached: 1, missingOpen: 1 });
        await expect(page.getByRole('region', { name: 'מדדי SLA' }).getByRole('button', { name: /בחריגה עכשיו/ })).toContainText('1');

        // Freeze an actual closed SLA result, then change the policy through the
        // select controls and prove only the two remaining open inquiries move.
        const toClose = await good(page, `/api/tickets/${within.id}`);
        await good(page, `/api/tickets/${within.id}/close`, 'POST', { closureSummary: 'SLA snapshot preservation fixture' }, toClose.version);
        const closedBefore = await dbRead('tickets', { _id: new ObjectId(within.id) }, ticketProjection);
        expect(closedBefore[0].sla.outcome).toBe('met');
        card = await settings(page);
        await card.getByTestId('sla-field-choice').selectOption('remediation-sla-kind');
        await card.getByRole('spinbutton', { name: 'משך SLA — קצר', exact: true }).fill('24');
        await card.getByRole('spinbutton', { name: 'משך SLA — ארוך', exact: true }).fill('48');
        const selectPreview = await preview(page, card, roomId); expect(selectPreview.affectedOpen).toBe(2);
        const selectActivation = await activate(page, card, roomId);
        expect(selectActivation.body.data.policy.version).toBe(version + 1);
        expect(await dbRead('tickets', { _id: new ObjectId(within.id) }, ticketProjection)).toEqual(closedBefore);
        const selectFresh = await good(page, `/api/tickets/${breached.id}`);
        expect(new Date(selectFresh.sla.dueAt).getTime() - new Date(selectFresh.createdAt).getTime()).toBe(24 * 3600000);
        expect((await good(page, `/api/sla/rooms/${roomId}`)).policy.mode).toBe('select');
        const stalePolicyVersion = await api(page, `/api/sla/rooms/${roomId}`, 'PUT', activated.outgoing);
        expect(stalePolicyVersion).toMatchObject({ ok: false, status: 409, code: 'SLA_VERSION_CONFLICT' });
        expect((await good(page, `/api/sla/rooms/${roomId}`)).policy.version).toBe(version + 1);
        record('SLA-F03', { room: f.room, tickets: f.tickets.map(({ id, kind, ticketNumber }) => ({ id, kind, ticketNumber })),
            previewReadOnly: true, initialVersion: initialPolicy.policy.version, activatedVersion: version, settingsVersion: currentPreview.settingsVersion,
            explicitConfirmation: true, exactPreviewTokenSubmitted: activated.outgoing.previewToken === currentPreview.previewToken,
            staleConflictCode: conflict.body.error.code, stalePolicyVersionStatus: stalePolicyVersion.status, persisted, persistedPolicy,
            dashboard: dashboard.sla, dashboardAfterWorker: afterWorker.sla, workerEvents, workerTicket,
            readerStatuses: [deniedPreview.status, deniedActivation.status], selectVersion: selectActivation.body.data.policy.version,
            closedSnapshotPreserved: true, sourceGroups: ['SLA-01', 'SLA-02', 'SLA-05'], setup: 'Fresh room/users/fields/tickets through authorized real APIs; both activations through manager UI' });
        await shot(page, 'SLA-F03-select-policy-and-closed-preservation');
    } finally { await context.close(); await readerContext.close(); }
});
