const { test, expect } = require('@playwright/test');
const fs = require('node:fs');
const path = require('node:path');
const { runtime, resetFixture, api, editor, choose, save, name, committed, databaseSnapshot } = require('../field-editor/live-helpers.cjs');
const output = path.resolve('artifacts/field-input-audit');
async function login(page) {
    await page.goto(runtime.origin, { waitUntil: 'domcontentloaded' });
    await page.locator('input[name="local-development-personal-number"]').fill('990000003');
    await page.locator('form button[type="submit"]').click();
    await expect(page.getByRole('button', { name: 'הגדרות מערכת', exact: true })).toBeVisible();
}
async function openSettings(page) {
    await page.getByRole('button', { name: 'הגדרות מערכת', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'בחרו תבנית' })).toBeVisible();
}
async function request(page, url, method = 'GET', body, version) {
    return page.evaluate(async ({ url, method, body, version }) => {
        const { authenticatedHttpClient } = await import('/src/features/tickets/boards/api/authenticatedHttpClient.js');
        try { const result = await authenticatedHttpClient(url, { method, ...(body ? { body } : {}), ...(version !== undefined ? { headers: { 'If-Match': `"${version}"` } } : {}) }); return { ok: true, data: result.data }; }
        catch (error) { return { ok: false, status: error.status, code: error.code }; }
    }, { url, method, body, version });
}

test('real settings API/database: empty name rejection, replacement and optional blank strings after fresh read', async ({ page }) => {
    await login(page); await openSettings(page); await resetFixture(page); await page.reload(); await openSettings(page);
    await choose(page, 'שכונה'); const before = await databaseSnapshot();
    await name(page).fill(''); await name(page).blur(); await save(page).click();
    await expect(editor(page).getByRole('alert')).toHaveText('יש להזין שם לשדה.'); await expect(name(page)).toHaveValue('');
    expect((await databaseSnapshot()).version).toBe(before.version);
    await name(page).fill('שם בדיקת קלט'); await editor(page).getByLabel('טקסט מנחה', { exact: true }).fill(''); await save(page).click();
    await committed(page);
    const persisted = (await databaseSnapshot()).value.fields.find(field => field.id === 'neighborhood');
    expect(persisted.name).toBe('שם בדיקת קלט'); expect(persisted.placeholder).toBe('');
    await page.reload(); await openSettings(page); await choose(page, 'שם בדיקת קלט');
    await expect(name(page)).toHaveValue('שם בדיקת קלט'); await expect(editor(page).getByLabel('טקסט מנחה', { exact: true })).toHaveValue('');
    await page.getByRole('button', { name: 'הגדרות תצוגה', exact: true }).click();
    await page.getByRole('textbox', { name: 'שם קבוצת שדות', exact: true }).first().fill('');
    await expect.poll(async () => (await databaseSnapshot()).value.sections[0].title).toBe('');
    await page.getByRole('button', { name: 'הגדרות כלליות', exact: true }).click();
    await page.getByLabel('שם התבנית', { exact: true }).fill('');
    await expect.poll(async () => (await databaseSnapshot()).value.general.incidentDescriptionTemplates[0].title).toBe('');
    await page.screenshot({ path: path.join(output, 'live-blank-template.png') });
});

test('real inquiry form and database: normalized customer identifier, leading zeros and historical values', async ({ page }) => {
    await login(page); await openSettings(page); await resetFixture(page);
    // Configure isolated room fixtures through its ordinary authorized API.
    const settings = await api(page); settings.data.value.general.automaticAssignmentEnabled = false;
    const saved = await api(page, 'PUT', settings.data.value, settings.data.version); expect(saved.ok).toBe(true);
    await page.getByRole('button', { name: 'פנייה חדשה', exact: true }).click();
    const customer = page.getByRole('textbox', { name: 'מספר אישי של הלקוח', exact: true });
    await expect(customer).toBeVisible(); await customer.fill('ד001234'); await expect(customer).toHaveValue('s001234');
    const historyRequest = page.waitForRequest(request => new URL(request.url()).pathname === '/api/tickets' && new URL(request.url()).searchParams.get('customerId') === 's001234');
    await page.getByRole('button', { name: /היסטוריית לקוח/ }).click(); await historyRequest;
    await page.locator('aside[aria-hidden="false"]').filter({ has: page.getByRole('heading', { name: 'פניות פתוחות של הלקוח' }) }).getByRole('button').first().click();
    await page.getByRole('textbox', { name: 'שם הלקוח', exact: true }).fill('לקוח בדיקה סינתטי');
    await page.getByRole('textbox', { name: 'טלפון ליצירת קשר', exact: true }).fill('0500000000');
    await page.locator('textarea').first().fill('תיאור בדיקה סינתטי');
    await page.screenshot({ path: path.join(output, 'live-customer-before-submit.png') });
    const createdPromise = page.waitForResponse(response => new URL(response.url()).pathname === '/api/tickets' && response.request().method() === 'POST' && response.status() === 201);
    await page.getByRole('button', { name: 'פרסם פנייה', exact: true }).click();
    const created = (await (await createdPromise).json()).data;
    const fresh = await request(page, `/api/tickets/${created.id}`); expect(fresh.ok).toBe(true); expect(fresh.data.fieldValues.customerId).toBe('s001234');
    const numeric = await request(page, `/api/tickets/${created.id}`, 'PATCH', { fieldValues: { ...fresh.data.fieldValues, customerId: '001234' } }, fresh.data.version);
    expect(numeric.ok).toBe(true); expect((await request(page, `/api/tickets/${created.id}`)).data.fieldValues.customerId).toBe('001234');
    const historical = await request(page, `/api/tickets/${created.id}`, 'PATCH', { fieldValues: { ...numeric.data.fieldValues, customerId: 'S001234' } }, numeric.data.version);
    expect(historical.ok).toBe(true);
    const unchanged = await request(page, `/api/tickets/${created.id}`, 'PATCH', { description: 'עדכון תיאור בלבד' }, historical.data.version);
    expect(unchanged.ok).toBe(true); expect(unchanged.data.fieldValues.customerId).toBe('S001234');
    const mongoose = require('../../tamar-server/node_modules/mongoose');
    const connection = await mongoose.createConnection(runtime.uri, { dbName: 'tamar_dev' }).asPromise();
    try { const stored = await connection.db.collection('tickets').findOne({ _id: new mongoose.Types.ObjectId(created.id) }); expect(stored.fieldValues.customerId).toBe('S001234'); }
    finally { await connection.close(); }
    fs.writeFileSync(path.join(output, 'live-customer-roundtrip.json'), JSON.stringify({ normalizedCreate: true, preservedLeadingZeros: true, unchangedHistoricalIdentifier: true, databaseRead: true }, null, 2));
});

test('real local authentication retains its numeric-only validation', async ({ page }) => {
    await page.goto(runtime.origin);
    const number = page.locator('[name="local-development-personal-number"]'); await number.fill('ד001234');
    await page.getByRole('button', { name: 'כניסה', exact: true }).click();
    await expect(page.getByRole('alert')).toHaveText('יש להזין מספר אישי סינתטי בן 7 או 9 ספרות.');
    await expect(number).toHaveValue('ד001234');
    await number.fill('990000003'); await page.getByRole('button', { name: 'כניסה', exact: true }).click();
    await expect(page.getByRole('button', { name: 'הגדרות מערכת', exact: true })).toBeVisible();
    expect((await request(page, '/api/auth/me')).ok).toBe(true);
});

test('real typed ticket fields: validation, ordering, conflict and closure round trip', async ({ page }) => {
    await login(page); await openSettings(page); await resetFixture(page);
    const current = await api(page);
    current.data.value.fields.push(
        { id: 'audit-time', name: 'שעת בדיקה', type: 'time', active: true, visible: true, required: true },
        { id: 'audit-checks', name: 'בחירות בדיקה', type: 'checkboxes', options: ['A', 'B'], active: true, visible: true, required: true }
    );
    expect((await api(page, 'PUT', current.data.value, current.data.version)).ok).toBe(true);
    const body = { roomId: runtime.roomId, subject: 'בדיקת סוגי שדות', description: 'נתונים סינתטיים בלבד', priority: 'LOW', fieldValues: { 'audit-time': '24:00', 'audit-checks': [] } };
    const invalid = await request(page, '/api/tickets', 'POST', body); expect(invalid.ok).toBe(false); expect(invalid.status).toBe(400);
    body.fieldValues = { 'audit-time': '00:00', 'audit-checks': ['B', 'A', 'A'], customerId: '001234', date: '2026-09-24', flag: false, amount: 0 };
    const created = await request(page, '/api/tickets', 'POST', body); expect(created.ok).toBe(true);
    const fresh = await request(page, `/api/tickets/${created.data.id}`);
    expect(fresh.data.fieldValues).toMatchObject({ 'audit-time': '00:00', 'audit-checks': ['A', 'B'], customerId: '001234', flag: false, amount: 0 });
    const updated = await request(page, `/api/tickets/${created.data.id}`, 'PATCH', { description: 'עדכון אחד' }, created.data.version); expect(updated.ok).toBe(true);
    const conflict = await request(page, `/api/tickets/${created.data.id}`, 'PATCH', { description: 'עדכון ישן' }, created.data.version); expect(conflict.status).toBe(409);
    const blank = await request(page, `/api/tickets/${created.data.id}/close`, 'POST', { closureSummary: '  ' }, updated.data.version); expect(blank.status).toBe(400);
    const closed = await request(page, `/api/tickets/${created.data.id}/close`, 'POST', { closureSummary: 'סיכום בדיקה מלא' }, updated.data.version); expect(closed.ok).toBe(true);
    expect((await request(page, `/api/tickets/${created.data.id}`)).data.status).toBe('CLOSED');
    fs.writeFileSync(path.join(output, 'live-types.json'), JSON.stringify({ requiredValidation: true, orderedCheckboxes: true, preservedZeroAndFalse: true, staleWriteRejected: true, closureRoundtrip: true }, null, 2));
});

test('real authorized personal-number search requests and unchanged returned record identifiers', async ({ page }) => {
    await login(page);
    const { normalizePersonalNumberSearch } = await import('../../tamar-front/src/utils/personalNumberSearch.js');
    const resultSets = [];
    for (const raw of ['ד001234', 'S001234', 's001234']) {
        const query = normalizePersonalNumberSearch(raw, { mixed: true });
        const result = await request(page, `/api/users?search=${encodeURIComponent(query)}&status=ALL&page=1&limit=100`);
        expect(result.ok).toBe(true); resultSets.push(result.data.items.map(user => user.id));
    }
    expect(resultSets[1]).toEqual(resultSets[0]); expect(resultSets[2]).toEqual(resultSets[0]);
    const numeric = await request(page, '/api/users?search=990000001&status=ALL&page=1&limit=100'); expect(numeric.ok).toBe(true); expect(numeric.data.items.length).toBeGreaterThan(0);
    const selected = numeric.data.items[0]; const detail = await request(page, `/api/users/${selected.id}`); expect(detail.data.id).toBe(selected.id);
    const leadingZero = await request(page, '/api/users?search=001234&status=ALL&page=1&limit=100'); expect(leadingZero.ok).toBe(true);
    fs.writeFileSync(path.join(output, 'live-search.json'), JSON.stringify({ equivalentQueries: ['s001234', 's001234', 's001234'], equivalentResults: true, numericPositiveMatch: true, selectionUsesReturnedId: true, leadingZeroQueryAccepted: true, limitation: 'Disposable local-auth fixture contains numeric identities; alphanumeric searches returned the same empty result.' }, null, 2));
});

test('real authorized hierarchy and user forms: blank names, leading zeros, fresh reads and identity preservation', async ({ page }) => {
    await page.goto(runtime.origin, { waitUntil: 'domcontentloaded' });
    await page.locator('input[name="local-development-personal-number"]').fill('990000005');
    await page.locator('form button[type="submit"]').click();
    await expect.poll(async () => (await request(page, '/api/auth/me')).ok).toBe(true);
    const options = (await request(page, '/api/users/options')).data;
    const room = options.rooms.find(item => item.id === runtime.roomId);
    const systemId = room.systemId;
    const invalid = await request(page, `/api/systems/${systemId}/environments`, 'POST', { name: '  ', description: '' }); expect(invalid.status).toBe(400);
    const environment = await request(page, `/api/systems/${systemId}/environments`, 'POST', { name: `סביבת בדיקת קלט ${Date.now()}`, description: 'תיאור סינתטי' }); expect(environment.ok).toBe(true);
    const sub = await request(page, `/api/environments/${environment.data.id}/sub-environments`, 'POST', { name: 'תת סביבה סינתטית', description: '' }); expect(sub.ok).toBe(true);
    const createdRoom = await request(page, `/api/sub-environments/${sub.data.id}/rooms`, 'POST', { name: 'חדר בדיקת קלט', description: '' }); expect(createdRoom.ok).toBe(true);
    const scope = { scopeType: 'ROOM', scopeId: room.id, systemId, environmentId: room.environmentId, subEnvironmentId: room.subEnvironmentId, roomId: room.id };
    // A new synthetic numeric identity, created through normal permissions.
    const synthetic = `00${String(Date.now()).slice(-7)}`;
    const user = await request(page, '/api/users', 'POST', { personalNumber: synthetic, displayName: 'שם סינתטי לבדיקה', role: 'ROOM_USER', scope }); expect(user.ok).toBe(true);
    const found = await request(page, `/api/users?search=${synthetic}&status=ALL&page=1&limit=100`); expect(found.data.items.map(item => item.id)).toContain(user.data.id);
    const mongoose = require('../../tamar-server/node_modules/mongoose');
    const connection = await mongoose.createConnection(runtime.uri, { dbName: 'tamar_dev' }).asPromise();
    try {
        const collection = connection.db.collection('users'); const filter = { _id: new mongoose.Types.ObjectId(user.data.id) };
        const before = await collection.findOne(filter);
        const blank = await request(page, `/api/users/${user.data.id}`, 'PATCH', { displayName: '  ' }, user.data.version); expect(blank.status).toBe(400);
        const valid = await request(page, `/api/users/${user.data.id}`, 'PATCH', { displayName: 'שם חדש לבדיקה' }, user.data.version); expect(valid.ok).toBe(true);
        expect((await request(page, `/api/users/${user.data.id}`)).data.displayName).toBe('שם חדש לבדיקה');
        const after = await collection.findOne(filter); expect(typeof after.personalNumber).toBe('string'); expect(after.personalNumber).toBe(before.personalNumber);
        const persistedRoom = await connection.db.collection('rooms').findOne({ _id: new mongoose.Types.ObjectId(createdRoom.data.id) }); expect(persistedRoom.name).toBe('חדר בדיקת קלט');
    } finally { await connection.close(); }
    fs.writeFileSync(path.join(output, 'live-management.json'), JSON.stringify({ hierarchyNamesValidated: true, hierarchyDatabaseRoundtrip: true, userNameValidated: true, userFreshRead: true, numericLeadingZerosLookup: true, identityHashUnchanged: true }, null, 2));
});

