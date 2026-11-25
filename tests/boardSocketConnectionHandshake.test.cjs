'use strict';
const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
const http = require('node:http'), net = require('node:net');
const assert = require('node:assert/strict');
const { test } = require('node:test');
const root = process.env.TAMAR_E2E_APP_ROOT || path.resolve(__dirname, '..');
const { io: realIo } = require(path.join(root, 'tamar-front/node_modules/socket.io-client'));
const { Server } = require(path.join(root, 'tamar-server/node_modules/socket.io'));
const modulePath = path.join(root, 'tamar-front/src/features/tickets/boards/realtime/boardSocket.js');
const original = fs.readFileSync(modulePath, 'utf8');
assert.equal((original.match(/^import /gm) || []).length, 5);
const localTransferEvent = fs.readFileSync(path.join(root, 'tamar-front/src/features/tickets/boards/realtime/localTransferResolution.js'), 'utf8')
  .match(/export const LOCAL_TRANSFER_RESOLVED_EVENT = '([^']+)'/)[1];
const source = original.replace(/^import .*;\r?\n/gm, '').replaceAll('import.meta.env', '({})').replaceAll('export const ', 'const ');
const names = [...original.matchAll(/export const (\w+)/g)].map(match => match[1]);
const ports = new Set(), connect = net.Socket.prototype.connect;
net.Socket.prototype.connect = function (...args) {
  const first = Array.isArray(args[0]) ? args[0][0] : args[0];
  const options = typeof first === 'object' ? first : { port: first, host: args[1] };
  assert.ok(options.host === '127.0.0.1' && ports.has(Number(options.port)), 'Only this test’s currently owned loopback server may connect');
  return Reflect.apply(connect, this, args);
};
const deferred = () => { let resolve; const promise = new Promise(yes => { resolve = yes; }); return { promise, resolve }; };
async function bound(promise, label) {
  let timer;
  try { return await Promise.race([promise, new Promise((_, reject) => { timer = setTimeout(() => reject(Error(label + ' timed out')), 3000); })]); }
  finally { clearTimeout(timer); }
}
async function fixture({ holdAck = false, manualMicrotasks = false, tokenProvider = async () => 'synthetic-transport-token' } = {}) {
  const server = http.createServer((_req, response) => { response.writeHead(404); response.end(); });
  const io = new Server(server, { transports: ['websocket'], serveClient: false, connectTimeout: 3000 });
  const stats = { connects: 0, registrations: 0, connectCalls: 0, authCalls: 0, closeReasons: [] };
  const microtasks = [], unsubs = [], engines = new Set();
  let pendingAck = null, holdNext = holdAck, registered = deferred(), connected = deferred(), client, api, port;
  io.engine.on('connection', engine => {
    engines.add(engine);
    const write = engine.write;
    engine.write = function (packet, ...rest) {
      if (holdNext && typeof packet === 'string' && packet.startsWith('0{')) {
        holdNext = false; pendingAck = () => Reflect.apply(write, engine, [packet, ...rest]); return this;
      }
      return Reflect.apply(write, this, [packet, ...rest]);
    };
    engine.on('message', packet => { if (typeof packet === 'string' && packet.startsWith('0{')) stats.connects++; });
    engine.on('close', reason => { engines.delete(engine); stats.closeReasons.push(reason); });
  });
  io.on('connection', socket => { stats.registrations++; assert.ok(socket.client.nsps.has('/')); registered.resolve(socket); });
  try {
  await bound(new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); }), 'Owned listener');
  port = server.address().port; ports.add(port);
  const scope = {
    getApiBaseUrl: () => 'http://127.0.0.1:' + port,
    io: (_url, options) => {
      client = realIo('http://127.0.0.1:' + port, options);
      const originalConnect = client.connect;
      client.connect = function (...args) { stats.connectCalls++; return Reflect.apply(originalConnect, this, args); };
      client.on('connect', () => connected.resolve());
      return client;
    },
    getSocketAuthentication: async () => { stats.authCalls++; return { accessToken: await tokenProvider() }; },
    BOARD_TYPES: { OPEN: 'OPEN', CLOSED: 'CLOSED', EXTERNAL_SENT: 'EXTERNAL_SENT', EXTERNAL_RECEIVED: 'EXTERNAL_RECEIVED' },
    setTimeout, clearTimeout, queueMicrotask: manualMicrotasks ? callback => microtasks.push(callback) : queueMicrotask,
    LOCAL_TRANSFER_RESOLVED_EVENT: localTransferEvent,
    window: new EventTarget(), CustomEvent: class extends Event { constructor(type) { super(type); } }, module: { exports: {} }
  };
  vm.runInNewContext(source + '\nmodule.exports={' + names.join(',') + '};', scope, { filename: modulePath, timeout: 1000 });
  api = scope.module.exports;
  return {
    api, stats, get client() { return client; },
    subscribe(onInvalidate = () => {}) { const off = api.subscribeSystemRealtime({ onInvalidate }); unsubs.push(off); return off; },
    registered: () => bound(registered.promise, 'Real namespace registration'),
    connected: () => bound(connected.promise, 'Client connection'),
    releaseAck() { assert.equal(typeof pendingAck, 'function'); const send = pendingAck; pendingAck = null; send(); },
    nextConnection(hold = false) { registered = deferred(); connected = deferred(); holdNext = hold; },
    flushMicrotasks() { while (microtasks.length) microtasks.shift()(); },
    dropTransport() { assert.equal(engines.size, 1); [...engines][0].close(); },
    async close() {
      try { unsubs.forEach(off => off()); api.closeBoardSocket(); client?.disconnect(); await bound(new Promise(resolve => io.close(resolve)), 'Owned Socket.IO cleanup'); }
      finally { ports.delete(port); assert.equal(server.listening, false); assert.equal(!!client?.active, false); assert.equal(!!client?.connected, false); }
    }
  };
  } catch (error) {
    try { api?.closeBoardSocket(); client?.disconnect(); await bound(new Promise(resolve => io.close(resolve)), 'Setup failure cleanup'); }
    finally { if (port) ports.delete(port); assert.equal(server.listening, false); }
    throw error;
  }
}

test('staggered subscribers share one real namespace handshake while its ACK is delayed', async () => {
  const f = await fixture({ holdAck: true }); let invalidations = 0;
  try {
    f.subscribe(() => invalidations++); await f.registered();
    assert.equal(f.client.active, true); assert.equal(f.client.connected, false); assert.equal(f.client.io._readyState, 'open');
    f.subscribe(() => invalidations++);
    assert.equal(f.stats.connectCalls, 1, 'Adding a subscriber must not call connect during the pending handshake');
    f.releaseAck(); await f.connected();
    assert.equal(f.stats.connects, 1); assert.equal(f.stats.registrations, 1); assert.equal(f.stats.authCalls, 1);
    assert.deepEqual(f.stats.closeReasons, []); assert.equal(invalidations, 0);
  } finally { await f.close(); }
});

test('automatic transport reconnect remains active and refreshes prior subscribers exactly once', async () => {
  const f = await fixture(); let oldInvalidations = 0, newInvalidations = 0;
  try {
    f.subscribe(() => oldInvalidations++); await f.connected(); f.nextConnection();
    const disconnected = new Promise(resolve => f.client.once('disconnect', resolve));
    f.dropTransport(); await bound(disconnected, 'Real transport disconnect');
    assert.equal(f.client.active, true); assert.equal(f.client.connected, false);
    f.subscribe(() => newInvalidations++); assert.equal(f.stats.connectCalls, 1);
    await f.connected(); assert.equal(f.stats.connects, 2); assert.equal(f.stats.registrations, 2);
    assert.equal(oldInvalidations, 1); assert.equal(newInvalidations, 0);
  } finally { await f.close(); }
});

test('queued auth refresh cannot reconnect a socket already started by a new subscriber', async () => {
  // Only queue scheduling and first ACK timing are controlled; real client/server
  // and unchanged production function bodies handle all connection transitions.
  const f = await fixture({ manualMicrotasks: true }); let invalidations = 0;
  try {
    f.subscribe(() => invalidations++); await f.connected(); f.nextConnection(true);
    f.api.refreshBoardSocketAccess(); assert.equal(f.client.active, false);
    f.subscribe(); await f.registered();
    assert.equal(f.client.active, true); assert.equal(f.client.connected, false);
    f.flushMicrotasks(); assert.equal(f.stats.connectCalls, 2, 'Queued refresh must not repeat the subscriber’s pending connect');
    f.releaseAck(); await f.connected();
    assert.equal(f.stats.connects, 2); assert.equal(f.stats.registrations, 2); assert.equal(f.stats.authCalls, 2); assert.equal(invalidations, 1);
  } finally { await f.close(); }
});

test('last unsubscribe fences a late token result before it can send a real CONNECT', async () => {
  const token = deferred(), requested = deferred();
  const f = await fixture({ tokenProvider: () => { requested.resolve(); return token.promise; } });
  try {
    const off = f.subscribe(); await bound(requested.promise, 'Token lookup');
    off(); assert.equal(f.client.active, false); assert.equal(f.client.connected, false);
    token.resolve('late-synthetic-token'); await Promise.resolve(); await Promise.resolve();
    assert.equal(f.stats.connects, 0); assert.equal(f.stats.registrations, 0);
    for (const event of ['connect', 'disconnect', 'connect_error', 'dashboard:invalidate']) assert.equal(f.client.hasListeners(event), false);
  } finally { await f.close(); }
});
