// Real HTTP + disposable MongoDB integration; no business-success mocks.
const assert = require('node:assert/strict');
const { randomInt, randomUUID } = require('node:crypto');
const { runtime, audit, scope, record, withDb, ObjectId, safe } = require('./helpers.cjs');
const fs = require('node:fs');
const path = require('node:path');
const events = [];
const completedStages = [];
const number = (length = 9) => `0${String(randomInt(0, 10 ** (length - 1))).padStart(length - 1, '0')}`;
const label = prefix => `${prefix} ${randomUUID().slice(0, 8)}`;
async function login(personalNumber) {
  const response = await fetch(`http://127.0.0.1:${runtime.ports.auth}/session/login`, { method: 'POST', headers: { 'content-type': 'application/json', origin: runtime.origin }, body: JSON.stringify({ personalNumber }), signal: AbortSignal.timeout(8000) });
  assert.equal(response.status, 200, 'Synthetic actor login');
  const session = await response.json(); return { token: session.accessToken, refresh: session.sessionToken };
}
async function api(actor, method, url, body, version) {
  const response = await fetch(`http://127.0.0.1:${runtime.ports.backend}${url}`, { method, headers: { ...(actor ? { authorization: `Bearer ${actor.token}` } : {}), ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...(version === undefined ? {} : { 'if-match': `"${version}"` }) }, ...(body === undefined ? {} : { body: JSON.stringify(body) }), signal: AbortSignal.timeout(12000) });
  const json = await response.json();
  events.push({ at: new Date().toISOString(), method, path: url.split('?')[0], actor: actor?.role || 'MISSING', status: response.status, code: json.error?.code || null, payloadKeys: body ? Object.keys(body) : [] });
  return { status: response.status, ...json };
}
function ok(result, status = 200) { assert.equal(result.status, status, JSON.stringify(safe(result))); assert.equal(result.success, true); return result.data; }
async function create(admin, extra = {}) {
  const personalNumber = number(); const input = { personalNumber, displayName: label('Synthetic account'), role: 'ROOM_USER', scope: scope(), ...extra };
  const data = ok(await api(admin, 'POST', '/api/users', input), 201); return { ...data, personalNumber: input.personalNumber };
}
async function preview(admin, id) { return ok(await api(admin, 'GET', `/api/users/${id}/deletion-preview`)); }
async function remove(admin, id, confirmation = undefined) {
  const current = confirmation || await preview(admin, id);
  return api(admin, 'DELETE', `/api/users/${id}`, { confirmationToken: current.confirmationToken });
}
async function counts(id) {
  return withDb(async db => ({ users: await db.collection('users').countDocuments({ _id: new ObjectId(id) }), memberships: await db.collection('organizationMemberships').countDocuments({ userId: new ObjectId(id) }), activeAssignments: await db.collection('ticketAssignments').countDocuments({ userId: new ObjectId(id), isActive: true }), pendingRequests: await db.collection('accessRequests').countDocuments({ requesterUserId: new ObjectId(id), status: 'PENDING' }) }));
}
async function stage(name, operation) {
  if (process.env.USEROPS_STAGE && !name.includes(process.env.USEROPS_STAGE)) return;
  const started = Date.now(); process.stdout.write(`${new Date().toISOString()} START ${name}\n`);
  try { const data = await operation(); completedStages.push(name); record(`API-${name}`, { status: 'PASS', durationMs: Date.now() - started, evidenceType: 'REAL_HTTP_REAL_OWNED_REPLICA_SET', ...data }); process.stdout.write(`${new Date().toISOString()} PASS ${name}\n`); }
  catch (error) { record(`API-${name}-failure-${Date.now()}`, { status: 'FAIL', message: error.message, stack: error.stack }); throw error; }
}
async function main() {
  assert.ok(!audit.runId.endsWith('-before'), 'Candidate runtime required');
  const admin = { ...await login('990000005'), role: 'SUPER_ADMIN' };
  const manager = { ...await login('990000003'), role: 'ROOM_MANAGER' };
  const roomUser = { ...await login('990000002'), role: 'ROOM_USER' };
  await stage('creation-contract-atomicity', async () => {
    const options = ok(await api(admin, 'GET', '/api/users/options'));
    assert.equal(options.identity.personalNumberPattern, '^(?:[0-9]{7}|[0-9]{9})$');
    const cases = [];
    for (const value of ['', '123', '0001234567', '12345678', 'ABC1234', 'א001234']) {
      const displayName = label('Invalid synthetic account');
      const result = await api(admin, 'POST', '/api/users', { personalNumber: value, displayName, role: 'ROOM_USER', scope: scope() });
      assert.ok([400, 422].includes(result.status), JSON.stringify(result));
      assert.notEqual(result.error.code, 'IDENTITY_CLAIMS_INVALID');
      assert.equal(await withDb(db => db.collection('users').countDocuments({ displayName })), 0);
      cases.push({ shape: { length: value.length, numeric: /^[0-9]+$/.test(value) }, status: result.status, code: result.error.code });
    }
    const seven = await create(admin, { personalNumber: number(7), email: undefined });
    const nine = await create(admin, { personalNumber: number(9), email: 'synthetic@example.invalid' });
    for (const user of [seven, nine]) {
      const found = ok(await api(admin, 'GET', `/api/users?search=${encodeURIComponent(user.personalNumber)}`)); assert.equal(found.items.length, 1); assert.equal(found.items[0].id, user.id);
      assert.deepEqual(await counts(user.id), { users: 1, memberships: 1, activeAssignments: 0, pendingRequests: 0 });
    }
    const duplicate = await api(admin, 'POST', '/api/users', { personalNumber: seven.personalNumber, displayName: 'Duplicate synthetic', role: 'ROOM_USER', scope: scope() });
    assert.equal(duplicate.status, 409); assert.equal(duplicate.error.code, 'USER_ALREADY_EXISTS');
    const deniedDisplay = label('Outside scope');
    const denied = await api(manager, 'POST', '/api/users', { personalNumber: number(), displayName: deniedDisplay, role: 'ROOM_USER', scope: scope(runtime.ids.roomB) });
    assert.equal(denied.status, 403); assert.equal(await withDb(db => db.collection('users').countDocuments({ displayName: deniedDisplay })), 0);
    const unauthorized = await api(roomUser, 'POST', '/api/users', { personalNumber: number(), displayName: label('Disallowed actor'), role: 'ROOM_USER', scope: scope(runtime.ids.roomB) }); assert.equal(unauthorized.status, 403);
    const restrictedRole = await api(manager, 'POST', '/api/users', { personalNumber: number(), displayName: label('Disallowed role'), role: 'ROOM_MANAGER', scope: scope() }); assert.equal(restrictedRole.status, 403);
    const badEmail = await api(admin, 'POST', '/api/users', { personalNumber: number(), displayName: label('Invalid email'), email: 'bad email', role: 'ROOM_USER', scope: scope() }); assert.equal(badEmail.status, 400);
    const simultaneous = { personalNumber: number(), displayName: label('Concurrent create'), role: 'ROOM_USER', scope: scope() };
    const double = await Promise.all([api(admin, 'POST', '/api/users', simultaneous), api(admin, 'POST', '/api/users', simultaneous)]);
    assert.deepEqual(double.map(row => row.status).sort(), [201, 409]);
    const one = double.find(row => row.status === 201).data;
    assert.deepEqual(await counts(one.id), { users: 1, memberships: 1, activeAssignments: 0, pendingRequests: 0 });
    const missing = await api(null, 'POST', '/api/users', simultaneous); assert.equal(missing.status, 401); assert.equal(missing.error.code, 'AUTHENTICATION_REQUIRED');
    return { format: options.identity, invalidCases: cases, leadingZeroLengths: [7, 9], persistedIds: [seven.id, nine.id], duplicateStatus: duplicate.status, simultaneousStatuses: double.map(row => row.status), deniedCreationLeftNoUser: true, missingAuthenticationCode: missing.error.code };
  });
  await stage('delete-active-and-inactive', async () => {
    const active = await create(admin);
    const before = await counts(active.id); const result = ok(await remove(manager, active.id));
    assert.equal(result.deleted, true); assert.equal(result.userId, active.id);
    assert.deepEqual(await counts(active.id), { users: 0, memberships: 0, activeAssignments: 0, pendingRequests: 0 });
    assert.equal((await api(admin, 'GET', `/api/users/${active.id}`)).status, 404);
    const inactive = await create(admin); const updated = ok(await api(admin, 'PATCH', `/api/users/${inactive.id}`, { isActive: false }, inactive.version)); assert.equal(updated.isActive, false);
    ok(await remove(admin, inactive.id)); assert.equal((await counts(inactive.id)).users, 0);
    return { activeId: active.id, inactiveId: inactive.id, activeBefore: before, activeAfter: await counts(active.id), inactiveAfter: await counts(inactive.id), authorizedRoomManager: true };
  });
  await stage('delete-scope-protected-self-last-admin', async () => {
    const multi = await create(admin); ok(await api(admin, 'POST', `/api/users/${multi.id}/memberships`, { role: 'ROOM_USER', scope: scope(runtime.ids.roomB) }));
    const roomPreview = await api(manager, 'GET', `/api/users/${multi.id}/deletion-preview`); assert.equal(roomPreview.status, 403); assert.equal(roomPreview.error.code, 'USER_DELETE_SCOPE_FORBIDDEN');
    const valid = await preview(admin, multi.id);
    // Direct DELETE with another actor's confirmation must also reject; no reliance on hidden UI.
    const differentActor = await remove(manager, multi.id, valid); assert.equal(differentActor.status, 409);
    const forged = await api(manager, 'DELETE', `/api/users/${multi.id}`, { confirmationToken: 'malformed' }); assert.equal(forged.status, 409);
    const self = await api(manager, 'GET', `/api/users/${runtime.ids.users.roomManager}/deletion-preview`); assert.equal(self.error.code, 'USER_DELETE_SELF_FORBIDDEN');
    const protectedTarget = await api(manager, 'GET', `/api/users/${runtime.ids.users.superAdmin}/deletion-preview`); assert.equal(protectedTarget.status, 403);
    const protectedAsAdmin = await api(admin, 'GET', `/api/users/${runtime.ids.users.superAdmin}/deletion-preview`); assert.equal(protectedAsAdmin.error.code, 'USER_DELETE_SELF_FORBIDDEN');
    const protectedOther = await create(admin, { role: 'SUPER_ADMIN', scope: { scopeType: 'SYSTEM', scopeId: runtime.ids.system, systemId: runtime.ids.system } });
    const protectedDenied = await api(admin, 'GET', `/api/users/${protectedOther.id}/deletion-preview`); assert.equal(protectedDenied.error.code, 'USER_DELETE_PROTECTED');
    // A dedicated scope prevents other successful browser scenarios from adding
    // a replacement administrator to the seed room and invalidating this fixture.
    const soleRoom = ok(await api(admin, 'POST', `/api/sub-environments/${runtime.ids.subEnvironment}/rooms`, { name: label('Sole administrator scope'), requestId: randomUUID(), fieldCopies: [] }), 201);
    const soleAdmin = await create(admin, { role: 'ROOM_MANAGER', scope: scope(soleRoom.id) });
    const last = await api(admin, 'GET', `/api/users/${soleAdmin.id}/deletion-preview`); assert.equal(last.error.code, 'USER_DELETE_LAST_ADMIN');
    assert.equal((await counts(multi.id)).users, 1); assert.equal((await counts(protectedOther.id)).users, 1); assert.equal((await counts(soleAdmin.id)).users, 1);
    return { multiScopeId: multi.id, limitedScopeDenied: roomPreview.error.code, directActorBoundDelete: differentActor.error.code, malformedDelete: forged.error.code, selfDenied: self.error.code, protectedDenied: protectedDenied.error.code, lastAdministratorDenied: last.error.code, preserved: true };
  });
  await stage('stale-and-concurrent-deletion', async () => {
    const target = await create(admin); const initial = await preview(admin, target.id);
    ok(await api(admin, 'PATCH', `/api/users/${target.id}`, { displayName: label('Changed synthetic') }, target.version));
    const stale = await remove(admin, target.id, initial); assert.equal(stale.status, 409); assert.equal(stale.error.code, 'USER_DELETE_STALE_CONFIRMATION'); assert.equal((await counts(target.id)).users, 1);
    const beforeMembership = await preview(admin, target.id); ok(await api(admin, 'POST', `/api/users/${target.id}/memberships`, { role: 'ROOM_USER', scope: scope(runtime.ids.roomB) }));
    const staleMembership = await remove(admin, target.id, beforeMembership); assert.equal(staleMembership.status, 409);
    const fresh = await preview(admin, target.id); const double = await Promise.all([remove(admin, target.id, fresh), remove(admin, target.id, fresh)]);
    assert.equal(double.filter(row => row.status === 200).length, 2); assert.ok(double.every(row => row.data.deleted && row.data.userId === target.id)); assert.equal((await counts(target.id)).users, 0);
    // Last-admin check must be atomic for two different accounts in one authority scope.
    const room = ok(await api(admin, 'POST', `/api/sub-environments/${runtime.ids.subEnvironment}/rooms`, { name: label('Race authority'), requestId: randomUUID(), fieldCopies: [] }), 201);
    const a = await create(admin, { role: 'ROOM_MANAGER', scope: scope(room.id) }); const b = await create(admin, { role: 'ROOM_MANAGER', scope: scope(room.id) });
    const [pa, pb] = await Promise.all([preview(admin, a.id), preview(admin, b.id)]); const race = await Promise.all([remove(admin, a.id, pa), remove(admin, b.id, pb)]);
    assert.equal(race.filter(row => row.status === 200).length, 1); assert.equal(race.filter(row => row.error?.code === 'USER_DELETE_LAST_ADMIN').length, 1);
    assert.equal((await counts(a.id)).users + (await counts(b.id)).users, 1);
    return { staleProfile: stale.error.code, staleMembership: staleMembership.error.code, simultaneousSameTargetStatuses: double.map(row => row.status), lastAdminRace: race.map(row => ({ status: row.status, code: row.error?.code })), survivingAdministratorCount: 1 };
  });
  await stage('history-access-and-identity-reuse', async () => {
    const target = await create(admin); const actor = { ...await login(target.personalNumber), role: 'ROOM_USER_TARGET' };
    ok(await api(actor, 'GET', '/api/auth/me'));
    const settings = ok(await api(admin, 'GET', `/api/settings/rooms/${runtime.ids.roomA}`)); settings.value.general.userAssignmentEnabled = true; settings.value.general.automaticAssignmentEnabled = false;
    ok(await api(admin, 'PUT', `/api/settings/rooms/${runtime.ids.roomA}`, { value: settings.value }, settings.version));
    const ticket = ok(await api(actor, 'POST', '/api/tickets', { roomId: runtime.ids.roomA, subject: label('Preserved history'), description: 'Synthetic inquiry preserved after account deletion', priority: 'LOW', fieldValues: {} }), 201);
    const message = ok(await api(actor, 'POST', `/api/tickets/${ticket.id}/messages`, { clientMessageId: randomUUID(), content: 'Synthetic historical message survives account deletion' }), 201);
    const assignment = ok(await api(admin, 'PUT', `/api/tickets/${ticket.id}/assignees`, { assigneeIds: [target.id] }, ticket.version));
    const requestBody = { requestType: 'ADDITIONAL_ACCESS', requestedRole: 'ROOM_USER', requestedScopeType: 'ROOM', requestedScopeId: runtime.ids.roomB, systemId: runtime.ids.system, environmentId: runtime.ids.environment, subEnvironmentId: runtime.ids.subEnvironment, roomId: runtime.ids.roomB, reason: 'Synthetic pending request before deletion' };
    const pending = await api(actor, 'POST', '/api/access-requests', requestBody); ok(pending, 201);
    const before = await counts(target.id); assert.equal(before.activeAssignments, 1); assert.equal(before.pendingRequests, 1);
    const pre = await preview(admin, target.id); assert.equal(pre.counts.activeAssignments, 1); assert.equal(pre.counts.affectedTickets, 1); assert.equal(pre.counts.pendingAccessRequests, 1);
    ok(await remove(admin, target.id, pre)); const after = await counts(target.id); assert.deepEqual(after, { users: 0, memberships: 0, activeAssignments: 0, pendingRequests: 0 });
    const freshTicket = ok(await api(admin, 'GET', `/api/tickets/${ticket.id}`)); assert.deepEqual(freshTicket.activeAssigneeIds, []); assert.equal(freshTicket.creator.id, target.id);
    const messages = ok(await api(admin, 'GET', `/api/tickets/${ticket.id}/messages`)); assert.equal(messages.items.length, 1); assert.equal(messages.items[0].content, 'Synthetic historical message survives account deletion');
    const historicalAssignments = ok(await api(admin, 'GET', `/api/tickets/${ticket.id}/assignments`)); assert.ok(historicalAssignments.items.some(row => row.user.id === target.id && !row.isActive && row.endedReason === 'USER_DELETED'));
    const selector = ok(await api(admin, 'GET', `/api/tickets/${ticket.id}/assignable-users`)); assert.ok(!selector.items.some(row => row.id === target.id));
    const denied = await api(actor, 'GET', `/api/tickets/${ticket.id}/messages`); assert.ok([401, 403].includes(denied.status));
    const staleMe = await api(actor, 'GET', '/api/auth/me'); assert.ok([401, 403].includes(staleMe.status)); assert.equal((await counts(target.id)).users, 0);
    const refreshed = await fetch(`http://127.0.0.1:${runtime.ports.auth}/session/refresh`, { method: 'POST', headers: { 'content-type': 'application/json', origin: runtime.origin }, body: JSON.stringify({ sessionToken: actor.refresh }), signal: AbortSignal.timeout(8000) }); assert.equal(refreshed.status, 401);
    const recreated = await create(admin, { personalNumber: target.personalNumber }); assert.notEqual(recreated.id, target.id);
    assert.equal((await counts(recreated.id)).activeAssignments, 0);
    assert.equal(ok(await api(admin, 'GET', `/api/tickets/${ticket.id}`)).creator.id, target.id);
    assert.equal((await api(actor, 'GET', '/api/auth/me')).status, 401);
    const persisted = await withDb(async db => ({ ticketCount: await db.collection('tickets').countDocuments({ _id: new ObjectId(ticket.id) }), messageCount: await db.collection('ticketmessages').countDocuments({ ticketId: new ObjectId(ticket.id) }), historyCount: await db.collection('ticketHistory').countDocuments({ ticketId: new ObjectId(ticket.id) }), oldIdUserCount: await db.collection('users').countDocuments({ _id: new ObjectId(target.id) }) }));
    assert.equal(persisted.ticketCount, 1); assert.equal(persisted.messageCount, 1); assert.ok(persisted.historyCount >= 2);
    return { targetId: target.id, recreatedId: recreated.id, ticketId: ticket.id, before, after, persisted, historicalAuthor: messages.items[0].author, activeAssigneesAfter: freshTicket.activeAssigneeIds, existingSessionDenied: { status: denied.status, code: denied.error.code }, refreshStatus: refreshed.status, oldHistoryNotReconnected: true };
  });
  await stage('delete-versus-last-membership-revoke', async () => {
    const room = ok(await api(admin, 'POST', `/api/sub-environments/${runtime.ids.subEnvironment}/rooms`, { name: label('Mixed administrator race'), requestId: randomUUID(), fieldCopies: [] }), 201);
    const deleting = await create(admin, { role: 'ROOM_MANAGER', scope: scope(room.id) });
    const revoking = await create(admin, { role: 'ROOM_MANAGER', scope: scope(room.id) });
    const confirmation = await preview(admin, deleting.id);
    const race = await Promise.all([remove(admin, deleting.id, confirmation), api(admin, 'DELETE', `/api/users/${revoking.id}/memberships/${revoking.memberships[0].id}`, { reason: 'Synthetic concurrent membership removal' })]);
    assert.equal(race.filter(row => row.status === 200).length, 1, JSON.stringify(safe(race)));
    assert.equal(race.filter(row => row.status === 403).length, 1, JSON.stringify(safe(race)));
    const effectiveCount = await withDb(async db => {
      const memberships = await db.collection('organizationMemberships').find({ roomId: new ObjectId(room.id), role: 'ROOM_MANAGER', isActive: true }, { projection: { userId: 1 } }).toArray();
      return db.collection('users').countDocuments({ _id: { $in: memberships.map(row => row.userId) }, isActive: true });
    });
    assert.equal(effectiveCount, 1);
    return { roomId: room.id, operations: race.map((row,index) => ({ operation: index ? 'membership-revoke' : 'account-delete', status: row.status, code: row.error?.code })), effectiveAdministratorCountAfter: effectiveCount };
  });
  await stage('refresh-delete-race-and-missing-file-cleanup', async () => {
    const target = await create(admin); const actor = { ...await login(target.personalNumber), role: 'SYNTHETIC_TARGET' }; ok(await api(actor, 'GET', '/api/auth/me'));
    const sessionFile = path.join(runtime.temporary, 'local-app-data', 'Tamar', 'LocalAuth', 'local-auth-sessions-v1.json');
    assert.ok(path.resolve(sessionFile).startsWith(path.resolve(runtime.temporary) + path.sep));
    // Capture exactly one owned synthetic fixture in memory; never emit session data.
    const sessionState = JSON.parse(fs.readFileSync(sessionFile, 'utf8'));
    const fixtureSession = sessionState.sessions.find(row => row.personalNumber === target.personalNumber); assert.ok(fixtureSession);
    const refresh = async () => {
      const response = await fetch(`http://127.0.0.1:${runtime.ports.auth}/session/refresh`, { method: 'POST', headers: { 'content-type': 'application/json', origin: runtime.origin }, body: JSON.stringify({ sessionToken: actor.refresh }), signal: AbortSignal.timeout(8000) });
      return { status: response.status, body: await response.json() };
    };
    const confirmation = await preview(admin, target.id);
    const [deletion, refreshing] = await Promise.all([remove(admin, target.id, confirmation), refresh()]); ok(deletion);
    assert.ok([200, 401].includes(refreshing.status));
    if (refreshing.status === 200) { const denied = await api({ token: refreshing.body.accessToken, role: 'RACING_REFRESH' }, 'GET', '/api/auth/me'); assert.equal(denied.status, 401); assert.equal(denied.error.code, 'ACCOUNT_SESSION_REVOKED'); }
    // Model a crash before post-commit local-file cleanup by restoring ONLY that
    // fixture's obsolete credential. The durable Mongo cutoff must still reject it.
    const currentState = JSON.parse(fs.readFileSync(sessionFile, 'utf8'));
    currentState.sessions = currentState.sessions.filter(row => row.personalNumber !== target.personalNumber); currentState.sessions.push(fixtureSession);
    fs.writeFileSync(sessionFile, JSON.stringify(currentState));
    let after;
    try { after = await refresh(); assert.equal(after.status, 401); }
    finally { const clean = JSON.parse(fs.readFileSync(sessionFile, 'utf8')); clean.sessions = clean.sessions.filter(row => row.personalNumber !== target.personalNumber); fs.writeFileSync(sessionFile, JSON.stringify(clean)); }
    assert.equal((await counts(target.id)).users, 0);
    return { targetId: target.id, concurrentRefreshStatus: refreshing.status, restoredObsoleteFixtureRefreshStatus: after.status, mutationScope: 'one obsolete synthetic local credential in owned temporary runtime only', durableCutoffVerified: true, sessionValuesRecorded: false };
  });
}
main().then(() => { record(`API-SUMMARY-${Date.now()}`, { status: 'PASS', stageFilter: process.env.USEROPS_STAGE || null, completedStages, events }); process.stdout.write(`${completedStages.length} SELECTED REAL API STAGES PASSED\n`); }).catch(error => { record(`API-SUMMARY-failure-${Date.now()}`, { status: 'FAIL', stageFilter: process.env.USEROPS_STAGE || null, completedStages, events, message: error.message, stack: error.stack }); process.stderr.write(`${error.stack}\n`); process.exitCode = 1; });
