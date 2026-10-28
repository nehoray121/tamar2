'use strict';
const h = require('./live-helpers.cjs');
const { test, expect, api, createTicket, attachTrace, ownedControl, enterRoom, navigate, runtime, record, authoritative } = h;

test('[SQA-SOCKET-RESTART] owned backend/socket restart and database interruption recover canonical state', async ({ page }) => {
  test.setTimeout(180000);
  // This destructive synthetic-runtime scenario requires the lead's exclusive
  // execution lease. Never targets a PID or connection supplied by the browser.
  expect(process.env.TAMAR_SOCKET_RUNTIME_CONTROL_LEASE, 'Lead-owned runtime control lease is required').toBe(h.audit.runId);
  const trace = attachTrace(page, 'restart-administrator'), actions = [];
  let mongoStopped = false;
  try {
    const f = await h.fixture(page), ticket = await createTicket(page, f.room.id, 'Restart persistence');
    await navigate(page, 'פניות פתוחות');
    await expect(page.getByTestId('board-item-row').filter({ hasText: ticket.ticketNumber })).toHaveCount(1);
    await expect.poll(() => trace.connected()).toBeGreaterThan(0);
    const previousConnections = trace.connected();
    actions.push(await ownedControl('restart-backend'));
    await expect.poll(() => trace.connected(), { timeout: 30000 }).toBeGreaterThan(previousConnections);
    const afterRestart = await authoritative(page, ticket);
    expect(afterRestart.fresh.version).toBe(ticket.version);
    actions.push({ action: 'backend-and-socket-restart', beforeVersion: ticket.version, canonical: afterRestart, independentSocketProcess: 'NOT_APPLICABLE: socket shares backend HTTP server' });
    actions.push(await ownedControl('stop-mongo')); mongoStopped = true;
    // Use fetch with a finite AbortSignal, preserve the actual transport/status
    // outcome, and require failure rather than a fabricated successful DB read.
    const outage = await page.evaluate(async id => {
      const { getAccessToken } = await import('/src/features/tickets/boards/api/authenticatedHttpClient.js');
      try {
        const response = await fetch(`/api/tickets/${id}`, { headers: { Authorization: `Bearer ${await getAccessToken()}` }, signal: AbortSignal.timeout(12000) });
        return { httpStatus: response.status };
      } catch (error) { return { transportError: error.name }; }
    }, ticket.id);
    expect(Boolean(outage.transportError) || outage.httpStatus >= 500).toBe(true);
    actions.push({ action: 'database-outage-authoritative-read', outcome: outage, expectedControlledFailure: true });
    actions.push(await ownedControl('start-mongo')); mongoStopped = false;
    await expect.poll(async () => (await api(page, `/api/tickets/${ticket.id}`)).ok, { timeout: 30000 }).toBe(true);
    const changed = await api(page, `/api/tickets/${ticket.id}`, 'PATCH', { subject: 'Persisted after database recovery' }, ticket.version); expect(changed.ok, JSON.stringify(changed)).toBe(true);
    await h.event(trace, 'ticket:updated', ticket.id);
    await page.reload(); await enterRoom(page, f.room.name); await navigate(page, 'פניות פתוחות');
    await expect(page.getByTestId('board-item-row').filter({ hasText: 'Persisted after database recovery' })).toHaveCount(1);
    actions.push({ action: 'database-recovery-write-reload', canonical: await authoritative(page, ticket) });
  } finally {
    if (mongoStopped) actions.push(await ownedControl('start-mongo'));
    record('SQA-SOCKET-RESTART', { actions, trace: trace.snapshot(), infrastructure: { runId: h.audit.runId, temporary: runtime.temporary }, noBusinessMutationOnReconnect: 'Version unchanged after restart; explicit recovery PATCH increases it once' });
  }
});
