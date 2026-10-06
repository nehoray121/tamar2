const { test, expect, runtime, audit, login, api, shot, inspect, record, enterRoom, navigate, dbRead } = require('./helpers.cjs');

test('[JOURNEY-01] manager edits dependency through UI, room user creates inquiry, another session sees board and fresh persistence', async ({ page, browser }) => {
    await login(page); await enterRoom(page);
    // Restore only this isolated scenario's initial mapping on a manual retry.
    // This is fixture setup; the configuration action under test remains the UI Save.
    const setup = await api(page, `/api/settings/rooms/${runtime.roomId}`);
    const setupMapping = setup.data.value.fields.find(f => f.id === 'neighborhood').dependencyMap['תל אביב'];
    if (!setupMapping.includes('יפו')) {
        setupMapping.push('יפו');
        expect((await api(page, `/api/settings/rooms/${runtime.roomId}`, 'PUT', { value: setup.data.value }, setup.data.version)).ok).toBe(true);
    }
    await navigate(page, 'הגדרות מערכת');
    const editor = page.locator('.tamar-central-field-editor');
    await page.locator('.tamar-settings-fields-grid-v4ao > div').first().getByRole('button').filter({ has: page.locator('span[title]', { hasText: 'שכונה' }) }).first().click();
    await expect(editor.getByRole('textbox', { name: 'שם השדה', exact: true })).toHaveValue('שכונה');
    const before = await api(page, `/api/settings/rooms/${runtime.roomId}`); expect(before.ok).toBe(true);
    await editor.getByRole('checkbox', { name: 'יפו', exact: true }).uncheck();
    expect((await api(page, `/api/settings/rooms/${runtime.roomId}`)).data.version).toBe(before.data.version);
    const savedResponse = page.waitForResponse(r => new URL(r.url()).pathname === `/api/settings/rooms/${runtime.roomId}` && r.request().method() === 'PUT');
    await editor.getByRole('button', { name: 'שמירה', exact: true }).click();
    expect((await savedResponse).ok()).toBe(true);
    const saved = await api(page, `/api/settings/rooms/${runtime.roomId}`);
    expect(saved.data.value.fields.find(f => f.id === 'neighborhood').dependencyMap['תל אביב']).not.toContain('יפו');
    const storedSettings = await dbRead('organizationSettings', { namespace: 'room-settings' }, { value: 1, version: 1, scopeId: 1 });
    expect(storedSettings.find(row => String(row.scopeId) === runtime.roomId).value).toEqual(saved.data.value);
    await page.reload(); await expect(page.getByRole('button', { name: 'הגדרות מערכת', exact: true })).toBeVisible();
    await navigate(page, 'פניות פתוחות'); await expect(page.getByRole('heading', { name: 'פניות פתוחות - Room A', exact: true })).toBeVisible();
    const context = await browser.newContext({ viewport: { width: 1600, height: 900 } }); const user = await context.newPage();
    try {
        await login(user, '990000001'); await enterRoom(user); await navigate(user, 'פנייה חדשה');
        await user.getByRole('textbox', { name: 'מספר אישי של הלקוח', exact: true }).fill('ד001234');
        await expect(user.getByRole('textbox', { name: 'מספר אישי של הלקוח', exact: true })).toHaveValue('s001234');
        await user.getByRole('textbox', { name: 'שם הלקוח', exact: true }).fill(`לקוח ${audit.runId.slice(-8)}`);
        await user.getByRole('textbox', { name: 'טלפון ליצירת קשר', exact: true }).fill('0500000000');
        await user.locator('textarea').first().fill(`מסע מערכת ${audit.runId}`);
        await user.getByRole('textbox', { name: 'הכנס/י אופן טיפול', exact: true }).fill('טלפוני');
        await user.getByRole('combobox', { name: 'עיר', exact: true }).selectOption('תל אביב');
        await expect(user.getByRole('combobox', { name: 'שכונה', exact: true }).locator('option', { hasText: /^יפו$/ })).toHaveCount(0);
        await user.getByRole('combobox', { name: 'שכונה', exact: true }).selectOption('פלורנטין');
        await shot(user, 'JOURNEY-01-before-publication');
        const creation = user.waitForResponse(r => new URL(r.url()).pathname === '/api/tickets' && r.request().method() === 'POST');
        await user.getByRole('button', { name: 'פרסם פנייה', exact: true }).click();
        const response = await creation; expect(response.status()).toBe(201);
        const created = (await response.json()).data; const outgoing = response.request().postDataJSON();
        record('JOURNEY-01-created', { created, outgoing });
        const fresh = await api(user, `/api/tickets/${created.id}`); expect(fresh.ok).toBe(true);
        expect(fresh.data.fieldValues).toMatchObject({ customerId: 's001234', city: 'תל אביב', neighborhood: 'פלורנטין' });
        const database = await dbRead('tickets', { ticketNumber: created.ticketNumber }, { ticketNumber: 1, fieldValues: 1, status: 1, currentRoomId: 1, createdBy: 1, version: 1 });
        expect(database).toHaveLength(1); expect(database[0].fieldValues).toEqual(fresh.data.fieldValues);
        await expect(page.getByTestId('board-item-row').filter({ hasText: created.ticketNumber })).toBeVisible();
        await shot(page, 'JOURNEY-01-manager-realtime-board');
        await user.reload(); await navigate(user, 'פניות פתוחות');
        await expect(user.getByTestId('board-item-row').filter({ hasText: created.ticketNumber })).toBeVisible();
        record('JOURNEY-01', { created, outgoing, database, settingsVersion: saved.data.version, secondSessionRealtime: true, freshReload: true });
    } finally { await context.close(); }
});
