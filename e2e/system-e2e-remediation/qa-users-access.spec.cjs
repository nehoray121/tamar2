const { test, expect, audit, runtime, login, api, shot, inspect, record, enterRoom, navigate, dbRead, openUsers } = require('./helpers.cjs');

test('[USER-01] create synthetic leading-zero environment administrator through user UI and authenticate its real scope', async ({ page, browser }) => {
    await login(page, '990000005'); await openUsers(page);
    const number = `00${String(Date.now()).slice(-7)}`; const name = `מנהל סביבה ${audit.runId.slice(-8)}`;
    await page.getByRole('button', { name: 'צור משתמש חדש', exact: true }).click();
    await page.getByRole('textbox', { name: 'שם מלא', exact: true }).fill(name);
    await page.getByRole('form', { name: 'יצירת משתמש חדש', exact: true }).getByRole('textbox', { name: /^מספר אישי/ }).fill(number);
    await page.getByRole('combobox', { name: 'רמת הרשאה', exact: true }).selectOption('ENVIRONMENT_ADMIN');
    await shot(page, 'USER-01-before-create');
    const pending = page.waitForResponse(r => new URL(r.url()).pathname === '/api/users' && r.request().method() === 'POST');
    await page.getByRole('button', { name: 'צור משתמש', exact: true }).click();
    const response = await pending; expect(response.status()).toBe(201); const created = (await response.json()).data;
    const fresh = await api(page, `/api/users/${created.id}`); expect(fresh.ok).toBe(true); expect(fresh.data.displayName).toBe(name);
    const memberships = await dbRead('organizationMemberships', { role: 'ENVIRONMENT_ADMIN' }, { userId: 1, role: 1, scopeType: 1, scopeId: 1, isActive: 1 });
    expect(memberships.some(row => String(row.userId) === created.id && row.isActive)).toBe(true);
    record('USER-01-created', { created, number, name, memberships, outgoing: response.request().postDataJSON() });
    const context = await browser.newContext({ viewport: { width: 1600, height: 900 } }); const user = await context.newPage();
    try {
        // Current single-choice navigation may skip the sub-environment screen.
        await login(user, number);
        const me = await api(user, '/api/auth/me'); expect(me.data.user.id).toBe(created.id);
        expect(me.data.memberships.some(m => m.role === 'ENVIRONMENT_ADMIN')).toBe(true);
        await enterRoom(user); await expect(user.locator('aside nav').getByRole('button', { name: 'הגדרות מערכת', exact: true })).toBeVisible();
        await expect(user.locator('aside nav').getByRole('button', { name: 'מרכז שליטה', exact: true })).toHaveCount(0);
        await user.reload(); await expect(user.getByRole('heading', { name: 'דשבורד', exact: true })).toBeVisible();
        record('USER-01', { number, name, id: created.id, canonicalRole: 'ENVIRONMENT_ADMIN', realLogin: true, freshReload: true, memberships });
        await shot(user, 'USER-01-environment-admin');
    } finally { await context.close(); }
});

test('[ACCESS-01] no-access user submits and cancels an own request through UI with fresh database verification', async ({ page }) => {
    await login(page, `8${String(Date.now()).slice(-8)}`); await expect(page.getByRole('heading', { name: 'בקשת גישה לחדר', exact: true })).toBeVisible();
    const reason = `בקשה סינתטית ${audit.runId}`;
    await page.getByRole('textbox', { name: 'סיבת הבקשה (אופציונלי)', exact: true }).fill(reason);
    const pending = page.waitForResponse(r => new URL(r.url()).pathname === '/api/access-requests' && r.request().method() === 'POST');
    await page.getByRole('button', { name: 'שליחת בקשה', exact: true }).click();
    const response = await pending; expect(response.status()).toBe(201); const created = (await response.json()).data;
    await expect(page.getByRole('button', { name: 'ביטול בקשה', exact: true })).toBeVisible();
    await shot(page, 'ACCESS-01-pending');
    const cancelled = page.waitForResponse(r => new URL(r.url()).pathname === `/api/access-requests/${created.id}/cancel` && r.request().method() === 'POST');
    await page.getByRole('button', { name: 'ביטול בקשה', exact: true }).click(); expect((await cancelled).ok()).toBe(true);
    await page.reload(); await expect(page.getByRole('heading', { name: 'בקשת גישה לחדר', exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'ביטול בקשה', exact: true })).toHaveCount(0);
    const records = await dbRead('accessRequests', { reason }, { status: 1, reason: 1, requestedRole: 1, requestedScopeId: 1 });
    expect(records).toHaveLength(1); expect(records[0].status).toBe('CANCELLED');
    record('ACCESS-01', { createdId: created.id, records, reload: true }); await shot(page, 'ACCESS-01-cancelled');
});

test('[AUTH-02] invalid personal-number login preserves input and cannot obtain an authorized session', async ({ page }) => {
    await page.goto(runtime.origin); const input = page.locator('input[name="local-development-personal-number"]');
    const requests = []; page.on('request', request => { if (['/token', '/session/login'].includes(new URL(request.url()).pathname)) requests.push(request.method()); });
    for (const value of ['', '  ', '123', '12345678', 'ד001234', 'S001234']) {
        await input.fill(value); await page.getByRole('button', { name: 'כניסה', exact: true }).click();
        await expect(page.getByRole('alert')).toHaveText('יש להזין מספר אישי סינתטי בן 7 או 9 ספרות.'); await expect(input).toHaveValue(value);
    }
    expect(requests).toHaveLength(0);
    await input.fill('889999999'); await page.getByRole('button', { name: 'כניסה', exact: true }).click();
    // Current supported local IdP accepts a syntactically valid synthetic number;
    // backend authorization must still deny its unprovisioned identity.
    await expect(page.getByRole('heading', { name: 'בקשת גישה לחדר', exact: true })).toBeVisible();
    const me = await api(page, '/api/auth/me'); expect(me.data.status).toBe('ACCESS_REQUIRED');
    const denied = await api(page, `/api/settings/rooms/${runtime.ids.roomA}`); expect(denied.status).toBe(403);
    record('AUTH-02', { invalidValuesPreventTokenRequests: true, unknownNumericHasNoAuthorizedScope: true, me: me.data, denied, contract: 'local-auth/server.js session/login accepts valid number; backend owns authorization' });
    await shot(page, 'AUTH-02-invalid-login');
});
