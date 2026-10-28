const { test, expect, api, login, runtime, openUsers, enterRoom, navigate, dbRead, record, shot, expectDenied, ObjectId, freshNumber, freshName, responseFor, roomScope, createApi, fillCreate, openCreate, search, selectUser, persisted, confirmDelete } = require('./helpers.cjs');

test('[ULC-01] User Management creation validates all text fields, preserves failed draft, guards pending submit, persists and signs in', async ({ page, browser }) => {
  await login(page, '990000005'); await openUsers(page); const form = await openCreate(page);
  const input = { personalNumber: freshNumber(), displayName: freshName('בדיקת יצירה'), email: 'synthetic@example.invalid', role: 'ROOM_USER' };
  await fillCreate(form, input); let posts = 0; page.on('request', r => { if (new URL(r.url()).pathname === '/api/users' && r.method() === 'POST') posts++; });
  const invalid = [{ key: 'שם מלא', value: '   ' }, { key: 'שם מלא', value: 'א'.repeat(201) }, { key: 'מספר אישי', value: '' }, { key: 'מספר אישי', value: '  ' }, { key: 'מספר אישי', value: 'S001234' }, { key: 'מספר אישי', value: '0001234567' }, { key: 'דואר אלקטרוני', value: 'invalid@' }];
  for (const row of invalid) {
    await fillCreate(form, input); await form.getByRole('textbox', { name: new RegExp('^' + row.key) }).fill(row.value);
    await form.getByRole('button', { name: 'צור משתמש', exact: true }).click();
    await expect(form.getByRole('textbox', { name: new RegExp('^' + row.key) })).toHaveAttribute('aria-invalid', 'true');
    await expect(form.getByRole('textbox', { name: new RegExp('^' + row.key) })).toHaveValue(row.value);
  }
  expect(posts).toBe(0); await fillCreate(form, input);
  let mode = 'fail'; let release; const gate = new Promise(resolve => { release = resolve; }); let observed; const intercepted = new Promise(resolve => { observed = resolve; });
  await page.route(url => url.pathname === '/api/users', async route => {
    if (route.request().method() !== 'POST') return route.fallback();
    if (mode === 'fail') return route.fulfill({ status: 503, json: { success: false, error: { code: 'AUDIT_INJECTED_503', message: 'Synthetic acceptance transport failure' } } });
    observed(); await gate; return route.fallback();
  });
  expectDenied(page, 'POST', '/api/users', 503, 'Deliberately injected transport failure; not a product server outage');
  await form.getByRole('button', { name: 'צור משתמש', exact: true }).click(); await expect(form.getByRole('alert').filter({ hasText: 'שירות ניהול המשתמשים' })).toBeVisible();
  await expect(form.getByRole('textbox', { name: /^שם מלא/ })).toHaveValue(input.displayName); await expect(form.getByRole('textbox', { name: /^מספר אישי/ })).toHaveValue(input.personalNumber);
  expect(await dbRead('users', { personalNumber: input.personalNumber }, { _id: 1 })).toHaveLength(0);
  mode = 'real'; const pending = responseFor(page, '/api/users'); await form.getByRole('button', { name: 'צור משתמש', exact: true }).click(); await intercepted;
  try { await expect(form.locator('button[type="submit"]')).toBeDisabled(); await expect(form.getByRole('button', { name: 'ביטול', exact: true })).toBeDisabled(); } finally { release(); }
  const response = await pending; expect(response.status()).toBe(201); const user = (await response.json()).data;
  const state = await persisted(page, user); expect(state.db).toHaveLength(1); expect(typeof state.db[0].personalNumber).toBe('string'); expect(state.db[0].personalNumber).toBe(input.personalNumber); expect(state.memberships).toHaveLength(1); expect(posts).toBe(2);
  await page.reload(); await openUsers(page); await selectUser(page, user);
  const context = await browser.newContext(), target = await context.newPage(); await login(target, input.personalNumber); await enterRoom(target); const me = await api(target, '/api/auth/me'); expect(me.data.user.id).toBe(user.id); expect(me.data.memberships).toHaveLength(1);
  await target.reload(); await enterRoom(target); await shot(target, 'ULC-01-target-session');
  record('ULC-01', { invalid, actor: 'SUPER_ADMIN', target: 'ROOM_USER/Room A', state, targetSession: { canonicalId: me.data.user.id, memberships: me.data.memberships }, pendingGuard: true, actualRequests: posts, omitted: ['Native double-click event is not dispatched while disabled; disabled-state guard observed', 'Lost successful response is ULC-02 API retry'] }); await context.close();
});

test('[ULC-02] authenticated create boundary matrix, global duplicate race, retry, and atomic rejected membership', async ({ page }) => {
  await login(page, '990000005'); const scope = await roomScope(page); const base = { personalNumber: freshNumber(), displayName: freshName('גבולות יצירה'), role: 'ROOM_USER', scope };
  const outcomes = [];
  const cases = [
    ['empty-name', { displayName: '' }, 400], ['whitespace-name', { displayName: '  ' }, 400], ['name-over-limit', { displayName: 'א'.repeat(201) }, 400],
    ['number-as-number', { personalNumber: 9111234 }, 422], ['number-whitespace', { personalNumber: ' 009111234' }, 422], ['invalid-email', { email: 'invalid@' }, 400], ['email-over-limit', { email: 'a'.repeat(312) + '@test.invalid' }, 400],
    ['invalid-role', { role: 'OWNER' }, 400], ['inconsistent-hierarchy', { scope: { ...scope, scopeId: new ObjectId().toString() } }, 400]
  ];
  for (const [name, changes, status] of cases) {
    const body = { ...base, personalNumber: freshNumber(), ...changes }; expectDenied(page, 'POST', '/api/users', status, 'Expected invalid target input'); const result = await api(page, '/api/users', 'POST', body); outcomes.push({ name, expected: status, result });
    expect.soft(result.status, name + ': ' + JSON.stringify(result)).toBe(status);
    if (typeof body.personalNumber === 'string') expect.soft(await dbRead('users', { personalNumber: body.personalNumber }, { _id: 1 }), name + ' no orphan').toHaveLength(0);
  }
  const body = { ...base, displayName: 'א'.repeat(200), email: '' };
  expectDenied(page, 'POST', '/api/users', 409, 'Two concurrent creations of one canonical identifier');
  const race = await Promise.all([api(page, '/api/users', 'POST', body), api(page, '/api/users', 'POST', body)]); expect(race.filter(r => r.ok)).toHaveLength(1); expect(race.find(r => !r.ok).status).toBe(409);
  const user = race.find(r => r.ok).data; const retry = await api(page, '/api/users', 'POST', body); expect(retry.status).toBe(409);
  const state = await persisted(page, user); expect(state.db).toHaveLength(1); expect(state.db[0].displayName).toHaveLength(200); expect(state.memberships).toHaveLength(1);
  record('ULC-02', { actor: 'SUPER_ADMIN', target: 'ROOM_USER/Room A', outcomes, race, retry, state, omitted: ['200-name positive API boundary; UI 200 boundary covered by same validation only', 'Actual response loss not injected; normal duplicate retry observed', 'Transaction failpoint unavailable; invalid membership rollback inspected via absence of account'] });
});

test('[ULC-03] management search keeps Hebrew names, normalizes identifiers and selects canonical ID', async ({ page, context }) => {
  await login(page, '990000005'); const user = await createApi(page, 'דוד כהן חיפוש'); await openUsers(page); const input = page.getByRole('textbox', { name: 'חיפוש לפי שם או מספר אישי', exact: true }); const results = [];
  for (const [raw, normalized] of [['ד001234', 's001234'], ['S001234', 's001234'], ['דוד', 'דוד'], [user.personalNumber, user.personalNumber]]) {
    const result = await search(page, raw); await expect(input).toHaveValue(normalized); results.push({ raw, normalized, ids: result.items.map(row => row.id) });
    if (raw === 'דוד' || raw === user.personalNumber) expect(result.items.map(row => row.id)).toContain(user.id);
  }
  await context.grantPermissions(['clipboard-read', 'clipboard-write']); await page.evaluate(() => navigator.clipboard.writeText('S001234')); await input.press('Control+a'); await input.press('Control+v'); await expect(input).toHaveValue('s001234');
  await input.press('Home'); await input.press('ArrowRight'); await input.press('Shift+ArrowRight'); await page.keyboard.insertText('9'); await expect(input).toHaveValue('s901234'); const caret = await input.evaluate(node => node.selectionStart); expect(caret).toBe(2);
  expect((await search(page, 'אין תוצאה ' + user.id)).items).toHaveLength(0); await expect(page.getByText(/לא נמצא משתמש קיים עבור/)).toBeVisible(); expect((await search(page, '')).items.length).toBeGreaterThan(0);
  await selectUser(page, user); const renamed = freshName('עדכון מזהה קנוני'); await page.getByRole('textbox', { name: 'שם מלא', exact: true }).fill(renamed);
  const update = responseFor(page, `/api/users/${user.id}`, 'PATCH'); await page.getByRole('button', { name: 'שמור פרטי משתמש', exact: true }).click(); expect((await update).ok()).toBe(true);
  const state = await persisted(page, user); expect(state.db[0].personalNumber).toBe(user.personalNumber); expect(state.db[0].displayName).toBe(renamed);
  await page.reload(); await openUsers(page); await selectUser(page, { ...user, displayName: renamed }); await shot(page, 'ULC-03-canonical-selection'); record('ULC-03', { results, caret, state, canonicalId: user.id, omitted: ['Rapid delayed search and scope-switch race', 'Beyond-first-page verified in separate pagination case if fixture available'] });
});

test('[ULC-04] clearing optional profile email actually persists and survives reload', async ({ page }) => {
  await login(page, '990000005'); const user = await createApi(page, 'ניקוי דואר'); await openUsers(page); await selectUser(page, user);
  await page.getByRole('textbox', { name: 'דואר אלקטרוני', exact: true }).fill(''); const pending = responseFor(page, `/api/users/${user.id}`, 'PATCH'); await page.getByRole('button', { name: 'שמור פרטי משתמש', exact: true }).click(); const response = await pending; const state = await persisted(page, user);
  await page.reload(); await openUsers(page); await selectUser(page, user); const reloaded = await page.getByRole('textbox', { name: 'דואר אלקטרוני', exact: true }).inputValue(); await shot(page, 'ULC-04-email-clear-after-reload');
  record('ULC-04', { actor: 'SUPER_ADMIN', target: 'ROOM_USER/Room A', outgoing: response.request().postDataJSON(), status: response.status(), state, reloaded, expected: 'No stored email and empty reloaded input' });
  expect.soft(response.status()).toBe(200); expect.soft(state.fresh.data.email).toBeNull(); expect.soft(state.db[0].email || '').toBe(''); expect.soft(reloaded).toBe('');
});

test('[ULC-05] concurrent profile refresh must preserve an unsaved draft', async ({ page, browser }) => {
  await login(page, '990000005'); const user = await createApi(page, 'טיוטה במקביל'); await openUsers(page); await selectUser(page, user);
  const input = page.getByRole('textbox', { name: 'שם מלא', exact: true }), draft = freshName('טיוטה שלא נשמרה'); await input.fill(draft);
  // The supported local provider retains only one session per identity.
  // A distinct SubEnvironment administrator has authority over this Room A user.
  const context = await browser.newContext(), other = await context.newPage(); await login(other, '990000004'); const changedName = freshName('שמירה מסשן אחר');
  const refresh = page.waitForResponse(r => new URL(r.url()).pathname === '/api/users' && r.ok()); const changed = await api(other, `/api/users/${user.id}`, 'PATCH', { displayName: changedName }, user.version); expect(changed.ok).toBe(true); await refresh;
  await expect(page.getByRole('heading', { name: changedName, exact: true })).toBeVisible(); const visibleDraft = await input.inputValue(); const state = await persisted(other, user); await shot(page, 'ULC-05-background-draft');
  record('ULC-05', { actor: 'Distinct SUPER_ADMIN and SYSTEM_ADMIN sessions', target: 'ROOM_USER/Room A', draft, committedName: changedName, visibleDraft, state, expected: 'Unsaved draft remains intact or explicit conflict UI; must not silently replace it' }); await context.close(); expect(visibleDraft).toBe(draft);
});

test('[ULC-06] profile required identity, cancel navigation, invalid email, stale version and safe retry', async ({ page }) => {
  await login(page, '990000005'); const user = await createApi(page, 'עריכת פרופיל'); await openUsers(page); await selectUser(page, user);
  await expect(page.getByRole('textbox', { name: 'מספר אישי', exact: true })).toHaveCount(0); const input = page.getByRole('textbox', { name: 'שם מלא', exact: true });
  await input.fill('  '); await page.getByRole('button', { name: 'שמור פרטי משתמש', exact: true }).click(); await expect(page.getByText('יש להזין שם משתמש.', { exact: true })).toBeVisible(); await expect(input).toHaveValue('  ');
  await input.fill('טיוטה מבוטלת'); page.once('dialog', async dialog => { expect(dialog.type()).toBe('confirm'); expect(dialog.message()).toContain('שינויים שלא נשמרו'); await dialog.accept(); }); await page.getByRole('button', { name: 'חזרה לניהול משתמשים', exact: true }).click(); await selectUser(page, user); await expect(input).toHaveValue(user.displayName);
  await page.getByRole('textbox', { name: 'דואר אלקטרוני', exact: true }).fill('invalid'); expectDenied(page, 'PATCH', `/api/users/${user.id}`, 400, 'Invalid profile email'); const invalid = responseFor(page, `/api/users/${user.id}`, 'PATCH'); await page.getByRole('button', { name: 'שמור פרטי משתמש', exact: true }).click(); expect((await invalid).status()).toBe(400); await expect(page.getByRole('textbox', { name: 'דואר אלקטרוני', exact: true })).toHaveValue('invalid');
  const changed = await api(page, `/api/users/${user.id}`, 'PATCH', { displayName: freshName('גרסה חדשה') }, user.version); expect(changed.ok).toBe(true);
  expectDenied(page, 'PATCH', `/api/users/${user.id}`, 409, 'Expected stale optimistic version'); const conflict = await api(page, `/api/users/${user.id}`, 'PATCH', { displayName: 'שם מיושן' }, user.version); expect(conflict.code).toBe('USER_VERSION_CONFLICT');
  expectDenied(page, 'PATCH', `/api/users/${user.id}`, 400, 'Identity field deliberately read-only'); const identity = await api(page, `/api/users/${user.id}`, 'PATCH', { personalNumber: freshNumber() }, changed.data.version); expect(identity.status).toBe(400);
  const state = await persisted(page, user); expect(state.db[0].personalNumber).toBe(user.personalNumber); expect(state.db[0].displayName).toBe(changed.data.displayName); expect(state.memberships).toHaveLength(1);
  await page.reload(); await openUsers(page); await selectUser(page, { ...user, displayName: changed.data.displayName }); record('ULC-06', { conflict, identity, state, cancelByNavigation: true, requiredDraftRetained: true, omitted: ['Pending-save navigation beyond disabled local Back', 'Dedicated Cancel profile action unavailable'] });
});

test('[ULC-07] permanent deletion cancel, stale confirmation, refreshed confirmation and idempotent receipt', async ({ page }) => {
  await login(page, '990000005'); const user = await createApi(page, 'מחיקה לצמיתות'); await openUsers(page); await selectUser(page, user);
  let dialog = await confirmDelete(page); await expect(dialog).toContainText(user.displayName); await expect(dialog.getByRole('button', { name: 'ביטול המחיקה', exact: true })).toBeFocused(); await dialog.getByRole('button', { name: 'ביטול המחיקה', exact: true }).click(); expect((await persisted(page, user)).db).toHaveLength(1);
  dialog = await confirmDelete(page); const before = await api(page, `/api/users/${user.id}/deletion-preview`); const changed = await api(page, `/api/users/${user.id}`, 'PATCH', { displayName: user.displayName + ' חדש' }, user.version); expect(changed.ok).toBe(true);
  expectDenied(page, 'DELETE', `/api/users/${user.id}`, 409, 'Stale deletion snapshot'); const stale = responseFor(page, `/api/users/${user.id}`, 'DELETE'); await dialog.getByRole('button', { name: 'אישור מחיקה לצמיתות', exact: true }).click(); expect((await stale).status()).toBe(409); await expect(dialog.getByRole('button', { name: 'רענן פרטי מחיקה', exact: true })).toBeVisible(); expect((await persisted(page, user)).db).toHaveLength(1);
  await dialog.getByRole('button', { name: 'רענן פרטי מחיקה', exact: true }).click(); await expect(dialog).toContainText(changed.data.displayName); await shot(page, 'ULC-07-delete-refreshed');
  const pending = responseFor(page, `/api/users/${user.id}`, 'DELETE'); await dialog.getByRole('button', { name: 'אישור מחיקה לצמיתות', exact: true }).click(); const response = await pending; expect(response.status()).toBe(200); const deletion = (await response.json()).data;
  await expect(dialog).toHaveCount(0); const replay = await api(page, `/api/users/${user.id}`, 'DELETE', response.request().postDataJSON()); expect(replay.ok).toBe(true); expect(replay.data).toEqual(deletion);
  expectDenied(page, 'GET', `/api/users/${user.id}`, 404, 'Deleted account is physically absent'); const state = await persisted(page, user); expect(state.fresh.status).toBe(404); expect(state.db).toHaveLength(0); expect(state.memberships).toHaveLength(0);
  const receipts = await dbRead('userDeletionReceipts', { _id: new ObjectId(user.id) }, { actorUserId: 1, deletedAt: 1, counts: 1 }); expect(receipts).toHaveLength(1);
  await page.reload(); await openUsers(page); expect((await search(page, user.personalNumber)).items).toHaveLength(0); record('ULC-07', { deletion, replay, state, receipts, beforeCounts: before.data.counts, staleStateRejected: true, omitted: ['Five-minute wall-clock expiry', 'Failure after transaction write', 'Membership/assignment concurrent delete race'] });
});

test('[ULC-08] deletion revokes an already open target session and identifier reuse has a new canonical identity', async ({ page, browser }) => {
  await login(page, '990000005'); const user = await createApi(page, 'ביטול חיבור מחיקה'); const context = await browser.newContext(), target = await context.newPage(); await login(target, user.personalNumber); await enterRoom(target);
  expect((await api(target, `/api/rooms/${user.input.scope.roomId}/boards/OPEN/items`)).ok).toBe(true);
  await openUsers(page); await selectUser(page, user); const dialog = await confirmDelete(page); const pending = responseFor(page, `/api/users/${user.id}`, 'DELETE'); await dialog.getByRole('button', { name: 'אישור מחיקה לצמיתות', exact: true }).click(); expect((await pending).status()).toBe(200);
  const denied = await api(target, `/api/rooms/${user.input.scope.roomId}/boards/OPEN/items`); expect(denied.ok).toBe(false); expect([401, 403]).toContain(denied.status);
  await target.reload(); await expect(target.getByRole('heading', { name: 'דשבורד', exact: true })).toHaveCount(0); await shot(target, 'ULC-08-deleted-session');
  const replacement = await api(page, '/api/users', 'POST', { ...user.input, displayName: freshName('זהות מחודשת') }); expect(replacement.ok).toBe(true); expect(replacement.data.id).not.toBe(user.id); expect(replacement.data.memberships).toHaveLength(1);
  const oldSession = await api(target, `/api/rooms/${user.input.scope.roomId}/boards/OPEN/items`); expect(oldSession.ok).toBe(false);
  const freshContext = await browser.newContext(), freshTarget = await freshContext.newPage(); await login(freshTarget, user.personalNumber); await enterRoom(freshTarget); const me = await api(freshTarget, '/api/auth/me'); expect(me.data.user.id).toBe(replacement.data.id);
  const oldState = await persisted(page, user), newState = await persisted(page, replacement.data); expect(oldState.db).toHaveLength(0); expect(oldState.memberships).toHaveLength(0); expect(newState.db).toHaveLength(1);
  record('ULC-08', { deletedId: user.id, replacementId: replacement.data.id, denied, oldSession, newState, freshId: me.data.user.id, omitted: ['Business history/assignments connected journey assigned separately', 'Socket authorization observed by collector but no subscribed ticket room in this case', 'Refresh/commit race'] }); await context.close(); await freshContext.close();
});

test('[ULC-09] API account disable and enable change an existing session; current UI has no status control', async ({ page, browser }) => {
  await login(page, '990000005'); const user = await createApi(page, 'סטטוס חשבון'); await openUsers(page); await selectUser(page, user); await expect(page.getByRole('button', { name: /^(השבת|הפעל) משתמש$/ })).toHaveCount(0);
  const context = await browser.newContext(), target = await context.newPage(); await login(target, user.personalNumber); await enterRoom(target);
  const disabled = await api(page, `/api/users/${user.id}`, 'PATCH', { isActive: false }, user.version); expect(disabled.ok).toBe(true); const denied = await api(target, `/api/rooms/${user.input.scope.roomId}/boards/OPEN/items`); expect(denied.ok).toBe(false); expect([401, 403]).toContain(denied.status); expect((await persisted(page, user)).db[0].isActive).toBe(false);
  const enabled = await api(page, `/api/users/${user.id}`, 'PATCH', { isActive: true }, disabled.data.version); expect(enabled.ok).toBe(true); await target.reload(); await enterRoom(target); const me = await api(target, '/api/auth/me'); expect(me.data.user.id).toBe(user.id);
  const state = await persisted(page, user); expect(state.db[0].isActive).toBe(true); await shot(target, 'ULC-09-reactivated-session'); record('ULC-09', { actor: 'SUPER_ADMIN', target: 'ROOM_USER/Room A', supportedSurface: 'Authenticated API only; UI unavailable', disabled: disabled.data.isActive, enabled: enabled.data.isActive, denied, state, sameCanonicalId: me.data.user.id }); await context.close();
});

test('[ULC-10] Control Center creation surface saves a valid account and reloads its profile', async ({ page }) => {
  await login(page, '990000005'); await enterRoom(page); await navigate(page, 'מרכז שליטה'); await page.getByRole('button', { name: 'משתמשים והרשאות', exact: true }).click();
  await page.getByRole('button', { name: 'הוספת משתמש +', exact: true }).click(); const form = page.getByRole('form', { name: 'יצירת משתמש חדש', exact: true }); const input = { personalNumber: freshNumber(), displayName: freshName('יצירה מרכז שליטה'), email: '', role: 'ROOM_USER' }; await fillCreate(form, input);
  const pending = responseFor(page, '/api/users'); await form.getByRole('button', { name: 'צור משתמש', exact: true }).click(); const response = await pending; expect(response.status()).toBe(201); const user = (await response.json()).data;
  await expect(page.getByRole('button', { name: 'שמור פרטי משתמש', exact: true })).toBeVisible(); const state = await persisted(page, user); expect(state.db).toHaveLength(1); expect(state.memberships).toHaveLength(1);
  record('ULC-10-before-reload', { state, surface: 'Control Center → Users and Permissions', creationStatus: response.status(), reloaded: false });
  await page.reload(); await expect(page.getByRole('heading', { name: 'מרכז שליטה מערכתי', exact: true })).toBeVisible(); await page.getByRole('button', { name: 'משתמשים והרשאות', exact: true }).click(); await page.getByPlaceholder('חיפוש משתמש...', { exact: true }).fill(input.personalNumber); const row = page.getByRole('button').filter({ hasText: input.displayName }); await expect(row).toBeVisible(); await row.click(); await expect(page.getByRole('textbox', { name: 'שם מלא', exact: true })).toHaveValue(input.displayName);
  await shot(page, 'ULC-10-control-center-created'); record('ULC-10', { state, surface: 'Control Center → Users and Permissions', reloaded: true, omitted: ['Control Center duplicate/invalid creation uses shared form but this case proves only happy path', 'Primary-role/status local filters and local pagination assigned to generic coverage'] });
});

test('[ULC-11] search beyond the first server page works in both management surfaces', async ({ page }) => {
  test.setTimeout(240000); await login(page, '990000005'); const scope = await roomScope(page); const seed = freshName('א עימוד'); const users = [];
  for (let index = 0; index < 105; index++) {
    const result = await api(page, '/api/users', 'POST', { personalNumber: freshNumber(), displayName: `${seed} ${String(index).padStart(3, '0')}`, role: 'ROOM_USER', scope }); expect(result.ok, JSON.stringify(result)).toBe(true); users.push(result.data.id);
    if ((index + 1) % 25 === 0) console.log(`${new Date().toISOString()} ULC-11 pagination fixture completed=${index + 1} remaining=${105 - index - 1}`);
  }
  const target = await createApi(page, 'תמר חיפוש מעבר למאה'); const first = await api(page, '/api/users?limit=100&page=1'); expect(first.data.items.map(user => user.id)).not.toContain(target.id); expect(first.data.pagination.totalItems).toBeGreaterThan(100);
  await openUsers(page); const next = page.getByRole('navigation', { name: 'עימוד משתמשים', exact: true }); await expect(next).toBeVisible(); const loaded = responseFor(page, '/api/users', 'GET'); await next.getByRole('button', { name: 'הבא', exact: true }).click(); const nextPage = (await (await loaded).json()).data; expect(nextPage.pagination.page).toBe(2);
  expect((await search(page, target.displayName)).items.map(user => user.id)).toContain(target.id); await selectUser(page, target); await expect(page.getByRole('textbox', { name: 'שם מלא', exact: true })).toHaveValue(target.displayName);
  await page.reload(); await enterRoom(page); await navigate(page, 'מרכז שליטה'); await page.getByRole('button', { name: 'משתמשים והרשאות', exact: true }).click(); await expect(page.getByText('טוען משתמשים והרשאות…', { exact: true })).toHaveCount(0);
  const controlResponse = page.waitForResponse(response => { const url = new URL(response.url()); return response.request().method() === 'GET' && url.pathname === '/api/users' && url.searchParams.get('search') === target.displayName; });
  await page.getByPlaceholder('חיפוש משתמש...', { exact: true }).fill(target.displayName); const controlResult = await controlResponse; expect(controlResult.status()).toBe(200); expect((await controlResult.json()).data.items.map(user => user.id)).toEqual([target.id]); const row = page.getByRole('button').filter({ hasText: target.displayName }); await expect(row).toBeVisible(); const count = await row.count(); await shot(page, 'ULC-11-beyond-first-page-name-search');
  record('ULC-11', { actor: 'SUPER_ADMIN', targetId: target.id, fixtureCreated: users.length, totalUsers: first.data.pagination.totalItems, targetAbsentOnFirstServerPage: true, userManagementServerSearchFoundTarget: true, secondPage: nextPage.pagination, controlCenterNameSearchVisibleMatches: count, expected: 'Control Center name search locates authorized account beyond initial 100 records', omitted: ['Page-size control and sort control are absent from both user UI surfaces; API supports limit'] });
  expect(count).toBe(1);
});

test('[ULC-12] a late real search response cannot replace the latest user list', async ({ page }) => {
  await login(page, '990000005'); const first = await createApi(page, 'חיפוש קודם'), second = await createApi(page, 'חיפוש אחרון'); await openUsers(page);
  let release; const gate = new Promise(resolve => { release = resolve; }); let intercepted; const ready = new Promise(resolve => { intercepted = resolve; });
  let acknowledgeRoute; const routeSettled = new Promise(resolve => { acknowledgeRoute = resolve; });
  const isHeldRequest = request => { const url = new URL(request.url()); return url.pathname === '/api/users' && url.searchParams.get('search') === first.personalNumber; };
  let acknowledgeRequest; const requestSettled = new Promise(resolve => { acknowledgeRequest = resolve; }); let deliveredStatus = null;
  const onResponse = response => { if (isHeldRequest(response.request())) deliveredStatus = response.status(); };
  const onFinished = request => { if (isHeldRequest(request)) acknowledgeRequest({ path: 'DELIVERED', status: deliveredStatus }); };
  const onFailed = request => { if (isHeldRequest(request)) acknowledgeRequest({ path: 'ABORTED_OR_FAILED', failure: request.failure()?.errorText }); };
  page.on('response', onResponse); page.on('requestfinished', onFinished); page.on('requestfailed', onFailed);
  await page.route(url => url.pathname === '/api/users' && url.searchParams.get('search') === first.personalNumber, async route => {
    let settlement;
    try { const response = await route.fetch(); intercepted(); await gate; await route.fulfill({ response }); settlement = { fulfill: 'RESOLVED', upstreamStatus: response.status() }; }
    catch (error) { settlement = { fulfill: 'REJECTED', error: error.message }; }
    finally { acknowledgeRoute(settlement); }
  });
  await page.getByRole('textbox', { name: 'חיפוש לפי שם או מספר אישי', exact: true }).fill(first.personalNumber); await page.getByRole('button', { name: 'חפש', exact: true }).click(); await ready;
  try { const result = await search(page, second.personalNumber); expect(result.items.map(user => user.id)).toEqual([second.id]); } finally { release(); }
  const heldRoute = await routeSettled, heldRequest = await requestSettled;
  page.off('response', onResponse); page.off('requestfinished', onFinished); page.off('requestfailed', onFailed);
  if (heldRequest.path === 'DELIVERED') { expect(heldRequest.status).toBe(200); expect(heldRoute.fulfill).toBe('RESOLVED'); }
  else expect(heldRequest.failure).toMatch(/ABORTED|CANCELLED|CANCELED/iu);
  // Wait for completed browser rendering after the held request's final event,
  // rather than asserting the still-visible second list before it could change.
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  await expect(page.getByRole('heading', { name: second.displayName, exact: true })).toBeVisible(); await expect(page.getByRole('heading', { name: first.displayName, exact: true })).toHaveCount(0);
  const final = await api(page, '/api/users?search=' + second.personalNumber); expect(final.data.items.map(user => user.id)).toEqual([second.id]); record('ULC-12', { actor: 'SUPER_ADMIN', earlierId: first.id, latestId: second.id, injectedCondition: 'Held first actual server response behind explicit gate; response payload unchanged', heldRoute, heldRequest, coveragePath: heldRequest.path === 'DELIVERED' ? 'Delivered late response settled before list assertion' : 'Superseded request cancellation only; delivered stale response was not exercised', omitted: ['Scope changes during list response', ...(heldRequest.path === 'DELIVERED' ? [] : ['Delivered stale-response path'])] }); await shot(page, 'ULC-12-latest-search');
});

// Read-only browser layout inspection shared only by the bounded visual cases.
async function userSurfaceGeometry(root) {
  return root.evaluate(node => {
    const rect = element => { const r = element.getBoundingClientRect(); return { x: r.x, y: r.y, right: r.right, bottom: r.bottom, width: r.width, height: r.height }; };
    return { viewport: { width: innerWidth, height: innerHeight }, root: rect(node), rootOverflow: node.scrollWidth > node.clientWidth + 1, documentWidth: document.documentElement.scrollWidth,
      direction: getComputedStyle(node).direction, theme: document.documentElement.getAttribute('data-theme'),
      activeElement: { tag: document.activeElement?.tagName, label: document.activeElement?.getAttribute('aria-label') || document.activeElement?.textContent?.trim().slice(0, 80) },
      controls: [...node.querySelectorAll('input,select,textarea,button')].filter(element => element.checkVisibility()).map(element => ({ tag: element.tagName, text: element.getAttribute('aria-label') || element.textContent?.trim().slice(0, 80), disabled: element.disabled, ...rect(element) })) };
  });
}
async function inspectReachableAction(action) {
  await action.scrollIntoViewIfNeeded();
  return action.evaluate(node => {
    const r = node.getBoundingClientRect(), center = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
    return { label: node.textContent?.trim(), x: r.x, y: r.y, right: r.right, bottom: r.bottom, viewportWidth: innerWidth, viewportHeight: innerHeight,
      contained: r.x >= -1 && r.y >= -1 && r.right <= innerWidth + 1 && r.bottom <= innerHeight + 1, hitTarget: Boolean(center && node.contains(center)), disabled: node.disabled };
  });
}
async function userSurfaceTheme(page, theme) {
  const current = await page.locator('html').getAttribute('data-theme');
  if ((current === 'dark') !== (theme === 'dark')) await page.getByRole('button', { name: theme === 'dark' ? 'מעבר למצב כהה' : 'מעבר למצב בהיר', exact: true }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
}
async function inspectUserSurfaces(page, user, capture, label, observations) {
  const inspect = async (surface, root, actions, modal = false) => {
    await expect(root).toBeVisible(); await expect.poll(() => page.evaluate(() => document.fonts.status)).toBe('loaded');
    const geometry = await userSurfaceGeometry(root); await capture(`${label}-${surface}`, geometry);
    const actionChecks = [];
    for (const action of actions) { const check = await inspectReachableAction(action); actionChecks.push(check); expect.soft(check.contained && check.hitTarget && !check.disabled, `${label}/${surface}: ${check.label} reachable`).toBe(true); }
    observations.push({ label, surface, geometry, actions: actionChecks }); record('ULC-visual-progress', { observations });
    expect.soft(geometry.documentWidth, `${label}/${surface}: page width`).toBeLessThanOrEqual(geometry.viewport.width + 1);
    expect.soft(geometry.rootOverflow, `${label}/${surface}: horizontal inner overflow`).toBe(false);
    expect.soft(geometry.direction, `${label}/${surface}: RTL`).toBe('rtl');
    if (modal) expect.soft(geometry.root.x >= -1 && geometry.root.y >= -1 && geometry.root.right <= geometry.viewport.width + 1 && geometry.root.bottom <= geometry.viewport.height + 1, `${label}/${surface}: dialog containment`).toBe(true);
  };
  const form = await openCreate(page); await fillCreate(form, { personalNumber: freshNumber(), displayName: 'טיוטת בדיקת תצוגה בלבד', email: 'visual@example.invalid', role: 'ROOM_USER' });
  const create = form.getByRole('button', { name: 'צור משתמש', exact: true }), cancel = form.getByRole('button', { name: 'ביטול', exact: true });
  await form.getByRole('textbox', { name: /^שם מלא/ }).focus(); await expect(form.getByRole('textbox', { name: /^שם מלא/ })).toBeFocused(); await page.keyboard.press('Tab'); await expect.soft(form.getByRole('textbox', { name: /^מספר אישי/ })).toBeFocused();
  await inspect('create', form.locator('..'), [create, cancel], true);
  // Keyboard cancellation is a real supported action even when a layout finding
  // has already shown the pointer target is clipped; that finding stays failed.
  await cancel.focus(); await page.keyboard.press('Enter'); await expect(form).toHaveCount(0);
  await selectUser(page, user); const save = page.getByRole('button', { name: 'שמור פרטי משתמש', exact: true }), remove = page.getByRole('button', { name: 'מחק משתמש לצמיתות', exact: true });
  const profile = page.locator('section').filter({ has: save });
  await page.getByRole('textbox', { name: 'שם מלא', exact: true }).focus(); await page.keyboard.press('Tab'); await expect.soft(page.getByRole('textbox', { name: 'דואר אלקטרוני', exact: true })).toBeFocused();
  await inspect('profile', profile, [save, remove]);
  await save.focus(); await page.keyboard.press('Enter'); await expect(page.getByText('לא נמצאו שינויים בפרטי המשתמש.', { exact: true })).toBeVisible(); await capture(`${label}-profile-feedback`, await userSurfaceGeometry(profile));
  await remove.focus(); await page.keyboard.press('Enter'); const dialog = page.getByRole('dialog', { name: 'מחיקת משתמש לצמיתות', exact: true }); await expect(dialog).toBeVisible(); await expect(dialog).toContainText(user.displayName);
  const cancelDelete = dialog.getByRole('button', { name: 'ביטול המחיקה', exact: true }), confirm = dialog.getByRole('button', { name: 'אישור מחיקה לצמיתות', exact: true });
  await expect.soft(cancelDelete).toBeFocused(); await page.keyboard.press('Shift+Tab'); await expect.soft(confirm).toBeFocused(); await page.keyboard.press('Tab'); await expect.soft(cancelDelete).toBeFocused();
  await inspect('delete-preview', dialog, [confirm, cancelDelete], true); await page.keyboard.press('Escape'); await expect(dialog).toHaveCount(0);
  const back = page.getByRole('button', { name: 'חזרה לניהול משתמשים', exact: true }); await back.focus(); await page.keyboard.press('Enter'); await expect(page.getByRole('heading', { name: 'ניהול משתמשי הסביבה', exact: true })).toBeVisible();
}

test('[ULC-13] user creation profile and deletion preview remain usable in light dark desktop and 420x740', async ({ page }) => {
  test.setTimeout(180000); await page.setViewportSize({ width: 1600, height: 900 }); await login(page, '990000005'); const user = await createApi(page, 'תצוגת משתמש'); await openUsers(page); const observations = [];
  for (const [width, height] of [[1600, 900], [420, 740]]) for (const theme of ['light', 'dark']) {
    await page.setViewportSize({ width, height }); await userSurfaceTheme(page, theme);
    await inspectUserSurfaces(page, user, name => shot(page, `ULC-13-${name}`), `${width}x${height}-${theme}`, observations);
    console.log(`${new Date().toISOString()} ULC-13 completed=${observations.length} remaining=${12 - observations.length} surfaces`);
  }
  const state = await persisted(page, user); expect(state.db).toHaveLength(1); expect(state.db[0].displayName).toBe(user.displayName); expect(state.memberships).toHaveLength(1);
  record('ULC-13', { actor: 'SUPER_ADMIN', target: 'ROOM_USER/Room A', observations, state, interactions: 'Real creation draft and cancel; existing profile unchanged-save feedback; real read-only deletion preview, native keyboard focus trap and Escape cancellation', omitted: ['Control Center drawer visual variants', 'RoleScope native dropdown expanded screenshot', 'Actual save/delete at narrow width; mutations covered elsewhere', 'Contrast ratio calculations'] });
});

test('[ULC-14] native Chrome 125 and 150 percent zoom on actual user creation profile and deletion preview', async ({ eventCollector }) => {
  test.setTimeout(180000);
  const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), { randomUUID } = require('node:crypto'), { chromium } = require('@playwright/test');
  expect(process.env.TAMAR_FULL_ACCEPTANCE, 'Collector native screenshot adapter must be active').toBe('1');
  const run = JSON.parse(fs.readFileSync(process.env.TAMAR_E2E_RUN_POINTER)); const profileDirectory = fs.mkdtempSync(path.join(os.tmpdir(), 'tamar-user-lifecycle-native-zoom-'));
  const context = await chromium.launchPersistentContext(profileDirectory, { channel: 'chrome', headless: false, chromiumSandbox: true, viewport: null, args: ['--window-size=1800,1100'] });
  await eventCollector.observeBrowser(context.browser());
  try {
    const preferences = await context.newPage(); await preferences.goto('chrome://settings/appearance', { waitUntil: 'domcontentloaded' }); await preferences.locator('#zoomLevel').waitFor(); await preferences.locator('#zoomLevel').selectOption('1');
    const page = await context.newPage(); await login(page, '990000005'); const user = await createApi(page, 'זום משתמש'); await openUsers(page); await userSurfaceTheme(page, 'light');
    const metrics = () => page.evaluate(() => ({ dpr: devicePixelRatio, width: innerWidth, height: innerHeight, outerWidth, outerHeight, documentWidth: document.documentElement.scrollWidth, visualScale: visualViewport.scale }));
    const baseline = await metrics(), observations = [], captures = [], restorations = []; const session = await context.newCDPSession(page); const { windowId } = await session.send('Browser.getWindowForTarget');
    const persist = () => record('ULC-14-progress', { method: 'Visible native Chrome settings #zoomLevel selection; viewport:null; no CSS scaling, viewport emulation, device-scale override, or zoom emulation', baseline, observations, captures, restorations });
    const restore = async () => { const before = (await session.send('Browser.getWindowBounds', { windowId })).bounds; if (before.windowState !== 'minimized') return; await session.send('Browser.setWindowBounds', { windowId, bounds: { windowState: 'normal' } }); await page.bringToFront(); await expect.poll(async () => (await session.send('Browser.getWindowBounds', { windowId })).bounds.windowState).toBe('normal'); await expect.poll(async () => (await metrics()).outerWidth).toBe(baseline.outerWidth); restorations.push({ at: new Date().toISOString(), before, after: (await session.send('Browser.getWindowBounds', { windowId })).bounds }); persist(); };
    for (const zoom of [1.25, 1.5]) {
      await restore(); await preferences.bringToFront(); await preferences.locator('#zoomLevel').selectOption(String(zoom)); await page.bringToFront(); await expect.poll(async () => (await metrics()).dpr / baseline.dpr).toBeCloseTo(zoom, 2);
      const capture = async (surface, geometry) => {
        await restore(); await expect.poll(() => page.evaluate(() => document.fonts.status)).toBe('loaded'); const measured = await metrics();
        const screenshotPath = path.join(run.output, 'screenshots', `ULC-14-${surface}-${Date.now()}-${randomUUID().slice(0, 6)}.png`);
        const bytes = await page.screenshot({ path: screenshotPath, timeout: 15000, tamarNativeViewport: true }); const screenshot = { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
        captures.push({ surface, zoom, ...measured, geometry, screenshot, screenshotFile: path.basename(screenshotPath) }); persist();
        expect.soft(measured.outerWidth).toBe(baseline.outerWidth); expect.soft(measured.width).toBeLessThan(baseline.width); expect.soft(measured.documentWidth).toBeLessThanOrEqual(measured.width + 1); expect.soft(measured.visualScale).toBe(1);
        expect.soft(Math.abs(screenshot.width - measured.width * measured.dpr)).toBeLessThanOrEqual(4); expect.soft(Math.abs(screenshot.height - measured.height * measured.dpr)).toBeLessThanOrEqual(4);
      };
      await inspectUserSurfaces(page, user, capture, `native-${zoom}`, observations); console.log(`${new Date().toISOString()} ULC-14 nativeZoom=${zoom} completed=${observations.length} remaining=${6 - observations.length} surfaces`);
    }
    const state = await persisted(page, user); expect(state.db).toHaveLength(1); expect(state.memberships).toHaveLength(1); persist();
    record('ULC-14', { method: 'Actual native Chrome Page zoom125/150 via chrome://settings/appearance#zoomLevel', baseline, observations, captures, restorations, state, ownedTemporaryProfile: path.basename(profileDirectory), omitted: ['Dark theme under native zoom; ULC13 covers dark at browser100%', '420px combined with native zoom', 'Control Center drawer zoom', 'No profile directory cleanup; only owned browser context closes'] }); await session.detach();
  } finally { await context.close(); }
});

test('[ULC-15] lost successful creation response preserves draft and safe retry reports the already committed account', async ({ page, eventCollector }) => {
  await login(page, '990000005'); await openUsers(page); const form = await openCreate(page); const input = { personalNumber: freshNumber(), displayName: freshName('תשובת יצירה שאבדה'), email: 'lost-response@example.invalid', role: 'ROOM_USER' }; await fillCreate(form, input);
  let first = true, acknowledge; const lostResponse = new Promise(resolve => { acknowledge = resolve; });
  await page.route(url => url.pathname === '/api/users', async route => {
    if (route.request().method() !== 'POST' || !first) return route.fallback(); first = false;
    const upstream = await route.fetch(); const body = await upstream.json(); eventCollector.mark(page, 'EXPECTED_INJECTED_LOST_CREATE_RESPONSE', { method: 'POST', path: '/api/users', upstreamStatus: upstream.status(), transportFailure: 'net::ERR_FAILED' }); await route.abort('failed'); acknowledge({ status: upstream.status(), body });
  });
  await form.getByRole('button', { name: 'צור משתמש', exact: true }).click(); const committed = await lostResponse; expect(committed.status).toBe(201); const user = committed.body.data;
  await expect(form.getByRole('alert').first()).toBeVisible(); const firstError = await form.getByRole('alert').allTextContents(); await expect(form.getByRole('textbox', { name: /^מספר אישי/ })).toHaveValue(input.personalNumber); await expect(form.getByRole('textbox', { name: /^שם מלא/ })).toHaveValue(input.displayName); await expect(form.getByRole('textbox', { name: /^דואר אלקטרוני/ })).toHaveValue(input.email);
  const afterLoss = await persisted(page, user); expect(afterLoss.db).toHaveLength(1); expect(afterLoss.memberships).toHaveLength(1); expect(afterLoss.fresh.data.id).toBe(user.id); await shot(page, 'ULC-15-committed-response-lost-draft');
  expectDenied(page, 'POST', '/api/users', 409, 'Retry of account whose actual201 response was deliberately dropped'); const retryResponse = responseFor(page, '/api/users'); await form.getByRole('button', { name: 'צור משתמש', exact: true }).click(); const retry = await retryResponse; const retryBody = await retry.json(); expect(retry.status()).toBe(409);
  await expect(form.getByRole('alert').filter({ hasText: 'כבר קיים משתמש' }).first()).toBeVisible(); await expect(form.getByRole('textbox', { name: /^מספר אישי/ })).toHaveValue(input.personalNumber); const finalState = await persisted(page, user); expect(finalState.db).toHaveLength(1); expect(finalState.memberships).toHaveLength(1);
  expect(firstError.join(' ')).not.toMatch(/פג.*תוקף|התחבר.*מחדש|בלוח/iu); await form.getByRole('button', { name: 'ביטול', exact: true }).click(); await selectUser(page, user); await page.reload(); await openUsers(page); await selectUser(page, user); await shot(page, 'ULC-15-canonical-account-after-reload');
  record('ULC-15', { actor: 'SUPER_ADMIN', target: 'ROOM_USER/Room A', upstreamActualStatus: committed.status, canonicalId: user.id, injectedCondition: 'Forwarded original authenticated create to real backend with route.fetch; after actual response receipt aborted browser response only', firstError, afterLoss, retry: { status: retry.status(), body: retryBody }, finalState, reloaded: true, expectedContract: 'POST is not idempotent success; normal duplicate409 preserves draft and no duplicate account/membership', omitted: ['Lost deletion-success response UI replay', 'SMTP/network infrastructure failure; injection is browser response loss only'] });
});
