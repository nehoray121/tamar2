'use strict';
const h = require('../system-users-acceptance/user-lifecycle/helpers.cjs');
const { test, expect, api, login, runtime, openUsers, enterRoom, navigate, openCreate, fillCreate, freshNumber, freshName, createApi, roomScope, selectUser, persisted, responseFor, record, shot } = h;

const detail = page => ({ name: page.getByRole('textbox', { name: 'שם מלא', exact: true }), email: page.getByRole('textbox', { name: 'דואר אלקטרוני', exact: true }), save: page.getByRole('button', { name: 'שמור פרטי משתמש', exact: true }), discard: page.getByRole('button', { name: 'בטל שינויים ורענן פרטים', exact: true }) });
function listResponse(page, match) {
  return page.waitForResponse(response => { const url = new URL(response.url()); return response.request().method() === 'GET' && url.pathname === '/api/users' && match(url.searchParams); });
}
async function expectControlPage(page, pending, expected) {
  const response = await pending; expect(response.status()).toBe(200);
  const data = (await response.json()).data;
  expect(data.pagination).toMatchObject(expected);
  await expect(page.getByText(`עמוד ${expected.page} מתוך ${Math.max(1, expected.totalPages)} · ${expected.totalItems} משתמשים`, { exact: true })).toBeVisible();
  for (const user of data.items) await expect(page.getByRole('button').filter({ hasText: user.displayName })).toBeVisible();
  return data;
}

test('[QA-USERS-376] Control Center searches 376 authorized synthetic accounts before pagination and preserves filters, totals, clearing and cross-System privacy', async ({ page, browser }) => {
  test.setTimeout(300000);
  await login(page, '990000005');
  const prefix = freshName('בדיקת חיפוש עברית רחבה'), scope = await roomScope(page), users = [];
  for (let start = 0; start < 376; start += 8) {
    const chunk = await Promise.all(Array.from({ length: Math.min(8, 376 - start) }, async (_, offset) => {
      const index = start + offset;
      const input = { personalNumber: freshNumber(), displayName: `${prefix} ${String(index).padStart(3, '0')}`, role: index === 375 ? 'ROOM_MANAGER' : 'ROOM_USER', scope };
      const result = await api(page, '/api/users', 'POST', input); expect(result.ok, JSON.stringify(result)).toBe(true); return result.data;
    })); users.push(...chunk);
    if (users.length % 80 === 0 || users.length === 376) console.log(`${new Date().toISOString()} QA-USERS-376 fixture=${users.length}/376`);
  }
  const inactive = await api(page, `/api/users/${users[374].id}`, 'PATCH', { isActive: false }, users[374].version); expect(inactive.ok).toBe(true);
  const foreignContext = await browser.newContext();
  let foreign;
  try {
    const foreignPage = await foreignContext.newPage(); await login(foreignPage, '009130001');
    const graph = runtime.extra.graphs[1];
    const foreignCreated = await api(foreignPage, '/api/users', 'POST', { personalNumber: freshNumber(), displayName: `${prefix} 999`, role: 'ROOM_USER', scope: { scopeType: 'ROOM', scopeId: graph.rooms[0].id, systemId: graph.systemId, environmentId: graph.environmentId, subEnvironmentId: graph.subEnvironmentId, roomId: graph.rooms[0].id } });
    expect(foreignCreated.ok, JSON.stringify(foreignCreated)).toBe(true); foreign = foreignCreated.data;
  } finally { await foreignContext.close(); }
  const first100 = await api(page, '/api/users?status=ALL&page=1&limit=100'); expect(first100.data.pagination.totalItems).toBeGreaterThanOrEqual(376); expect(first100.data.items.map(row => row.id)).not.toContain(users[375].id);
  await enterRoom(page); await navigate(page, 'מרכז שליטה'); await page.getByRole('button', { name: 'משתמשים והרשאות', exact: true }).click();
  await expect(page.getByText('טוען משתמשים והרשאות…', { exact: true })).toHaveCount(0);
  const input = page.getByPlaceholder('חיפוש משתמש...', { exact: true });
  let pending = listResponse(page, params => params.get('search') === prefix && params.get('page') === '1'); await input.fill(prefix);
  const first = await expectControlPage(page, pending, { page: 1, limit: 5, totalItems: 376, totalPages: 76 }); expect(first.items.map(row => row.id)).toEqual(users.slice(0, 5).map(row => row.id));
  pending = listResponse(page, params => params.get('search') === prefix && params.get('page') === '2'); await page.getByRole('button', { name: 'הבא', exact: true }).click();
  const second = await expectControlPage(page, pending, { page: 2, limit: 5, totalItems: 376, totalPages: 76 }); expect(second.items.map(row => row.id)).toEqual(users.slice(5, 10).map(row => row.id));
  const roles = page.getByRole('combobox').filter({ has: page.locator('option[value="ROOM_MANAGER"]') });
  pending = listResponse(page, params => params.get('primaryRole') === 'ROOM_MANAGER' && params.get('page') === '1'); await roles.selectOption('ROOM_MANAGER');
  const managers = await expectControlPage(page, pending, { page: 1, totalItems: 1, totalPages: 1 }); expect(managers.items.map(row => row.id)).toEqual([users[375].id]);
  pending = listResponse(page, params => !params.get('primaryRole') && params.get('search') === prefix); await roles.selectOption('all'); await expectControlPage(page, pending, { page: 1, totalItems: 376, totalPages: 76 });
  const statuses = page.getByRole('combobox').filter({ has: page.locator('option[value="inactive"]') });
  pending = listResponse(page, params => params.get('status') === 'INACTIVE'); await statuses.selectOption('inactive');
  const inactiveRows = await expectControlPage(page, pending, { page: 1, totalItems: 1, totalPages: 1 }); expect(inactiveRows.items.map(row => row.id)).toEqual([users[374].id]);
  pending = listResponse(page, params => params.get('status') === 'ACTIVE'); await statuses.selectOption('active'); await expectControlPage(page, pending, { page: 1, totalItems: 375, totalPages: 75 });
  pending = listResponse(page, params => params.get('status') === 'ALL'); await statuses.selectOption('all'); await expectControlPage(page, pending, { page: 1, totalItems: 376, totalPages: 76 });
  pending = listResponse(page, params => params.get('search') === foreign.displayName); await input.fill(foreign.displayName); await expectControlPage(page, pending, { page: 1, totalItems: 0, totalPages: 0 }); await expect(page.getByText('אין נתונים להצגה', { exact: true })).toBeVisible();
  const unfiltered = await api(page, '/api/users?status=ALL&page=1&limit=5');
  pending = listResponse(page, params => !params.get('search')); await input.fill(''); const cleared = await expectControlPage(page, pending, { page: 1, totalItems: unfiltered.data.pagination.totalItems, totalPages: unfiltered.data.pagination.totalPages }); expect(cleared.items.map(row => row.id)).toEqual(unfiltered.data.items.map(row => row.id));
  pending = listResponse(page, params => params.get('search') === users[375].displayName); await input.fill(users[375].displayName); await expectControlPage(page, pending, { page: 1, totalItems: 1, totalPages: 1 });
  await shot(page, 'QA-USERS-376-off-page-result');
  record('QA-USERS-376', { authorizedFixtureCount: users.length, fixtureIds: users.map(row => row.id), foreignId: foreign.id, first, second, managers, inactiveRows, cleared, targetBeyond100: users[375].id, authorization: 'normal local SUPER_ADMIN in System one; similarly named System two record excluded from both rows and totals', omissions: ['Additional scope/identity delivered-late guards use the focused hook tests; no all-users browser download'] });
});

test('[QA-OFFPAGE-JOURNEY] off-page Hebrew creation continues through profile/email edit, membership and normal new-user login', async ({ page, browser }) => {
  test.setTimeout(120000); await login(page, '990000005'); await openUsers(page);
  const before = await api(page, '/api/users?status=ALL&page=1&limit=100'); expect(before.data.pagination.totalItems).toBeGreaterThan(100);
  const input = { personalNumber: freshNumber(), displayName: freshName('תתתת מסע מחוץ לעמוד'), email: 'offpage@example.invalid', role: 'ROOM_USER' };
  const form = await openCreate(page); await fillCreate(form, input); const created = responseFor(page, '/api/users'); await form.getByRole('button', { name: 'צור משתמש', exact: true }).click();
  const response = await created; expect(response.status()).toBe(201); const user = (await response.json()).data;
  const fields = detail(page); await expect(fields.save).toBeVisible();
  const list = await api(page, '/api/users?status=ALL&page=1&limit=100'); expect(list.data.items.map(row => row.id)).not.toContain(user.id);
  const changedName = input.displayName + ' נערך'; await fields.name.fill(changedName); await fields.email.fill(''); let pending = responseFor(page, `/api/users/${user.id}`, 'PATCH'); await fields.save.click(); expect((await pending).status()).toBe(200);
  await expect(fields.name).toHaveValue(changedName); await expect(fields.email).toHaveValue('');
  await page.getByRole('combobox', { name: 'רמת הרשאה', exact: true }).selectOption('ROOM_USER'); await page.getByRole('combobox', { name: /^חדר/ }).selectOption({ label: 'Room B' });
  pending = responseFor(page, `/api/users/${user.id}/memberships`); await page.getByRole('button', { name: 'הוסף שיוך משתמש', exact: true }).click(); expect((await pending).status()).toBe(200);
  await expect(fields.save).toBeVisible(); const state = await persisted(page, user); expect(state.fresh.ok).toBe(true); expect(state.fresh.data.displayName).toBe(changedName); expect(state.fresh.data.email).toBeNull(); expect(state.db[0].email || '').toBe(''); expect(state.memberships.filter(row => row.isActive)).toHaveLength(2);
  await page.reload(); await openUsers(page); await selectUser(page, { ...user, displayName: changedName }); await expect(fields.name).toHaveValue(changedName); await expect(fields.email).toHaveValue(''); await shot(page, 'QA-OFFPAGE-JOURNEY-reloaded-details');
  const targetContext = await browser.newContext();
  try { const target = await targetContext.newPage(); await login(target, input.personalNumber); const me = await api(target, '/api/auth/me'); expect(me.data.user.id).toBe(user.id); expect(me.data.effectiveAccess.roomIds.sort()).toEqual([runtime.ids.roomA, runtime.ids.roomB].sort()); await enterRoom(target); await shot(target, 'QA-OFFPAGE-JOURNEY-normal-login'); record('QA-OFFPAGE-JOURNEY', { canonicalId: user.id, createdStatus: response.status(), notInFirst100: true, state, normalLogin: { id: me.data.user.id, roomIds: me.data.effectiveAccess.roomIds }, uiStages: ['create-offpage', 'name-and-clear-email', 'add-Room-B-membership', 'fresh-API-DB-reload', 'normal-new-user-login'], statusAction: 'NOT_APPLICABLE: current UI exposes no activate/deactivate control', downstreamAssignmentHistory: 'SUA-JOURNEY-01 independently covers connected assignment/My Tasks/revocation/retained history' }); } finally { await targetContext.close(); }
});

test('[QA-DELIVERED-LATE] actual authenticated old search response arrives after the newer response without replacing rows or totals', async ({ page }) => {
  test.setTimeout(90000); await login(page, '990000005'); const older = await createApi(page, 'תוצאת חיפוש קודמת'), newer = await createApi(page, 'תוצאת חיפוש עדכנית'); await openUsers(page);
  await page.evaluate(async () => {
    const { userManagementService } = await import('/src/features/users/services/userManagementService.js');
    const original = userManagementService.list;
    window.__qaRestoreUserList = () => { userManagementService.list = original; delete window.__qaRestoreUserList; };
    // This test-only transport seam makes cancellation unavailable. Production
    // query sequencing must still reject a response actually delivered late.
    userManagementService.list = (params, options) => original.call(userManagementService, params, { ...options, signal: undefined });
  });
  let release, intercepted = false; const gate = new Promise(resolve => { release = resolve; });
  const matcher = url => url.pathname === '/api/users' && url.searchParams.get('search') === older.personalNumber;
  const events = [];
  const observed = response => { const url = new URL(response.url()); if (url.pathname === '/api/users') events.push({ search: url.searchParams.get('search'), status: response.status(), order: events.length + 1 }); };
  page.on('response', observed);
  await page.route(matcher, async route => { const upstream = await route.fetch(); expect(upstream.status()).toBe(200); intercepted = true; await gate; await route.fulfill({ response: upstream }); });
  try {
    await page.getByRole('textbox', { name: 'חיפוש לפי שם או מספר אישי', exact: true }).fill(older.personalNumber); await page.getByRole('button', { name: 'חפש', exact: true }).click(); await expect.poll(() => intercepted).toBe(true);
    const delivered = page.waitForResponse(response => matcher(new URL(response.url())));
    const finished = page.waitForEvent('requestfinished', request => matcher(new URL(request.url())));
    const latest = await h.search(page, newer.personalNumber); expect(latest.items.map(row => row.id)).toEqual([newer.id]); expect(latest.pagination.totalItems).toBe(1);
    release(); const response = await delivered; expect(response.status()).toBe(200); await finished; expect(await response.finished()).toBeNull();
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    await expect(page.getByRole('heading', { name: newer.displayName, exact: true })).toBeVisible(); await expect(page.getByRole('heading', { name: older.displayName, exact: true })).toHaveCount(0);
    const oldEvent = events.find(row => row.search === older.personalNumber), newEvent = events.find(row => row.search === newer.personalNumber); expect(oldEvent.order).toBeGreaterThan(newEvent.order);
    await shot(page, 'QA-DELIVERED-LATE-newest-row'); record('QA-DELIVERED-LATE', { events, olderId: older.id, newerId: newer.id, deliveredOldStatus: response.status(), requestFinished: true, latestPagination: latest.pagination, injection: 'Test-only service.list wrapper omits AbortSignal. Requests retain actual authenticated HTTP client/server/database; old unchanged HTTP200 body released only after new HTTP200 completed.', scopeLimit: 'This browser case proves query sequencing. Actor/scope stale-result delivery is separately tested with the production hook and deferred transport.' });
  } finally { release(); page.off('response', observed); await page.unroute(matcher); await page.evaluate(() => window.__qaRestoreUserList?.()); }
});

test('[QA-DIRTY-CONCURRENCY] two authenticated administrators preserve dirty baselines through simultaneous UI saves, conflict, service failure, retry and in-flight typing', async ({ page, browser, eventCollector }) => {
  test.setTimeout(150000); await login(page, '990000005'); const user = await createApi(page, 'ביקורת טיוטה'); await openUsers(page); await selectUser(page, user);
  const context = await browser.newContext(), other = await context.newPage();
  try {
    await login(other, '990000004'); await openUsers(other); await selectUser(other, user);
    const a = detail(page), b = detail(other), nameA = freshName('שמירה מנהל על'), nameB = freshName('שמירה מנהל תחום'); await a.name.fill(nameA); await b.name.fill(nameB);
    let release; const gate = new Promise(resolve => { release = resolve; }); let held = 0; const requestVersions = [];
    const handler = async route => { if (route.request().method() !== 'PATCH') return route.continue(); requestVersions.push(route.request().headers()['if-match']); held++; await gate; await route.continue(); };
    await page.route(`**/api/users/${user.id}`, handler); await other.route(`**/api/users/${user.id}`, handler);
    const responseA = responseFor(page, `/api/users/${user.id}`, 'PATCH'), responseB = responseFor(other, `/api/users/${user.id}`, 'PATCH');
    h.expectDenied(page, 'PATCH', `/api/users/${user.id}`, 409, 'One simultaneous UI profile save must lose optimistic version race'); h.expectDenied(other, 'PATCH', `/api/users/${user.id}`, 409, 'One simultaneous UI profile save must lose optimistic version race');
    try { await Promise.all([a.save.click(), b.save.click()]); await expect.poll(() => held).toBe(2); } finally { release(); }
    const responses = await Promise.all([responseA, responseB]); expect(responses.map(row => row.status()).sort()).toEqual([200, 409]); expect(new Set(requestVersions).size).toBe(1);
    await page.unroute(`**/api/users/${user.id}`, handler); await other.unroute(`**/api/users/${user.id}`, handler);
    const loser = responses[0].status() === 409 ? page : other, winner = loser === page ? other : page, fields = detail(loser), losingName = loser === page ? nameA : nameB, winningName = loser === page ? nameB : nameA;
    await expect(fields.name).toHaveValue(losingName); await expect(loser.getByRole('heading', { name: winningName, exact: true })).toBeVisible(); await expect(fields.name).toHaveValue(losingName); await shot(loser, 'QA-DIRTY-CONCURRENCY-conflict-draft');
    await fields.discard.click(); await expect(fields.name).toHaveValue(winningName); const recoveredName = freshName('טיוטה לניסיון חוזר'); await fields.name.fill(recoveredName);
    let failedOnce = false;
    const fail = async route => { if (route.request().method() !== 'PATCH' || failedOnce) return route.continue(); failedOnce = true; await route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ success: false, error: { code: 'QA_INJECTED_UNAVAILABLE', message: 'Owned test response failure' } }) }); };
    await loser.route(`**/api/users/${user.id}`, fail); h.expectDenied(loser, 'PATCH', `/api/users/${user.id}`, 503, 'Explicit single browser-response service-failure injection'); let pending = responseFor(loser, `/api/users/${user.id}`, 'PATCH'); await fields.save.click(); expect((await pending).status()).toBe(503); await expect(fields.name).toHaveValue(recoveredName); const afterFailure = await persisted(winner, user); expect(afterFailure.db[0].displayName).toBe(winningName);
    await loser.unroute(`**/api/users/${user.id}`, fail); pending = responseFor(loser, `/api/users/${user.id}`, 'PATCH'); await fields.save.click(); expect((await pending).status()).toBe(200); await expect(fields.name).toHaveValue(recoveredName);
    const firstSaveName = freshName('צילום מצב בשמירה'), laterDraft = freshName('עריכה בזמן שמירה'); await fields.name.fill(firstSaveName);
    let releaseResponse, upstream, holding = false; const responseGate = new Promise(resolve => { releaseResponse = resolve; });
    const hold = async route => { if (route.request().method() !== 'PATCH') return route.continue(); upstream = await route.fetch(); holding = true; await responseGate; await route.fulfill({ response: upstream }); };
    await loser.route(`**/api/users/${user.id}`, hold); pending = responseFor(loser, `/api/users/${user.id}`, 'PATCH'); await fields.save.click();
    try { await expect.poll(() => holding).toBe(true); expect(upstream.status()).toBe(200); await fields.name.fill(laterDraft); } finally { releaseResponse(); }
    expect((await pending).status()).toBe(200); await expect(fields.name).toHaveValue(laterDraft); await loser.unroute(`**/api/users/${user.id}`, hold);
    const committedSnapshot = await persisted(winner, user); expect(committedSnapshot.db[0].displayName).toBe(firstSaveName); pending = responseFor(loser, `/api/users/${user.id}`, 'PATCH'); await fields.save.click(); expect((await pending).status()).toBe(200); const final = await persisted(winner, user); expect(final.db[0].displayName).toBe(laterDraft);
    await shot(loser, 'QA-DIRTY-CONCURRENCY-final-save'); record('QA-DIRTY-CONCURRENCY', { actors: ['990000005 SUPER_ADMIN', '990000004 SYSTEM_ADMIN'], targetId: user.id, concurrentStatuses: responses.map(row => row.status()), requestVersions, losingDraftPreserved: losingName, afterFailure, committedSnapshot, final, interactions: ['simultaneous UI saves', 'background server heading refresh with dirty input retained', '409 conflict keeps draft', 'explicit discard/re-edit', '503 failure keeps draft and DB unchanged', 'manual retry', 'typing after save began preserved', 'new draft saves with committed version'] });
  } finally { await context.close(); }
});
