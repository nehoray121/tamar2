'use strict';
const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto');
const root = path.resolve(__dirname, '../../..');
const run = JSON.parse(fs.readFileSync(path.join(__dirname, '../active-run.json')));
const inventory = JSON.parse(fs.readFileSync(path.join(run.output, 'agents/socket-source-inventory.json')));
const sourceDrift = inventory.sourceHashes.filter(row => crypto.createHash('sha256').update(fs.readFileSync(path.join(root, row.file))).digest('hex') !== row.sha256);
const scenario = (id, coverage) => ({ id, status: 'BLOCKED', execution: 'NOT_RUN', coveragePlanned: coverage, actualEvents: null, databaseState: null, reloadState: null, reason: 'Disposable MongoDB launch denied by Windows Application Control; no lead execution lease or real app runtime. No fallback to regular MongoDB.' });
const findings = [{
  id: 'SOCKET-F01', severity: 'P2', status: 'FAIL', evidenceLevel: 'Confirmed production-module cleanup behavior with deterministic dependency harness and native queueMicrotask; end-to-end reachability/impact unverified',
  title: 'Deferred permission refresh can initiate an orphan connection attempt after socket cleanup',
  file: 'tamar-front/src/features/tickets/boards/realtime/boardSocket.js', lines: [563, 573, 577, 583],
  reproduction: ['Subscribe using subscribeSystemRealtime({}).', 'Call refreshBoardSocketAccess(): it disconnects the active socket and queues its connect().', 'Before the queued callback runs, call closeBoardSocket(): removes listeners, disconnects and resets module socket/counters.', 'Allow native microtasks to run. The captured old socket still receives connect(); observed calls change from1 at close to2 afterwards.'],
  expected: 'No connection attempt by a discarded socket after closeBoardSocket.',
  actual: 'The deferred closure holds activeSocket and invokes activeSocket.connect() without checking that it is still the current instance or has live subscribers.',
  impact: 'Potential orphan transport attempt and lifecycle/resource cleanup defect during permission refresh overlapping logout/unmount. This test does not demonstrate a successful authenticated connection, protected event reception or data leak.',
  reachabilityLimit: 'The exact async UI/logout ordering was not reproduced in a browser; local logout normally clears its token provider, which may cause the orphan attempt to be rejected. Do not report this as an authorization bypass.',
  reproductionCommand: 'node --test e2e/system-socket-qa/socket/client-lifecycle.unit.test.cjs',
  evidence: ['logs/socket-focused-unit-first.log', 'logs/socket-client-native-microtask-confirmation.log'],
  proposal: 'Invalidate queued refresh callbacks on cleanup; at callback execution require the same current socket/generation and subscribers >0 before connect. Keep a regression for refresh→close and refresh→last-unsubscribe. Await explicit approval before changing production code.',
  productionFixed: false
}];
const result = {
  runId: run.runId, recordedAt: new Date().toISOString(), scope: 'Socket source inventory, no-DB focused tests, live test authoring', status: 'PARTIAL',
  productionFilesEdited: [], regularDatabaseTouched: false, customerEmailTested: false, smtpStartedOrConnected: false,
  sourceInventory: 'agents/socket-source-inventory.json', sourceFilesVerifiedUnchanged: inventory.sourceHashes.length, sourceDrift,
  executed: [
    { name: 'first focused socket unit run', command: inventory.execution.focusedUnitFirst.command, log: 'logs/socket-focused-unit-first.log', code: 1, tests: 24, pass: 23, fail: 1, databaseUsed: false, realBrowserUsed: false },
    { name: 'native microtask confirmation', command: 'node --test e2e/system-socket-qa/socket/client-lifecycle.unit.test.cjs', log: 'logs/socket-client-native-microtask-confirmation.log', code: 1, tests: 8, pass: 7, fail: 1, overlaps: 'All8 cases already appear in first24 run; do not add totals.', databaseUsed: false, realBrowserUsed: false }
  ],
  uniqueFocusedCounts: { tests: 24, pass: 23, fail: 1, note: '16 existing cases also appear in lead socket-focused stage. Unique totals across those runs remain24.' },
  findings,
  scenarios: [
    scenario('SQA-SOCKET-01', 'Three simultaneous normal browser identities; two Environments; inquiry create→assignment→chat create/edit/conflict/burst→close/reopen→membership revoke→forged subscribe, captured authorized and restricted frames, DB/API/UI reload.'),
    scenario('SQA-SOCKET-02', 'Missing/forged tokens and untrusted scope claims; successful control channel; permanent deletion disconnects current probe, rejects reconnect and old-token HTTP; canonical user absent.'),
    scenario('SQA-SOCKET-03', 'Actual browser offline change/reconnect; five Room navigation cycles; additional browser tab; browser reload; logout and identity switch; forbidden future Room events.'),
    ...[10,25,50].map(count => scenario(`SQA-SOCKET-LOAD-${count}`, `${count} bounded Socket.IO clients using a normal browser-issued token; five updates with received/missing/duplicate-frame and p50/p95 latency counters; reconnect burst; canonical version/DB checks. Transport clients, not browser renderer concurrency.`)),
    scenario('SQA-SOCKET-RESTART', 'Lead lease-controlled restart of shared backend/socket process and disposable Mongo interruption/recovery; version unchanged on reconnect; explicit write then DB/API/UI reload.'),
    scenario('existing-DB-socket-integration', 'phase2b-socket integration (12 tests), p1-realtime-revocation integration (10 expanded tests), phase7av-ticket-messages-realtime integration (3 tests): valid/invalid/signed expiry auth, role/scope revocation and restoration, active sessions and fail-closed denial, content-free message events/idempotency.')
  ],
  lifecycleCoverage: [
    { area: 'Server authorization room calculation, fail-closed lookup, concurrent refresh/handshake fencing', status: 'PASS', level: 'Unit only, actual source functions with dependency doubles' },
    { area: 'Client listener cleanup over100 mounts, singleton reference counting, room/ticket filtering, debounce, ordinary reconnect/auth reset', status: 'PASS', level: 'Unit only, production module body in dependency harness' },
    { area: 'Refresh queued before cleanup', status: 'FAIL', level: 'Native microtask module reproduction, UI context unverified' },
    { area: 'Normal authenticated browser/server connection/reconnect and isolation', status: 'BLOCKED', level: 'No real runtime started' },
    { area: 'Independent socket-only process restart', status: 'NOT_APPLICABLE', level: 'Current Socket.IO server is in backend process; backend restart would restart both' },
    { area: 'Socket load, actual latency, CPU/memory, durable canonical recovery after outages', status: 'BLOCKED', level: 'No measurements available; no SLA invented' }
  ],
  excludedOrRemaining: inventory.omissions,
  files: fs.readdirSync(__dirname).filter(name => /\.(cjs|json)$/.test(name)).map(name => ({ file: `e2e/system-socket-qa/socket/${name}`, sha256: crypto.createHash('sha256').update(fs.readFileSync(path.join(__dirname,name))).digest('hex') }))
};
if (sourceDrift.length) throw Error('Inspected production source changed before results freeze');
const destination = path.join(run.output, 'agents/socket-results.json');
fs.writeFileSync(destination, JSON.stringify(result, null, 2), { flag: 'wx' });
console.log(JSON.stringify({ artifact: destination, status: result.status, focusedTests: result.uniqueFocusedCounts, realScenariosBlocked: result.scenarios.length, sourceDrift: sourceDrift.length }));
