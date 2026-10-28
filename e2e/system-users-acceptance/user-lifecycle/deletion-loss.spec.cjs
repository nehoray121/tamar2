const {
  test, expect, api, login, openUsers, dbRead, record, shot, expectDenied,
  ObjectId, createApi, selectUser, persisted, confirmDelete
} = require('./helpers.cjs');

async function openReadyUsers(page) {
  const environment = page.getByRole('dialog', { name: 'בחירת סביבה', exact: true });
  const hierarchy = page.getByRole('heading', { name: /^(בחירת תת־סביבה|בחירת חדר)$/ });
  const dashboard = page.getByRole('heading', { name: 'דשבורד', exact: true });
  const management = page.getByRole('heading', { name: 'ניהול משתמשי הסביבה', exact: true });
  await expect(environment.or(hierarchy).or(dashboard).or(management).first()).toBeVisible();
  if (await environment.isVisible()) {
    await environment.getByRole('button', { name: /^Environment E1 / }).click();
    await environment.getByRole('button', { name: 'אשר מעבר', exact: true }).click();
    await expect(environment).toHaveCount(0);
  }
  if (await dashboard.isVisible()) {
    const menu = page.getByRole('button', { name: 'פתיחת תפריט ניווט', exact: true });
    if (await menu.isVisible()) await menu.click();
    await page.getByRole('button', { name: 'חזרה לבחירת חדרים', exact: true }).click();
  }
  await expect(hierarchy.or(management).first()).toBeVisible();
  if (!(await management.isVisible())) await openUsers(page);
}

test('[ULC-26] lost successful permanent-deletion response recovers through real UI without restoring the account', async ({ page, eventCollector }) => {
  await login(page, '990000005');
  const actor = await api(page, '/api/auth/me'); expect(actor.ok).toBe(true);
  const user = await createApi(page, 'תשובת מחיקה שאבדה');
  const before = await persisted(page, user);
  expect(before.db).toHaveLength(1); expect(before.memberships).toHaveLength(1);
  await openReadyUsers(page); await selectUser(page, user);
  const dialog = await confirmDelete(page);
  await expect(dialog).toContainText(user.displayName);
  const pathname = `/api/users/${user.id}`;
  const matchesDelete = request => request.method() === 'DELETE' && new URL(request.url()).pathname === pathname;
  const deleteRequests = [], deliveredResponses = [];
  const observeRequest = request => { if (matchesDelete(request)) deleteRequests.push(request); };
  const observeResponse = response => { if (matchesDelete(response.request())) deliveredResponses.push(response); };
  page.on('request', observeRequest); page.on('response', observeResponse);
  let first = true, settle;
  const routeSettled = new Promise(resolve => { settle = resolve; });
  const matcher = url => url.pathname === pathname;
  const handler = async route => {
    if (!matchesDelete(route.request()) || !first) return route.fallback();
    first = false;
    try {
      // Forward the original authenticated DELETE. Do not fabricate a success or replay it here.
      const upstream = await route.fetch({ maxRetries: 0 });
      const body = await upstream.json();
      eventCollector.mark(page, 'EXPECTED_INJECTED_LOST_DELETE_RESPONSE', {
        method: 'DELETE', path: pathname, upstreamStatus: upstream.status(), transportFailure: 'net::ERR_FAILED'
      });
      await route.abort('failed');
      settle({ status: upstream.status(), body });
    } catch (error) {
      await route.abort('failed').catch(() => {});
      settle({ routeError: error.message });
    }
  };
  await page.route(matcher, handler);
  try {
    const browserFailure = page.waitForEvent('requestfailed', { predicate: matchesDelete });
    await dialog.getByRole('button', { name: 'אישור מחיקה לצמיתות', exact: true }).click();
    const committed = await routeSettled;
    expect(committed.routeError).toBeUndefined(); expect(committed.status).toBe(200);
    expect(committed.body.data).toMatchObject({ deleted: true, userId: user.id });
    const failedRequest = await browserFailure;
    expect(failedRequest.failure()?.errorText).toBe('net::ERR_FAILED');
    expect(deliveredResponses).toHaveLength(0); expect(deleteRequests).toHaveLength(1);

    expectDenied(page, 'GET', pathname, 404, 'Real DELETE committed; only delivery of its successful response was deliberately dropped');
    const afterLoss = await persisted(page, user);
    expect(afterLoss.fresh.status).toBe(404); expect(afterLoss.db).toHaveLength(0); expect(afterLoss.memberships).toHaveLength(0);
    expect(await dbRead('users', { personalNumber: user.personalNumber }, { _id: 1 })).toHaveLength(0);
    const receipts = await dbRead('userDeletionReceipts', { _id: new ObjectId(user.id) }, { actorUserId: 1, deletedAt: 1, counts: 1 });
    expect(receipts).toHaveLength(1); expect(String(receipts[0].actorUserId)).toBe(actor.data.user.id);
    expect(receipts[0].counts).toEqual(committed.body.data.counts);
    expect(receipts[0].counts.memberships).toBe(1);
    record('ULC-26-committed-before-ui-recovery', { canonicalId: user.id, upstreamStatus: committed.status, deletion: committed.body.data, browserFailure: failedRequest.failure()?.errorText, afterLoss, receipts });

    const list = page.getByRole('heading', { name: 'ניהול משתמשי הסביבה', exact: true });
    const absent = page.getByText(/^לא נמצא משתמש קיים עבור /);
    const retry = dialog.getByRole('button', { name: 'אישור מחיקה לצמיתות', exact: true });
    const alert = dialog.getByRole('alert');
    let recovery;
    await expect.poll(async () => {
      if (!(await dialog.isVisible()) && await list.isVisible() && await absent.isVisible()) recovery = 'realtime-list-reconciled';
      else if (await alert.isVisible() && await retry.isEnabled()) recovery = 'retry-offered';
      else recovery = 'pending';
      return recovery;
    }, { message: 'The lost committed response must leave an actionable retry or a reconciled user list' }).not.toBe('pending');
    const errorTexts = await alert.allTextContents();
    expect(errorTexts.join(' ')).not.toMatch(/פג.*תוקף|התחבר.*מחדש|בלוח/iu);
    await shot(page, 'ULC-26-after-committed-response-loss');
    let replay = null;
    if (recovery === 'retry-offered' && await dialog.isVisible()) {
      let retryClicked = false;
      try {
        // A normal action timeout is bounded; no forced click or artificial realtime suppression.
        await retry.click({ timeout: 3000 });
        retryClicked = true;
      } catch (error) {
        // Realtime may remove the detail while Playwright is locating its button.
        // Only an independently reconciled list with no second DELETE permits this branch.
        if (await dialog.isVisible() || !(await list.isVisible()) || !(await absent.isVisible()) || deleteRequests.length !== 1) throw error;
        recovery = 'realtime-reconciled-during-retry-action';
      }
      if (retryClicked) {
        await expect.poll(() => deleteRequests.length).toBe(2);
        await expect.poll(() => deliveredResponses.length).toBe(1);
        const response = deliveredResponses[0];
        expect(response.status()).toBe(200);
        const body = await response.json(); expect(body.data).toEqual(committed.body.data);
        expect(response.request().postDataJSON()).toEqual(deleteRequests[0].postDataJSON());
        replay = { status: response.status(), data: body.data, originalConfirmationReused: true };
        recovery = 'ui-retry-receipt-200';
      }
    } else if (recovery === 'retry-offered') recovery = 'realtime-reconciled-before-retry-action';
    await expect(dialog).toHaveCount(0); await expect(list).toBeVisible(); await expect(absent).toBeVisible();
    await expect(page.getByRole('button', { name: 'ניהול משתמש', exact: true })).toHaveCount(0);
    expect(deleteRequests).toHaveLength(replay ? 2 : 1);

    await page.reload(); await openReadyUsers(page);
    await page.getByRole('textbox', { name: 'חיפוש לפי שם או מספר אישי', exact: true }).fill(user.personalNumber);
    const searched = page.waitForResponse(response => {
      const url = new URL(response.url());
      return response.request().method() === 'GET' && url.pathname === '/api/users' && url.searchParams.get('search') === user.personalNumber;
    });
    await page.getByRole('button', { name: 'חפש', exact: true }).click();
    const response = await searched; expect(response.status()).toBe(200);
    expect((await response.json()).data.items).toHaveLength(0);
    await expect(absent).toBeVisible(); await expect(page.getByRole('button', { name: 'ניהול משתמש', exact: true })).toHaveCount(0);
    const afterReload = await persisted(page, user);
    expect(afterReload.fresh.status).toBe(404); expect(afterReload.db).toHaveLength(0); expect(afterReload.memberships).toHaveLength(0);
    const finalReceipts = await dbRead('userDeletionReceipts', { _id: new ObjectId(user.id) }, { actorUserId: 1, deletedAt: 1, counts: 1 });
    expect(finalReceipts).toEqual(receipts);
    await shot(page, 'ULC-26-deleted-account-absent-after-reload');
    record('ULC-26', {
      actor: 'SUPER_ADMIN', target: 'owned ROOM_USER/Room A', canonicalId: user.id,
      injectedCondition: 'Original authenticated DELETE forwarded once to real server; actual200 received; only browser response delivery aborted',
      upstreamStatus: committed.status, deletion: committed.body.data, browserFailure: failedRequest.failure()?.errorText,
      recovery, errorTexts, replay, deleteRequestCount: deleteRequests.length, afterLoss, afterReload, receipts, finalReceipts,
      omitted: [
        ...(replay ? [] : ['UI receipt replay was not reachable in the observed realtime reconciliation path; no API replay substituted']),
        'Operational inquiry/chat/history retention: this isolated user has no operational history',
        'Lost response with an active target session, active task assignments or pending access requests',
        'Confirmation expiry, server failure before commit, cross-actor or concurrent deletion replay',
        'Infrastructure packet loss; injection drops only the browser response after actual server success'
      ]
    });
  } finally {
    await page.unroute(matcher, handler);
    page.off('request', observeRequest); page.off('response', observeResponse);
  }
});
