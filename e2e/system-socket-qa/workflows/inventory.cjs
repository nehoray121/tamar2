'use strict';
const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto');
const root = path.resolve(__dirname, '../../..');
const run = JSON.parse(fs.readFileSync(process.env.TAMAR_E2E_RUN_POINTER || path.join(__dirname, '../active-run.json')));
const sha = name => crypto.createHash('sha256').update(fs.readFileSync(path.join(root, name))).digest('hex');
const selected = [
    ['e2e/system-e2e-remediation/qa-connected.spec.cjs', ['JOURNEY-02', 'FORM-03-priority'], ['settings reload', 'inquiry creation', 'manual assignment', 'My Tasks', 'peer chat', 'pending transfer', 'destination acceptance', 'closure', 'exact KPI/CSV', 'historical identity retention']],
    ['e2e/system-e2e-remediation/hebrew-environments.spec.cjs', ['HEB-01'], ['Hebrew Environment A-B-C', 'one canonical storage ticket/message', 'ticketDirectory routing', 'nine Environment collections']],
    ['e2e/system-e2e-remediation/qa-ticket-transfers.spec.cjs', ['XFER-02', 'XFER-03', 'TICKET-05'], ['Room A-B-C automatic acceptance', 'pending cancellation', 'close/reopen', 'history', 'competing editors409']],
    ['e2e/system-e2e-remediation/qa-transfer-race.spec.cjs', ['XFER-05'], ['denied source acceptance', 'accept/cancel race', 'one atomic winner']],
    ['e2e/system-e2e-remediation/qa-board-paging.spec.cjs', ['BOARD-01'], ['sixteen tickets', 'search', 'full/partial pages', 'urgency', 'SLA', 'sort']],
    ['e2e/system-e2e-remediation/qa-board-actions.spec.cjs', ['BOARD-06', 'BOARD-07', 'BOARD-08'], ['categories create/rename/color/archive', 'shared pin', 'limited user category denial', 'filtered bulk selection']],
    ['e2e/system-e2e-remediation/qa-revalidation.spec.cjs', ['BOARD-PAGING-'], ['history/sent/received/my-task paging', 'exact identities after reload']],
    ['e2e/system-e2e-remediation/qa-dashboard.spec.cjs', ['DASH-01', 'DASH-02', 'DASH-04', 'DASH-05'], ['controlled exact KPIs', 'KPI preferences', 'period bars', 'donut/expanded views']],
    ['e2e/system-e2e-remediation/qa-dashboard-boundaries.spec.cjs', ['DASH-06', 'DASH-07', 'DASH-08'], ['workload threshold and deduplication', 'attention closed exclusion', 'room-isolated export']],
    ['e2e/full-system-acceptance/chart-matrix.spec.cjs', ['CURRENT-CHARTS-'], ['empty/one/two/many bars', 'chart pagination', 'ten categories', '390/1600 widths']],
    ['e2e/system-e2e-remediation/adapted-editor.spec.cjs', ['SET-02', 'SET-07', 'SET-08', 'SET-09', 'SET-15'], ['field settings and dependencies', 'preview no-write', 'failed save/manual retry', 'concurrent drafts', 'authorization API denial']],
    ['e2e/system-e2e-remediation/settings-extended.spec.cjs', ['SET-06', 'SET-10', 'SET-14'], ['explicit empty dependency mapping', 'layout save/reload', 'legacy link field validation']],
    ['e2e/system-e2e-remediation/qa-hierarchy-access.spec.cjs', ['HIER-01', 'HIER-02'], ['UI Environment/SubEnvironment/Room creation', 'fresh persisted reads']],
    ['e2e/system-e2e-remediation/qa-hierarchy-navigation.spec.cjs', ['HIER-04', 'HIER-05', 'HIER-06', 'HIER-07-capabilities'], ['navigation', 'search/selection', 'draft during hierarchy refresh', 'actual action availability']],
    ['e2e/system-e2e-remediation/sla-activation.spec.cjs', ['SLA-F03'], ['date/select policy', '08:00 Asia/Jerusalem', 'preview no-write', 'stale activation409', 'real300000ms worker', 'frozen closed snapshot']],
    ['e2e/system-e2e-remediation/sla-startup-catchup.spec.cjs', ['SLA-05-startup'], ['owned worker stop/start', 'startup catchup', 'no duplicate event after repeated restart']],
    ['e2e/system-e2e-remediation/sla-boundaries-lifecycle.spec.cjs', ['SLA-04', 'SLA-06'], ['warning/attention thresholds', 'transfer preserves SLA origin', 'closure freeze/reopen']],
    ['e2e/system-e2e-remediation/qa-chat-regression.spec.cjs', ['CHAT-02', 'CHAT-03-retry', 'CHAT-04', 'CHAT-07-capabilities'], ['peer edit/delete', 'lost-response idempotency', '55-message order', 'membership revocation', 'actual attachment capability']],
    ['e2e/system-socket-qa/workflows/field-copy-profile.spec.cjs', ['SYS-PERF-FIELD-COPY'], ['dedicated10/50/100/160Rooms', 'normal authenticated UI/API', 'first endpoint after restart', '5warm UI+5warm API each size', 'median/p95', 'source-copy UI/persistence']]
].map(([file, ids, coverage]) => ({ file, sha256: sha(file), ids, coverage, status: 'BLOCKED',
    blocker: 'Windows Application Control blocked owned mongod.exe launch; no approved isolated application runtime exists yet. Historical results are not current candidate PASS.' }));
const files = ['tamar-server/src/modules/organization/services/RoomFieldCopyService.js', 'tamar-server/src/shared/auth/authorization/ScopeResolver.js',
    'tamar-server/src/modules/organization/services/OrganizationIntegrityService.js', 'tamar-server/src/shared/auth/authorization/OrganizationHierarchyAuthorizationService.js',
    'tamar-server/src/infrastructure/database/modelFactory.js', 'tamar-server/src/api/routes/organizationHierarchy.routes.js', 'tamar-front/src/pages/HierarchyPage/RoomFieldCopyPicker.jsx'];
const result = { runId: run.runId, at: new Date().toISOString(), productionReadOnly: true, customerEmailExcluded: true,
    sourceFiles: files.map(file => ({ file, sha256: sha(file) })), selected,
    originalEvidence: { priorRoomCopyBrowserMedianMs: 15258, priorRoomCopyBrowserRangeMs: [14698,15776],
        source: 'artifacts/system-users-acceptance/20261011T080822138Z-fc6c173b/REPORT.md:137-139', reuseAsCurrentPass: false },
    sourceDiagnosis: { status: 'PASS', assertionScope: 'call multiplicity with real services and mocked repositories only', tests: 4, passed: 4, failed: 0, exitCode: 0,
        evidence: 'agents/system-field-copy-operation-count.json', command: 'node --test e2e/system-socket-qa/workflows/field-copy-operation-count.test.cjs',
        currentMeasuredLatency: null, confirmedProductionLatencyDefect: false },
    profiling: { status: 'BLOCKED', requiredEnvironment: 'Fresh isolated replica set + actual services + exclusive mutation/restart lease', sizes: [10,50,100,160],
        independentSystem: true, fixedActorRole: 'SUPER_ADMIN', iterationsPerSize: { firstEndpointAfterBackendRestart: 1, warmUi: 5, warmApi: 5 },
        instrumentation: 'e2e/system-socket-qa/workflows/field-copy-profile-preload.cjs', preloadEnv: { TAMAR_QA_PROFILE_ENABLE: '1', TAMAR_QA_PROFILE_OUTPUT: '<run>/agents/system-field-copy-backend.jsonl', TAMAR_QA_PROFILE_RESTART_ACTION: '<lead-owned backend restart action>' },
        queryPlans: 'e2e/system-socket-qa/workflows/field-copy-explain.cjs', measured: [],
        limitations: ['No current browser/API/backend latencies or Mongo counts/plans measured.', 'Cold means first endpoint after backend restart; OS/Mongo caches remain warm.', 'Inclusive service timers overlap; cannot add durations.', 'Small5-sample nearest-rank p95 equals maximum.', 'No latency acceptance threshold was supplied.', 'Opt-in instrumentation is not yet runtime validated.'] },
    focusedProposal: ['Resolve effective access once per request and validate all source Rooms against that one current authorization snapshot.',
        'Batch source lineages/settings using existing per-read-batch scope; preserve authorization, operational checks and registry boundaries.',
        'Compare new call/query counts and identical authorized source/field output at10/50/100/160 Rooms before and after a separately approved remediation.',
        'Use actual explain plans before proposing any index; do not assume index absence or fix latency by raising waits.'],
    coverageGaps: ['All current live connected system journeys blocked.', 'Field-copy real timings/query plans blocked.', 'SLA real cadence/restart blocked.', 'Native responsive system-surface visuals blocked.', 'CrossEnvironment event traces handled by Socket agent, not inferred from HEB-01 historical pass.'],
    exclusion: 'No SMTP connections, customer-email template/delivery/status/UNKNOWN/retry tests; ordinary ticket lifecycle only when runtime is approved.' };
fs.mkdirSync(path.join(run.output, 'agents'), { recursive: true });
fs.writeFileSync(path.join(run.output, 'agents/system-workflows-inventory.json'), JSON.stringify(result, null, 2), { flag: 'wx' });
console.log(JSON.stringify({ selectedFiles: selected.length, sourceHashes: files.length, productionChanges: 0, runtimeStatus: 'BLOCKED' }));
