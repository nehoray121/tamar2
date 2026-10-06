// Fresh additions for the integrated revalidation; all successful endpoints are real.
const { randomUUID } = require('node:crypto');
const { test, expect, runtime, fixture, createRoom, settings, fill, api, login,
    enterRoom, navigate, number, responseFor, record, shot, expectDenied } = require('./qa-fixtures.cjs');

test('[FORM-05-rooms] two nonempty room drafts remain isolated across room switches and fresh reload', async ({ page }) => {
    const first = await fixture(page), secondRoom = await createRoom(page, 'draft-second');
    const second = { room: secondRoom, customer: number(), label: `Second draft ${randomUUID().slice(0, 8)}` };
    await fill(page, first);
    await page.getByRole('button', { name: 'חזרה לבחירת חדרים', exact: true }).click();
    await enterRoom(page, secondRoom.name); await fill(page, second);
    const observations = [];
    for (const f of [first, second, first]) {
        await page.getByRole('button', { name: 'חזרה לבחירת חדרים', exact: true }).click();
        await enterRoom(page, f.room.name); await navigate(page, 'פנייה חדשה');
        await expect(page.getByRole('textbox', { name: 'שם הלקוח', exact: true })).toHaveValue(f.label);
        await expect(page.getByRole('textbox', { name: 'מספר אישי של הלקוח', exact: true })).toHaveValue(f.customer);
        await expect(page.locator('main textarea').first()).toHaveValue(`תיאור ${f.label}`);
        observations.push({ roomId: f.room.id, name: f.label, customer: f.customer });
    }
    await page.reload(); await enterRoom(page, first.room.name); await navigate(page, 'פנייה חדשה');
    await expect(page.getByRole('textbox', { name: 'שם הלקוח', exact: true })).toHaveValue(first.label);
    await expect(page.locator('main textarea').first()).toHaveValue(`תיאור ${first.label}`);
    record(`FORM-05-rooms-${first.room.id}`, { observations, freshReload: true, scope: 'Local room-scoped drafts; no ticket publication or server-persistence claim' });
    await shot(page, `FORM-05-rooms-${first.room.id}`);
});

for (const [type, view, subtab] of [
    ['MY_TASKS', 'המשימות שלי', null], ['CLOSED', 'היסטוריית פניות', null],
    ['EXTERNAL_SENT', /פניות חיצוניות$/, 'פניות שנשלחו'],
    ['EXTERNAL_RECEIVED', /פניות חיצוניות$/, 'פניות שהתקבלו']
]) test(`[BOARD-PAGING-${type}] six fresh records traverse full and partial pages with exact identities and final reload`, async ({ page }) => {
    const f = await fixture(page, { assignment: true, users: ['ROOM_USER'] });
    await settings(page, f.room, value => { value.general.inquiriesPerPage = 5; });
    const peer = type.startsWith('EXTERNAL') ? await createRoom(page, 'paging-peer') : null;
    const tickets = [];
    for (let i = 0; i < 6; i++) {
        const source = type === 'EXTERNAL_RECEIVED' ? peer : f.room;
        const result = await api(page, '/api/tickets', 'POST', { roomId: source.id, subject: `${f.label} ${i}`, description: f.label, priority: 'LOW', fieldValues: {} });
        expect(result.ok, JSON.stringify(result)).toBe(true); const ticket = result.data; tickets.push(ticket);
        if (type === 'CLOSED') expect((await api(page, `/api/tickets/${ticket.id}/close`, 'POST', { closureSummary: 'Synthetic paging fixture' }, ticket.version)).ok).toBe(true);
        if (type === 'MY_TASKS') expect((await api(page, `/api/tickets/${ticket.id}/assignees`, 'PUT', { assigneeIds: [f.users[0].id] }, ticket.version)).ok).toBe(true);
        if (peer) expect((await api(page, `/api/tickets/${ticket.id}/transfers`, 'POST', { destinationRoomId: type === 'EXTERNAL_RECEIVED' ? f.room.id : peer.id, reason: 'Synthetic paging fixture' }, ticket.version)).ok).toBe(true);
    }
    if (type === 'MY_TASKS') { await page.getByRole('button', { name: 'איפוס התחברות מקומית', exact: true }).click(); await login(page, f.users[0].number); }
    else await page.reload();
    await enterRoom(page, f.room.name); await navigate(page, view);
    if (subtab) await page.getByRole('button', { name: subtab, exact: true }).click();
    const endpoint = type === 'MY_TASKS' ? '/api/tickets' : `/api/rooms/${f.room.id}/boards/${type}/items`;
    const asTicket = item => type === 'MY_TASKS' ? item : item.ticket;
    const searching = page.waitForResponse(r => new URL(r.url()).pathname === endpoint && new URL(r.url()).searchParams.get('search') === f.label && r.ok());
    await page.getByPlaceholder('חיפוש לפי מספר פנייה, נושא או תיאור...').fill(f.label);
    const first = (await (await searching).json()).data;
    const rendered = () => page.getByTestId('board-item-row').evaluateAll(nodes => nodes.map(node => node.getAttribute('aria-label')));
    await expect.poll(rendered).toEqual(first.items.map(item => `פנייה ${asTicket(item).ticketNumber}`));
    await expect(page.getByTestId('board-item-row')).toHaveCount(5);
    const nextResponse = page.waitForResponse(r => new URL(r.url()).pathname === endpoint && new URL(r.url()).searchParams.get('page') === '2' && r.ok());
    await page.getByRole('button', { name: 'הבא >', exact: true }).click();
    const last = (await (await nextResponse).json()).data;
    await expect.poll(rendered).toEqual(last.items.map(item => `פנייה ${asTicket(item).ticketNumber}`));
    await expect(page.getByTestId('board-item-row')).toHaveCount(1);
    await expect(page.getByRole('button', { name: 'הבא >', exact: true })).toBeDisabled();
    expect([...first.items, ...last.items].map(item => asTicket(item).id).sort()).toEqual(tickets.map(ticket => ticket.id).sort());
    await shot(page, `BOARD-PAGING-${type}-${f.room.id}-partial`);
    await page.reload(); await enterRoom(page, f.room.name); await navigate(page, view);
    if (subtab) await page.getByRole('button', { name: subtab, exact: true }).click();
    await page.getByPlaceholder('חיפוש לפי מספר פנייה, נושא או תיאור...').fill(tickets[5].ticketNumber);
    await expect(page.getByTestId('board-item-row')).toHaveCount(1);
    await expect(page.getByTestId('board-item-row')).toContainText(tickets[5].ticketNumber);
    record(`BOARD-PAGING-${type}-${f.room.id}`, { board: type, roomId: f.room.id, expectedTicketIds: tickets.map(ticket => ticket.id), pages: [first, last], finalReload: true, setup: 'Six records and lifecycle setup via authorized API; actual list search/paging/reload UI', remaining: 'This verifies populated full/partial paging, not every transfer status or all bulk/category combinations.' });
});

test('[AUTH-SCOPE-ENVIRONMENT] environment and sub-environment administrators cannot read or mutate another real environment', async ({ page, browser }) => {
    await login(page, '990000005');
    const environment = await api(page, `/api/systems/${runtime.ids.system}/environments`, 'POST', { name: `QA isolated environment ${randomUUID().slice(0, 8)}` });
    expect(environment.ok, JSON.stringify(environment)).toBe(true);
    const sub = await api(page, `/api/environments/${environment.data.id}/sub-environments`, 'POST', { name: `QA isolated sub ${randomUUID().slice(0, 8)}` });
    expect(sub.ok).toBe(true);
    const room = await api(page, `/api/sub-environments/${sub.data.id}/rooms`, 'POST', { name: `QA isolated room ${randomUUID().slice(0, 8)}` });
    expect(room.ok).toBe(true);
    const environmentNumber = number();
    const user = await api(page, '/api/users', 'POST', { personalNumber: environmentNumber, displayName: 'QA environment isolation manager', role: 'ENVIRONMENT_ADMIN', scope: { scopeType: 'ENVIRONMENT', scopeId: runtime.ids.environment, systemId: runtime.ids.system, environmentId: runtime.ids.environment } });
    expect(user.ok).toBe(true);
    const before = await api(page, `/api/settings/rooms/${room.data.id}`);
    expect(before.ok).toBe(true);
    const observations = [];
    for (const [role, personalNumber] of [['ENVIRONMENT_ADMIN', environmentNumber], ['SYSTEM_ADMIN', '990000004']]) {
        const context = await browser.newContext(), userPage = await context.newPage();
        try {
            await login(userPage, personalNumber); await enterRoom(userPage, 'Room A');
            expect((await api(userPage, `/api/rooms/${runtime.ids.roomA}/boards/OPEN/items`)).ok).toBe(true);
            const foreignPath = `/api/rooms/${room.data.id}/boards/OPEN/items`;
            // The authorized database set excludes this Environment altogether:
            // its Room is undiscoverable, before room-level permission checks.
            expectDenied(userPage, 'GET', foreignPath, 404, 'Foreign Environment is excluded from actor database routing');
            const foreign = await api(userPage, foreignPath);
            expect(foreign).toMatchObject({ ok: false, status: 404, code: 'BOARD_NOT_FOUND' });
            expect(foreign.data).toBeUndefined();
            {
                expectDenied(userPage, 'PUT', `/api/settings/rooms/${room.data.id}`, 404, 'Foreign Room remains undiscoverable for settings mutation');
                const denied = await api(userPage, `/api/settings/rooms/${room.data.id}`, 'PUT', { value: before.data.value }, before.data.version);
                expect(denied).toMatchObject({ ok: false, status: 404, code: 'ROOM_NOT_FOUND' });
                expect(denied.data).toBeUndefined();
                const me = await api(userPage, '/api/auth/me');
                expect(me.data.memberships.some(m => m.scopeId === environment.data.id)).toBe(false);
            }
            observations.push({ role, actualScopeType: role === 'SYSTEM_ADMIN' ? 'SUB_ENVIRONMENT' : 'ENVIRONMENT', ownRoomStatus: 200, foreignEnvironmentStatus: foreign.status });
            await shot(userPage, `AUTH-SCOPE-ENVIRONMENT-${role}`);
        } finally { await context.close(); }
    }
    const after = await api(page, `/api/settings/rooms/${room.data.id}`);
    expect(after.data.value).toEqual(before.data.value); expect(after.data.version).toBe(before.data.version);
    record(`AUTH-SCOPE-ENVIRONMENT-${room.data.id}`, { environmentId: environment.data.id, roomId: room.data.id, observations, deniedSettingsUnchanged: true, remaining: 'No second-system creation endpoint exists in organizationHierarchy.routes.js; this case claims cross-environment scope only.' });
});
