const { randomUUID } = require('node:crypto');
const { test, expect, runtime, login, api, dbRead, record, shot, enterRoom, ObjectId, fresh,
  roomScope, envScope, subScope, systemScope, journal, create, session, selectUser, expectDenied } = require('./helpers.cjs');

test('[SUA-AUTH-01] all five roles enforce scoped creation, profile and membership authority', async ({ page, browser }) => {
  const log = journal('SUA-AUTH-01'); await login(page, '990000005');
  const target = await create(page, log, 'ROOM_USER', roomScope(), 'matrix target');
  const actors = [
    { role: 'ENVIRONMENT_ADMIN', scope: envScope(), allowed: ['ROOM_MANAGER', 'ROOM_USER'] },
    { role: 'SYSTEM_ADMIN', scope: subScope(), allowed: ['ROOM_MANAGER', 'ROOM_USER'] },
    { role: 'ROOM_MANAGER', scope: roomScope(), allowed: ['ROOM_USER'] },
    { role: 'ROOM_USER', scope: roomScope(), allowed: [] }
  ];
  for (const actor of actors) {
    const user = await create(page, log, actor.role, actor.scope, `matrix ${actor.role}`);
    const own = await session(browser, user.number); const actorLabel = `${actor.role}/${actor.scope.scopeType}`;
    const options = await log.call(own.page, `${actor.role} management options`, '/api/users/options', 'GET', undefined, actor.allowed.length ? 200 : 403, actorLabel);
    if (options.ok) expect(options.data.roles.map(r => r.key).sort()).toEqual(actor.allowed.sort());
    await log.call(own.page, `${actor.role} cannot assign SUPER_ADMIN`, `/api/users/${target.id}/memberships`, 'POST', { role: 'SUPER_ADMIN', scope: systemScope() }, 403, actorLabel);
    await log.call(own.page, `${actor.role} cannot create ENVIRONMENT_ADMIN`, '/api/users', 'POST', { personalNumber: fresh(), displayName: 'Denied elevated creation', role: 'ENVIRONMENT_ADMIN', scope: envScope() }, 403, actorLabel);
    const current = (await api(page, `/api/users/${target.id}`)).data;
    await log.call(own.page, `${actor.role} profile mutation`, `/api/users/${target.id}`, 'PATCH', { displayName: `Authorization changed by ${actor.role}` }, ['ROOM_MANAGER','ROOM_USER'].includes(actor.role) ? 403 : 200, actorLabel, current.version);
    if (actor.allowed.length) {
      await log.call(own.page, `${actor.role} creates permitted room user`, '/api/users', 'POST', { personalNumber: fresh(), displayName: `Authorization scoped child ${actor.role}`, role: 'ROOM_USER', scope: roomScope() }, 201, actorLabel);
      await log.call(own.page, `${actor.role} duplicate active membership`, `/api/users/${target.id}/memberships`, 'POST', { role: 'ROOM_USER', scope: roomScope() }, 409, actorLabel);
      await log.call(own.page, `${actor.role} adds another-room user membership`, `/api/users/${target.id}/memberships`, 'POST', { role: 'ROOM_USER', scope: roomScope(runtime.ids.roomB) }, actor.role === 'ROOM_MANAGER' ? 403 : 200, actorLabel);
      if (actor.role !== 'ROOM_MANAGER') {
        const member = (await api(page, `/api/users/${target.id}`)).data.memberships.find(m => m.roomId === runtime.ids.roomB);
        await log.call(own.page, `${actor.role} removes permitted membership`, `/api/users/${target.id}/memberships/${member.id}`, 'DELETE', { reason: 'Fresh acceptance scoped removal' }, 200, actorLabel);
      }
      await own.page.reload();
      await selectUser(own.page, target.number);
      await expect(own.page.getByRole('button', { name: 'שמור פרטי משתמש', exact: true }))[actor.role === 'ROOM_MANAGER' ? 'toBeDisabled' : 'toBeEnabled']();
      await shot(own.page, `SUA-AUTH-01-${actor.role}-profile-authority`);
      log.add({ action: 'profile UI authority after reload', actor: actorLabel, productOutcome: 'PASS', executionOutcome: 'COMPLETED', evidence: `screenshots/SUA-AUTH-01-${actor.role}-profile-authority.png` });
    }
    await own.context.close();
  }
  await log.call(page, 'role/scope mismatch', `/api/users/${target.id}/memberships`, 'POST', { role: 'ENVIRONMENT_ADMIN', scope: roomScope() }, 400);
  await log.call(page, 'missing scope', `/api/users/${target.id}/memberships`, 'POST', { role: 'ROOM_USER', scope: roomScope('ffffffffffffffffffffffff') }, 400);
  await log.call(page, 'inconsistent lineage', `/api/users/${target.id}/memberships`, 'POST', { role: 'ROOM_USER', scope: { ...roomScope(runtime.ids.roomB), environmentId: 'ffffffffffffffffffffffff' } }, 400);
  const persisted = await dbRead('organizationMemberships', { userId: new ObjectId(target.id), isActive: true }, { _id: 1, role: 1, scopeId: 1, roomId: 1 });
  expect(persisted.map(m => String(m.roomId))).toEqual([runtime.ids.roomA]);
  log.add({ action: 'fresh membership persistence', productOutcome: 'PASS', executionOutcome: 'COMPLETED', activeMemberships: persisted });
});

test('[SUA-AUTH-02] UI membership grant and revocation alter target existing session while retaining unrelated scope', async ({ page, browser }) => {
  const log = journal('SUA-AUTH-02'); await login(page, '990000005');
  const target = await create(page, log, 'ROOM_USER', roomScope(), 'existing session target');
  await selectUser(page, target.number);
  await page.getByRole('combobox', { name: 'רמת הרשאה', exact: true }).selectOption('ROOM_USER');
  await page.getByRole('combobox', { name: /^חדר/ }).selectOption({ label: 'Room B' });
  const added = page.waitForResponse(r => r.request().method() === 'POST' && new URL(r.url()).pathname === `/api/users/${target.id}/memberships`);
  await page.getByRole('button', { name: 'הוסף שיוך משתמש', exact: true }).click(); expect((await added).status()).toBe(200);
  const member = (await api(page, `/api/users/${target.id}`)).data.memberships.find(m => m.roomId === runtime.ids.roomB);
  const targetSession = await session(browser, target.number);
  await enterRoom(targetSession.page, 'Room B');
  const ticket = await log.call(page, 'create preserved business record in Room B', '/api/tickets', 'POST', { roomId: runtime.ids.roomB, subject: `Authorization revocation ${Date.now()}`, description: 'Synthetic business history', priority: 'LOW', fieldValues: {} }, 201);
  expect(ticket.ok).toBe(true);
  await log.call(targetSession.page, 'existing session reads Room B before revocation', `/api/tickets/${ticket.data.id}`, 'GET', undefined, 200, 'ROOM_USER/A+B');
  const message = await log.call(targetSession.page, 'existing session participates before revocation', `/api/tickets/${ticket.data.id}/messages`, 'POST', { clientMessageId: randomUUID(), content: 'Synthetic authorization history remains readable' }, 201, 'ROOM_USER/A+B');
  expect(message.ok).toBe(true);
  await shot(targetSession.page, 'SUA-AUTH-02-target-room-B-before');
  page.once('dialog', dialog => dialog.accept());
  const removed = page.waitForResponse(r => r.request().method() === 'DELETE' && new URL(r.url()).pathname === `/api/users/${target.id}/memberships/${member.id}`);
  await page.locator('article').filter({ hasText: 'Room B' }).filter({ has: page.getByRole('button', { name: 'הסר שיוך', exact: true }) }).getByRole('button', { name: 'הסר שיוך', exact: true }).click();
  expect((await removed).status()).toBe(200);
  await log.call(targetSession.page, 'same session loses removed Room read', `/api/tickets/${ticket.data.id}`, 'GET', undefined, 404, 'ROOM_USER/A after B removal');
  await log.call(targetSession.page, 'same session loses removed Room chat write', `/api/tickets/${ticket.data.id}/messages`, 'POST', { clientMessageId: randomUUID(), content: 'Must never be committed' }, 404, 'ROOM_USER/A after B removal');
  const me = await api(targetSession.page, '/api/auth/me'); expect(me.data.effectiveAccess.roomIds).toEqual([runtime.ids.roomA]);
  await expect.poll(async () => targetSession.page.evaluate(async () => {
    const { useSessionStore } = await import('/src/store/session.store.js');
    return useSessionStore.getState().organizationHierarchy.rooms.map(r => String(r.id));
  })).toEqual([runtime.ids.roomA]);
  await shot(targetSession.page, 'SUA-AUTH-02-target-existing-session-after');
  await targetSession.page.reload(); await enterRoom(targetSession.page, 'Room A');
  await expect(targetSession.page.getByRole('heading', { name: 'דשבורד', exact: true })).toBeVisible();
  const persisted = await dbRead('organizationMemberships', { userId: new ObjectId(target.id) }, { _id: 1, role: 1, roomId: 1, isActive: 1 });
  expect(persisted.filter(m => m.isActive).map(m => String(m.roomId))).toEqual([runtime.ids.roomA]);
  const messages = await dbRead('ticketmessages', { ticketId: new ObjectId(ticket.data.id) }, { _id: 1, content: 1 });
  expect(messages).toHaveLength(1); expect(messages[0].content).toBe('Synthetic authorization history remains readable');
  await page.reload(); await selectUser(page, target.number);
  await expect(page.getByRole('button', { name: 'הסר שיוך', exact: true })).toHaveCount(1);
  log.add({ action: 'UI/reload/persistence and existing session access', productOutcome: 'PASS', executionOutcome: 'COMPLETED', memberships: persisted, historyMessageCount: messages.length, evidence: ['SUA-AUTH-02-target-room-B-before.png','SUA-AUTH-02-target-existing-session-after.png'], omissions: ['No separately decoded socket-room acknowledgement; app subscription-triggered hierarchy update plus authorization reads/writes verified'] });
  await targetSession.context.close();
});

test('[SUA-AUTH-03] exact role and scope administrator replacement protects revocation and deactivation', async ({ page, browser }) => {
  const log = journal('SUA-AUTH-03'); await login(page, '990000005');
  const room = await log.call(page, 'dedicated protected Room fixture', `/api/sub-environments/${runtime.ids.subEnvironment}/rooms`, 'POST', { name: `Authorization protected ${Date.now()}`, requestId: randomUUID(), fieldCopies: [] }, 201);
  expect(room.ok).toBe(true); const dedicated = roomScope(room.data.id);
  const target = await create(page, log, 'ROOM_MANAGER', dedicated, 'last exact manager');
  const membership = target.memberships.find(m => m.roomId === room.data.id);
  await log.call(page, 'SUPER_ADMIN cannot substitute last exact Room manager on removal', `/api/users/${target.id}/memberships/${membership.id}`, 'DELETE', { reason: 'Must be denied' }, 403);
  await log.call(page, 'last exact Room manager deactivation denied', `/api/users/${target.id}`, 'PATCH', { isActive: false }, 403, 'SUPER_ADMIN/System', target.version);
  await log.call(page, 'last exact Room manager deletion preview denied', `/api/users/${target.id}/deletion-preview`, 'GET', undefined, 403);
  const replacement = await create(page, log, 'ROOM_MANAGER', dedicated, 'exact replacement');
  const own = await session(browser, target.number);
  await log.call(own.page, 'synthetic manager self-deletion preview forbidden', `/api/users/${target.id}/deletion-preview`, 'GET', undefined, 403, 'ROOM_MANAGER/self');
  await log.call(page, 'deactivation with exact active replacement', `/api/users/${target.id}`, 'PATCH', { isActive: false }, 200, 'SUPER_ADMIN/System', (await api(page, `/api/users/${target.id}`)).data.version);
  await log.call(own.page, 'disabled identity existing session denied', '/api/auth/me', 'GET', undefined, 403, 'disabled ROOM_MANAGER');
  const inactive = (await api(page, `/api/users/${target.id}`)).data;
  await log.call(page, 'reactivation is supported API action', `/api/users/${target.id}`, 'PATCH', { isActive: true }, 200, 'SUPER_ADMIN/System', inactive.version);
  await own.page.reload(); expect((await api(own.page, '/api/auth/me')).data.status).toBe('AUTHORIZED');
  await log.call(page, 'removal with exact replacement succeeds', `/api/users/${target.id}/memberships/${membership.id}`, 'DELETE', { reason: 'Exact replacement preserves role' }, 200);
  expect((await api(own.page, '/api/auth/me')).data.reason).toBe('NO_ACTIVE_MEMBERSHIPS');
  const protectedUser = await create(page, log, 'SUPER_ADMIN', systemScope(), 'protected synthetic admin');
  await log.call(page, 'protected SUPER_ADMIN deactivation', `/api/users/${protectedUser.id}`, 'PATCH', { isActive: false }, 403, 'SUPER_ADMIN/System', protectedUser.version);
  await log.call(page, 'protected SUPER_ADMIN membership removal', `/api/users/${protectedUser.id}/memberships/${protectedUser.memberships[0].id}`, 'DELETE', { reason: 'Must remain protected' }, 403);
  await log.call(page, 'protected SUPER_ADMIN deletion preview', `/api/users/${protectedUser.id}/deletion-preview`, 'GET', undefined, 403);
  const persisted = await dbRead('organizationMemberships', { userId: { $in: [new ObjectId(target.id), new ObjectId(replacement.id)] } }, { _id: 1, userId: 1, isActive: 1, role: 1, roomId: 1 });
  expect(persisted.filter(m => m.isActive).map(m => String(m.userId))).toEqual([replacement.id]);
  log.add({ action: 'exact-role final persistence', productOutcome: 'PASS', executionOutcome: 'COMPLETED', memberships: persisted }); await own.context.close();
});

test('[SUA-AUTH-04] elevated assignment rejects submitted role and scope mismatch atomically', async ({ page }) => {
  const log = journal('SUA-AUTH-04'); await login(page, '990000005');
  const number = fresh();
  const response = await log.call(page, 'SUPER_ADMIN submitted with ROOM scope must be rejected', '/api/users', 'POST', { personalNumber: number, displayName: 'Authorization malformed elevated creation', role: 'SUPER_ADMIN', scope: roomScope() }, 400);
  const persisted = await dbRead('users', { personalNumber: number }, { _id: 1, displayName: 1 });
  const memberships = persisted.length ? await dbRead('organizationMemberships', { userId: persisted[0]._id }, { _id: 1, role: 1, scopeType: 1, scopeId: 1 }) : [];
  log.add({ action: 'malformed elevated request persistence', productOutcome: persisted.length === 0 ? 'PASS' : 'FAIL', executionOutcome: 'COMPLETED', observedStatus: response.httpStatus, accounts: persisted, memberships, expected: 'no created account or membership' });
  expect.soft(persisted).toHaveLength(0);
});

test('[SUA-AUTH-05] initial access UI, identity substitution denial and concurrent downgrade approval', async ({ page, browser }) => {
  const log = journal('SUA-AUTH-05'), number = fresh(); await login(page, number);
  const before = await api(page, '/api/auth/me'); expect(before.data.status).toBe('ACCESS_REQUIRED');
  const payload = { requestType: 'INITIAL_ACCESS', requestedRole: 'ROOM_MANAGER', requestedScopeType: 'ROOM', requestedScopeId: runtime.ids.roomA,
    systemId: runtime.ids.system, environmentId: runtime.ids.environment, subEnvironmentId: runtime.ids.subEnvironment, roomId: runtime.ids.roomA, reason: 'Fresh authorization request' };
  await log.call(page, 'unprovisioned requester cannot substitute identity', '/api/access-requests', 'POST', { ...payload, requesterUserId: runtime.ids.users.superAdmin }, 400, 'verified unprovisioned identity');
  await log.call(page, 'unprovisioned requester cannot grant authority through extra fields', '/api/access-requests', 'POST', { ...payload, approvedRole: 'SUPER_ADMIN' }, 400, 'verified unprovisioned identity');
  await log.call(page, 'request reason boundary rejects 1001 chars', '/api/access-requests', 'POST', { ...payload, reason: 'x'.repeat(1001) }, 400, 'verified unprovisioned identity');
  await page.getByRole('combobox', { name: 'תפקיד', exact: true }).selectOption('ROOM_MANAGER');
  await page.getByRole('combobox', { name: 'חדר', exact: true }).selectOption({ label: 'Room A' });
  const reason = `Authorization dual review ${Date.now()}`;
  await page.getByRole('textbox', { name: 'סיבת הבקשה (אופציונלי)', exact: true }).fill(reason);
  const submitted = page.waitForResponse(r => r.request().method() === 'POST' && new URL(r.url()).pathname === '/api/access-requests');
  await page.getByRole('button', { name: 'שליחת בקשה', exact: true }).click(); const response = await submitted; expect(response.status()).toBe(201);
  const request = (await response.json()).data;
  const admin = await session(browser, '990000005'), unauthorized = await session(browser, '990000001');
  const decision = { approvedRole: 'ROOM_USER', approvedScopeType: 'ROOM', approvedScopeId: runtime.ids.roomA, systemId: runtime.ids.system,
    environmentId: runtime.ids.environment, subEnvironmentId: runtime.ids.subEnvironment, roomId: runtime.ids.roomA };
  await log.call(unauthorized.page, 'ordinary Room user cannot approve', `/api/access-requests/${request.id}/approve`, 'POST', decision, 403, 'ROOM_USER/Room A');
  await log.call(unauthorized.page, 'another identity cannot cancel requester request', `/api/access-requests/${request.id}/cancel`, 'POST', {}, 403, 'ROOM_USER/Room A');
  // The supported local provider deliberately keeps one session per identity.
  // Two reviewers therefore need two distinct normally authenticated accounts.
  const reviewer = await create(admin.page, log, 'ENVIRONMENT_ADMIN', envScope(), 'second access reviewer');
  const secondAdmin = await session(browser, reviewer.number);
  expectDenied(admin.page, 'POST', `/api/access-requests/${request.id}/approve`, 409, 'Expected losing concurrent decision');
  expectDenied(secondAdmin.page, 'POST', `/api/access-requests/${request.id}/approve`, 409, 'Expected losing concurrent decision');
  const outcomes = await Promise.all([api(admin.page, `/api/access-requests/${request.id}/approve`, 'POST', decision), api(secondAdmin.page, `/api/access-requests/${request.id}/approve`, 'POST', decision)]);
  log.add({ action: 'concurrent distinct authorized reviewer outcomes', actor: 'SUPER_ADMIN/System S1 + ENVIRONMENT_ADMIN/E1', executionOutcome: 'COMPLETED', outcomes: outcomes.map(r => ({ ok: r.ok, status: r.status, code: r.code, message: r.message, requestState: r.data?.status })) });
  expect(outcomes.filter(r => r.ok)).toHaveLength(1); expect(outcomes.filter(r => !r.ok).map(r => r.status)).toEqual([409]);
  await expect.poll(async () => (await api(page, '/api/auth/me')).data.status).toBe('AUTHORIZED');
  const me = (await api(page, '/api/auth/me')).data; expect(me.memberships.map(m => m.role)).toEqual(['ROOM_USER']);
  await expect.poll(async () => page.evaluate(async () => (await import('/src/store/session.store.js')).useSessionStore.getState().memberships.map(m => m.role))).toEqual(['ROOM_USER']);
  const rows = await dbRead('accessRequests', { _id: new ObjectId(request.id) }, { _id: 1, status: 1, requesterUserId: 1, approvedRole: 1, createdMembershipId: 1 });
  expect(rows[0].status).toBe('APPROVED_WITH_CHANGES'); expect(String(rows[0].requesterUserId)).toBe(me.user.id);
  const members = await dbRead('organizationMemberships', { userId: new ObjectId(me.user.id), isActive: true }, { _id: 1, role: 1, scopeId: 1 }); expect(members).toHaveLength(1);
  await page.reload(); await enterRoom(page, 'Room A'); await shot(page, 'SUA-AUTH-05-requester-approved-after-reload');
  log.add({ action: 'UI initial request + API concurrent authorized downgrade', productOutcome: 'PASS', executionOutcome: 'COMPLETED', concurrentOutcomes: outcomes.map(r => ({ ok: r.ok, status: r.status, code: r.code })), rows, memberships: members, existingRequesterSessionUpdated: true, omissions: ['Approval-with-changes has no exposed UI; API-only decision recorded explicitly'] });
  await secondAdmin.context.close(); await unauthorized.context.close(); await admin.context.close();
});

test('[SUA-AUTH-06] actual Environment and System boundaries constrain grant, visibility and deletion', async ({ page, browser }) => {
  const log = journal('SUA-AUTH-06'); await login(page, '990000005');
  const sameSystem = runtime.extra.graphs.find(g => g.systemId === runtime.ids.system);
  const foreign = runtime.extra.graphs.find(g => g.systemId !== runtime.ids.system);
  expect(sameSystem?.rooms.length, 'lead-created other Environment fixture').toBeGreaterThan(0);
  expect(foreign?.rooms.length, 'lead-created other System fixture').toBeGreaterThan(0);
  const scopeFor = graph => ({ scopeType: 'ROOM', scopeId: graph.rooms[0].id, roomId: graph.rooms[0].id,
    systemId: graph.systemId, environmentId: graph.environmentId, subEnvironmentId: graph.subEnvironmentId });
  const target = await create(page, log, 'ROOM_USER', roomScope(), 'multi System target');
  const envActor = await create(page, log, 'ENVIRONMENT_ADMIN', envScope(), 'isolated Environment administrator');
  const envSession = await session(browser, envActor.number);
  const assertNoGrant = async graph => expect(await dbRead('organizationMemberships', { userId: new ObjectId(target.id), scopeId: new ObjectId(graph.rooms[0].id), isActive: true }, { _id: 1, role: 1, scopeId: 1 })).toHaveLength(0);
  // The multi-database resolver intentionally cannot resolve hidden Environment
  // lineage in this actor's database context and returns INVALID_SCOPE_HIERARCHY.
  const deniedEnvironment = await log.call(envSession.page, 'Environment admin denied other Environment membership', `/api/users/${target.id}/memberships`, 'POST', { role: 'ROOM_USER', scope: scopeFor(sameSystem) }, 400, 'ENVIRONMENT_ADMIN/E1');
  expect(deniedEnvironment.code).toBe('INVALID_SCOPE_HIERARCHY'); await assertNoGrant(sameSystem);
  const deniedSystem = await log.call(envSession.page, 'Environment admin denied other System membership', `/api/users/${target.id}/memberships`, 'POST', { role: 'ROOM_USER', scope: scopeFor(foreign) }, 400, 'ENVIRONMENT_ADMIN/E1');
  expect(deniedSystem.code).toBe('INVALID_SCOPE_HIERARCHY'); await assertNoGrant(foreign);
  const options = (await api(envSession.page, '/api/users/options')).data;
  expect(options.environments.map(e => e.id)).toEqual([runtime.ids.environment]);
  await log.call(page, 'System administrator can grant another Environment in own System', `/api/users/${target.id}/memberships`, 'POST', { role: 'ROOM_USER', scope: scopeFor(sameSystem) }, 200);
  const deniedSuper = await log.call(page, 'SUPER_ADMIN denied other System membership', `/api/users/${target.id}/memberships`, 'POST', { role: 'ROOM_USER', scope: scopeFor(foreign) }, 400);
  expect(deniedSuper.code).toBe('INVALID_SCOPE_HIERARCHY'); await assertNoGrant(foreign);
  const foreignAdmin = await session(browser, '009130001');
  await log.call(foreignAdmin.page, 'foreign System admin cannot read target before own membership', `/api/users/${target.id}`, 'GET', undefined, 404, 'SUPER_ADMIN/System S2');
  await log.call(foreignAdmin.page, 'foreign System admin grants own Room membership', `/api/users/${target.id}/memberships`, 'POST', { role: 'ROOM_USER', scope: scopeFor(foreign) }, 200, 'SUPER_ADMIN/System S2');
  const foreignDto = (await api(foreignAdmin.page, `/api/users/${target.id}`)).data;
  expect(foreignDto.memberships.map(m => m.systemId)).toEqual([foreign.systemId]);
  const targetSession = await session(browser, target.number);
  const before = (await api(targetSession.page, '/api/auth/me')).data;
  expect(before.effectiveAccess.environmentIds.slice().sort()).toEqual([runtime.ids.environment, sameSystem.environmentId, foreign.environmentId].sort());
  await log.call(page, 'global account deletion denied for multi-System target', `/api/users/${target.id}/deletion-preview`, 'GET', undefined, 403);
  const ownDto = (await api(page, `/api/users/${target.id}`)).data;
  expect(ownDto.memberships.every(m => m.systemId === runtime.ids.system)).toBe(true);
  const otherEnvMember = ownDto.memberships.find(m => m.environmentId === sameSystem.environmentId);
  await log.call(page, 'remove only other Environment membership', `/api/users/${target.id}/memberships/${otherEnvMember.id}`, 'DELETE', { reason: 'Cross-Environment isolation acceptance' }, 200);
  const after = (await api(targetSession.page, '/api/auth/me')).data;
  expect(after.effectiveAccess.environmentIds.slice().sort()).toEqual([runtime.ids.environment, foreign.environmentId].sort());
  await targetSession.page.reload();
  expect((await api(targetSession.page, '/api/auth/me')).data.effectiveAccess.environmentIds.slice().sort()).toEqual([runtime.ids.environment, foreign.environmentId].sort());
  const persisted = await dbRead('organizationMemberships', { userId: new ObjectId(target.id), isActive: true }, { _id: 1, role: 1, systemId: 1, environmentId: 1, roomId: 1 });
  expect(persisted.map(m => String(m.environmentId)).sort()).toEqual([runtime.ids.environment, foreign.environmentId].sort());
  log.add({ action: 'multi-System scoped visibility and existing session persistence', productOutcome: 'PASS', executionOutcome: 'COMPLETED', activeMemberships: persisted, evidence: 'fresh authentication state before/after/reload and independently routed physical membership read', omissions: ['Cross-Environment grant/removal uses authenticated API; Room A/B UI path covered separately'] });
  await targetSession.context.close(); await foreignAdmin.context.close(); await envSession.context.close();
});
