const ui=require('../full-system-acceptance/ui.cjs');
const { randomUUID, randomInt } = require('node:crypto');
const { test, expect, runtime, login, api, shot, record, enterRoom, navigate, dbRead } = require('./helpers.cjs');
const { within } = require('./supervision.cjs');
const ObjectId = require('../../tamar-server/node_modules/mongoose').Types.ObjectId;
const uniqueNumber = () => `7${String(randomInt(0, 100000000)).padStart(8, '0')}`;
const creationResponse = (page) => page.waitForResponse(r => new URL(r.url()).pathname === '/api/tickets' && r.request().method() === 'POST');
const description = (page) => page.locator('main textarea').first();
const chainFields = [
    { id: 'rem-parent', name: 'אב תיקון', type: 'select', options: ['A', 'B'], required: true },
    { id: 'rem-child', name: 'בן תיקון', type: 'select', options: ['X'], parentId: 'rem-parent', dependencyMap: { A: ['X'], B: [] }, required: true },
    { id: 'rem-grand', name: 'נכד תיקון', type: 'select', options: ['G'], parentId: 'rem-child', dependencyMap: { X: ['G'] }, required: true },
    { id: 'rem-optional', name: 'בן אופציונלי תיקון', type: 'select', options: ['O'], parentId: 'rem-parent', dependencyMap: { A: ['O'], B: [] }, required: false },
    { id: 'rem-multi', name: 'בחירה מרובה תיקון', type: 'multiselect', options: ['MULTI-ONE', 'MULTI-TWO'], required: false }
];

async function fixture(page, { dependencies = false, assignment = true } = {}) {
    await login(page, '990000005');
    const label = `Inquiry ${randomUUID().slice(0, 10)}`;
    const roomResponse = await api(page, `/api/sub-environments/${runtime.ids.subEnvironment}/rooms`, 'POST', { name: label, requestId: randomUUID(), fieldCopies: [] });
    expect(roomResponse.ok, JSON.stringify(roomResponse)).toBe(true);
    const room = roomResponse.data;
    const number = uniqueNumber();
    const userResponse = await api(page, '/api/users', 'POST', {
        personalNumber: number, displayName: `${label} assignee`, role: 'ROOM_USER',
        scope: { scopeType: 'ROOM', scopeId: room.id, systemId: runtime.ids.system, environmentId: runtime.ids.environment, subEnvironmentId: runtime.ids.subEnvironment, roomId: room.id }
    });
    expect(userResponse.ok, JSON.stringify(userResponse)).toBe(true);
    const settingsUrl = `/api/settings/rooms/${room.id}`;
    const settings = (await api(page, settingsUrl)).data;
    settings.value.general = { ...settings.value.general, userAssignmentEnabled: assignment, automaticAssignmentEnabled: false,
        incidentDescriptionTemplates: [{ id: 'rem-template', title: 'תבנית תיקון', content: 'תוכן תבנית תיקון', enabled: true }] };
    if (dependencies) settings.value.fields.push(...chainFields.map(field => ({ ...field, active: true, visible: true, showInNewInquiry: true })));
    expect((await api(page, settingsUrl, 'PUT', { value: settings.value }, settings.version)).ok).toBe(true);
    await page.reload();
    await enterRoom(page, room.name);
    await navigate(page, 'פנייה חדשה');
    await expect(page.getByRole('textbox', { name: 'שם הלקוח', exact: true })).toBeVisible();
    return { room, user: { id: userResponse.data.id, number, name: `${label} assignee` }, customer: uniqueNumber(), label };
}

async function fill(page, f, { preserveDescription = false } = {}) {
    await page.getByRole('textbox', { name: 'מספר אישי של הלקוח', exact: true }).fill(f.customer);
    await page.getByRole('textbox', { name: 'שם הלקוח', exact: true }).fill(f.label);
    await page.getByRole('textbox', { name: 'טלפון ליצירת קשר', exact: true }).fill('0500000000');
    if (!preserveDescription) await description(page).fill(`טיוטת ${f.label}`);
}

async function createdFrom(response) {
    expect(response.status()).toBe(201);
    const ticket = (await response.json()).data;
    expect(ticket.id).toMatch(/^[a-f0-9]{24}$/);
    return ticket;
}

test('[REM-F02] creation → manual assignment retry → another user My Tasks → fresh read and reload', async ({ page, browser }) => {
    const f = await fixture(page);
    await fill(page, f);
    const writes = [];
    page.on('request', r => { if (new URL(r.url()).pathname === '/api/tickets' && r.method() === 'POST') writes.push(r.postDataJSON()); });
    const pending = creationResponse(page);
    await page.getByRole('button', { name: 'פרסם פנייה', exact: true }).click();
    const ticket = await createdFrom(await pending);
    const drawer = page.locator('aside[aria-hidden="false"]').filter({ has: page.getByRole('heading', { name: 'שיוך משתמשים', exact: true }) });
    await expect(page.locator('.inquiry-tab-button--active')).toHaveText('טופס');
    await expect(drawer).toHaveCount(0);
    await page.getByRole('button', {name: /^שיוך משתמשים/}).click();
    await expect(drawer).toContainText(f.room.name);
    await drawer.getByRole('button').filter({ hasText: f.user.name }).click();
    let fail = true;
    const assignmentRequests = [];
    await page.route(url => url.pathname === `/api/tickets/${ticket.id}/assignees`, async route => {
        assignmentRequests.push(route.request().postDataJSON());
        if (fail) { fail = false; return route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ success: false, error: { code: 'TEST_ASSIGNMENT_RETRY', message: 'Injected retryable assignment failure' } }) }); }
        return route.fallback();
    });
    const first = page.waitForResponse(r => new URL(r.url()).pathname === `/api/tickets/${ticket.id}/assignees`);
    await drawer.getByRole('button', { name: 'שמור שיוך', exact: true }).click();
    expect((await first).status()).toBe(503);
    await expect(drawer).toContainText('שמירת השיוך נכשלה');
    const saved = page.waitForResponse(r => new URL(r.url()).pathname === `/api/tickets/${ticket.id}/assignees` && r.ok());
    await drawer.getByRole('button', { name: 'שמור שיוך', exact: true }).click();
    await saved;
    await expect(drawer).toHaveCount(0);
    expect(writes).toHaveLength(1);
    expect(assignmentRequests).toHaveLength(2);
    expect(assignmentRequests.every(value => value.assigneeIds.includes(f.user.id))).toBe(true);
    const fresh = await api(page, `/api/tickets/${ticket.id}`);
    expect(fresh.data.activeAssigneeIds).toContain(f.user.id);
    const persisted = await dbRead('tickets', { _id: new ObjectId(ticket.id) }, { activeAssigneeIds: 1, currentRoomId: 1, ticketNumber: 1 });
    expect(persisted[0].activeAssigneeIds.map(String)).toContain(f.user.id);
    expect(String(persisted[0].currentRoomId)).toBe(f.room.id);
    const context = await browser.newContext();
    const other = await context.newPage();
    try {
        await login(other, f.user.number); await enterRoom(other, f.room.name); await navigate(other, 'המשימות שלי');
        await other.getByPlaceholder('חיפוש לפי מספר פנייה, נושא או תיאור...').fill(ticket.ticketNumber);
        await expect(other.getByTestId('board-item-row').filter({ hasText: ticket.ticketNumber })).toBeVisible();
        await other.reload(); await enterRoom(other, f.room.name); await navigate(other, 'המשימות שלי');
        await other.getByPlaceholder('חיפוש לפי מספר פנייה, נושא או תיאור...').fill(ticket.ticketNumber);
        await expect(other.getByTestId('board-item-row').filter({ hasText: ticket.ticketNumber })).toBeVisible();
        await shot(other, `REM-F02-${ticket.id}-assigned-my-tasks`);
    } finally { await context.close(); }
    record(`REM-F02-${ticket.id}`, { ticketId: ticket.id, roomId: f.room.id, assignedUserId: f.user.id, creationRequests: writes.length, assignmentRequests, persisted, faultInjection: 'first assignment PUT only; successful retry and downstream views use real API' });
});

test('[REM-F04] history canonical-ID detail and return preserve draft; denied/deleted views expose no detail', async ({ page, eventCollector }) => {
    const f = await fixture(page, { assignment: false });
    const seeded = await api(page, '/api/tickets', 'POST', { roomId: f.room.id, subject: `History ${f.label}`, description: `Original history ${f.label}`, priority: 'LOW', fieldValues: { customerId: f.customer } });
    expect(seeded.ok).toBe(true);
    await fill(page, f);
    const list = page.waitForResponse(r => new URL(r.url()).pathname === '/api/tickets' && r.request().method() === 'GET' && new URL(r.url()).searchParams.get('customerId') === f.customer);
    await page.getByRole('button', { name: /היסטוריית לקוח/ }).click(); await list;
    const history = page.getByRole('dialog', { name: 'פניות פתוחות של הלקוח', exact: true });
    const row = history.locator('article').filter({ hasText: seeded.data.ticketNumber });
    const detail = page.waitForResponse(r => new URL(r.url()).pathname === `/api/tickets/${seeded.data.id}` && r.ok());
    eventCollector.mark(page, 'history-authorized-detail-open');
    await row.getByRole('button', { name: 'צפה', exact: true }).click(); await detail;
    const modal = page.getByTestId('ticket-details-modal');
    await expect(modal).toContainText(seeded.data.description);
    await expect(modal).toContainText(seeded.data.ticketNumber);
    await shot(page, `REM-F04-${seeded.data.id}-detail`);
    eventCollector.mark(page, 'history-authorized-detail-close');
    await page.getByTestId('ticket-details-close').click();
    await ui.expectValue(page.getByRole('textbox', { name: 'שם הלקוח', exact: true }), f.label);
    await ui.expectValue(description(page), `טיוטת ${f.label}`);
    const detailUrl = url => url.pathname === `/api/tickets/${seeded.data.id}`;
    for (const status of [403, 404]) {
        const handler = route => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify({ success: false, error: { code: 'TEST_INACCESSIBLE', message: 'Injected inaccessible record' } }) });
        await page.route(detailUrl, handler);
        const failure = page.waitForResponse(r => new URL(r.url()).pathname === `/api/tickets/${seeded.data.id}` && r.status() === status);
        eventCollector.mark(page, `history-injected-${status}-detail-open`);
        await row.getByRole('button', { name: 'צפה', exact: true }).click(); await failure;
        await expect(modal).toContainText(status === 403 ? 'אין הרשאה' : 'אינה זמינה או נמחקה');
        await expect(modal).not.toContainText(seeded.data.description);
        eventCollector.mark(page, `history-injected-${status}-detail-close`);
        await page.getByTestId('ticket-details-close').click();
        await page.unroute(detailUrl, handler);
    }
    eventCollector.mark(page, 'history-list-close');
    await history.getByRole('button', { name: 'סגור היסטוריית לקוח', exact: true }).click();
    await ui.expectValue(description(page), `טיוטת ${f.label}`);
    await ui.expectValue(page.getByRole('textbox', { name: 'שם הלקוח', exact: true }), f.label);
    await expect(page.getByRole('button', { name: 'פרסם פנייה', exact: true })).toBeEnabled();
    eventCollector.mark(page, 'history-returned-draft-visible-and-publication-enabled');
    record(`REM-F04-${seeded.data.id}-event-correlation`, eventCollector.snapshot());
    record(`REM-F04-${seeded.data.id}`, { ticketId: seeded.data.id, ticketNumber: seeded.data.ticketNumber, draftRetained: true, realAuthorizedGet: true, faultInjection: '403 and 404 GET responses supplement real authorized journey' });
});

test('[REM-F04-latency] controlled real Settings response latency exposes application cancellation on history detail close twice', async ({ page, eventCollector }) => {
    test.info().annotations.push({ type: 'evidence-type', description: 'CONTROLLED_LATENCY_REAL_ENDPOINT_NOT_HISTORICAL_CAUSAL_PROOF' });
    const f = await fixture(page, { assignment: false });
    const seeded = await api(page, '/api/tickets', 'POST', { roomId: f.room.id, subject: `Latency history ${f.label}`, description: `Latency detail ${f.label}`, priority: 'LOW', fieldValues: { customerId: f.customer } });
    expect(seeded.ok).toBe(true); await fill(page, f);
    const listResponse = page.waitForResponse(r => new URL(r.url()).pathname === '/api/tickets' && new URL(r.url()).searchParams.get('customerId') === f.customer);
    await page.getByRole('button', { name: /היסטוריית לקוח/ }).click(); await listResponse;
    const history = page.getByRole('dialog', { name: 'פניות פתוחות של הלקוח', exact: true });
    const row = history.locator('article').filter({ hasText: seeded.data.ticketNumber });
    const settingsPath = `/api/settings/rooms/${f.room.id}`, repetitions = [];
    const settingsUrl = url => url.pathname === settingsPath;
    for (const repetition of [1, 2]) {
        let release, backendStatus = null, intercepted = 0, fulfillmentAfterAbort = null, actionFailure = null;
        const activeHandlers = [];
        const gate = new Promise(resolve => { release = resolve; });
        const handler = async route => {
            if (route.request().method() !== 'GET') return route.fallback();
            intercepted++;
            let settle;
            const settled = new Promise(resolve => { settle = resolve; }); activeHandlers.push(settled);
            // Read the genuine backend response first, then delay delivery. No
            // synthetic response or route.abort participates in cancellation.
            try {
                const realResponse = await route.fetch(); backendStatus = realResponse.status();
                await gate;
                try { await route.fulfill({ response: realResponse }); fulfillmentAfterAbort = 'fulfilled-after-release'; }
                catch (error) { fulfillmentAfterAbort = `already-cancelled: ${error.message}`; }
            } finally { settle(); }
        };
        await page.route(settingsUrl, handler);
        try {
            eventCollector.mark(page, `controlled-latency-${repetition}-open`, { injection: 'hold-delivery-of-real-Settings-response' });
            const detailResponse = page.waitForResponse(r => new URL(r.url()).pathname === `/api/tickets/${seeded.data.id}` && r.ok());
            await row.getByRole('button', { name: 'צפה', exact: true }).click(); await detailResponse;
            await expect.poll(() => backendStatus, { message: 'Genuine Settings response is fetched before controlled delivery gate' }).toBe(200);
            await expect(page.getByTestId('ticket-details-modal')).toContainText(seeded.data.description);
            const failed = page.waitForEvent('requestfailed', { predicate: request => new URL(request.url()).pathname === settingsPath && request.method() === 'GET', timeout: 12000 });
            eventCollector.mark(page, `controlled-latency-${repetition}-close`);
            await page.getByTestId('ticket-details-close').click();
            const aborted = await failed;
            expect(aborted.failure()?.errorText).toContain('ERR_ABORTED');
            await ui.expectValue(page.getByRole('textbox', { name: 'שם הלקוח', exact: true }), f.label);
            await ui.expectValue(description(page), `טיוטת ${f.label}`);
            await expect(page.getByRole('button', { name: 'פרסם פנייה', exact: true })).toBeEnabled();
            eventCollector.mark(page, `controlled-latency-${repetition}-draft-preserved`);
            repetitions.push({ repetition, backendStatus, intercepted, browserFailure: aborted.failure()?.errorText, draftRetained: true, publicationEnabled: true });
        } catch (error) { actionFailure = error; throw error;
        } finally {
            release();
            try {
                await within(Promise.all(activeHandlers), 5000, 'Controlled Settings handlers settle after release');
                await within(page.unroute(settingsUrl, handler), 5000, 'Controlled Settings route removal');
            } catch (cleanupError) {
                record(`REM-F04-latency-${seeded.data.id}-cleanup-${repetition}`, { message: cleanupError.message, originalFailure: actionFailure?.message || null });
                if (!actionFailure) throw cleanupError;
            }
        }
        repetitions[repetitions.length - 1].deliveryAfterRelease = fulfillmentAfterAbort;
    }
    await history.getByRole('button', { name: 'סגור היסטוריית לקוח', exact: true }).click();
    const snapshot = eventCollector.snapshot();
    const abortSignals = snapshot.events.filter(event => event.kind === 'settings-abort-signal' && event.path === settingsPath);
    expect(abortSignals.length).toBeGreaterThanOrEqual(2);
    expect(abortSignals.filter(event => /useRoomSettings/.test(event.stack)).length).toBeGreaterThanOrEqual(2);
    record(`REM-F04-latency-${seeded.data.id}`, { evidenceType: 'CONTROLLED_LATENCY_REAL_ENDPOINT_NOT_HISTORICAL_CAUSAL_PROOF', ticketId: seeded.data.id, repetitions, snapshot, historicalTwoAborts: 'NOT_REPRODUCED_WITH_NATURAL_TIMING; historical cause remains UNKNOWN. This separate controlled latency test demonstrates a present application cancellation path only.', productionChanges: false, routeAbortUsed: false });
    await shot(page, `REM-F04-latency-${seeded.data.id}-draft-preserved`);
});

test('[REM-F05] available required chain blocks; explicit empty mapping clears descendants and publishes real values', async ({ page }) => {
    const f = await fixture(page, { dependencies: true, assignment: false }); await fill(page, f);
    const parent = page.getByRole('combobox', { name: 'אב תיקון', exact: true });
    const child = page.getByRole('combobox', { name: 'בן תיקון', exact: true });
    const grand = page.getByRole('combobox', { name: 'נכד תיקון', exact: true });
    const writes = [];
    page.on('request', r => { if (new URL(r.url()).pathname === '/api/tickets' && r.method() === 'POST') writes.push(r.postDataJSON()); });
    await ui.chooseOption(parent, 'A');
    await page.getByRole('button', { name: 'פרסם פנייה', exact: true }).click();
    await expect(page.getByText('יש להשלים את כל שדות החובה לפני הפרסום', { exact: true }).first()).toBeVisible();
    expect(writes).toHaveLength(0);
    await ui.chooseOption(child, 'X'); await ui.chooseOption(grand, 'G');
    await ui.chooseOption(parent, 'B');
    await expect(child).toBeDisabled(); await ui.expectValue(child, '');
    await expect(grand).toBeDisabled(); await ui.expectValue(grand, '');
    await expect(child).toContainText('השדה אינו חל על הבחירה הנוכחית');
    await page.getByRole('button', { name: 'MULTI-ONE', exact: true }).click();
    await page.getByRole('button', { name: 'MULTI-TWO', exact: true }).click();
    const pending = creationResponse(page);
    await page.getByRole('button', { name: 'פרסם פנייה', exact: true }).click();
    const ticket = await createdFrom(await pending);
    expect(writes).toHaveLength(1);
    const fresh = (await api(page, `/api/tickets/${ticket.id}`)).data;
    expect(fresh.fieldValues).toMatchObject({ 'rem-parent': 'B', 'rem-child': '', 'rem-grand': '', 'rem-multi': ['MULTI-ONE', 'MULTI-TWO'] });
    const persisted = await dbRead('tickets', { _id: new ObjectId(ticket.id) }, { fieldValues: 1, ticketNumber: 1 });
    expect(persisted[0].fieldValues).toEqual(fresh.fieldValues);
    const invalid = await api(page, '/api/tickets', 'POST', { roomId: f.room.id, subject: 'Invalid dependent required', description: 'Should never persist', priority: 'LOW', fieldValues: { 'rem-parent': 'A', 'rem-child': '' } });
    expect(invalid.status).toBe(400); expect(invalid.code).toBe('INVALID_DEPENDENT_FIELD_VALUE');
    expect(await dbRead('tickets', { currentRoomId: new ObjectId(f.room.id) }, { ticketNumber: 1 })).toHaveLength(1);
    await page.reload(); await enterRoom(page, f.room.name); await navigate(page, 'פניות פתוחות');
    await page.getByPlaceholder('חיפוש לפי מספר פנייה, נושא או תיאור...').fill(ticket.ticketNumber);
    await expect(page.getByTestId('board-item-row')).toContainText(ticket.ticketNumber);
    record(`REM-F05-${ticket.id}`, { ticketId: ticket.id, writes: writes.length, persisted, invalid, reload: true });
    await shot(page, `REM-F05-${ticket.id}-published`);
});

test('[REM-F07] text slash, template selection, invalid and pending Ctrl Enter, Ctrl S confirmation and unmount cleanup', async ({ page }) => {
    const f = await fixture(page, { assignment: false });
    const writes = [];
    page.on('request', r => { if (new URL(r.url()).pathname === '/api/tickets' && r.method() === 'POST') writes.push(r.postDataJSON()); });
    await description(page).press('/'); await ui.expectValue(description(page), '/');
    await expect(page.getByRole('dialog', { name: 'בחירת תבנית', exact: true })).toHaveCount(0);
    await page.getByRole('button', { name: 'קיצורי מקלדת', exact: true }).focus(); await page.keyboard.press('/');
    const templates = page.getByRole('dialog', { name: 'בחירת תבנית', exact: true });
    await expect(templates).toBeVisible();
    await templates.getByRole('button').filter({ hasText: 'תוכן תבנית תיקון' }).click();
    await ui.expectValue(description(page), '/\nתוכן תבנית תיקון');
    await description(page).press('Control+Enter');
    await expect(page.getByText('יש להשלים את כל שדות החובה לפני הפרסום', { exact: true }).first()).toBeVisible();
    expect(writes).toHaveLength(0);
    await fill(page, f, { preserveDescription: true });
    const templateDescription = '/\nתוכן תבנית תיקון';
    await ui.expectValue(description(page), templateDescription);
    await description(page).press('Control+s');
    await expect(page.getByText('לפרסם ולסגור?', { exact: true })).toBeVisible();
    await page.keyboard.press('Control+Enter'); expect(writes).toHaveLength(0);
    expect(await dbRead('tickets', { currentRoomId: new ObjectId(f.room.id) }, { ticketNumber: 1 })).toHaveLength(0);
    await page.getByRole('button', { name: 'ביטול', exact: true }).filter({ visible: true }).click();
    let release; const hold = new Promise(resolve => { release = resolve; });
    await page.route(url => url.pathname === '/api/tickets', async route => {
        if (route.request().method() !== 'POST') return route.fallback();
        await hold; return route.fallback();
    });
    const request = page.waitForRequest(r => new URL(r.url()).pathname === '/api/tickets' && r.method() === 'POST');
    const pending = creationResponse(page);
    await description(page).press('Control+Enter'); await request;
    await expect(page.getByRole('button', { name: 'פרסם פנייה', exact: true })).toBeDisabled();
    await description(page).press('Control+Enter');
    expect(writes).toHaveLength(1); release();
    const ticket = await createdFrom(await pending);
    expect(writes[0].description).toBe(templateDescription);
    const published = (await api(page, `/api/tickets/${ticket.id}`)).data;
    expect(published.description).toBe(templateDescription);
    const beforeUpdate = await dbRead('tickets', { _id: new ObjectId(ticket.id) }, { description: 1, version: 1 });
    expect(beforeUpdate[0].description).toBe(templateDescription);
    const updatedDescription = `${templateDescription}\nעדכון רב שורות`;
    const updated = await api(page, `/api/tickets/${ticket.id}`, 'PATCH', { description: updatedDescription }, published.version);
    expect(updated.ok).toBe(true);
    expect((await api(page, `/api/tickets/${ticket.id}`)).data.description).toBe(updatedDescription);
    const afterUpdate = await dbRead('tickets', { _id: new ObjectId(ticket.id) }, { description: 1, version: 1 });
    expect(afterUpdate[0].description).toBe(updatedDescription);
    await fill(page, { ...f, customer: uniqueNumber(), label: `${f.label} CtrlS` });
    await description(page).press('Control+s');
    await expect(page.getByText('לפרסם ולסגור?', { exact: true })).toBeVisible();
    // Current approved contract closes the inquiry atomically and requires the
    // normal closure summary; the old screen-only close contract is obsolete.
    const closureSummary = `סיכום טיפול לביקורת קיצור מקלדת ${f.label}`;
    await page.getByRole('textbox', { name: 'סיכום טיפול פנימי', exact: true }).fill(closureSummary);
    const closing = creationResponse(page);
    await page.getByRole('button', { name: 'אישור', exact: true }).click();
    const second = await createdFrom(await closing);
    await expect(page.getByRole('heading', { name: `פניות פתוחות - ${f.room.name}`, exact: true })).toBeVisible();
    const secondFresh = (await api(page, `/api/tickets/${second.id}`)).data;
    expect(secondFresh.description).toBe(`טיוטת ${f.label} CtrlS`);
    expect(secondFresh.status).toBe('CLOSED');
    const secondPersisted = await dbRead('tickets', { _id: new ObjectId(second.id) }, { status: 1, closure: 1 });
    expect(secondPersisted).toHaveLength(1);
    expect(secondPersisted[0].status).toBe('CLOSED');
    await page.keyboard.press('Control+Enter'); expect(writes).toHaveLength(2);
    record(`REM-F07-${ticket.id}`, { ticketId: ticket.id, ctrlSTicketId: second.id, secondFresh, secondPersisted, creationRequests: writes.length, listenerBeforeAction: true, templateSelectedAndPublished: true, templateDescription, beforeUpdate, afterUpdate, textSlashPreserved: true, pendingGuard: true, ctrlSExplicitConfirmation: true, unmounted: true });
    await shot(page, `REM-F07-${ticket.id}-after-unmount`);
});

test('[REM-F02-CANCEL] dismissing post-publication assignment retains the created ticket and starts a distinct draft', async ({ page }) => {
    const f = await fixture(page); await fill(page, f);
    const pending = creationResponse(page);
    await page.getByRole('button', { name: 'פרסם פנייה', exact: true }).click();
    const ticket = await createdFrom(await pending);
    const drawer = page.locator('aside[aria-hidden="false"]').filter({ has: page.getByRole('heading', { name: 'שיוך משתמשים', exact: true }) });
    await expect(page.locator('.inquiry-tab-button--active')).toHaveText('טופס');
    await expect(drawer).toHaveCount(0);
    await page.getByRole('button', {name: /^שיוך משתמשים/}).click();
    await drawer.getByRole('button', { name: 'ביטול', exact: true }).click();
    await expect(drawer).toHaveCount(0);
    await page.getByRole('textbox', { name: 'שם הלקוח', exact: true }).fill('טיוטה נפרדת לאחר ביטול שיוך');
    const fresh = (await api(page, `/api/tickets/${ticket.id}`)).data;
    expect(fresh.status).toBe('OPEN'); expect(fresh.activeAssigneeIds).toEqual([]);
    expect(fresh.fieldValues.customerName).toBe(f.label);
    expect(await dbRead('tickets', { _id: new ObjectId(ticket.id) }, { status: 1 })).toHaveLength(1);
    record(`REM-F02-CANCEL-${ticket.id}`, { ticketId: ticket.id, existsAfterCancel: true, unassigned: true, newDraftIsSeparate: true });
});

test('[REM-F02-LATE] room switch while successful creation response is delayed cannot reset or assign the new draft', async ({ page }) => {
    const f = await fixture(page); await fill(page, f);
    let release; const hold = new Promise(resolve => { release = resolve; });
    let created;
    await page.route(url => url.pathname === '/api/tickets', async route => {
        if (route.request().method() !== 'POST') return route.fallback();
        const response = await route.fetch(); created = await response.json(); await hold; return route.fulfill({ response });
    });
    const pending = creationResponse(page);
    await page.getByRole('button', { name: 'פרסם פנייה', exact: true }).click();
    await expect.poll(() => created?.data?.id).toBeTruthy();
    const roomPicker = page.getByRole('combobox', { name: 'חדר', exact: true });
    await ui.chooseOption(roomPicker, { label: 'Room B' });
    await expect(page.getByRole('heading', { name: 'פנייה חדשה - Room B', exact: true })).toBeVisible();
    await page.getByRole('textbox', { name: 'שם הלקוח', exact: true }).fill('טיוטה חדשה שלא תימחק');
    release(); await pending;
    await ui.expectValue(page.getByRole('textbox', { name: 'שם הלקוח', exact: true }), 'טיוטה חדשה שלא תימחק');
    await expect(page.locator('aside[aria-hidden="false"]').filter({ has: page.getByRole('heading', { name: 'שיוך משתמשים', exact: true }) })).toHaveCount(0);
    const fresh = (await api(page, `/api/tickets/${created.data.id}`)).data;
    expect(fresh.currentRoomId).toBe(f.room.id); expect(fresh.activeAssigneeIds).toEqual([]);
    record(`REM-F02-LATE-${fresh.id}`, { ticketId: fresh.id, creationRoomId: f.room.id, newDraftPreserved: true, noWrongAssignment: true, faultInjection: 'delay of a real successful creation response only' });
});
