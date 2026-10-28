'use strict';
// QA only. Mutations use normal authenticated HTTP and disposable synthetic IDs.
const { randomUUID } = require('node:crypto');
const h = require('../../system-users-acceptance/authorization/helpers.cjs');
const q = require('../../system-e2e-remediation/qa-fixtures.cjs');
const { test, expect, api, login, runtime, dbRead, ObjectId, fresh, roomScope,
  envScope, subScope, create, session, journal, expectDenied, record } = h;
const status = result => result.ok ? 200 : result.status;
const body = (role, scope, kind = 'requested') => ({
  [`${kind}Role`]: role, [`${kind}ScopeType`]: scope.scopeType,
  [`${kind}ScopeId`]: scope.scopeId, systemId: scope.systemId,
  environmentId: scope.environmentId, subEnvironmentId: scope.subEnvironmentId,
  ...(scope.roomId ? { roomId: scope.roomId } : {})
});
async function request(page, log, role, scope, requestType = 'INITIAL_ACCESS') {
  return (await log.call(page, `request ${role}/${scope.scopeType}`, '/api/access-requests', 'POST', {
    requestType, ...body(role, scope), reason: `SQA bounded reviewer matrix ${randomUUID()}`
  }, 201, 'normally authenticated requester')).data;
}
async function physicalUser(id) {
  return {
    users: await dbRead('users', { _id: new ObjectId(id) }, { _id: 1, displayName: 1, isActive: 1 }),
    memberships: await dbRead('organizationMemberships', { userId: new ObjectId(id) }, { _id: 1, role: 1, roomId: 1, isActive: 1 })
  };
}

test('[SQA-USERS-REVIEW] each reviewer role approves or denies exact supported requests; rejection and cancellation persist', async ({ page, browser }) => {
  test.setTimeout(240000);
  const log = journal('SQA-USERS-REVIEW'); await login(page, '990000005');
  const definitions = [
    { role: 'SUPER_ADMIN', scope: null, manager: true, roomB: true },
    { role: 'ENVIRONMENT_ADMIN', scope: envScope(), manager: true, roomB: true },
    { role: 'SYSTEM_ADMIN', scope: subScope(), manager: true, roomB: true },
    { role: 'ROOM_MANAGER', scope: roomScope(), manager: false, roomB: false },
    { role: 'ROOM_USER', scope: roomScope(), manager: false, roomB: false }
  ];
  for (const definition of definitions) {
    const actor = definition.scope ? await create(page, log, definition.role, definition.scope, `reviewer ${definition.role}`) : null;
    const reviewer = actor ? await session(browser, actor.number) : { page, context: null };
    const applicant = await session(browser, fresh());
    try {
      const ordinary = await request(applicant.page, log, 'ROOM_USER', roomScope());
      const higher = await request(applicant.page, log, 'ROOM_MANAGER', roomScope());
      const expectedOrdinary = definition.role === 'ROOM_USER' ? 403 : 200;
      await log.call(reviewer.page, `${definition.role} review same-room user`, `/api/access-requests/${ordinary.id}/approve`, 'POST', body('ROOM_USER', roomScope(), 'approved'), expectedOrdinary, definition.role);
      await log.call(reviewer.page, `${definition.role} review same-room manager`, `/api/access-requests/${higher.id}/approve`, 'POST', body('ROOM_MANAGER', roomScope(), 'approved'), definition.manager ? 200 : 403, definition.role);
      // A denied decision must leave the request pending and create no granted role.
      const rows = await dbRead('accessRequests', { _id: { $in: [ordinary.id, higher.id].map(id => new ObjectId(id)) } }, { _id: 1, status: 1, requesterUserId: 1, approvedRole: 1 });
      expect(rows.find(row => String(row._id) === ordinary.id).status).toBe(expectedOrdinary === 200 ? 'APPROVED' : 'PENDING');
      expect(rows.find(row => String(row._id) === higher.id).status).toBe(definition.manager ? 'APPROVED' : 'PENDING');
      if (!definition.manager) await log.call(applicant.page, 'requester cancels denied pending manager request', `/api/access-requests/${higher.id}/cancel`, 'POST', {}, 200, 'request owner');
      if (expectedOrdinary === 403) await log.call(applicant.page, 'requester cancels denied pending ordinary request', `/api/access-requests/${ordinary.id}/cancel`, 'POST', {}, 200, 'request owner');
      const otherRoom = await request(applicant.page, log, 'ROOM_USER', roomScope(runtime.ids.roomB), expectedOrdinary === 200 ? 'ADDITIONAL_ACCESS' : 'INITIAL_ACCESS');
      await log.call(reviewer.page, `${definition.role} rejects Room B request`, `/api/access-requests/${otherRoom.id}/reject`, 'POST', { reviewComment: 'Bounded QA rejection' }, definition.roomB ? 200 : 403, definition.role);
      if (!definition.roomB) await log.call(page, 'authorized reviewer resolves denied foreign-room review', `/api/access-requests/${otherRoom.id}/reject`, 'POST', { reviewComment: 'Owned synthetic cleanup decision' }, 200);
      await applicant.page.reload();
      const after = await api(applicant.page, '/api/access-requests/me'); expect(after.ok).toBe(true);
      expect(after.data.find(row => row.id === otherRoom.id).status).toBe('REJECTED');
      expect(after.data.find(row => row.id === higher.id).status).toBe(definition.manager ? 'APPROVED' : 'CANCELLED');
      const me = (await api(applicant.page, '/api/auth/me')).data;
      if (expectedOrdinary === 200) {
        expect(me.status).toBe('AUTHORIZED');
        expect(me.memberships.map(row => row.role).sort()).toEqual(definition.manager ? ['ROOM_MANAGER', 'ROOM_USER'] : ['ROOM_USER']);
        expect(me.effectiveAccess.roomIds).toEqual([runtime.ids.roomA]);
      } else expect(me.status).toBe('ACCESS_REQUIRED');
      log.add({ action: 'review matrix final reload', actor: definition.role, rows, statuses: after.data.map(row => ({ id: row.id, status: row.status })), productOutcome: 'PASS', surface: 'normal browser authentication + real HTTP; no UI review claim' });
    } finally { await applicant.context.close(); if (reviewer.context) await reviewer.context.close(); }
  }
});

test('[SQA-USERS-MEMBERSHIP-RACES] duplicate concurrent grants, repeated revocation and last-exact-admin race preserve invariants', async ({ page, browser }) => {
  test.setTimeout(180000);
  const log = journal('SQA-USERS-MEMBERSHIP-RACES'); await login(page, '990000005');
  const reviewer = await create(page, log, 'ENVIRONMENT_ADMIN', envScope(), 'membership race administrator');
  const other = await session(browser, reviewer.number);
  try {
    const target = await create(page, log, 'ROOM_USER', roomScope(), 'membership race target');
    const grantPath = `/api/users/${target.id}/memberships`, grantBody = { role: 'ROOM_USER', scope: roomScope(runtime.ids.roomB) };
    for (const client of [page, other.page]) expectDenied(client, 'POST', grantPath, 409, 'One of two simultaneous identical grants must lose to uniqueness');
    const grants = await Promise.all([api(page, grantPath, 'POST', grantBody), api(other.page, grantPath, 'POST', grantBody)]);
    expect(grants.map(status).sort()).toEqual([200, 409]);
    let persisted = await physicalUser(target.id);
    const activeB = persisted.memberships.filter(row => row.isActive && String(row.roomId) === runtime.ids.roomB);
    expect(activeB).toHaveLength(1);
    const revokePath = `${grantPath}/${activeB[0]._id}`;
    for (const client of [page, other.page]) expectDenied(client, 'DELETE', revokePath, 404, 'One simultaneous removal sees the already-revoked membership');
    const removals = await Promise.all([api(page, revokePath, 'DELETE', { reason: 'SQA simultaneous revoke' }), api(other.page, revokePath, 'DELETE', { reason: 'SQA simultaneous revoke' })]);
    expect(removals.map(status).sort()).toEqual([200, 404]);
    persisted = await physicalUser(target.id);
    expect(persisted.memberships.filter(row => row.isActive).map(row => String(row.roomId))).toEqual([runtime.ids.roomA]);
    const room = await q.createRoom(page, 'last-admin-race');
    const managers = [await create(page, log, 'ROOM_MANAGER', roomScope(room.id), 'first exact manager'), await create(page, log, 'ROOM_MANAGER', roomScope(room.id), 'second exact manager')];
    const paths = managers.map(user => `/api/users/${user.id}/memberships/${user.memberships.find(row => row.roomId === room.id).id}`);
    expectDenied(page, 'DELETE', paths[0], 403, 'Last exact manager must remain after competing removal');
    expectDenied(other.page, 'DELETE', paths[1], 403, 'Last exact manager must remain after competing removal');
    const adminRace = await Promise.all([api(page, paths[0], 'DELETE', { reason: 'SQA exact admin race A' }), api(other.page, paths[1], 'DELETE', { reason: 'SQA exact admin race B' })]);
    expect(adminRace.map(status).sort()).toEqual([200, 403]);
    const admins = await dbRead('organizationMemberships', { userId: { $in: managers.map(user => new ObjectId(user.id)) }, isActive: true }, { userId: 1, role: 1, roomId: 1, isActive: 1 });
    expect(admins).toHaveLength(1); expect(admins[0].role).toBe('ROOM_MANAGER');
    await page.reload(); const reloaded = await api(page, `/api/users/${target.id}`); expect(reloaded.data.memberships.filter(row => row.isActive !== false).map(row => row.roomId)).toEqual([runtime.ids.roomA]);
    record('SQA-USERS-MEMBERSHIP-RACES', { grants, removals, adminRace, persisted, admins, distinctAdministratorIds: [runtime.ids.users.superAdmin, reviewer.id], concurrency: 'Each pair dispatched using Promise.all from independent normal authenticated browser contexts; no schedule guarantee or exhaustive interleavings claim' });
  } finally { await other.context.close(); }
});

test('[SQA-USERS-CONFIRMATION] tampered and cross-actor deletion confirmations cannot delete or replay; concurrent original replay has one receipt', async ({ page, browser }) => {
  const log = journal('SQA-USERS-CONFIRMATION'); await login(page, '990000005');
  const reviewer = await create(page, log, 'ENVIRONMENT_ADMIN', envScope(), 'confirmation second administrator');
  const other = await session(browser, reviewer.number);
  try {
    const user = await create(page, log, 'ROOM_USER', roomScope(), 'confirmation target');
    const url = `/api/users/${user.id}`;
    const preview = (await api(page, `${url}/deletion-preview`)).data;
    const token = preview.confirmationToken;
    const replacement = token.at(-1) === 'a' ? 'b' : 'a';
    await log.call(page, 'tampered signature rejected', url, 'DELETE', { confirmationToken: token.slice(0, -1) + replacement }, 409);
    await log.call(other.page, 'foreign actor cannot use a valid confirmation', url, 'DELETE', { confirmationToken: token }, 409, 'distinct ENVIRONMENT_ADMIN');
    expect((await physicalUser(user.id)).users).toHaveLength(1);
    const results = await Promise.all([api(page, url, 'DELETE', { confirmationToken: token }), api(page, url, 'DELETE', { confirmationToken: token })]);
    expect(results.map(status)).toEqual([200, 200]); expect(results[0].data).toEqual(results[1].data);
    const after = await physicalUser(user.id); expect(after.users).toHaveLength(0); expect(after.memberships).toHaveLength(0);
    const receipts = await dbRead('userDeletionReceipts', { _id: new ObjectId(user.id) }, { _id: 1, actorUserId: 1, counts: 1, deletedAt: 1 }); expect(receipts).toHaveLength(1);
    await log.call(other.page, 'foreign actor cannot replay committed receipt', url, 'DELETE', { confirmationToken: token }, 409, 'distinct ENVIRONMENT_ADMIN');
    await page.reload(); await log.call(page, 'deleted account remains absent after page reload', url, 'GET', undefined, 404);
    record('SQA-USERS-CONFIRMATION', { userId: user.id, results, after, receipts, tokenRecorded: false, omissions: ['Real five-minute wall-clock expiry and mid-transaction fault injection are separate unexecuted scenarios'] });
  } finally { await other.context.close(); }
});

test('[SQA-USERS-ASSIGN-DELETE] competing assignment and eligible deletion leave no dangling active account reference', async ({ page, browser }) => {
  test.setTimeout(180000);
  const log = journal('SQA-USERS-ASSIGN-DELETE'); await login(page, '990000005');
  const operator = await session(browser, '990000004');
  try {
    const room = await q.createRoom(page, 'assignment-delete');
    await q.settings(page, room, value => { value.general = { ...value.general, userAssignmentEnabled: true, automaticAssignmentEnabled: false }; });
    const observations = [];
    for (let iteration = 0; iteration < 3; iteration++) {
      const user = await create(page, log, 'ROOM_USER', roomScope(room.id), `assignment/delete ${iteration}`);
      const ticket = (await log.call(page, 'create owned inquiry', '/api/tickets', 'POST', { roomId: room.id, subject: `SQA assignment/delete ${randomUUID()}`, description: 'Non-email synthetic concurrency evidence', priority: 'LOW', fieldValues: {} }, 201)).data;
      const deletePath = `/api/users/${user.id}`, assignmentPath = `/api/tickets/${ticket.id}/assignees`;
      const preview = (await api(page, `${deletePath}/deletion-preview`)).data;
      expectDenied(page, 'DELETE', deletePath, 409, 'If assignment wins, preview must become stale');
      expectDenied(operator.page, 'PUT', assignmentPath, 404, 'If deletion wins, assignment target is absent');
      const [assignment, deletion] = await Promise.all([
        api(operator.page, assignmentPath, 'PUT', { assigneeIds: [user.id] }, ticket.version),
        api(page, deletePath, 'DELETE', { confirmationToken: preview.confirmationToken })
      ]);
      expect(['200/409', '404/200']).toContain(`${status(assignment)}/${status(deletion)}`);
      const afterRace = await physicalUser(user.id);
      const ticketAfterRace = (await api(page, `/api/tickets/${ticket.id}`)).data;
      if (assignment.ok) {
        expect(afterRace.users).toHaveLength(1); expect(ticketAfterRace.activeAssigneeIds).toEqual([user.id]);
        const freshPreview = (await api(page, `${deletePath}/deletion-preview`)).data;
        expect(freshPreview.counts.activeAssignments).toBe(1);
        expect((await api(page, deletePath, 'DELETE', { confirmationToken: freshPreview.confirmationToken })).ok).toBe(true);
      } else { expect(afterRace.users).toHaveLength(0); expect(ticketAfterRace.activeAssigneeIds).toEqual([]); }
      const final = await physicalUser(user.id);
      const tickets = await dbRead('tickets', { _id: new ObjectId(ticket.id) }, { _id: 1, ticketNumber: 1, activeAssigneeIds: 1, version: 1 });
      const assignments = await dbRead('ticketAssignments', { ticketId: new ObjectId(ticket.id), userId: new ObjectId(user.id) }, { _id: 1, userId: 1, isActive: 1, endedReason: 1 });
      const history = await dbRead('ticketHistory', { ticketId: new ObjectId(ticket.id) }, { _id: 1, eventType: 1, metadata: 1 });
      expect(final.users).toHaveLength(0); expect(final.memberships).toHaveLength(0);
      expect(tickets).toHaveLength(1); expect(tickets[0].activeAssigneeIds).toEqual([]);
      expect(assignments.filter(row => row.isActive)).toHaveLength(0);
      if (assignment.ok) { expect(assignments).toHaveLength(1); expect(assignments[0].endedReason).toBe('USER_DELETED'); expect(history.some(row => row.metadata?.source === 'USER_DELETED')).toBe(true); }
      const observation = { iteration, userId: user.id, ticketId: ticket.id, assignment, deletion, afterRace, final, tickets, assignments, history }; observations.push(observation);
      record(`SQA-USERS-ASSIGN-DELETE-${iteration}`, observation);
    }
    await operator.page.reload();
    for (const observation of observations) expect((await api(operator.page, `/api/tickets/${observation.ticketId}`)).data.activeAssigneeIds).toEqual([]);
    record('SQA-USERS-ASSIGN-DELETE', { iterations: observations.length, observedOutcomes: observations.map(row => `${status(row.assignment)}/${status(row.deletion)}`), omissions: ['Three bounded simultaneous pairs do not prove every possible transaction interleaving'] });
  } finally { await operator.context.close(); }
});
