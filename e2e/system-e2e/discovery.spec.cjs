const { test, expect, login, api, shot, inspect, record, enterRoom, navigate } = require('./helpers.cjs');
for (const [role, number] of [['ROOM_USER_A', '990000001'], ['ROOM_USER_B', '990000002'], ['ROOM_MANAGER', '990000003'], ['SYSTEM_ADMIN', '990000004'], ['SUPER_ADMIN', '990000005'], ['NO_ACCESS', '990000006']]) {
    test(`[DISC-${role}] supported local login and initial authorized navigation`, async ({ page }) => {
        await login(page, number);
        const me = await api(page, '/api/auth/me'); expect(me.ok).toBe(true);
        const destination = role === 'NO_ACCESS' ? 'בקשת גישה לחדר' : ['SUPER_ADMIN', 'SYSTEM_ADMIN'].includes(role) ? 'בחירת חדר' : 'דשבורד';
        await expect(page.getByRole('heading', { level: 1, name: destination, exact: true })).toBeVisible();
        await expect(page.locator('.dashboard-gate-v4b')).toHaveCount(0);
        // Record only public identity and membership DTOs; never tokens or lookup hashes.
        record(`DISC-${role}-me`, me.data);
        await inspect(page, `DISC-${role}`); await shot(page, `DISC-${role}`);
    });
}

test('[DISC-VIEWS] traverse real sidebar views and Settings tabs as room manager', async ({ page }) => {
    await login(page); await expect(page.getByRole('heading', { name: 'דשבורד', exact: true })).toBeVisible();
    for (const [view, name, heading] of [
        ['dashboard', 'דשבורד', 'דשבורד'], ['new_complaint', 'פנייה חדשה'], ['my_tasks', 'המשימות שלי'],
        ['open_complaints', 'פניות פתוחות'], ['history', 'היסטוריית פניות'], ['external', /פניות חיצוניות$/], ['settings', 'הגדרות מערכת']
    ]) {
        await page.locator('aside nav').getByRole('button', { name, exact: typeof name === 'string' }).click();
        await expect(page.locator('.dashboard-gate-v4b')).toHaveCount(0);
        if (heading) await expect(page.getByRole('heading', { name: heading, exact: true })).toBeVisible();
        else if (view === 'settings') await expect(page.getByRole('heading', { name: 'בחרו תבנית', exact: true })).toBeVisible();
        else await expect(page.locator('main h1').first()).toBeVisible();
        await inspect(page, `VIEW-${view}`); await shot(page, `VIEW-${view}`);
    }
    for (const [id, tab] of [['display', 'הגדרות תצוגה'], ['general', 'הגדרות כלליות']]) {
        await page.getByRole('button', { name: tab, exact: true }).click(); await inspect(page, `SETTINGS-${id}`); await shot(page, `SETTINGS-${id}`);
    }
});

test('[DISC-CONTROL] Control Center six tabs and users management through visible navigation', async ({ page }) => {
    await login(page, '990000005'); await enterRoom(page); await navigate(page, 'מרכז שליטה');
    await expect(page.getByRole('heading', { name: 'מרכז שליטה מערכתי', exact: true })).toBeVisible();
    for (const [id, name] of [['overview', 'סקירה כללית'], ['operations', 'ביצועים ותפעול'], ['organization', 'מבנה ארגוני'], ['users', 'משתמשים והרשאות'], ['control', 'בקרת מערכת'], ['audit', 'יומן שינויים']]) {
        await page.getByRole('navigation', { name: 'טאבי מרכז שליטה' }).getByRole('button', { name, exact: true }).click();
        if (id === 'users') await expect(page.getByText('Development ROOM_USER A', { exact: true }).first()).toBeVisible();
        await inspect(page, `CONTROL-${id}`); await shot(page, `CONTROL-${id}`);
    }
    await page.getByRole('button', { name: 'חזור לסביבה', exact: true }).click();
    await page.getByRole('button', { name: 'חזרה לבחירת חדרים', exact: true }).click();
    await page.getByRole('button', { name: 'משתמשים', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'ניהול משתמשי הסביבה', exact: true })).toBeVisible();
    await inspect(page, 'USERS-main'); await shot(page, 'USERS-main');
    await page.getByRole('button', { name: 'צור משתמש חדש', exact: true }).click();
    await inspect(page, 'USERS-create'); await shot(page, 'USERS-create');
});
