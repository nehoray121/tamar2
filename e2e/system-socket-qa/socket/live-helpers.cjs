'use strict';
const { io } = require('../../../scripts/frontend-dependencies.cjs')('socket.io-client');
const { randomUUID } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const h = require('../../system-e2e-remediation/qa-fixtures.cjs');
const { attachTrace } = require('./trace.cjs');
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
const backendUrl = () => `http://127.0.0.1:${h.runtime.ports.backend}`;
async function currentToken(page) {
  return page.evaluate(async () => (await import('/src/features/tickets/boards/api/authenticatedHttpClient.js')).getAccessToken());
}
function probe(token, { auth = token ? { accessToken: token } : {}, query, reconnect = false } = {}) {
  const rows = [], socket = io(backendUrl(), {
    autoConnect: false, forceNew: true, transports: ['websocket'], reconnection: reconnect,
    reconnectionDelay: 500, reconnectionDelayMax: 1000, reconnectionAttempts: 12,
    timeout: 5000, auth, query, extraHeaders: { Origin: h.runtime.origin }
  });
  socket.onAny((event, data) => { if (!/email|notification/i.test(event)) rows.push({ ms: Date.now(), event, data }); });
  socket.on('disconnect', reason => rows.push({ ms: Date.now(), event: 'disconnect', reason }));
  socket.on('connect_error', error => rows.push({ ms: Date.now(), event: 'connect_error', error: error.message }));
  socket.on('connect', () => rows.push({ ms: Date.now(), event: 'connect', id: socket.id }));
  return { socket, rows, events: (name, id, since = 0) => rows.filter(row => row.event === name && (!id || row.data?.ticketId === id) && row.ms >= since) };
}
async function connect(p, shouldConnect = true) {
  const outcome = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(Error('Socket connection outcome not received within 7000ms')), 7000);
    const done = result => { clearTimeout(timer); p.socket.off('connect', success); p.socket.off('connect_error', failure); resolve(result); };
    const success = () => done({ connected: true });
    const failure = error => done({ connected: false, error: error.message });
    p.socket.once('connect', success); p.socket.once('connect_error', failure); p.socket.connect();
  });
  h.expect(outcome.connected, JSON.stringify(outcome)).toBe(shouldConnect);
  if (!shouldConnect) h.expect(outcome.error).toBe('AUTHENTICATION_REQUIRED');
  return outcome;
}
async function createTicket(page, roomId, label = 'Socket QA') {
  const result = await h.api(page, '/api/tickets', 'POST', { roomId, subject: `${label} ${randomUUID().slice(0, 8)}`, description: 'Synthetic socket audit; customer delivery disabled', priority: 'LOW', fieldValues: {}, clientRequestId: randomUUID() });
  h.expect(result.ok, JSON.stringify(result)).toBe(true); return result.data;
}
async function event(trace, name, ticketId, since = 0) {
  await h.expect.poll(() => trace.events(name, ticketId, since).length, { timeout: 10000 }).toBeGreaterThan(0);
  return trace.events(name, ticketId, since).at(-1);
}
async function authoritative(page, ticket) {
  const value = await h.persisted(page, ticket);
  h.expect(value.fresh.id).toBe(ticket.id);
  h.expect(value.fresh.version).toBe(value.db.version);
  h.expect(value.fresh.status).toBe(value.db.status);
  h.expect(value.fresh.currentRoomId).toBe(String(value.db.currentRoomId));
  return value;
}
async function ownedControl(action) {
  if (!['restart-backend', 'stop-mongo', 'start-mongo'].includes(action)) throw Error('Unsupported socket audit control');
  const owner = JSON.parse(fs.readFileSync(path.join(h.runtime.temporary, 'owner.json')));
  if (owner.runId !== h.audit.runId || owner.pid !== h.runtime.pid) throw Error('Runtime ownership mismatch');
  const id = randomUUID(), dir = path.join(h.runtime.temporary, 'audit-control');
  fs.writeFileSync(path.join(dir, `${id}.request.json`), JSON.stringify({ runId: h.audit.runId, id, action, requestedAt: new Date().toISOString() }), { flag: 'wx' });
  const response = path.join(dir, `${id}.response.json`), deadline = Date.now() + 30000;
  while (Date.now() < deadline) {
    if (fs.existsSync(response)) {
      const result = JSON.parse(fs.readFileSync(response));
      h.expect(result.runId).toBe(h.audit.runId); h.expect(result.id).toBe(id);
      h.expect(result.ok, JSON.stringify(result)).toBe(true); return result;
    }
    await pause(100);
  }
  throw Error(`Owned control ${action} did not acknowledge within 30s`);
}
module.exports = { ...h, pause, backendUrl, currentToken, probe, connect, createTicket, event, authoritative, attachTrace, ownedControl, randomUUID };
