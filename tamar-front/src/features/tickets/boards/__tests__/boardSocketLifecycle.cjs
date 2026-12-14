'use strict';
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { EventEmitter } = require('node:events');
const assert = require('node:assert/strict');
const test = require('node:test');
const root = (process.env.TAMAR_E2E_APP_ROOT && path.join(process.env.TAMAR_E2E_APP_ROOT, 'tamar-front')) || path.resolve(__dirname, '../../../../..');

// Executes the current production module in a deterministic dependency harness.
// Only ESM wiring and import.meta.env are rewritten; function bodies are intact.
function harness({ nativeMicrotasks = false, autoConnect = true } = {}) {
  const sockets = [], tasks = new Map(), microtasks = [], domEvents = [], domListeners = new Map();
  let taskId = 0, token = 'identity-A', tokenProvider = async () => token;
  class FakeSocket extends EventEmitter {
    constructor(options) { super(); this.options = options; this.connected = false; this.active = false; this.connectCalls = 0; this.disconnectCalls = 0; }
    connect() { this.connectCalls++; this.active = true; if (autoConnect) this.establish(); return this; }
    establish() { this.active = true; this.connected = true; super.emit('connect'); }
    disconnect() { this.disconnectCalls++; this.active = false; if (this.connected) { this.connected = false; super.emit('disconnect', 'io client disconnect'); } return this; }
    receive(name, payload) { super.emit(name, payload); }
  }
  const scope = {
    getApiBaseUrl: () => 'https://api.tamar.invalid',
    io: (_url, options) => { const s = new FakeSocket(options); sockets.push(s); return s; },
    // Explicit legacy bearer fixture. Personal-number transport is covered separately.
    usesWindowsRequestContext: () => false, getSocketAuthentication: async () => ({ accessToken: await tokenProvider() }),
    BOARD_TYPES: { OPEN: 'OPEN', CLOSED: 'CLOSED', EXTERNAL_SENT: 'EXTERNAL_SENT', EXTERNAL_RECEIVED: 'EXTERNAL_RECEIVED' },
    LOCAL_TRANSFER_RESOLVED_EVENT: 'tamar:transfer-resolved',
    setTimeout: callback => { tasks.set(++taskId, callback); return taskId; },
    clearTimeout: id => tasks.delete(id),
    queueMicrotask: nativeMicrotasks ? queueMicrotask : callback => microtasks.push(callback),
    window: {
      dispatchEvent: event => { domEvents.push(event); for (const fn of domListeners.get(event.type) || []) fn(event); },
      addEventListener: (name, fn) => { if (!domListeners.has(name)) domListeners.set(name, new Set()); domListeners.get(name).add(fn); },
      removeEventListener: (name, fn) => { domListeners.get(name)?.delete(fn); }
    },
    CustomEvent: class { constructor(type, options) { this.type = type; this.detail = options.detail; } },
    module: { exports: {} }
  };
  const original = fs.readFileSync(path.join(root, 'src/features/tickets/boards/realtime/boardSocket.js'), 'utf8');
  assert.equal((original.match(/^import /gm) || []).length, 5, 'Explicitly reviewed import boundary');
  const source = original.replace(/^import .*;\r?\n/gm, '').replaceAll('import.meta.env', '({})').replaceAll('export const ', 'const ');
  const names = [...original.matchAll(/export const (\w+)/g)].map(match => match[1]);
  vm.runInNewContext(source + `\nmodule.exports = {${names.join(',')}};`, scope, { filename: 'production-boardSocket.js' });
  return {
    api: scope.module.exports, sockets, tasks, domEvents, domListeners,
    dispatch: (type, detail) => scope.window.dispatchEvent(new scope.CustomEvent(type, { detail })),
    flush() { while (tasks.size) { const batch = [...tasks.values()]; tasks.clear(); batch.forEach(fn => fn()); } },
    flushMicrotasks() { while (microtasks.length) microtasks.shift()(); },
    token(value) { token = value; },
    tokenProvider(value) { tokenProvider = value; }
  };
}

test('100 mount/unmount cycles leave no business listeners or pending invalidation timers', () => {
  const h = harness(); let calls = 0;
  for (let i = 0; i < 100; i++) {
    const off = h.api.subscribeTicketChatRealtime({ ticketId: 'one', onInvalidate: () => calls++ });
    const socket = h.sockets.at(-1);
    socket.receive('chat:message-created', { ticketId: 'one', messageId: String(i) });
    off(); off(); h.flush();
    assert.equal(socket.listenerCount('chat:message-created'), 0);
    assert.equal(socket.listenerCount('chat:message-updated'), 0);
    assert.equal(socket.listenerCount('disconnect'), 0);
    assert.equal(socket.connected, false);
    assert.equal(socket.eventNames().length, 0);
  }
  assert.equal(calls, 0); assert.equal(h.sockets.length, 100); assert.equal(h.tasks.size, 0);
  assert.ok(h.sockets.every(socket => socket.connectCalls === 1 && socket.disconnectCalls === 1));
});

test('room dashboard combines workflow and assignment changes in one scoped refresh', () => {
  const h = harness(), changes = [];
  const off = h.api.subscribeRoomDashboardRealtime({ roomId: 'a', onInvalidate: event => changes.push(event.eventType) });
  const socket = h.sockets[0];
  socket.receive('assignment:updated', { currentRoomId: 'b' });
  h.flush(); assert.deepEqual(changes, []);
  socket.receive('ticket:updated', { currentRoomId: 'a' });
  socket.receive('assignment:updated', { currentRoomId: 'a' });
  h.flush(); assert.deepEqual(changes, ['assignment:updated']);
  socket.receive('transfer:accepted', { sourceRoomId: 'a', destinationRoomId: 'b' });
  h.flush(); assert.deepEqual(changes, ['assignment:updated', 'transfer:accepted']);
  socket.receive('ticket:closed', { currentRoomId: 'a' });
  off(); h.flush(); assert.equal(changes.length, 2);
});

test('a local transfer response invalidates only affected workflow boards and stops after disposal', () => {
  const h = harness(), changes = [];
  const watch = (roomId, boardType) => h.api.subscribeBoardRealtime({
    roomId, boardType, onInvalidate: () => changes.push(`${roomId}:${boardType}`)
  });
  watch('source', 'OPEN');
  watch('destination', 'EXTERNAL_RECEIVED');
  watch('destination', 'CLOSED');
  watch('other', 'OPEN');
  const payload = { eventType: 'transfer:cancelled', sourceRoomId: 'source', destinationRoomId: 'destination' };
  h.dispatch('tamar:transfer-resolved', payload);
  h.flush();
  assert.deepEqual(changes.sort(), ['destination:EXTERNAL_RECEIVED', 'source:OPEN']);
  h.api.closeBoardSocket();
  assert.equal(h.domListeners.get('tamar:transfer-resolved').size, 0);
  h.dispatch('tamar:transfer-resolved', payload);
  h.flush();
  assert.equal(changes.length, 2);
});

test('Intake invalidation is scoped and removes local listeners and queued events on logout', () => {
  const h = harness(), received = [];
  const off = h.api.subscribeItziRealtime({ roomId: 'a', environmentId: 'environment-a', onInvalidate: value => received.push(value) });
  const active = h.sockets[0];
  active.receive('itzi:changed', { roomId: 'foreign', environmentId: 'environment-a' }); h.flush();
  assert.equal(received.length, 0);
  active.receive('itzi:changed', { roomId: 'a', environmentId: 'environment-a', routingVersion: 2 }); h.flush();
  assert.equal(received.length, 1); assert.equal(received[0].routingVersion, 2);
  h.dispatch('tamar:itzi-invalidated', { environmentId: 'environment-b' }); assert.equal(received.length, 1);
  h.dispatch('tamar:itzi-invalidated', { environmentId: 'environment-a' }); assert.equal(received.length, 2);
  const oldLocal = [...h.domListeners.get('tamar:itzi-invalidated')][0];
  active.receive('itzi:changed', { roomId: 'a', environmentId: 'environment-a' });
  h.api.closeBoardSocket();
  oldLocal({ detail: { environmentId: 'environment-a' } }); h.flush();
  assert.equal(received.length, 2); assert.equal(h.domListeners.get('tamar:itzi-invalidated').size, 0);
  assert.equal(active.eventNames().length, 0); off();
});

test('Intake permission updates and reconnect cause an authoritative refresh without PII payloads', () => {
  const h = harness(), received = [];
  const off = h.api.subscribeItziRealtime({ roomId: 'a', onInvalidate: value => received.push(value) });
  const active = h.sockets[0];
  active.receive('permissions:updated', { userId: 'actor' }); h.flush();
  assert.equal(received.length, 1); assert.equal(received[0].eventType, 'permissions:updated');
  active.disconnect(); active.connect(); h.flush();
  assert.equal(received.length, 2); assert.equal(received[1].eventType, 'socket:reconnect');
  off(); assert.equal(h.tasks.size, 0);
});

test('shared socket stays connected until the final subscription leaves', () => {
  const h = harness();
  const one = h.api.subscribeBoardRealtime({ roomId: 'a', boardType: 'OPEN' });
  const two = h.api.subscribeTicketChatRealtime({ ticketId: 'one' });
  assert.equal(h.sockets.length, 1);
  one(); assert.equal(h.sockets[0].connected, true);
  two(); assert.equal(h.sockets[0].connected, false);
});

test('actual reconnect invalidates once while first connect does not duplicate REST initialization', () => {
  const h = harness(), received = [];
  const off = h.api.subscribeBoardRealtime({ roomId: 'a', boardType: 'OPEN', onInvalidate: reason => received.push(reason) });
  h.flush(); assert.deepEqual(received, []);
  h.sockets[0].disconnect(); h.sockets[0].connect(); h.flush();
  assert.deepEqual(received, ['socket:reconnect']);
  off();
});

test('rapid messages debounce to authoritative reload and foreign ticket events do not invalidate', () => {
  const h = harness(), received = [];
  const off = h.api.subscribeTicketChatRealtime({ ticketId: 'one', onInvalidate: data => received.push(data) });
  for (let i = 0; i < 25; i++) h.sockets[0].receive('chat:message-created', { ticketId: 'one', messageId: String(i) });
  h.sockets[0].receive('chat:message-created', { ticketId: 'foreign', messageId: 'secret' });
  h.flush(); assert.equal(received.length, 1); assert.equal(received[0].messageId, '24'); off();
});

test('changing room subscriptions removes old room callbacks and preserves the new scope', () => {
  const h = harness(), a = [], b = [];
  const one = h.api.subscribeBoardRealtime({ roomId: 'a', boardType: 'OPEN', onInvalidate: value => a.push(value) });
  one();
  const two = h.api.subscribeBoardRealtime({ roomId: 'b', boardType: 'OPEN', onInvalidate: value => b.push(value) });
  const current = h.sockets.at(-1);
  current.receive('ticket:created', { currentRoomId: 'a' });
  h.flush(); assert.deepEqual(a, []); assert.deepEqual(b, []);
  current.receive('ticket:created', { currentRoomId: 'b' });
  h.flush(); assert.deepEqual(b, ['ticket:created']); two();
});

test('explicit legacy bearer: logout closes listeners, next identity obtains its current token and expiry is deduplicated', async () => {
  const h = harness(); h.api.subscribeSystemRealtime({});
  const old = h.sockets[0];
  old.receive('auth:token-expired', { expiresAt: '2026-01-01T00:00:00Z' });
  old.receive('connect_error', Error('AUTHENTICATION_REQUIRED'));
  assert.equal(h.domEvents.length, 1);
  h.api.closeBoardSocket();
  assert.equal(old.eventNames().length, 0); assert.equal(old.connected, false);
  h.token('identity-B'); const off = h.api.subscribeSystemRealtime({});
  const next = h.sockets[1]; let auth;
  await next.options.auth(value => { auth = value; });
  assert.equal(auth.accessToken, 'identity-B');
  next.receive('auth:token-expired', {}); assert.equal(h.domEvents.length, 2); off();
});

test('permission refresh reconnects only with current subscribers and does not accumulate callbacks', () => {
  const h = harness(), values = [];
  const off = h.api.subscribeTicketChatRealtime({ ticketId: 'one', onInvalidate: value => values.push(value) });
  for (let i = 0; i < 10; i++) { h.api.refreshBoardSocketAccess(); h.flushMicrotasks(); h.flush(); }
  assert.equal(values.length, 10);
  assert.equal(h.sockets[0].listenerCount('chat:message-created'), 1);
  off(); const count = h.sockets[0].connectCalls;
  h.api.refreshBoardSocketAccess(); h.flushMicrotasks(); assert.equal(h.sockets[0].connectCalls, count);
});

test('queued permission refresh followed immediately by logout must not reconnect the discarded socket', async (t) => {
  const h = harness({ nativeMicrotasks: true }); h.api.subscribeSystemRealtime({});
  const discarded = h.sockets[0];
  h.api.refreshBoardSocketAccess(); h.api.closeBoardSocket();
  const callsAtClose = discarded.connectCalls; await Promise.resolve();
  t.diagnostic(JSON.stringify({ connectCallsAtClose: callsAtClose, connectCallsAfterNativeMicrotask: discarded.connectCalls, activeListeners: discarded.eventNames().length }));
  assert.equal(discarded.connectCalls, callsAtClose, 'A deferred refresh must not initiate any connection after closeBoardSocket');
  assert.equal(discarded.connected, false);
});

test('refresh with no subscriber never creates a socket or a connection', () => {
  const h = harness(); h.api.refreshBoardSocketAccess(); h.flushMicrotasks();
  assert.equal(h.sockets.length, 0);
});

test('final component unmount cancels queued refresh and all listeners', async () => {
  const h = harness({ nativeMicrotasks: true });
  const off = h.api.subscribeBoardRealtime({ roomId: 'a', boardType: 'OPEN' });
  const old = h.sockets[0]; h.api.refreshBoardSocketAccess(); off(); off();
  await Promise.resolve();
  assert.equal(old.connectCalls, 1); assert.equal(old.connected, false);
  assert.equal(old.eventNames().length, 0); assert.equal(h.tasks.size, 0);
});

test('old deferred connect and old unsubscribe cannot affect a replacement identity socket', async () => {
  const h = harness({ nativeMicrotasks: true }); const a = [], b = [];
  const oldOff = h.api.subscribeSystemRealtime({ onInvalidate: value => a.push(value) });
  const old = h.sockets[0]; h.api.refreshBoardSocketAccess(); h.api.closeBoardSocket();
  h.token('identity-B'); const newOff = h.api.subscribeSystemRealtime({ onInvalidate: value => b.push(value) });
  const next = h.sockets[1]; oldOff(); oldOff(); await Promise.resolve();
  assert.equal(old.connectCalls, 1); assert.equal(old.eventNames().length, 0);
  assert.equal(next.connectCalls, 1); assert.equal(next.disconnectCalls, 0);
  old.receive('dashboard:invalidate', {}); next.receive('dashboard:invalidate', { marker: 'B' }); h.flush();
  assert.equal(a.length, 0); assert.equal(b.length, 1);
  h.api.refreshBoardSocketAccess(); await Promise.resolve();
  assert.equal(next.connectCalls, 2); assert.equal(next.connected, true);
  newOff(); assert.equal(next.connected, false); assert.equal(next.eventNames().length, 0);
});

test('close cancels all debounce timers and previously captured business handlers', () => {
  const h = harness(); let calls = 0;
  const options = { onInvalidate: () => calls++, onPermissionsUpdated: () => calls++ };
  h.api.subscribeBoardRealtime({ ...options, roomId: 'r', boardType: 'OPEN' });
  h.api.subscribeTicketChatRealtime({ ...options, ticketId: 't' });
  h.api.subscribeAccessRequestRealtime(options);
  const old = h.sockets[0], retained = old.listeners('ticket:created')[0];
  old.receive('ticket:created', { currentRoomId: 'r' });
  old.receive('chat:message-created', { ticketId: 't' });
  old.receive('permissions:updated', { userId: 'identity-A' });
  assert.equal(h.tasks.size, 3);
  h.api.closeBoardSocket(); h.api.closeBoardSocket(); retained({ currentRoomId: 'r' }); h.flush();
  assert.equal(calls, 0); assert.equal(h.tasks.size, 0); assert.equal(old.eventNames().length, 0);
  assert.equal(old.disconnectCalls, 1);
});

for (const connected of [true, false]) {
  test(`token refresh while ${connected ? 'connected' : 'disconnected'} obtains the current token`, async () => {
    const h = harness(); const off = h.api.subscribeSystemRealtime({}); const active = h.sockets[0];
    const auth = [];
    await active.options.auth(value => auth.push(value.accessToken));
    if (!connected) active.disconnect();
    h.token('identity-A-refreshed'); h.api.refreshBoardSocketAccess(); h.flushMicrotasks();
    await active.options.auth(value => auth.push(value.accessToken));
    assert.deepEqual(auth, ['identity-A', 'identity-A-refreshed']);
    assert.equal(active.connectCalls, 2); assert.equal(active.connected, true);
    assert.equal(active.listenerCount('dashboard:invalidate'), 1); off();
  });
}

test('explicit legacy bearer: auth token completion after close never delivers credentials to the discarded handshake', async () => {
  const h = harness(); let resolveToken; let delivered = 0;
  h.tokenProvider(() => new Promise(resolve => { resolveToken = resolve; }));
  h.api.subscribeSystemRealtime({}); const old = h.sockets[0];
  const pending = old.options.auth(() => delivered++);
  h.api.closeBoardSocket(); h.tokenProvider(async () => 'identity-B');
  const off = h.api.subscribeSystemRealtime({});
  resolveToken('identity-A-obsolete'); await pending;
  assert.equal(delivered, 0); assert.equal(old.eventNames().length, 0);
  let nextToken; await h.sockets[1].options.auth(value => { nextToken = value.accessToken; });
  assert.equal(nextToken, 'identity-B'); off();
});

test('explicit legacy bearer: a pending old handshake cannot deliver an obsolete token after a newer refresh', async () => {
  const h = harness(); let resolveOld; let deliveries = [];
  h.api.subscribeSystemRealtime({}); const active = h.sockets[0];
  h.tokenProvider(() => new Promise(resolve => { resolveOld = resolve; }));
  const oldAuth = active.options.auth(value => deliveries.push(value.accessToken));
  h.tokenProvider(async () => 'fresh-token'); h.api.refreshBoardSocketAccess(); h.flushMicrotasks();
  await active.options.auth(value => deliveries.push(value.accessToken));
  resolveOld('expired-token'); await oldAuth;
  assert.deepEqual(deliveries, ['fresh-token']); h.api.closeBoardSocket();
});

test('pending auth rejection after logout is also discarded; active failure still rejects server authentication', async () => {
  const h = harness(); let rejectToken; const deliveries = [];
  h.api.subscribeSystemRealtime({}); const old = h.sockets[0];
  h.tokenProvider(() => new Promise((_resolve, reject) => { rejectToken = reject; }));
  const pending = old.options.auth(value => deliveries.push(value));
  h.api.closeBoardSocket(); rejectToken(Error('token unavailable')); await pending;
  assert.equal(deliveries.length, 0);
  h.tokenProvider(async () => { throw Error('token unavailable'); });
  h.api.subscribeSystemRealtime({}); await h.sockets[1].options.auth(value => deliveries.push(value));
  assert.equal(deliveries.length, 1); assert.deepEqual(Object.keys(deliveries[0]), []);
  h.api.closeBoardSocket();
});

test('retained old auth/error callbacks cannot disconnect or expire the new session', () => {
  const h = harness(); h.api.subscribeSystemRealtime({}); const old = h.sockets[0];
  const expired = old.listeners('auth:token-expired')[0], error = old.listeners('connect_error')[0];
  h.api.closeBoardSocket(); h.api.subscribeSystemRealtime({}); const next = h.sockets[1];
  expired({}); error(Error('AUTHENTICATION_REQUIRED'));
  assert.equal(next.connected, true); assert.equal(next.disconnectCalls, 0); assert.equal(h.domEvents.length, 0);
  h.api.closeBoardSocket();
});

test('several pending access refreshes coalesce to one valid connection attempt', () => {
  const h = harness(); h.api.subscribeSystemRealtime({});
  for (let i = 0; i < 20; i++) h.api.refreshBoardSocketAccess();
  h.flushMicrotasks();
  assert.equal(h.sockets[0].connectCalls, 2); assert.equal(h.sockets[0].listenerCount('dashboard:invalidate'), 1);
  h.api.closeBoardSocket();
});

test('Environment/Room switch leaves the shared shell subscribed and removes the old Room timer', () => {
  const h = harness(), a = [], b = [], shell = [];
  const shellOff = h.api.subscribeOrganizationRealtime({ onInvalidate: value => shell.push(value) });
  const first = h.api.subscribeBoardRealtime({ roomId: 'environment-A/room', boardType: 'OPEN', onInvalidate: value => a.push(value) });
  const active = h.sockets[0]; active.receive('ticket:created', { currentRoomId: 'environment-A/room' }); first();
  const second = h.api.subscribeBoardRealtime({ roomId: 'environment-B/room', boardType: 'OPEN', onInvalidate: value => b.push(value) });
  active.receive('ticket:created', { currentRoomId: 'environment-A/room' }); h.flush();
  assert.equal(a.length, 0); assert.equal(b.length, 0);
  active.receive('ticket:created', { currentRoomId: 'environment-B/room' });
  active.receive('organization:room-created', { environmentId: 'environment-B' }); h.flush();
  assert.deepEqual(b, ['ticket:created']); assert.equal(shell.length, 1); assert.equal(active.connectCalls, 1);
  second(); assert.equal(active.connected, true); shellOff(); assert.equal(active.eventNames().length, 0);
});

test('temporary backend unavailability preserves reconnect and canonical API invalidation callbacks', () => {
  const h = harness({ autoConnect: false }), states = [], invalidations = [];
  const off = h.api.subscribeSystemRealtime({ onConnectionChange: value => states.push(value), onInvalidate: value => invalidations.push(value) });
  const active = h.sockets[0];
  active.receive('connect_error', Error('transport unavailable'));
  assert.equal(h.domEvents.length, 0); assert.equal(active.options.reconnection, true);
  assert.equal(active.options.reconnectionAttempts, Infinity);
  active.establish(); h.flush(); assert.equal(invalidations.length, 0);
  for (let i = 0; i < 10; i++) { active.disconnect(); active.establish(); }
  assert.equal(invalidations.length, 10);
  assert.ok(invalidations.every(value => value.eventType === 'socket:reconnect'));
  assert.equal(active.listenerCount('dashboard:invalidate'), 1);
  assert.equal(states.at(-1), true); off(); assert.equal(active.eventNames().length, 0);
});

test('failed initial connection with a pending handshake is invalidated by last unsubscribe', async () => {
  const h = harness({ autoConnect: false }); let resolveToken; let deliveries = 0;
  h.tokenProvider(() => new Promise(resolve => { resolveToken = resolve; }));
  const off = h.api.subscribeSystemRealtime({}); const active = h.sockets[0];
  const pending = active.options.auth(() => deliveries++);
  off(); resolveToken('identity-A'); await pending; h.flushMicrotasks();
  assert.equal(deliveries, 0); assert.equal(active.connectCalls, 1); assert.equal(active.eventNames().length, 0);
  h.tokenProvider(async () => 'identity-A-new'); h.api.subscribeSystemRealtime({});
  assert.equal(h.sockets[1].connectCalls, 1); h.api.closeBoardSocket();
});

test('explicit legacy bearer: overlapping reconnect token lookups only deliver the latest attempt', async () => {
  const h = harness(); const deliveries = []; let resolveFirst;
  h.api.subscribeSystemRealtime({}); const active = h.sockets[0];
  h.tokenProvider(() => new Promise(resolve => { resolveFirst = resolve; }));
  const first = active.options.auth(value => deliveries.push(value.accessToken));
  h.tokenProvider(async () => 'latest-token');
  await active.options.auth(value => deliveries.push(value.accessToken));
  resolveFirst('older-token'); await first;
  assert.deepEqual(deliveries, ['latest-token']); h.api.closeBoardSocket();
});

// Run the actual AppShell component/effect bodies with explicit React/store
// boundaries. This proves effect disposal; it is not browser/DOM acceptance.
async function shellHarness() {
  const { build } = require('esbuild');
  const React = require('react');
  const h = harness(), domListeners = new Map(), effects = [], permissionRefreshes = [];
  let refreshCalls = 0, initializeCalls = 0, pendingInitialization = Promise.resolve();
  const state = {
    currentUser: { id: 'identity-A', provider: 'test', subject: 'subject-A' },
    authStatus: 'authenticated', authorizationStatus: 'AUTHORIZED', authRuntimeMode: 'organizational-sso',
    currentView: 'hierarchy', organizationHierarchy: { rooms: [] }, memberships: [], capabilities: {},
    initializeRuntimeContext: () => { initializeCalls++; return pendingInitialization; }
  };
  const useSessionStore = selector => selector(state);
  useSessionStore.getState = () => state;
  useSessionStore.subscribe = () => () => {};
  const mockReact = { ...React, useState: value => [value, () => {}], useMemo: fn => fn(), useEffect: fn => effects.push(fn), default: React };
  const mocks = {
    react: mockReact,
    'react-router-dom': { useSearchParams: () => [new URLSearchParams(), () => {}] },
    '../../features/auth/applicationAccess.js': await import('../../../auth/applicationAccess.js'),
    '../../store/session.store.js': { useSessionStore },
    '../../features/tickets/boards/realtime/useServerConnection.js': { useServerConnection: () => ({ api: 'ready', realtime: true }) },
    '../../features/tickets/boards/api/ticketPageCache.js': await import('../api/ticketPageCache.js'),
    '../../features/learning/learning.store.js': { useLearningStore: selector => selector({ tour: null }), clearGuidance() {} },
    '../../features/auth/runtimeAuthentication.js': { loadLocalAuthenticationUi: async () => null },
    '../../features/tickets/boards/realtime/boardSocket.js': {
      ...h.api,
      subscribeAccessRequestRealtime(options) {
        return h.api.subscribeAccessRequestRealtime({ ...options, onPermissionsUpdated(payload) {
          const pending = options.onPermissionsUpdated(payload);
          permissionRefreshes.push(pending);
          return pending;
        } });
      },
      refreshBoardSocketAccess() { refreshCalls++; h.api.refreshBoardSocketAccess(); }
    },
    '../../features/tickets/hooks/useExternalReceivedBadge.js': { useExternalReceivedBadge: () => 0 },
    '../../features/itzi/hooks/useItziAvailability.js': { useItziAvailability: () => ({ enabled: false, pendingCount: 0, error: null }) },
    '../../features/inquiries/hooks/useHierarchyDropdownPolish.js': { default: () => {} }
  };
  const output = await build({
    entryPoints: [path.join(root, 'src/components/layout/AppShell.jsx')],
    bundle: true, write: false, format: 'cjs', platform: 'node',
    plugins: [{ name: 'explicit-shell-test-boundaries', setup(builder) {
      builder.onResolve({ filter: /.*/ }, args => args.kind === 'entry-point' ? undefined : { path: args.path, external: true });
    } }]
  });
  const module = { exports: {} };
  vm.runInNewContext(output.outputFiles[0].text, {
    module, exports: module.exports,
    require: id => id === 'react' ? mockReact : (mocks[id]?.default || mocks[id] || (() => null)),
    document: { visibilityState: 'visible', addEventListener() {}, removeEventListener() {} },
    window: { setInterval() { return 1; }, clearInterval() {}, addEventListener: (name, fn) => domListeners.set(name, fn), removeEventListener: (name, fn) => { if (domListeners.get(name) === fn) domListeners.delete(name); } }
  });
  const takeEffects = () => effects.splice(0).map(fn => fn()).filter(fn => typeof fn === 'function');
  const render = () => {
    const element = module.exports.default();
    effects.length = 0; // Bootstrap effect belongs to the stable outer component.
    element.type();
    const cleanup = takeEffects();
    return { key: element.key, unmount: () => cleanup.forEach(fn => fn()) };
  };
  return { h, state, domListeners, render,
    settlePermissionRefreshes: () => Promise.all(permissionRefreshes),
    deferInitialization() { let resolve; pendingInitialization = new Promise(yes => { resolve = yes; }); return resolve; },
    get refreshCalls() { return refreshCalls; }, get initializeCalls() { return initializeCalls; }
  };
}

test('AppShell scopes the entire session subtree to canonical identity and re-subscribes after disposal', async () => {
  const s = await shellHarness(); const first = s.render(); const old = s.h.sockets[0];
  assert.equal(old.listenerCount('permissions:updated'), 1);
  const resolve = s.deferInitialization();
  old.receive('permissions:updated', { userId: 'identity-A' }); s.h.flush();
  assert.equal(s.initializeCalls, 1);
  first.unmount();
  s.state.currentUser = { id: 'identity-B', provider: 'test', subject: 'subject-B' };
  const second = s.render(); const next = s.h.sockets[1];
  assert.notEqual(first.key, second.key); assert.equal(old.eventNames().length, 0);
  assert.equal(next.listenerCount('permissions:updated'), 1); assert.equal(next.connected, true);
  resolve(); await s.settlePermissionRefreshes(); s.h.flushMicrotasks();
  assert.equal(s.refreshCalls, 0); assert.equal(next.connectCalls, 1);
  next.receive('permissions:updated', { userId: 'identity-A' }); s.h.flush();
  assert.equal(s.initializeCalls, 1, 'new handler must reject old identity payload');
  next.receive('permissions:updated', { userId: 'identity-B' }); s.h.flush(); await s.settlePermissionRefreshes(); s.h.flushMicrotasks();
  assert.equal(s.initializeCalls, 3, 'permission reconciliation and reconnect both reload canonical context');
  assert.equal(s.refreshCalls, 1); assert.equal(next.connectCalls, 2);
  second.unmount(); assert.equal(next.eventNames().length, 0);
});

test('explicit legacy bearer: AppShell removes the old auth expiry listener and suppresses pending refresh after unmount', async () => {
  const s = await shellHarness(); const first = s.render(); const resolve = s.deferInitialization();
  const pending = s.domListeners.get('tamar:socket-auth-expired')();
  first.unmount(); assert.equal(s.domListeners.size, 0);
  s.state.currentUser = { id: 'identity-B' }; const second = s.render();
  resolve(); await pending; s.h.flushMicrotasks();
  assert.equal(s.refreshCalls, 0); assert.equal(s.h.sockets[1].connectCalls, 1);
  second.unmount();
});
