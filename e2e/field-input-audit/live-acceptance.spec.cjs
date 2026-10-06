const { test, expect } = require('@playwright/test');
const fs = require('node:fs');
const path = require('node:path');
const { runtime, resetFixture, api, openSettings } = require('../field-editor/live-helpers.cjs');
const output = path.resolve('artifacts/field-input-audit/acceptance');
const record = (name, value) => fs.writeFileSync(path.join(output, `${name}.json`), JSON.stringify(value, null, 2));
test.afterEach(async ({ page }, info) => {
    if (info.status !== info.expectedStatus && info.title.includes('room creation')) {
        record('room-copy-failure-events', await page.evaluate(() => window.__copyEvents || []));
    }
});
async function login(page, number = '990000003') {
    await page.goto(runtime.origin); await page.locator('input[name="local-development-personal-number"]').fill(number);
    await page.locator('form button[type="submit"]').click();
    await page.waitForFunction(async () => (await import('/src/store/session.store.js')).useSessionStore.getState().authStatus === 'authenticated');
}
async function request(page, url, method = 'GET', body, version) {
    return page.evaluate(async ({ url, method, body, version }) => {
        const { authenticatedHttpClient } = await import('/src/features/tickets/boards/api/authenticatedHttpClient.js');
        try { const result = await authenticatedHttpClient(url, { method, ...(body ? { body } : {}), ...(version !== undefined ? { headers: { 'If-Match': `"${version}"` } } : {}) }); return { ok: true, data: result.data }; }
        catch (error) { return { ok: false, status: error.status, code: error.code }; }
    }, { url, method, body, version });
}
async function prepare(page) {
    await openSettings(page); await resetFixture(page);
    const fresh = await api(page); fresh.data.value.general.automaticAssignmentEnabled = false;
    fresh.data.value.general.userAssignmentEnabled = true;
    fresh.data.value.fields.push({ id: 'acceptance-text', name: 'טקסט קבלה', type: 'text', active: true, visible: true, showInDetails: true, showInNewInquiry: true, required: false });
    fresh.data.value.sections[0].fields.push({ id: 'acceptance-text', width: 'full' });
    expect((await api(page, 'PUT', fresh.data.value, fresh.data.version)).ok).toBe(true);
}
async function createTicket(page, suffix = '') {
    const r = await request(page, '/api/tickets', 'POST', { roomId: runtime.roomId, subject: `פניית קבלה ${suffix}`, description: 'תיאור סינתטי לקבלה', priority: 'LOW', fieldValues: { customerId: 'S001234', 'acceptance-text': 'ערך מקורי' } });
    expect(r.ok, JSON.stringify(r)).toBe(true); return r.data;
}
async function failNext(page, pathname, method) {
    const match = url => url.pathname === pathname;
    let used = false;
    const handler = async route => {
        if (used || route.request().method() !== method) return route.fallback();
        used = true;
        return route.fulfill({ status: 503, json: { success: false, error: { code: 'ACCEPTANCE_TEMPORARY_FAILURE', message: 'כשל בדיקה זמני' } } });
    };
    await page.route(match, handler);
}

test('real authorized alphanumeric creation/search contract is exercised without changing auth configuration', async ({ page }) => {
    await login(page, '990000005'); const options = (await request(page, '/api/users/options')).data;
    const room = options.rooms.find(item => item.id === runtime.roomId);
    const scope = { scopeType: 'ROOM', scopeId: room.id, systemId: room.systemId, environmentId: room.environmentId, subEnvironmentId: room.subEnvironmentId, roomId: room.id };
    const numeric = await request(page, '/api/users', 'POST', { personalNumber: `00${String(Date.now()).slice(-7)}`, displayName: 'מספר סינתטי לקבלה', role: 'ROOM_USER', scope });
    expect(numeric.ok).toBe(true);
    const alpha = await request(page, '/api/users', 'POST', { personalNumber: 's001234', displayName: 'רשומה אלפאנומרית סינתטית', role: 'ROOM_USER', scope });
    // The current runtime shares its numeric identity pattern with user creation
    // and full-number hash lookup. Do not broaden it to manufacture acceptance.
    expect(alpha).toMatchObject({ ok: false, status: 401, code: 'IDENTITY_CLAIMS_INVALID' });
    record('alphanumeric-contract', { authenticatedNumericOperator: true, authorizedNumericCreation: true, lowercaseAlphanumericCreation: alpha, positiveAlphanumericIntegration: 'blocked: existing numeric pattern in shared PersonalNumberService; no auth configuration change' });
});

test('real settings autosave retry keeps a failed draft and releases navigation only after the persisted write', async ({ page }) => {
    await login(page); await prepare(page);
    // Fixture writes deliberately happen outside the mounted editor. Reopen
    // from the persisted version before testing a transient (not stale) save.
    await page.reload(); await openSettings(page);
    await page.getByRole('button', { name: 'הגדרות כלליות', exact: true }).click();
    const title = page.getByLabel('שם התבנית', { exact: true }); await expect(title).toBeVisible();
    const fresh = await api(page); const writes = [];
    page.on('request', r => { if (new URL(r.url()).pathname === `/api/settings/rooms/${runtime.roomId}` && r.method() === 'PUT') writes.push(r.headers()['if-match']); });
    await failNext(page, `/api/settings/rooms/${runtime.roomId}`, 'PUT');
    const draft = 'טיוטת קבלה מול המסד'; await title.fill(draft);
    await expect(page.getByText('השמירה נכשלה', { exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'דשבורד', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'יש שינויים שלא נשמרו' }); await expect(dialog).toBeVisible();
    await dialog.getByRole('button', { name: 'המשך עריכה', exact: true }).click(); await expect(title).toHaveValue(draft);
    expect((await api(page)).data.value.general.incidentDescriptionTemplates[0].title).not.toBe(draft);
    await page.getByRole('button', { name: 'דשבורד', exact: true }).click();
    await dialog.getByRole('button', { name: 'שמירה והמשך', exact: true }).click(); await expect(dialog).toHaveCount(0);
    expect((await api(page)).data.value.general.incidentDescriptionTemplates[0].title).toBe(draft);
    expect(writes).toEqual([`"${fresh.data.version}"`, `"${fresh.data.version}"`]);
    await page.getByRole('button', { name: 'הגדרות מערכת', exact: true }).click(); await page.getByRole('button', { name: 'הגדרות כלליות', exact: true }).click();
    await expect(title).toHaveValue(draft); await page.screenshot({ path: path.join(output, 'autosave-real-persisted.png') });
    record('autosave-real', { failureRetained: true, stayRetained: true, samePreconditionRetried: true, actualSaveAndFreshRead: true, reopenedDraft: true });
});

test('SLA application controls are locally editable but activation is absent; existing assignment/closure API contracts remain enforced', async ({ page }) => {
    await login(page); await prepare(page); await page.getByRole('button', { name: 'הגדרות כלליות', exact: true }).click();
    const card = page.getByTestId('sla-settings-card'); await expect(card).toBeVisible();
    const choice = card.getByTestId('sla-field-choice'); await expect(choice).toBeEnabled();
    const fields = await choice.locator('option').evaluateAll(nodes => nodes.map(node => node.value).filter(Boolean)); expect(fields.length).toBeGreaterThan(0);
    const slaWrites = []; page.on('request', r => { if (new URL(r.url()).pathname.startsWith('/api/sla/') && r.method() !== 'GET') slaWrites.push(r.method()); });
    await choice.selectOption(fields[0]); const duration = card.locator('input[type="number"]').first();
    await duration.fill(''); await expect(duration).toHaveValue(''); await duration.fill('0'); expect(await duration.evaluate(node => node.validity.rangeUnderflow)).toBe(true);
    await duration.fill('1'); await expect(duration).toHaveValue('1'); await expect(card.locator('.tamar-sla-actions')).toHaveCount(0);
    expect(slaWrites).toEqual([]); await page.screenshot({ path: path.join(output, 'sla-controls-no-activation.png') });
    const ticket = await createTicket(page, 'חוזים');
    const users = await request(page, `/api/tickets/${ticket.id}/assignable-users?includeAssigned=true&page=1&limit=100`); expect(users.ok).toBe(true);
    const selected = users.data.items.find(user => user.eligibleRoomRole === 'ROOM_USER'); expect(selected).toBeTruthy();
    const assigned = await request(page, `/api/tickets/${ticket.id}/assignees`, 'PUT', { assigneeIds: [selected.id] }, ticket.version); expect(assigned.ok, JSON.stringify(assigned)).toBe(true);
    expect((await request(page, `/api/tickets/${ticket.id}`)).data.activeAssigneeIds).toContain(selected.id);
    const invalidAssignment = await request(page, `/api/tickets/${ticket.id}/assignees`, 'PUT', { assigneeIds: ['111111111111111111111111'] }, assigned.data.version); expect(invalidAssignment.ok).toBe(false);
    const boundaries = [];
    for (const value of ['  ', 'א', 'אב', 'x'.repeat(5001), 'ab\ncd']) {
        const response = await request(page, `/api/tickets/${ticket.id}/close`, 'POST', { closureSummary: value }, assigned.data.version);
        expect(response.status).toBe(400); boundaries.push({ length: value.length, status: response.status });
    }
    const closed = await request(page, `/api/tickets/${ticket.id}/close`, 'POST', { closureSummary: '  אבג  ' }, assigned.data.version); expect(closed.ok).toBe(true);
    const maxTicket = await createTicket(page, 'מקסימום'); const maxClose = await request(page, `/api/tickets/${maxTicket.id}/close`, 'POST', { closureSummary: 'x'.repeat(5000) }, maxTicket.version); expect(maxClose.ok).toBe(true);
    record('sla-assignment-closure', { managerEditableSla: true, activationButtonsAbsent: true, slaWrites, assignmentApiPositive: true, invalidAssigneeRejected: true, manualAssignmentUiStillUnreachable: true, invalidClosureBoundaries: boundaries, closureMinAndMaxAccepted: true });
});

test('actual room creation: copied fields, existing empty-name fallback, cancel, failed save and real persistence', async ({ page }) => {
    const steps = []; const checkpoint = async label => { const count = await page.getByTestId('organization-create-dialog').count(); steps.push({ label, dialog: count, name: count ? await page.getByTestId('organization-create-name').inputValue() : null }); record('room-copy-checkpoints', steps); };
    await login(page, '990000004'); await prepare(page);
    await page.evaluate(async () => {
        const { useSessionStore } = await import('/src/store/session.store.js');
        window.__copyEvents = [];
        useSessionStore.subscribe(state => window.__copyEvents.push({ type: 'state', time: performance.now(), hierarchyStatus: state.hierarchyStatus, view: state.currentView, sub: state.hierarchySubEnvironmentId }));
        for (const type of ['mousedown', 'click']) document.addEventListener(type, event => window.__copyEvents.push({ type, tag: event.target.tagName, testId: event.target.dataset.testid, text: event.target.closest('label,button')?.textContent.slice(0, 100) }), true);
    });
    await page.getByRole('button', { name: 'חזרה לבחירת חדרים', exact: true }).click();
    const action = page.getByTestId('organization-create-action'); await expect(action).toHaveText(/יצירת חדר/); await action.click();
    const modal = page.getByTestId('organization-create-dialog'); const roomName = page.getByTestId('organization-create-name');
    await roomName.fill('חדר לביטול'); await modal.getByRole('button', { name: 'ביטול', exact: true }).click(); await expect(modal).toHaveCount(0); await action.click(); await expect(roomName).toHaveValue('');
    await roomName.fill(`חדר קבלה ${Date.now()}`);
    await modal.getByRole('checkbox', { name: 'העתקת שדות נבחרים מחדרים בניהולי (רשות)' }).check();
    await checkpoint('copy enabled');
    const source = modal.locator('fieldset').filter({ has: page.locator('legend', { hasText: 'Room A' }) });
    try { await source.getByRole('checkbox', { name: /טקסט קבלה/ }).check({ timeout: 8000 }); }
    finally { record('room-copy-events', await page.evaluate(() => window.__copyEvents)); }
    await checkpoint('source selected'); const destination = source.getByRole('textbox', { name: 'שם ביעד: טקסט קבלה', exact: true });
    const subId = await page.evaluate(async () => (await import('/src/store/session.store.js')).useSessionStore.getState().hierarchySubEnvironmentId);
    const url = `/api/sub-environments/${subId}/rooms`;
    await destination.fill(''); await destination.blur(); await expect(destination).toHaveValue('');
    const emptyNameCreate = page.waitForResponse(r => new URL(r.url()).pathname === url && r.request().method() === 'POST' && r.ok());
    await modal.getByRole('button', { name: 'יצירת חדר', exact: true }).click(); const emptyNameRoom = (await (await emptyNameCreate).json()).data;
    // RoomFieldCopyService explicitly treats an empty destination as the source
    // name. Preserve this existing creation contract, not an assumed requirement.
    const emptySettings = await request(page, `/api/settings/rooms/${emptyNameRoom.id}`);
    expect(emptySettings.data.value.fields.some(field => field.name === 'טקסט קבלה')).toBe(true);
    await expect(modal).toHaveCount(0); await checkpoint('first room created'); await action.click(); await roomName.fill(`חדר העתקה ${Date.now()}`);
    await modal.getByRole('checkbox', { name: 'העתקת שדות נבחרים מחדרים בניהולי (רשות)' }).check();
    await source.getByRole('checkbox', { name: /טקסט קבלה/ }).check({ timeout: 8000 }); await checkpoint('second source selected'); await destination.fill('טקסט מועתק'); await failNext(page, url, 'POST');
    await modal.getByRole('button', { name: 'יצירת חדר', exact: true }).click(); await expect(destination).toHaveValue('טקסט מועתק');
    await expect(modal.getByRole('alert')).toBeVisible();
    const createdPromise = page.waitForResponse(r => new URL(r.url()).pathname === url && r.request().method() === 'POST' && r.ok());
    await modal.getByRole('button', { name: 'יצירת חדר', exact: true }).click(); const created = (await (await createdPromise).json()).data;
    await expect(modal).toHaveCount(0);
    const settings = await request(page, `/api/settings/rooms/${created.id}`); expect(settings.ok).toBe(true);
    const copied = settings.data.value.fields.find(field => field.name === 'טקסט מועתק'); expect(copied).toBeTruthy(); expect(copied.id).not.toBe('acceptance-text');
    await page.screenshot({ path: path.join(output, 'room-copy-created.png') });
    record('room-copy', { uiCreateCancel: true, destinationEmptyDraftRetained: true, emptyDestinationUsesSourceName: true, saveFailureRetry: true, freshReadCopiedField: true, distinctFieldIdentity: true });
});

test('room creation draft survives an authorized background hierarchy refresh', async ({ page }) => {
    await login(page, '990000004'); await prepare(page);
    await page.getByRole('button', { name: 'חזרה לבחירת חדרים', exact: true }).click();
    await page.getByTestId('organization-create-action').click();
    const name = page.getByTestId('organization-create-name'); await name.fill('טיוטה בזמן רענון');
    const modal = page.getByTestId('organization-create-dialog');
    await modal.getByRole('checkbox', { name: 'העתקת שדות נבחרים מחדרים בניהולי (רשות)' }).check();
    const source = modal.locator('fieldset').filter({ has: page.locator('legend', { hasText: 'Room A' }) });
    await source.getByRole('checkbox', { name: /טקסט קבלה/ }).check();
    const destination = source.getByRole('textbox', { name: 'שם ביעד: טקסט קבלה', exact: true }); await destination.fill('שם יעד בטיוטה');
    await page.evaluate(async () => {
        await (await import('/src/store/session.store.js')).useSessionStore.getState().initializeRuntimeContext({ force: true, preserveAuthenticatedView: true });
    });
    if (process.env.TAMAR_COPY_BEFORE === '1') {
        await expect(name).toHaveValue('');
        await page.screenshot({ path: path.join(output, 'before-room-copy-refresh.png') });
        record('before-room-copy-refresh', { typed: 'טיוטה בזמן רענון', afterRefresh: await name.inputValue() });
    } else {
        await expect(name).toHaveValue('טיוטה בזמן רענון'); await expect(destination).toHaveValue('שם יעד בטיוטה');
        await page.screenshot({ path: path.join(output, 'after-room-copy-refresh.png') });
        record('after-room-copy-refresh', { nameRetained: true, copySelectionRetained: true, destinationRetained: true });
    }
});

test('actual board/dashboard controls send filters, clear values and retain authorized results', async ({ page }) => {
    await login(page); await prepare(page); const ticket = await createTicket(page, 'סינון');
    const filterTo = new Date(ticket.createdAt).toISOString().slice(0, 10);
    const filterFrom = `${filterTo.slice(0, 8)}01`;
    const queries = []; page.on('request', r => { const u = new URL(r.url()); if (u.pathname.startsWith('/api/') && r.method() === 'GET') queries.push({ path: u.pathname, search: u.searchParams.toString() }); });
    await page.getByRole('button', { name: 'פניות פתוחות', exact: true }).click();
    const search = page.getByPlaceholder('חיפוש לפי מספר פנייה, נושא או תיאור...'); await search.fill(ticket.ticketNumber);
    await expect(page.getByTestId('board-item-row')).toHaveCount(1); await expect(page.getByTestId('board-item-row')).toContainText(ticket.ticketNumber);
    await search.fill('בדיקה בעברית ללא התאמה'); await expect(page.getByTestId('board-item-row')).toHaveCount(0); await expect(search).toHaveValue('בדיקה בעברית ללא התאמה');
    await search.fill(''); await expect(page.getByTestId('board-item-row').filter({ hasText: ticket.ticketNumber })).toBeVisible();
    await page.getByTestId('inquiry-priority-filter').click(); await page.getByRole('button', { name: 'דחיפות גבוהה', exact: true }).click();
    await expect.poll(() => queries.some(item => new URLSearchParams(item.search).get('priority') === 'HIGH')).toBe(true);
    await page.getByRole('button', { name: 'דשבורד', exact: true }).click();
    await page.locator('.tamar-period-trend-v2').getByRole('button', { name: 'הרחב', exact: true }).click();
    const from = page.getByLabel('מתאריך', { exact: true }); await expect(from).toBeVisible(); await from.fill(filterFrom);
    await page.getByLabel('עד', { exact: true }).fill(filterTo); await page.getByRole('button', { name: 'שבועי', exact: true }).click();
    await page.getByRole('combobox', { name: 'SLA', exact: true }).selectOption('breached');
    await expect.poll(() => queries.some(item => new URLSearchParams(item.search).get('slaStatus') === 'breached')).toBe(true);
    await expect(page.getByRole('button', { name: 'שבועי', exact: true })).toHaveAttribute('aria-pressed', 'true');
    const finalResponse = page.waitForResponse(response => {
        const url = new URL(response.url());
        return url.pathname === '/api/dashboard' && url.searchParams.get('grouping') === 'weekly'
            && url.searchParams.get('dateTo') === filterTo
            && !url.searchParams.has('dateFrom') && !url.searchParams.has('slaStatus') && response.ok();
    });
    await from.fill(''); await expect(from).toHaveValue(''); await page.getByRole('combobox', { name: 'SLA', exact: true }).selectOption('all');
    const finalData = (await (await finalResponse).json()).data;
    expect(finalData.trend.flatMap(group => group.items || []).some(item => item.ticketId === ticket.id)).toBe(true);
    const finalGroup = finalData.trend.find(group => group.items?.some(item => item.ticketId === ticket.id));
    await expect(page.locator('.dashboard-gate-v4b')).toHaveCount(0);
    await expect(page.locator('.tamar-period-trend-v2')).toBeVisible();
    await expect(page.getByRole('button', { name: 'שבועי', exact: true })).toHaveAttribute('aria-pressed', 'true');
    await expect(from).toHaveValue(''); await expect(page.getByLabel('עד', { exact: true })).toHaveValue(filterTo);
    await expect(page.getByRole('combobox', { name: 'SLA', exact: true })).toHaveValue('all');
    await expect(page.getByRole('button', { name: `${finalGroup.label}: ${finalGroup.total} פניות`, exact: true })).toBeVisible();
    await expect(page.locator('.tamar-period-trend-v2 .tamar-claude-count-chip')).toHaveText(`${new Set(finalData.trend.flatMap(group => group.items || []).map(item => item.ticketId || item.id)).size} פניות`);
    await page.screenshot({ path: path.join(output, 'dashboard-filter-integration.png') });
    record('board-dashboard', { boardSearchAndClear: true, ordinaryHebrewUnchanged: true, priorityQuery: true, dashboardDatesAndGrouping: true, slaQuery: true, finalResponseReceived: true, finalTicketInResponse: true, finalVisibleGroup: { label: finalGroup.label, total: finalGroup.total }, finalFilterState: { dateFrom: '', dateTo: filterTo, grouping: 'weekly', slaStatus: 'all' }, observedRequests: queries });
});

test('actual customer form submits the visible normalized string; historical identifier survives unrelated editing', async ({ page }) => {
    await login(page); await prepare(page); await page.getByRole('button', { name: 'פנייה חדשה', exact: true }).click();
    await page.getByRole('button', { name: /שיוך משתמשים/ }).click();
    await expect(page.getByText('יש לפרסם את הפנייה תחילה כדי לקבל מספר פנייה ולשמור שיוך משתמשים.')).toBeVisible();
    await page.locator('aside[aria-hidden="false"]').getByRole('button', { name: 'סגור', exact: true }).click();
    const customer = page.getByRole('textbox', { name: 'מספר אישי של הלקוח', exact: true });
    await customer.fill('ד001234'); const visible = await customer.inputValue(); expect(visible).toBe('s001234');
    await page.getByRole('textbox', { name: 'שם הלקוח', exact: true }).fill('לקוח סינתטי');
    await page.getByRole('textbox', { name: 'טלפון ליצירת קשר', exact: true }).fill('0500000000');
    await page.locator('textarea').first().fill('תיאור קבלה');
    const response = page.waitForResponse(r => new URL(r.url()).pathname === '/api/tickets' && r.request().method() === 'POST');
    await page.getByRole('button', { name: 'פרסם פנייה', exact: true }).click();
    const createdResponse = await response; expect(createdResponse.status()).toBe(201);
    const body = createdResponse.request().postDataJSON(); expect(body.fieldValues.customerId).toBe(visible);
    const created = (await createdResponse.json()).data;
    expect((await request(page, `/api/tickets/${created.id}`)).data.fieldValues.customerId).toBe(visible);
    await page.getByRole('button', { name: /שיוך משתמשים/ }).click();
    await expect(page.getByText('יש לפרסם את הפנייה תחילה כדי לקבל מספר פנייה ולשמור שיוך משתמשים.')).toBeVisible();
    await page.locator('aside[aria-hidden="false"]').getByRole('button', { name: 'סגור', exact: true }).click();
    const historical = await request(page, `/api/tickets/${created.id}`, 'PATCH', { fieldValues: { ...created.fieldValues, customerId: 'S001234' } }, created.version); expect(historical.ok).toBe(true);
    const edit = await request(page, `/api/tickets/${created.id}`, 'PATCH', { description: 'תיאור אחר בלבד' }, historical.data.version); expect(edit.ok).toBe(true);
    expect((await request(page, `/api/tickets/${created.id}`)).data.fieldValues.customerId).toBe('S001234');
    record('dual-customer', { visible, submitted: body.fieldValues.customerId, freshReadMatches: true, historicalIdentifierUnchanged: true, manualAssignmentUi: 'no ticketId before or after publish; existing form clears createdTicket after success' });
});

test('actual dashboard workload dialog searches, clears and resets on reopen', async ({ page }) => {
    await login(page); await prepare(page); await page.getByRole('button', { name: 'דשבורד', exact: true }).click();
    await page.getByRole('button', { name: 'פתח פירוט עומס נציגים', exact: true }).click();
    const modal = page.getByRole('dialog', { name: 'עומס נציגים בחדר', exact: true });
    const search = modal.getByPlaceholder('חיפוש נציג...'); const people = modal.locator('.dashboard-workload-modal__people > button');
    const count = await people.count(); expect(count).toBeGreaterThan(0);
    await search.fill('מחרוזת עברית ללא התאמה'); await expect(people).toHaveCount(0); await expect(search).toHaveValue('מחרוזת עברית ללא התאמה');
    await search.fill(''); await expect(people).toHaveCount(count);
    await people.first().click();
    const tasksSearch = page.getByPlaceholder('חיפוש לפי מספר משימה, נושא או תיאור...'); await tasksSearch.fill('חיפוש משימה בעברית'); await expect(tasksSearch).toHaveValue('חיפוש משימה בעברית');
    await page.getByRole('button', { name: 'חזרה לנציגים', exact: true }).click(); await expect(search).toHaveValue('');
    await search.fill('טיוטת חיפוש'); await page.keyboard.press('Escape'); await expect(modal).toHaveCount(0);
    await page.getByRole('button', { name: 'פתח פירוט עומס נציגים', exact: true }).click(); await expect(search).toHaveValue('');
    await page.screenshot({ path: path.join(output, 'dashboard-workload-integration.png') });
    record('dashboard-workload', { actualUi: true, nonemptyAuthorizedPeople: true, hebrewUnchanged: true, searchAndClear: true, taskSearchAndBack: true, cancelAndReopen: true, taskPositiveMatch: 'not exercised' });
});

test('access request application path: failure retention, real submit/cancel and unauthorized ticket access', async ({ page }) => {
    await login(page, '990000006');
    const reason = page.getByLabel('סיבת הבקשה (אופציונלי)'); await expect(reason).toBeVisible();
    await page.getByRole('combobox', { name: /^תפקיד/ }).selectOption('ROOM_USER');
    await reason.fill('x'.repeat(1001)); expect((await reason.inputValue()).length).toBe(1000);
    await reason.fill('בקשה סינתטית בעברית');
    await failNext(page, '/api/access-requests', 'POST');
    await page.getByRole('button', { name: 'שליחת בקשה', exact: true }).click(); await expect(reason).toHaveValue('בקשה סינתטית בעברית');
    await expect(page.getByRole('button', { name: 'שליחת בקשה', exact: true })).toBeEnabled();
    const createdPromise = page.waitForResponse(r => new URL(r.url()).pathname === '/api/access-requests' && r.request().method() === 'POST' && r.ok());
    await page.getByRole('button', { name: 'שליחת בקשה', exact: true }).click(); const created = (await (await createdPromise).json()).data;
    await expect(reason).toHaveValue(''); await expect(page.getByRole('button', { name: 'ביטול בקשה', exact: true })).toBeVisible();
    const denied = await request(page, `/api/tickets?roomId=${runtime.roomId}`); expect(denied.ok).toBe(false); expect(denied.status).toBe(403);
    await page.getByRole('button', { name: 'ביטול בקשה', exact: true }).click();
    await expect.poll(async () => (await request(page, '/api/access-requests/me')).data.find(item => item.id === created.id)?.status).toBe('CANCELLED');
    await page.screenshot({ path: path.join(output, 'access-request-cancelled.png') });
    record('access-request', { failedRequestRetainedReason: true, maxLength: 1000, realCreateAndCancel: true, unauthorizedTicketsStatus: denied.status });
});

test('actual board and ticket modal: editing cancellation/failure, chat retry/edit, transfer validation and real transfer', async ({ page }) => {
    await login(page); await prepare(page); const ticket = await createTicket(page, 'עריכה');
    await page.getByRole('button', { name: 'פניות פתוחות', exact: true }).click();
    const row = page.getByTestId('board-item-row').filter({ hasText: ticket.ticketNumber }); await expect(row).toBeVisible();
    await row.getByRole('button', { name: 'צפה בפנייה', exact: true }).click();
    const modal = page.getByTestId('ticket-details-modal'); await modal.getByRole('button', { name: 'עריכת פנייה', exact: true }).click();
    const input = modal.getByRole('textbox', { name: 'טקסט קבלה', exact: true }); await input.fill('ערך לביטול');
    await modal.getByRole('button', { name: 'ביטול', exact: true }).click();
    await modal.getByRole('button', { name: 'עריכת פנייה', exact: true }).click(); await expect(input).toHaveValue('ערך מקורי');
    await input.fill('ערך לשמירה'); await failNext(page, `/api/tickets/${ticket.id}`, 'PATCH');
    await modal.getByRole('button', { name: 'שמור שינויים', exact: true }).click(); await expect(input).toHaveValue('ערך לשמירה');
    await expect(modal.getByRole('button', { name: 'שמור שינויים', exact: true })).toBeVisible();
    await modal.getByRole('button', { name: 'שמור שינויים', exact: true }).click();
    await expect.poll(async () => (await request(page, `/api/tickets/${ticket.id}`)).data.fieldValues['acceptance-text']).toBe('ערך לשמירה');
    expect((await request(page, `/api/tickets/${ticket.id}`)).data.fieldValues.customerId).toBe('S001234');
    await modal.getByRole('button', { name: /צ׳אט|צ'אט/ }).click();
    const composer = page.getByTestId('ticket-chat-composer'); await composer.fill('הודעת קבלה');
    await failNext(page, `/api/tickets/${ticket.id}/messages`, 'POST'); await page.getByTestId('ticket-chat-send').click();
    await expect(composer).toHaveValue('הודעת קבלה'); await expect(page.getByTestId('ticket-chat-send')).toBeEnabled();
    await page.getByTestId('ticket-chat-send').click(); await expect(composer).toHaveValue('');
    const message = page.getByTestId('ticket-chat-message').first(); await expect(message).toContainText('הודעת קבלה');
    await message.getByRole('button', { name: 'עריכת הודעה', exact: true }).click();
    await message.locator('textarea').fill('ביטול הודעה'); await message.getByRole('button', { name: 'ביטול', exact: true }).click(); await expect(message).toContainText('הודעת קבלה');
    await message.getByRole('button', { name: 'עריכת הודעה', exact: true }).click(); await message.locator('textarea').fill('הודעה מעודכנת');
    await message.getByRole('button', { name: 'שמור', exact: true }).click(); await expect(message).toContainText('הודעה מעודכנת');
    await page.getByTestId('ticket-chat-close').click();
    await modal.getByRole('button', { name: 'שליחת פנייה', exact: true }).click(); const reason = modal.getByPlaceholder('הסיבה להעברת הפנייה');
    await reason.fill('אב'); await modal.getByRole('button', { name: 'שליחת הפנייה', exact: true }).click();
    await expect(modal.getByText('יש לבחור חדר יעד ולהזין סיבת העברה באורך של שלושה תווים לפחות.')).toBeVisible();
    await reason.fill('העברה לבדיקה'); await failNext(page, `/api/tickets/${ticket.id}/transfers`, 'POST');
    await modal.getByRole('button', { name: 'שליחת הפנייה', exact: true }).click(); await expect(reason).toHaveValue('העברה לבדיקה');
    const transferred = page.waitForResponse(r => r.url().includes(`/api/tickets/${ticket.id}/transfers`) && r.request().method() === 'POST' && r.ok());
    await modal.getByRole('button', { name: 'שליחת הפנייה', exact: true }).click(); await transferred;
    const fresh = (await request(page, `/api/tickets/${ticket.id}`)).data; expect(fresh.currentRoomId).not.toBe(runtime.roomId);
    await page.screenshot({ path: path.join(output, 'ticket-transfer.png') });
    record('ticket-workflows', { editCancel: true, editFailureRetry: true, historicalIdentifierUnchanged: true, chatCreateFailureRetry: true, chatEditCancelSave: true, transferEarlyValidation: true, transferFailureRetry: true, realTransfer: true });
});
