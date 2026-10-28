const {
  test, expect, api, login, openUsers, openCreate, fillCreate, dbRead, record, shot,
  ObjectId, freshNumber, freshName
} = require('./helpers.cjs');

test('[ULC-27] a newly created off-first-page user keeps its selected profile and unsaved draft after the real list refresh', async ({ page }) => {
  await login(page, '990000005');
  const sub = page.locator('article').filter({ has: page.getByRole('heading', { name: 'SubEnvironment SE1', exact: true }) });
  const users = page.getByRole('button', { name: 'משתמשים', exact: true });
  await expect(sub.or(users).first()).toBeVisible(); await openUsers(page);
  await expect(page.getByRole('textbox', { name: 'חיפוש לפי שם או מספר אישי', exact: true })).toHaveValue('');
  const baseline = await api(page, '/api/users?status=ALL&page=1&limit=100');
  record('ULC-27-populated-precondition', { ok: baseline.ok, pagination: baseline.data?.pagination, itemCount: baseline.data?.items?.length });
  expect(baseline.ok).toBe(true); expect(baseline.data.items).toHaveLength(100);
  expect(baseline.data.pagination.totalItems).toBeGreaterThan(100);

  let sequence = 0;
  const requests = new Map(), responses = [];
  const onRequest = request => {
    if (new URL(request.url()).pathname === '/api/users') requests.set(request, { requestSequence: ++sequence, requestedAt: new Date().toISOString() });
  };
  const onResponse = response => {
    const request = response.request(), url = new URL(response.url());
    if (url.pathname === '/api/users') responses.push({
      response, ...requests.get(request), responseSequence: ++sequence, receivedAt: new Date().toISOString(),
      method: request.method(), status: response.status(), query: Object.fromEntries(url.searchParams)
    });
  };
  page.on('request', onRequest); page.on('response', onResponse);
  try {
    const input = { personalNumber: freshNumber(), displayName: freshName('תתת משתמש יצירה מחוץ לעמוד'), email: 'selection-audit@example.invalid', role: 'ROOM_USER' };
    const draftName = freshName('טיוטת שם שלא נשמרה');
    const form = await openCreate(page); await fillCreate(form, input);
    const createdResponse = page.waitForResponse(response => response.request().method() === 'POST' && new URL(response.url()).pathname === '/api/users');
    await form.getByRole('button', { name: 'צור משתמש', exact: true }).click();
    const created = await createdResponse; expect(created.status()).toBe(201);
    const user = (await created.json()).data;
    const creationTraffic = responses.find(row => row.response === created);
    expect(creationTraffic).toBeTruthy();

    const save = page.getByRole('button', { name: 'שמור פרטי משתמש', exact: true });
    const name = page.getByRole('textbox', { name: 'שם מלא', exact: true });
    const draft = { initialDetailVisible: false, fillCompleted: false, observedImmediatelyAfterFill: null, actionError: null };
    try {
      await expect(save).toBeVisible({ timeout: 3000 }); draft.initialDetailVisible = true;
      await name.fill(draftName, { timeout: 3000 }); draft.fillCompleted = true;
      draft.observedImmediatelyAfterFill = await name.inputValue({ timeout: 3000 });
    } catch (error) {
      // Preserve evidence if the real refresh removes the detail before an ordinary edit finishes.
      // The final correctness assertions still fail; this does not reselect or replace the profile.
      draft.actionError = error.message;
    }

    const refreshed = () => responses.filter(row => row.method === 'GET'
      && row.requestSequence > creationTraffic.responseSequence
      && row.responseSequence > creationTraffic.responseSequence);
    let refreshWaitError = null;
    try { await expect.poll(() => refreshed().length, { message: 'Wait for the actual post-create users list response' }).toBeGreaterThan(0); }
    catch (error) { refreshWaitError = error.message; }
    const refreshes = [];
    for (const row of refreshed()) {
      const body = await row.response.json();
      const completionError = await row.response.finished();
      refreshes.push({
        requestSequence: row.requestSequence, responseSequence: row.responseSequence,
        requestedAt: row.requestedAt, receivedAt: row.receivedAt, status: row.status, query: row.query,
        completionError: completionError?.message || null, pagination: body.data?.pagination, itemCount: body.data?.items?.length,
        canonicalIds: body.data?.items?.map(item => item.id), containsCreatedId: body.data?.items?.some(item => item.id === user.id)
      });
    }
    const freshResponse = page.waitForResponse(response => response.request().method() === 'GET' && new URL(response.url()).pathname === `/api/users/${user.id}`);
    const fresh = await api(page, `/api/users/${user.id}`);
    const freshStatus = (await freshResponse).status();
    const accounts = await dbRead('users', { _id: new ObjectId(user.id) }, { displayName: 1, isActive: 1 });
    const memberships = await dbRead('organizationMemberships', { userId: new ObjectId(user.id) }, { userId: 1, role: 1, scopeId: 1, isActive: 1 });
    // Cross a rendered-frame boundary after the real response has finished; no timer delay.
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    const selectedDetailVisible = await save.isVisible();
    const observedDraft = await name.isVisible() ? await name.inputValue() : null;
    const listVisible = await page.getByRole('heading', { name: 'ניהול משתמשי הסביבה', exact: true }).isVisible();
    await shot(page, 'ULC-27-after-real-post-create-list-response');
    record('ULC-27-before-retention-assertion', {
      actor: 'SUPER_ADMIN', target: 'owned ROOM_USER/Room A', canonicalId: user.id,
      creation: { status: created.status(), requestSequence: creationTraffic.requestSequence, responseSequence: creationTraffic.responseSequence, receivedAt: creationTraffic.receivedAt },
      baseline: { pagination: baseline.data.pagination, itemCount: baseline.data.items.length },
      refreshWaitError, refreshes, draft: { ...draft, expectedDraft: draftName, observedDraft },
      ui: { selectedDetailVisible, listVisible },
      freshApi: { ok: fresh.ok, status: freshStatus, id: fresh.data?.id, displayName: fresh.data?.displayName }, accounts, memberships,
      expected: 'Successful UI creation selects a canonical profile; an unrelated paginated list refresh must not close its detail or discard the unsaved draft.',
      omitted: ['Profile save and failure-response handling', 'Membership editing', 'Status and deletion workflows', 'No search/reselect workaround is applied']
    });

    expect(refreshWaitError).toBeNull(); expect(refreshes.length).toBeGreaterThan(0);
    const offPage = refreshes.find(row => row.status === 200 && row.completionError === null && row.query.page === '1' && row.pagination?.totalItems > 100 && row.containsCreatedId === false);
    expect(offPage, 'A real successful first-page response must demonstrate that the created canonical user is off-page').toBeTruthy();
    expect(fresh.ok).toBe(true); expect(freshStatus).toBe(200); expect(fresh.data.id).toBe(user.id); expect(fresh.data.displayName).toBe(input.displayName);
    expect(accounts).toHaveLength(1); expect(accounts[0].displayName).toBe(input.displayName);
    expect(memberships).toHaveLength(1); expect(memberships[0].isActive).toBe(true);
    await expect(save, 'The real first-page refresh must preserve the selected canonical profile').toBeVisible();
    expect(draft.actionError).toBeNull(); expect(draft.fillCompleted).toBe(true);
    await expect(name, 'The selected profile must retain the unsaved name draft').toHaveValue(draftName);
  } finally {
    page.off('request', onRequest); page.off('response', onResponse);
  }
});
