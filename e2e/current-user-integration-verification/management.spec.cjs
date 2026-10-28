const { randomInt, randomUUID } = require('node:crypto');
const { test, expect, runtime, login, openUsers, api, dbRead, scope, record, shot, ObjectId, enterRoom, navigate } = require('./helpers.cjs');
const number = (length = 9) => `0${String(randomInt(0, 10 ** (length - 1))).padStart(length - 1, '0')}`;
const name = label => `${label} ${randomUUID().slice(0, 8)}`;
const responseFor = (page, path, method = 'POST') => page.waitForResponse(r => new URL(r.url()).pathname === path && r.request().method() === method);
async function openCreate(page) { await page.getByRole('button', { name: 'צור משתמש חדש', exact: true }).click(); return page.getByRole('form', { name: 'יצירת משתמש חדש', exact: true }); }
async function fill(form, values) {
  await form.getByRole('textbox', { name: /^שם מלא/ }).fill(values.displayName); await form.getByRole('textbox', { name: /^מספר אישי/ }).fill(values.personalNumber);
  await form.getByRole('textbox', { name: /^דואר אלקטרוני/ }).fill(values.email || ''); await form.getByRole('combobox', { name: 'רמת הרשאה', exact: true }).selectOption(values.role || 'ROOM_USER');
  const room = form.getByRole('combobox', { name: /^חדר/ }); if (await room.count()) await room.selectOption({ label: values.room || 'Room A' });
}
async function checkDraft(form, values) {
  await expect(form.getByRole('textbox', { name: /^שם מלא/ })).toHaveValue(values.displayName); await expect(form.getByRole('textbox', { name: /^מספר אישי/ })).toHaveValue(values.personalNumber);
  await expect(form.getByRole('textbox', { name: /^דואר אלקטרוני/ })).toHaveValue(values.email || ''); await expect(form.getByRole('combobox', { name: 'רמת הרשאה', exact: true })).toHaveValue(values.role || 'ROOM_USER');
  const room = form.getByRole('combobox', { name: /^חדר/ }); if (await room.count()) await expect(room.locator('option:checked')).toHaveText(values.room || 'Room A');
}
async function createApi(page, label = 'Synthetic browser target') {
  const personalNumber = number(), displayName = name(label); const result = await api(page, '/api/users', 'POST', { personalNumber, displayName, role: 'ROOM_USER', scope: scope() }); expect(result.ok, JSON.stringify(result)).toBe(true); return { ...result.data, personalNumber, displayName };
}
async function selectUser(page, user) {
  await page.getByRole('textbox', { name: 'חיפוש לפי שם או מספר אישי', exact: true }).fill(user.displayName); await page.getByRole('button', { name: 'חפש', exact: true }).click();
  const row = page.locator('article').filter({ has: page.getByRole('heading', { name: user.displayName, exact: true }) }); await expect(row).toBeVisible(); await row.getByRole('button', { name: 'ניהול משתמש', exact: true }).click();
  await expect(page.getByRole('button', { name: 'מחק משתמש לצמיתות', exact: true })).toBeVisible();
}
async function confirmation(page) {
  await page.getByRole('button', { name: 'מחק משתמש לצמיתות', exact: true }).click(); const dialog = page.getByRole('dialog', { name: 'מחיקת משתמש לצמיתות', exact: true }); await expect(dialog).toBeVisible(); await expect(dialog.getByRole('button', { name: 'אישור מחיקה לצמיתות', exact: true })).toBeEnabled(); return dialog;
}
test('UI-CREATE-01 field validation and failure keep the complete draft then leading-zero creation persists', async ({ page }) => {
  await login(page); await openUsers(page); const form = await openCreate(page); const draft = { displayName: name('טיוטת משתמש בדיקה'), personalNumber: '0001234567', email: 'draft@example.invalid', role: 'ROOM_USER', room: 'Room B' };
  await fill(form, draft); let posts = 0; page.on('request', request => { if (new URL(request.url()).pathname === '/api/users' && request.method() === 'POST') posts++; });
  for (const invalid of ['', '12345678', '0001234567', 'AB12345']) {
    draft.personalNumber = invalid; await form.getByRole('textbox', { name: /^מספר אישי/ }).fill(invalid); await form.getByRole('button', { name: 'צור משתמש', exact: true }).click();
    await expect(form.getByRole('textbox', { name: /^מספר אישי/ })).toHaveAttribute('aria-invalid', 'true'); await checkDraft(form, draft);
  }
  expect(posts).toBe(0); await shot(page, 'candidate-invalid-identity-field-and-draft');
  draft.personalNumber = number(7); await form.getByRole('textbox', { name: /^מספר אישי/ }).fill(draft.personalNumber);
  let fail = true; await page.route(url => url.pathname === '/api/users', route => route.request().method() === 'POST' && fail ? route.fulfill({ status: 503, json: { success: false, error: { code: 'TEST_SERVICE_FAILURE', message: 'Synthetic service failure' } } }) : route.fallback());
  await form.getByRole('button', { name: 'צור משתמש', exact: true }).click(); await expect(form.getByRole('alert').filter({ hasText: 'שירות ניהול המשתמשים' })).toBeVisible(); await checkDraft(form, draft);
  expect((await dbRead('users', { displayName: draft.displayName }, { _id: 1 })).length).toBe(0); await shot(page, 'candidate-service-error-preserved-draft');
  fail = false; const saved = responseFor(page, '/api/users'); await form.getByRole('button', { name: 'צור משתמש', exact: true }).click(); const response = await saved; expect(response.status()).toBe(201); const created = (await response.json()).data;
  await expect(page.getByRole('button', { name: 'שמור פרטי משתמש', exact: true })).toBeVisible(); const fresh = await api(page, `/api/users/${created.id}`); expect(fresh.data.displayName).toBe(draft.displayName); expect(fresh.data.email).toBe(draft.email); expect(fresh.data.memberships[0].roomId).toBe(runtime.ids.roomB);
  await page.reload(); await openUsers(page); await selectUser(page, draft);
  record('UI-CREATE-01', { id: created.id, leadingZeroLength: 7, fullDraftPreservedOnValidationAndFailure: true, role: draft.role, roomId: runtime.ids.roomB, serverConfirmed201: true, reloaded: true, failureType: '503 response injected at browser transport; successful retry and DB reads real' }); await shot(page, 'candidate-created-after-reload');
});
test('UI-CREATE-02 duplicate retry optional email and pending submission guard', async ({ page }) => {
  await login(page); await openUsers(page); const existing = await createApi(page); const form = await openCreate(page); const draft = { displayName: name('כפילות בדיקה'), personalNumber: existing.personalNumber, email: '', role: 'ROOM_USER', room: 'Room A' }; await fill(form, draft);
  await form.getByRole('button', { name: 'צור משתמש', exact: true }).click(); await expect(form.getByRole('alert').filter({ hasText: 'כבר קיים משתמש' }).first()).toBeVisible(); await checkDraft(form, draft);
  draft.personalNumber = number(); await form.getByRole('textbox', { name: /^מספר אישי/ }).fill(draft.personalNumber); let posts = 0;
  let releaseCreate, createStarted; const createGate = new Promise(resolve => { releaseCreate = resolve; }), createIntercepted = new Promise(resolve => { createStarted = resolve; });
  await page.route(url => url.pathname === '/api/users', async route => { if (route.request().method() !== 'POST') return route.fallback(); posts++; createStarted(); await createGate; return route.fallback(); });
  const saved = responseFor(page, '/api/users'); await form.getByRole('button', { name: 'צור משתמש', exact: true }).click(); await createIntercepted;
  try { await expect(form.locator('button[type="submit"]')).toBeDisabled(); await form.evaluate(node => { node.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); }); } finally { releaseCreate(); }
  const response = await saved; expect(response.status()).toBe(201); const created = (await response.json()).data; expect(posts).toBe(1); expect((await api(page, `/api/users/${created.id}`)).data.email).toBeNull();
  expect((await dbRead('users', { displayName: draft.displayName }, { _id: 1 })).length).toBe(1); expect((await dbRead('organizationMemberships', { userId: new ObjectId(created.id) }, { _id: 1 })).length).toBe(1);
  record('UI-CREATE-02', { id: created.id, leadingZeroLength: 9, optionalEmailEmpty: true, duplicateDraftRetained: true, delayedRealRequests: posts, oneUserAndMembership: true });
});
test('UI-DELETE-01 cancellation failure stale confirmation then committed deletion and reload', async ({ page }) => {
  await login(page); const user = await createApi(page); await openUsers(page); await selectUser(page, user); let deletes = 0; page.on('request', request => { if (request.method() === 'DELETE' && new URL(request.url()).pathname === `/api/users/${user.id}`) deletes++; });
  let dialog = await confirmation(page); await expect(dialog).toContainText(user.displayName); await expect(dialog).toContainText('לצמיתות'); await shot(page, 'candidate-permanent-delete-confirmation'); await dialog.getByRole('button', { name: 'ביטול המחיקה', exact: true }).click(); expect(deletes).toBe(0); expect((await dbRead('users', { _id: new ObjectId(user.id) }, { _id: 1 }))).toHaveLength(1);
  let fail = true; await page.route(url => url.pathname === `/api/users/${user.id}`, route => route.request().method() === 'DELETE' && fail ? route.fulfill({ status: 503, json: { success: false, error: { code: 'TEST_DELETE_FAILURE' } } }) : route.fallback());
  dialog = await confirmation(page); await dialog.getByRole('button', { name: 'אישור מחיקה לצמיתות', exact: true }).click(); await expect(dialog.getByRole('alert')).toContainText('שירות ניהול המשתמשים'); expect((await dbRead('users', { _id: new ObjectId(user.id) }, { _id: 1 }))).toHaveLength(1); await shot(page, 'candidate-deletion-failure-account-kept'); fail = false;
  const changed = await api(page, `/api/users/${user.id}`, 'PATCH', { displayName: `${user.displayName} updated` }, user.version); expect(changed.ok).toBe(true);
  await dialog.getByRole('button', { name: 'אישור מחיקה לצמיתות', exact: true }).click(); await expect(dialog.getByRole('alert')).toContainText('השתנו'); expect((await dbRead('users', { _id: new ObjectId(user.id) }, { _id: 1 }))).toHaveLength(1);
  await dialog.getByRole('button', { name: 'רענן פרטי מחיקה', exact: true }).click(); await expect(dialog).toContainText(`${user.displayName} updated`);
  let delayed = 0, releaseDelete, deleteStarted; const deleteGate = new Promise(resolve => { releaseDelete = resolve; }), deleteIntercepted = new Promise(resolve => { deleteStarted = resolve; });
  await page.route(url => url.pathname === `/api/users/${user.id}`, async route => { if (route.request().method() !== 'DELETE') return route.fallback(); delayed++; deleteStarted(); await deleteGate; return route.fallback(); });
  const response = responseFor(page, `/api/users/${user.id}`, 'DELETE'); await dialog.getByRole('button', { name: 'אישור מחיקה לצמיתות', exact: true }).click(); await deleteIntercepted;
  try { await expect(dialog.getByRole('button', { name: /מוחק|אישור מחיקה/ })).toBeDisabled(); } finally { releaseDelete(); }
  expect((await response).status()).toBe(200); await expect(dialog).toHaveCount(0); expect(delayed).toBe(1);
  expect((await dbRead('users', { _id: new ObjectId(user.id) }, { _id: 1 }))).toHaveLength(0); expect((await dbRead('organizationMemberships', { userId: new ObjectId(user.id) }, { _id: 1 }))).toHaveLength(0); expect((await api(page, `/api/users/${user.id}`)).status).toBe(404);
  await page.reload(); await openUsers(page); expect((await api(page, `/api/users?search=${encodeURIComponent(user.displayName)}`)).data.items).toHaveLength(0); await shot(page, 'candidate-deleted-account-absent-after-reload');
  record('UI-DELETE-01', { id: user.id, cancelRequests: 0, failedTransportPreserved: true, staleStateBlocked: true, explicitRefreshBeforeConfirm: true, pendingDuplicateDisabled: true, accountAndMembershipsAbsent: true, fresh404AndReload: true });
});
test('UI-DELETE-02 denied protected account explains restriction and retains target', async ({ page }) => {
  await login(page); await openUsers(page); const user = { id: runtime.ids.users.superAdmin, displayName: 'Development SUPER_ADMIN' }; await selectUser(page, user);
  await page.getByRole('button', { name: 'מחק משתמש לצמיתות', exact: true }).click(); const dialog = page.getByRole('dialog', { name: 'מחיקת משתמש לצמיתות', exact: true }); await expect(page.getByRole('alert').filter({ hasText: 'לא ניתן למחוק' })).toBeVisible(); await expect(dialog).toHaveCount(0); await expect(page.getByRole('button', { name: 'אישור מחיקה לצמיתות', exact: true })).toHaveCount(0);
  expect((await dbRead('users', { _id: new ObjectId(user.id) }, { isActive: 1 }))[0].isActive).toBe(true); await shot(page, 'candidate-denied-self-protected-account');
  record('UI-DELETE-02', { id: user.id, denialCause: 'self-operation for authenticated SUPER_ADMIN', retainedActive: true, confirmationUnavailable: true });
});
