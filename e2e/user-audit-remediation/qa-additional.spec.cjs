'use strict';
const h = require('../system-users-acceptance/user-lifecycle/helpers.cjs');
const { test, expect, api, login, runtime, openUsers, openCreate, fillCreate, freshNumber, freshName, createApi, selectUser, persisted, responseFor, record, shot } = h;

test('[QA-CREATE-ROLE-SCOPE] normal creation UI emits exact SYSTEM administrator scope and confines a room manager to permitted room users', async ({ page, browser }) => {
  test.setTimeout(90000); await login(page, '990000005'); await openUsers(page);
  const form = await openCreate(page), input = { personalNumber: freshNumber(), displayName: freshName('מנהל על מתחום תקין'), email: '', role: 'SUPER_ADMIN' };
  await fillCreate(form, input); await expect(form.getByRole('combobox', { name: /^חדר/ })).toHaveCount(0); await expect(form.getByRole('combobox', { name: /^סביבה/ })).toHaveCount(0); await expect(form.getByRole('combobox', { name: /^תת־סביבה/ })).toHaveCount(0);
  let pending = responseFor(page, '/api/users'); await form.getByRole('button', { name: 'צור משתמש', exact: true }).click(); const response = await pending; expect(response.status()).toBe(201); const created = (await response.json()).data, outgoing = response.request().postDataJSON();
  expect(outgoing.role).toBe('SUPER_ADMIN'); expect(outgoing.scope).toEqual({ scopeType: 'SYSTEM', scopeId: runtime.ids.system, systemId: runtime.ids.system });
  const state = await persisted(page, created); expect(state.fresh.data.primaryRole).toBe('SUPER_ADMIN'); expect(state.fresh.data.primaryScope.scopeType).toBe('SYSTEM'); expect(state.fresh.data.primaryScope.scopeId).toBe(runtime.ids.system); expect(state.memberships).toHaveLength(1); await shot(page, 'QA-CREATE-ROLE-SCOPE-system-admin');
  const context = await browser.newContext();
  try {
    const manager = await context.newPage(); await login(manager, '990000003');
    const dashboard = manager.getByRole('heading', { name: 'דשבורד', exact: true }), usersButton = manager.getByRole('button', { name: 'משתמשים', exact: true });
    await expect(dashboard.or(usersButton).first()).toBeVisible(); if (await dashboard.isVisible()) await manager.getByRole('button', { name: 'חזרה לבחירת חדרים', exact: true }).click(); await openUsers(manager);
    const restricted = await openCreate(manager), role = restricted.getByRole('combobox').filter({ has: manager.locator('option[value="ROOM_USER"]') });
    expect(await role.locator('option').evaluateAll(options => options.map(option => option.value))).toEqual(['ROOM_USER']); await expect(role).toBeDisabled();
    const room = restricted.getByRole('combobox', { name: /^חדר/ }); expect(await room.locator('option').evaluateAll(options => options.map(option => option.value))).toEqual([runtime.ids.roomA]); await expect(room).toBeDisabled();
    await restricted.getByRole('textbox', { name: /^שם מלא/ }).fill(freshName('יצירה מותרת מנהל חדר')); await restricted.getByRole('textbox', { name: /^מספר אישי/ }).fill(freshNumber());
    pending = responseFor(manager, '/api/users'); await restricted.getByRole('button', { name: 'צור משתמש', exact: true }).click(); const roomResponse = await pending; expect(roomResponse.status()).toBe(201); const roomUser = (await roomResponse.json()).data, roomPayload = roomResponse.request().postDataJSON();
    expect(roomPayload.role).toBe('ROOM_USER'); expect(roomPayload.scope.scopeType).toBe('ROOM'); expect(roomPayload.scope.scopeId).toBe(runtime.ids.roomA); const roomState = await persisted(page, roomUser); expect(roomState.memberships).toHaveLength(1); expect(String(roomState.memberships[0].scopeId)).toBe(runtime.ids.roomA);
    await expect(manager.getByRole('button', { name: 'שמור פרטי משתמש', exact: true })).toBeDisabled(); await shot(manager, 'QA-CREATE-ROLE-SCOPE-room-manager');
    record('QA-CREATE-ROLE-SCOPE', { actorRoles: ['SUPER_ADMIN/System S1', 'ROOM_MANAGER/Room A'], outgoing, state, restrictedOptions: { roles: ['ROOM_USER'], rooms: [runtime.ids.roomA] }, roomPayload, roomState, malformedDenialEvidence: 'SUA-AUTH-04 independently proves actual malformed request400 with no account/membership; this case proves normal UI builds the valid exact scope' });
  } finally { await context.close(); }
});

test('[QA-EMAIL-RETRY] blank email draft survives service failure, manual retry clears storage, replacement and name-only omission persist, invalid input remains editable', async ({ page }) => {
  test.setTimeout(90000); await login(page, '990000005'); const user = await createApi(page, 'בדיקת דואר ניסיון חוזר', { email: 'before-clear@example.invalid' }); await openUsers(page); await selectUser(page, user);
  const email = page.getByRole('textbox', { name: 'דואר אלקטרוני', exact: true }), name = page.getByRole('textbox', { name: 'שם מלא', exact: true }), save = page.getByRole('button', { name: 'שמור פרטי משתמש', exact: true });
  await email.fill(''); let injected = false;
  const failOnce = async route => { if (route.request().method() !== 'PATCH' || injected) return route.continue(); injected = true; await route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ success: false, error: { code: 'QA_EMAIL_UNAVAILABLE', message: 'Owned isolated email retry injection' } }) }); };
  await page.route(`**/api/users/${user.id}`, failOnce); h.expectDenied(page, 'PATCH', `/api/users/${user.id}`, 503, 'Deliberate single service-failure response during profile email clearing'); let pending = responseFor(page, `/api/users/${user.id}`, 'PATCH'); await save.click(); const failed = await pending; expect(failed.status()).toBe(503); expect(failed.request().postDataJSON()).toEqual({ email: '' }); await expect(email).toHaveValue(''); await expect(save).toBeEnabled();
  const unchanged = await persisted(page, user); expect(unchanged.db[0].email).toBe('before-clear@example.invalid'); expect(unchanged.fresh.data.version).toBe(user.version); await shot(page, 'QA-EMAIL-RETRY-blank-draft-after-failure'); await page.unroute(`**/api/users/${user.id}`, failOnce);
  pending = responseFor(page, `/api/users/${user.id}`, 'PATCH'); await save.click(); const retry = await pending; expect(retry.status()).toBe(200); expect(retry.request().postDataJSON()).toEqual({ email: '' }); expect(retry.request().headers()['if-match']).toBe(failed.request().headers()['if-match']);
  const cleared = await persisted(page, user); expect(cleared.db[0].email).toBe(''); expect(cleared.fresh.data.email).toBeNull(); await expect(email).toHaveValue('');
  await email.fill('Replacement@Example.Invalid'); pending = responseFor(page, `/api/users/${user.id}`, 'PATCH'); await save.click(); expect((await pending).status()).toBe(200); await expect(email).toHaveValue('replacement@example.invalid');
  const changedName = freshName('שינוי שם ללא דואר'); await name.fill(changedName); pending = responseFor(page, `/api/users/${user.id}`, 'PATCH'); await save.click(); const named = await pending; expect(named.status()).toBe(200); expect(named.request().postDataJSON()).toEqual({ displayName: changedName }); const replaced = await persisted(page, user); expect(replaced.db[0].email).toBe('replacement@example.invalid'); expect(replaced.db[0].displayName).toBe(changedName);
  await email.fill('invalid-address'); h.expectDenied(page, 'PATCH', `/api/users/${user.id}`, 400, 'Invalid optional profile email must reject and retain draft'); pending = responseFor(page, `/api/users/${user.id}`, 'PATCH'); await save.click(); const invalid = await pending; expect(invalid.status()).toBe(400); await expect(email).toHaveValue('invalid-address'); const afterInvalid = await persisted(page, user); expect(afterInvalid).toEqual(replaced); await shot(page, 'QA-EMAIL-RETRY-invalid-draft');
  await page.getByRole('button', { name: 'בטל שינויים ורענן פרטים', exact: true }).click(); await expect(email).toHaveValue('replacement@example.invalid'); await page.reload(); await openUsers(page); await selectUser(page, { ...user, displayName: changedName }); await expect(email).toHaveValue('replacement@example.invalid'); await expect(name).toHaveValue(changedName);
  record('QA-EMAIL-RETRY', { canonicalId: user.id, failureStatus: failed.status(), retryStatus: retry.status(), retryVersionUnchanged: true, unchanged, cleared, replaced, afterInvalid, invalidStatus: invalid.status(), nameOnlyPayload: named.request().postDataJSON(), freshReload: true, customerTicketEmailTouched: false });
});
