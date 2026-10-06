const { randomInt } = require('node:crypto');
const { test, expect, runtime, login, openUsers, api, withDb, scope, record, shot, ObjectId } = require('./helpers.cjs');
const fresh = () => '00' + String(randomInt(1000000, 9999999));
async function search(page, query, expected) {
    const response = page.waitForResponse(r => new URL(r.url()).pathname === '/api/users' && r.request().method() === 'GET');
    await page.getByRole('textbox', { name: 'חיפוש לפי שם או מספר אישי', exact: true }).fill(query);
    await page.getByRole('button', { name: 'חפש', exact: true }).click();
    const result = await response;
    expect(result.status()).toBe(200);
    expect(result.headers()['cache-control']).toBe('no-store');
    const items = (await result.json()).data.items;
    if (expected) expect(items.map(i => i.id)).toContain(expected);
    else expect(items).toHaveLength(0);
    await expect(page.getByRole('button', { name: 'ניהול משתמש', exact: true })).toHaveCount(items.length);
    return items;
}

test('current UI: required fields, email, actual server 422, search, editing and scoped membership removal', async ({ page, browser }) => {
    await login(page); await openUsers(page);
    await page.getByRole('button', { name: 'צור משתמש חדש', exact: true }).click();
    const form = page.getByRole('form', { name: 'יצירת משתמש חדש', exact: true });
    const number = fresh(), displayName = `Current audit ${Date.now()}`, email = `audit-${Date.now()}@example.invalid`;
    await form.getByRole('textbox', { name: /^מספר אישי/ }).fill(number);
    await form.getByRole('combobox', { name: 'רמת הרשאה', exact: true }).selectOption('ROOM_USER');
    await form.getByRole('combobox', { name: /^חדר/ }).selectOption({ label: 'Room A' });
    await form.getByRole('button', { name: 'צור משתמש', exact: true }).click();
    await expect(form.getByRole('textbox', { name: /^שם מלא/ })).toHaveAttribute('aria-invalid', 'true');
    await form.getByRole('textbox', { name: /^שם מלא/ }).fill(displayName);
    const emailInput = form.getByRole('textbox', { name: /^דואר אלקטרוני/ });
    await emailInput.fill('invalid email');
    await form.getByRole('button', { name: 'צור משתמש', exact: true }).click();
    expect(await emailInput.evaluate(input => input.validity.typeMismatch || input.getAttribute('aria-invalid') === 'true')).toBe(true);
    await emailInput.fill(email);
    // Alter only one outgoing test request, so the real server produces the 422 response.
    let inject = true;
    await page.route(url => url.pathname === '/api/users', async route => {
        if (!inject || route.request().method() !== 'POST') return route.fallback();
        inject = false;
        const body = route.request().postDataJSON();
        return route.continue({ postData: JSON.stringify({ ...body, personalNumber: 1234567 }) });
    });
    const invalidResponse = page.waitForResponse(r => new URL(r.url()).pathname === '/api/users' && r.request().method() === 'POST');
    await form.getByRole('button', { name: 'צור משתמש', exact: true }).click();
    const invalid = await invalidResponse; expect(invalid.status()).toBe(422);
    expect((await invalid.json()).error.code).toBe('USER_PERSONAL_NUMBER_INVALID');
    await expect(form.locator('#create-personal-error')).toBeVisible();
    await expect(form.getByRole('textbox', { name: /^מספר אישי/ })).toHaveValue(number);
    await expect(form.getByRole('textbox', { name: /^שם מלא/ })).toHaveValue(displayName);
    expect((await api(page, '/api/auth/me')).data.status).toBe('AUTHORIZED');
    const savedResponse = page.waitForResponse(r => new URL(r.url()).pathname === '/api/users' && r.request().method() === 'POST');
    await form.getByRole('button', { name: 'צור משתמש', exact: true }).click();
    const saved = await savedResponse; expect(saved.status()).toBe(201); const user = (await saved.json()).data;
    await page.reload(); await openUsers(page);
    for (const query of [number, displayName, email, ` ${number} `]) await search(page, query, user.id);
    await search(page, 'NoSuchSyntheticIdentityZZZ', null);
    const all = await search(page, '', user.id); expect(new Set(all.map(i => i.id)).size).toBe(all.length);
    await search(page, number, user.id);
    await page.getByRole('button', { name: 'ניהול משתמש', exact: true }).click();
    await page.getByRole('combobox', { name: 'רמת הרשאה', exact: true }).selectOption('ROOM_MANAGER');
    await page.getByRole('combobox', { name: /^חדר/ }).selectOption({ label: 'Room B' });
    const addResponse = page.waitForResponse(r => r.request().method() === 'POST' && new URL(r.url()).pathname.endsWith('/memberships'));
    await page.getByRole('button', { name: 'הוסף שיוך משתמש', exact: true }).click();
    expect((await addResponse).status()).toBe(200);
    const memberContext = await browser.newContext(); const member = await memberContext.newPage();
    await login(member, number);
    const me = await api(member, '/api/auth/me'); expect(me.data.user.id).toBe(user.id);
    const before = (await api(page, `/api/users/${user.id}`)).data;
    expect(before.memberships).toHaveLength(2);
    const ownA = before.memberships.find(m => m.roomId === runtime.ids.roomA);
    const forbidden = await api(member, `/api/users/${user.id}/memberships/${ownA.id}`, 'DELETE', { reason: 'Unauthorized cross-scope attempt' });
    expect(forbidden.status).toBe(403);
    // A second Room B manager preserves the last-administrator protection while testing removal.
    expect((await api(page, '/api/users', 'POST', { personalNumber: fresh(), displayName: 'Current audit replacement manager', role: 'ROOM_MANAGER', scope: scope(runtime.ids.roomB) })).ok).toBe(true);
    page.once('dialog', dialog => dialog.accept());
    const removal = page.waitForResponse(r => r.request().method() === 'DELETE' && new URL(r.url()).pathname.includes('/memberships/'));
    await page.locator('article').filter({ hasText: 'Room B' }).filter({ has: page.getByRole('button', { name: 'הסר שיוך', exact: true }) }).getByRole('button', { name: 'הסר שיוך', exact: true }).click();
    expect((await removal).status()).toBe(200);
    await page.reload(); await openUsers(page); await search(page, number, user.id);
    await page.getByRole('button', { name: 'ניהול משתמש', exact: true }).click();
    await expect(page.getByRole('button', { name: 'הסר שיוך', exact: true })).toHaveCount(1);
    const after = (await api(page, `/api/users/${user.id}`)).data;
    expect(after.memberships.map(m => m.id)).toEqual([ownA.id]);
    const final = await withDb(async db => ({
        sameString: (await db.collection('users').findOne({ _id: new ObjectId(user.id) })).personalNumber === number,
        oneUser: await db.collection('users').countDocuments({ personalNumber: number }) === 1,
        roomA: await db.collection('organizationMemberships').countDocuments({ userId: new ObjectId(user.id), roomId: new ObjectId(runtime.ids.roomA), isActive: true }),
        roomB: await db.collection('organizationMemberships').countDocuments({ userId: new ObjectId(user.id), roomId: new ObjectId(runtime.ids.roomB), isActive: true })
    }));
    expect(final).toEqual({ sameString: true, oneUser: true, roomA: 1, roomB: 0 });
    record('current-search-memberships-validation', { status: 'PASS', id: user.id, searchModes: ['full leading-zero string', 'name', 'email', 'trimmed input', 'no result', 'clear'], requiredName: true, invalidEmail: true, actualServer422DraftAndSessionPreserved: true, differentRoles: ['ROOM_USER', 'ROOM_MANAGER'], unauthorizedRemoval: 403, final });
    await shot(page, 'current-search-and-membership-after-reload'); await memberContext.close();
});
