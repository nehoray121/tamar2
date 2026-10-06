const { test, expect, audit, runtime, login, api, shot, inspect, record, enterRoom, navigate, dbRead } = require('./helpers.cjs');

for (const [id, action, result] of [['ACCESS-02', 'approve', 'APPROVED'], ['ACCESS-03', 'reject', 'REJECTED']]) {
    test(`[${id}] real requester and manager decision propagates to fresh membership and UI`, async ({ page, browser }) => {
        const number = `88${String(Date.now()).slice(-7)}`; const reason = `${id} ${audit.runId} ${number}`;
        await login(page, number);
        await expect(page.getByRole('heading', { name: 'בקשת גישה לחדר', exact: true })).toBeVisible();
        await page.getByRole('combobox', { name: 'חדר', exact: true }).selectOption(runtime.ids.roomA);
        await page.getByRole('textbox', { name: 'סיבת הבקשה (אופציונלי)', exact: true }).fill(reason);
        const post = page.waitForResponse(r => new URL(r.url()).pathname === '/api/access-requests' && r.request().method() === 'POST');
        await page.getByRole('button', { name: 'שליחת בקשה', exact: true }).click();
        const submitted = await post; expect(submitted.status()).toBe(201); const request = (await submitted.json()).data; record(id+'-submitted-'+request.id,{requestId:request.id,targetRoomId:runtime.ids.roomA,reason});
        const context = await browser.newContext(); const manager = await context.newPage();
        try {
            await login(manager); await enterRoom(manager);
            await manager.getByRole('button', { name: 'חזרה לבחירת חדרים', exact: true }).click();
            await manager.getByRole('button', { name: 'ניהול בקשות גישה', exact: true }).click();
            const row = manager.locator('article').filter({ hasText: reason }); await expect(row).toBeVisible();
            await shot(manager, `${id}-before-decision`);
            const decision = manager.waitForResponse(r => new URL(r.url()).pathname === `/api/access-requests/${request.id}/${action}` && r.request().method() === 'POST');
            await row.getByRole('button', { name: action === 'approve' ? 'אישור' : 'דחייה', exact: true }).click();
            const response = await decision; record(`${id}-decision`, { status: response.status(), body: await response.json(), requestId: request.id, number });
            expect(response.ok()).toBe(true);
            const records = await dbRead('accessRequests', { reason }, { status: 1, requestedRole: 1, requestedScopeId: 1, resolvedUserId: 1, reviewedByUserId: 1 });
            expect(records[0].status).toBe(result);
            await page.reload();
            if (action === 'approve') { await expect(page.getByRole('heading', { name: 'דשבורד', exact: true })).toBeVisible(); expect((await api(page, '/api/auth/me')).data.memberships.some(m => m.scopeId === runtime.ids.roomA)).toBe(true); }
            else { await expect(page.getByRole('heading', { name: 'בקשת גישה לחדר', exact: true })).toBeVisible(); expect((await api(page, `/api/settings/rooms/${runtime.ids.roomA}`)).status).toBe(403); }
            record(id, { records, requestId: request.id, requesterNumber: number, reload: true, limitation: action === 'reject' ? 'UI exposes approval of requested role or rejection only; no lowered-role/comment control' : null });
            await shot(page, `${id}-requester-after`);
        } finally { await context.close(); }
    });
}

test('[HIER-01] create synthetic environment in actual organization drawer, validate empty name, persist and reload', async ({ page }) => {
    await login(page, '990000005'); await enterRoom(page); await navigate(page, 'מרכז שליטה');
    await page.getByRole('navigation', { name: 'טאבי מרכז שליטה' }).getByRole('button', { name: 'מבנה ארגוני', exact: true }).click();
    await page.getByTestId('super-admin-create-environment').click();
    await page.getByTestId('organization-create-submit').click(); await expect(page.getByRole('alert')).toHaveText('יש להזין שם סביבה.');
    const name = `סביבת בדיקה ${audit.runId.slice(-8)} ${Date.now()}`;
    await page.getByTestId('organization-create-name').fill(name); await page.getByTestId('organization-create-description').fill('נתונים סינתטיים לבדיקת מערכת בלבד');
    const pending = page.waitForResponse(r => /\/api\/systems\/[^/]+\/environments$/.test(new URL(r.url()).pathname) && r.request().method() === 'POST');
    await page.getByTestId('organization-create-submit').click(); const response = await pending;
    expect(response.status()).toBe(201); const created = (await response.json()).data;
    await expect(page.getByRole('heading', { name, exact: true })).toBeVisible();
    const rows = await dbRead('environments', { name }, { name: 1, systemId: 1, isActive: 1 }); expect(rows).toHaveLength(1);
    record('HIER-01', { created, rows, outgoing: response.request().postDataJSON() }); await shot(page, 'HIER-01-created');
    await page.reload(); await expect(page.getByRole('heading', { name: 'מרכז שליטה מערכתי', exact: true })).toBeVisible();
    await page.getByRole('navigation', { name: 'טאבי מרכז שליטה' }).getByRole('button', { name: 'מבנה ארגוני', exact: true }).click();
    await page.getByPlaceholder('חיפוש בעץ...').fill(name); await expect(page.getByRole('heading', { name, exact: true })).toBeVisible();
});

test('[HIER-02] create sub-environment and room through organization UI with fresh reads', async ({ page }) => {
    await login(page, '990000005'); await enterRoom(page); await navigate(page, 'מרכז שליטה');
    await page.getByRole('navigation', { name: 'טאבי מרכז שליטה' }).getByRole('button', { name: 'מבנה ארגוני', exact: true }).click();
    await page.getByPlaceholder('חיפוש בעץ...').fill('Environment E1');
    await page.getByRole('button', { name: 'יצירת תת-סביבה', exact: true }).click();
    const name = `תת סביבה ${audit.runId.slice(-8)} ${Date.now()}`;
    await page.getByTestId('organization-create-name').fill(name);
    const pending = page.waitForResponse(r => /\/sub-environments$/.test(new URL(r.url()).pathname) && r.request().method() === 'POST');
    await page.getByTestId('organization-create-submit').click(); const response = await pending; expect(response.status()).toBe(201); const created = (await response.json()).data;
    await page.getByPlaceholder('חיפוש בעץ...').fill(name); await expect(page.getByRole('heading', { name, exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'יצירת חדר', exact: true }).click(); const roomName = `חדר ביקורת ${audit.runId.slice(-8)}`;
    await page.getByTestId('organization-create-name').fill(roomName);
    const roomPending = page.waitForResponse(r => /\/rooms$/.test(new URL(r.url()).pathname) && r.request().method() === 'POST');
    await page.getByTestId('organization-create-submit').click(); const roomResponse = await roomPending; expect(roomResponse.status()).toBe(201); const room = (await roomResponse.json()).data;
    const rows = await dbRead('rooms', { name: roomName }, { name: 1, systemId: 1, environmentId: 1, subEnvironmentId: 1, isActive: 1 });
    expect(rows.some(row => String(row.subEnvironmentId) === created.id)).toBe(true);
    await page.getByPlaceholder('חיפוש בעץ...').fill(roomName); await expect(page.getByRole('heading', { name: roomName, exact: true })).toBeVisible();
    record('HIER-02', { sub: created, room, rows }); await shot(page, 'HIER-02-room-created');
});

