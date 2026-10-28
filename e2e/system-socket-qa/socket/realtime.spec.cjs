'use strict';
const h = require('./live-helpers.cjs');
const { test, expect, api, login, enterRoom, navigate, record, runtime, attachTrace, createTicket, event, currentToken, probe, connect, authoritative, randomUUID, pause } = h;

test('[SQA-SOCKET-01] three normal browser identities, two Environments, committed inquiry/assignment/chat/status and revoke isolation', async ({ page, browser }) => {
  test.setTimeout(240000);
  const traceA = attachTrace(page, 'SUPER_ADMIN');
  const contexts = [], probes = [], traceRows = [], actions = [];
  let traceB, traceC;
  try {
    const f = await h.fixture(page, { assignment: true, users: ['ROOM_USER'] });
    const second = runtime.extra.graphs.find(g => g.systemId === runtime.ids.system && g.environmentId !== runtime.ids.environment);
    expect(second, 'Two Environment isolated fixture required').toBeTruthy();
    const c = await browser.newContext(), b = await browser.newContext(); contexts.push(c, b);
    const target = await b.newPage(), restricted = await c.newPage();
    traceB = attachTrace(target, 'ROOM_USER_E1'); traceC = attachTrace(restricted, 'ROOM_USER_E2');
    await login(target, f.users[0].number); await enterRoom(target, f.room.name); await navigate(target, 'פניות פתוחות');
    const extraUser = runtime.extra.users.find(u => u.role === 'ROOM_USER' && u.scope.environmentId === second.environmentId);
    await login(restricted, extraUser.personalNumber);
    await expect.poll(() => [traceA.connected(), traceB.connected(), traceC.connected()].every(Boolean)).toBe(true);
    const ticket = await createTicket(page, f.room.id);
    await event(traceA, 'ticket:created', ticket.id); await event(traceB, 'ticket:created', ticket.id);
    await expect(target.getByTestId('board-item-row').filter({ hasText: ticket.ticketNumber })).toHaveCount(1);
    expect(traceC.events('ticket:created', ticket.id)).toHaveLength(0);
    actions.push({ action: 'create', ticketId: ticket.id, expectedReceivers: ['SUPER_ADMIN', 'ROOM_USER_E1'], databaseAndApi: await authoritative(page, ticket) });
    const assigned = await api(page, `/api/tickets/${ticket.id}/assignees`, 'PUT', { assigneeIds: [f.users[0].id] }, ticket.version);
    expect(assigned.ok, JSON.stringify(assigned)).toBe(true);
    await event(traceB, 'assignment:updated', ticket.id);
    await navigate(target, 'המשימות שלי');
    await expect(target.getByTestId('board-item-row').filter({ hasText: ticket.ticketNumber })).toHaveCount(1);
    actions.push({ action: 'assign', databaseAndApi: await authoritative(page, ticket) });
    const modal = await h.openTicket(target, ticket, 'המשימות שלי');
    await modal.getByRole('button', { name: /צ׳אט|צ'אט/ }).click();
    await expect(target.getByTestId('ticket-chat-realtime-status')).toHaveAttribute('data-connected', 'true');
    const content = `socket-content-${randomUUID()}`;
    const sent = await api(page, `/api/tickets/${ticket.id}/messages`, 'POST', { content, clientMessageId: randomUUID() });
    expect(sent.ok, JSON.stringify(sent)).toBe(true);
    const message = sent.data.message;
    await event(traceB, 'chat:message-created', ticket.id);
    await expect(target.getByTestId('ticket-chat-message').filter({ hasText: content })).toHaveCount(1);
    const updated = await api(page, `/api/tickets/${ticket.id}/messages/${message.id}`, 'PATCH', { content: `${content}-edited` }, message.version);
    expect(updated.ok, JSON.stringify(updated)).toBe(true);
    await event(traceB, 'chat:message-updated', ticket.id);
    await expect(target.getByTestId('ticket-chat-message').filter({ hasText: `${content}-edited` })).toHaveCount(1);
    h.expectDenied(page, 'PATCH', `/api/tickets/${ticket.id}/messages/${message.id}`, 409, 'Controlled stale message version');
    const stale = await api(page, `/api/tickets/${ticket.id}/messages/${message.id}`, 'PATCH', { content: `${content}-stale` }, message.version);
    expect(stale.code).toBe('MESSAGE_VERSION_CONFLICT');
    for (let i = 0; i < 12; i++) {
      const value = await api(page, `/api/tickets/${ticket.id}/messages`, 'POST', { content: `${content}-burst-${i}`, clientMessageId: randomUUID() });
      expect(value.ok).toBe(true);
    }
    await expect(target.getByTestId('ticket-chat-message').filter({ hasText: `${content}-burst-` })).toHaveCount(12);
    const messages = await h.dbRead('ticketmessages', { ticketId: new h.ObjectId(ticket.id) }, { content: 1, version: 1, authorUserId: 1, createdAt: 1 });
    expect(messages).toHaveLength(13); expect(messages.find(m => String(m._id) === message.id).version).toBe(2);
    actions.push({ action: 'chat-create-edit-conflict-burst', messages });
    let fresh = (await api(page, `/api/tickets/${ticket.id}`)).data;
    for (let i = 0; i < 2; i++) {
      const closed = await api(page, `/api/tickets/${ticket.id}/close`, 'POST', { closureSummary: 'Synthetic socket close' }, fresh.version); expect(closed.ok, JSON.stringify(closed)).toBe(true);
      await event(traceB, 'ticket:closed', ticket.id);
      const reopened = await api(page, `/api/tickets/${ticket.id}/reopen`, 'POST', {}, closed.data.version); expect(reopened.ok, JSON.stringify(reopened)).toBe(true);
      fresh = reopened.data; await event(traceB, 'ticket:reopened', ticket.id);
    }
    actions.push({ action: 'two-close-reopen-cycles', databaseAndApi: await authoritative(page, ticket) });
    const inE2 = await createTicket(page, second.rooms[0].id, 'Other Environment');
    await event(traceA, 'ticket:created', inE2.id); await event(traceC, 'ticket:created', inE2.id);
    expect(traceB.events('ticket:created', inE2.id)).toHaveLength(0);
    h.expectDenied(target, 'GET', `/api/tickets/${inE2.id}`, 404, 'Room user cannot read unrelated Environment ticket');
    expect((await api(target, `/api/tickets/${inE2.id}`)).status).toBe(404);
    const p = probe(await currentToken(target)); probes.push(p); await connect(p);
    const own = (await api(page, `/api/users/${f.users[0].id}`)).data;
    const membership = own.memberships.find(m => m.roomId === f.room.id);
    const removed = await api(page, `/api/users/${own.id}/memberships/${membership.id}`, 'DELETE'); expect(removed.ok, JSON.stringify(removed)).toBe(true);
    const revokedAt = Date.now();
    p.socket.emit('join-room', `room:${f.room.id}`); p.socket.emit('subscribe', { roomId: f.room.id, environmentId: runtime.ids.environment, userId: runtime.ids.users.superAdmin });
    const postRevoke = await createTicket(page, f.room.id, 'After revoke');
    await event(traceA, 'ticket:created', postRevoke.id); await pause(1000);
    expect(p.events('ticket:created', postRevoke.id, revokedAt)).toHaveLength(0);
    expect(traceB.events('ticket:created', postRevoke.id, revokedAt)).toHaveLength(0);
    h.expectDenied(target, 'GET', `/api/tickets/${ticket.id}`, 403, 'Existing session after last membership removal');
    expect((await api(target, `/api/tickets/${ticket.id}`)).status).toBe(403);
    const retained = await h.dbRead('ticketmessages', { ticketId: new h.ObjectId(ticket.id) }, { content: 1, version: 1 }); expect(retained).toHaveLength(13);
    await page.reload(); await enterRoom(page, f.room.name); await h.openTicket(page, ticket);
    actions.push({ action: 'revoke-and-forged-resubscribe', userId: own.id, revokedAt, protectedFutureEvents: 0, retainedHistory: retained, databaseAndApi: await authoritative(page, ticket) });
    for (const trace of [traceA, traceB, traceC]) {
      for (const row of trace.rows.filter(r => r.kind === 'event' && /^(ticket:|chat:|assignment:|transfer:)/.test(r.event))) {
        expect(Object.keys(row.data)).not.toEqual(expect.arrayContaining(['accessToken']));
        expect(JSON.stringify(row.data)).not.toContain(content);
      }
    }
  } finally {
    traceRows.push(...[traceA, traceB, traceC].filter(Boolean).map(t => t.snapshot()));
    record('SQA-SOCKET-01', { actions, traces: traceRows, probes: probes.map(p => p.rows), contract: 'Event invalidation followed by authoritative API/DB; no exactly-once transport guarantee asserted' });
    probes.forEach(p => p.socket.close()); for (const context of contexts) await context.close();
  }
});

test('[SQA-SOCKET-02] missing/forged auth, untrusted scope claims and account deletion across existing plus fresh sockets', async ({ page, browser }) => {
  test.setTimeout(120000);
  const probes = [], results = [];
  let context;
  try {
    const f = await h.fixture(page, { users: ['ROOM_USER'] });
    context = await browser.newContext(); const target = await context.newPage(); await login(target, f.users[0].number);
    const token = await currentToken(target);
    for (const auth of [{}, { accessToken: 'invalid.token.value' }, { personalNumber: f.users[0].number, role: 'SUPER_ADMIN', roomId: f.room.id }]) {
      const p = probe(null, { auth }); probes.push(p); results.push({ kind: Object.keys(auth), ...(await connect(p, false)) }); p.socket.close();
    }
    const valid = probe(token, { auth: { accessToken: token, role: 'SUPER_ADMIN', roomId: runtime.ids.roomB, environmentId: 'forged', userId: runtime.ids.users.superAdmin } }); probes.push(valid); await connect(valid);
    valid.socket.emit('join-room', `room:${runtime.ids.roomB}`);
    const foreign = await createTicket(page, runtime.ids.roomB, 'Forged channel target');
    await pause(1000); expect(valid.events('ticket:created', foreign.id)).toHaveLength(0);
    const allowed = await createTicket(page, f.room.id, 'Allowed channel control'); await event(valid, 'ticket:created', allowed.id);
    const preview = await api(page, `/api/users/${f.users[0].id}/deletion-preview`); expect(preview.ok).toBe(true);
    const deleted = await api(page, `/api/users/${f.users[0].id}`, 'DELETE', { confirmationToken: preview.data.confirmationToken }); expect(deleted.ok, JSON.stringify(deleted)).toBe(true);
    await expect.poll(() => valid.socket.connected).toBe(false);
    const stale = probe(token); probes.push(stale); await connect(stale, false);
    const denied = await fetch(`${h.backendUrl()}/api/tickets/${allowed.id}`, { headers: { Authorization: `Bearer ${token}` } });
    const body = await denied.json(); expect(denied.status).toBe(401); expect(body.error?.code || body.code).toBe('ACCOUNT_SESSION_REVOKED');
    const db = await h.dbRead('users', { _id: new h.ObjectId(f.users[0].id) }, { displayName: 1 }); expect(db).toHaveLength(0);
    results.push({ action: 'delete', userId: f.users[0].id, existingDisconnected: true, freshSocketDenied: true, protectedHttpStatus: denied.status, canonicalUserRows: db.length });
  } finally { record('SQA-SOCKET-02', { results, traces: probes.map(p => p.rows), expiredSignedToken: 'Separate real signed fixture integration suite; this test does not call malformed JWT expired' }); probes.forEach(p => p.socket.close()); await context?.close(); }
});

test('[SQA-SOCKET-03] browser offline reconnect, repeated navigation, separate tab and logout identity switch', async ({ page, browser }) => {
  test.setTimeout(180000); const trace = attachTrace(page, 'administrator-app'); const rows = [];
  const f = await h.fixture(page, { users: ['ROOM_USER'] }); const ticket = await createTicket(page, f.room.id);
  const peerContext = await browser.newContext(), peer = await peerContext.newPage(); const peerTrace = attachTrace(peer, 'room-user-app');
  try {
    await login(peer, f.users[0].number); await enterRoom(peer, f.room.name); await navigate(peer, 'פניות פתוחות');
    await expect.poll(() => peerTrace.connected()).toBeGreaterThan(0);
    const before = peerTrace.connected(); await peerContext.setOffline(true);
    await expect.poll(() => peerTrace.closed()).toBeGreaterThan(0);
    const latest = await api(page, `/api/tickets/${ticket.id}`, 'PATCH', { subject: `During outage ${randomUUID()}` }, ticket.version); expect(latest.ok, JSON.stringify(latest)).toBe(true);
    await peerContext.setOffline(false);
    await expect.poll(() => peerTrace.connected(), { timeout: 20000 }).toBeGreaterThan(before);
    await expect(peer.getByTestId('board-item-row').filter({ hasText: latest.data.subject })).toHaveCount(1);
    rows.push({ action: 'offline-change-reconnect', canonical: await authoritative(peer, ticket), connections: peerTrace.connected() });
    for (let i = 0; i < 5; i++) {
      await peer.getByRole('button', { name: 'חזרה לבחירת חדרים', exact: true }).click(); await enterRoom(peer, f.room.name); await navigate(peer, 'פניות פתוחות');
      await expect(peer.getByTestId('board-item-row').filter({ hasText: ticket.ticketNumber })).toHaveCount(1);
    }
    const tab = await peerContext.newPage(), tabTrace = attachTrace(tab, 'same-session-second-tab'); await tab.goto(runtime.origin); await enterRoom(tab, f.room.name);
    await expect.poll(() => tabTrace.connected()).toBeGreaterThan(0);
    const next = await createTicket(page, f.room.id, 'After reconnect cycles');
    await event(peerTrace, 'ticket:created', next.id); await event(tabTrace, 'ticket:created', next.id);
    await peer.reload(); await enterRoom(peer, f.room.name); expect((await api(peer, `/api/tickets/${next.id}`)).ok).toBe(true);
    await peer.getByRole('button', { name: 'איפוס התחברות מקומית', exact: true }).click();
    await expect(peer.locator('input[name="local-development-personal-number"]')).toBeVisible();
    const closedAt = Date.now(); const second = runtime.extra.users.find(u => u.role === 'ROOM_USER' && u.scope.systemId === runtime.ids.system && u.scope.environmentId !== runtime.ids.environment);
    await login(peer, second.personalNumber); const secret = await createTicket(page, f.room.id, 'After identity switch');
    await event(trace, 'ticket:created', secret.id); await pause(1000);
    expect(peerTrace.events('ticket:created', secret.id, closedAt)).toHaveLength(0);
    rows.push({ action: 'second-tab-reload-logout-switch', formerUserId: f.users[0].id, nextUserId: second.id, unauthorizedFutureEvents: 0, tabTrace: tabTrace.snapshot() });
  } finally { await peerContext.setOffline(false).catch(() => {}); record('SQA-SOCKET-03', { rows, traces: [trace.snapshot(), peerTrace.snapshot()], warningsMustBeReviewedSeparately: true }); await peerContext.close(); }
});

for (const count of [10, 25, 50]) test(`[SQA-SOCKET-LOAD-${count}] bounded simultaneous normal-token clients and reconnect burst`, async ({ page }) => {
  test.setTimeout(120000); const clients = [], measurements = [];
  try {
    const f = await h.fixture(page); const token = await currentToken(page);
    for (let i = 0; i < count; i++) clients.push(probe(token));
    const start = Date.now(); await Promise.all(clients.map(p => connect(p))); const connectMs = Date.now() - start;
    let ticket = await createTicket(page, f.room.id, `${count} bounded clients`);
    for (const client of clients) await event(client, 'ticket:created', ticket.id);
    for (let i = 0; i < 5; i++) {
      const started = Date.now(); const result = await api(page, `/api/tickets/${ticket.id}`, 'PATCH', { subject: `load-${count}-update-${i}` }, ticket.version); expect(result.ok, JSON.stringify(result)).toBe(true); ticket = result.data;
      await expect.poll(() => clients.filter(p => p.events('ticket:updated', ticket.id, started).some(e => e.data.version === ticket.version)).length).toBe(count);
      const latencies = clients.map(p => p.events('ticket:updated', ticket.id, started).find(e => e.data.version === ticket.version).ms - started).sort((a, b) => a - b);
      measurements.push({ version: ticket.version, receivedClients: count, missing: 0, duplicateFrames: clients.reduce((sum, p) => sum + Math.max(0, p.events('ticket:updated', ticket.id, started).filter(e => e.data.version === ticket.version).length - 1), 0), requestStartToEventMs: { min: latencies[0], p50: latencies[Math.floor((count - 1) * .5)], p95: latencies[Math.ceil((count - 1) * .95)], max: latencies.at(-1) } });
    }
    clients.forEach(p => p.socket.disconnect()); await Promise.all(clients.map(p => connect(p)));
    const after = await createTicket(page, f.room.id, 'After bounded reconnect burst'); for (const client of clients) await event(client, 'ticket:created', after.id);
    const canonical = await authoritative(page, ticket); expect(canonical.db.version).toBe(6);
    measurements.push({ connectMs, successfulConnections: count, reconnectSuccessful: count, canonical, loadType: 'Socket.IO transport clients reuse normal browser-issued token; not 50 browser renderers', serverCpuMemory: 'Collected by lead runtime process sampler when available; no fabricated measurements' });
  } finally { record(`SQA-SOCKET-LOAD-${count}`, { measurements, clients: clients.map(p => p.rows), latencySlaDefined: false }); clients.forEach(p => p.socket.close()); }
});
