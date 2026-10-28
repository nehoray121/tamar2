// Full acceptance entry point. One frozen working-tree candidate; no reduced profile.
const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto'), { spawn } = require('node:child_process'), net = require('node:net');
const { runCommand, stopOwnedChild, boundedTail, alive, scrub, within } = require('./supervision.cjs');
const root = path.resolve(__dirname, '../..');
const options = process.argv.slice(2);
if (options.some(value => value === '--visual-followup' || value.startsWith('--grep'))) throw Error('Final revalidation requires the complete suite; reduced profiles are refused');
const outputAt = options.indexOf('--output');
if (options.length && (outputAt !== 0 || options.length !== 2 || !options[1])) throw Error('Supported option: --output <new run directory>');
const generatedId = new Date().toISOString().replace(/[-:.]/g, '') + '-' + crypto.randomUUID().slice(0, 8);
const output = path.resolve(outputAt >= 0 ? options[outputAt + 1] : path.join(root, 'artifacts/system-e2e-revalidation', generatedId));
const runId = path.basename(output);
if (!/^[a-zA-Z0-9_-]+$/.test(runId)) throw Error('Run directory name must contain only letters, digits, _ or -');
for (const name of ['CANDIDATE.json', 'RUN-RESULT.json', 'stages.jsonl', 'SELECTED-TESTS.json']) if (fs.existsSync(path.join(output, name))) throw Error(`Refusing to overwrite prior run evidence: ${name}`);
for (const directory of ['private', 'logs', 'screenshots', 'assertions', 'attempts', 'diagnostics', 'delegation']) fs.mkdirSync(path.join(output, directory), { recursive: true });
const pointer = path.join(output, 'private/run.json');
fs.writeFileSync(pointer, JSON.stringify({ runId, output }, null, 2));
const env = { ...process.env, TAMAR_E2E_RUN_POINTER: pointer }; delete env.TAMAR_E2E_APP_ROOT; delete env.TAMAR_VIS_REPRO; delete env.TAMAR_E2E_ENUMERATE;
const positive = (key, defaultMs) => { const value = Number(process.env[key] || defaultMs); if (!Number.isFinite(value) || value < 1000 || value > 86400000) throw Error(`${key} must be 1000..86400000 milliseconds`); return value; };
const budgets = { enumerate: positive('TAMAR_E2E_ENUMERATE_MS', 60000), startup: positive('TAMAR_E2E_RUNTIME_STARTUP_MS', 120000), frontend: positive('TAMAR_E2E_FRONTEND_MS', 180000),
    server: positive('TAMAR_E2E_SERVER_MS', 360000), serverExtra: positive('TAMAR_E2E_SERVER_EXTRA_MS', 360000), focused: positive('TAMAR_E2E_FOCUSED_MS', 180000), harness: positive('TAMAR_E2E_HARNESS_MS', 90000), build: positive('TAMAR_E2E_BUILD_MS', 90000), preview: positive('TAMAR_E2E_PREVIEW_MS', 30000),
    browser: positive('TAMAR_E2E_BROWSER_MS', 3600000), cleanup: positive('TAMAR_E2E_CLEANUP_MS', 60000), overall: positive('TAMAR_E2E_OVERALL_MS', 4800000), ordinaryInactivity: positive('TAMAR_E2E_INACTIVITY_MS', 90000), browserInactivity: positive('TAMAR_E2E_BROWSER_INACTIVITY_MS', 480000) };
const now = () => new Date().toISOString(), delay = ms => new Promise(resolve => setTimeout(resolve, ms));
const append = (file, value) => fs.appendFileSync(path.join(output, file), JSON.stringify(value) + '\n');
const write = (file, value) => fs.writeFileSync(path.join(output, file), JSON.stringify(value, null, 2));
const aborter = new AbortController(), services = [], stages = []; let rt, candidate, firstFailureCode = 0, currentStage = 'planning', finished = false;
const runStartedMs = Date.now(), overallDeadline = runStartedMs + budgets.overall;
const progress = value => { const record = { runId, at: now(), elapsedRunMs: Date.now() - runStartedMs, completedStages: stages.length, remainingStages: Math.max(0, 11 - stages.length), ...value }; append('progress.jsonl', record); console.log(JSON.stringify(record)); };
const cancel = reason => { if (!aborter.signal.aborted) aborter.abort(new Error(reason)); };
process.once('SIGINT', () => cancel('User SIGINT cancellation')); process.once('SIGTERM', () => cancel('User SIGTERM cancellation'));
let lastOverallTick = Date.now();
const overallTimer = setInterval(() => {
    const at = Date.now(), gap = at - lastOverallTick; lastOverallTick = at;
    if (gap > 60000) progress({ kind: 'host-interruption', stage: currentStage, observedTimerGapMs: gap, classification: 'POSSIBLE_SLEEP_RESUME_OR_SUPERVISOR_STARVATION' });
    if (at >= overallDeadline - budgets.cleanup) cancel('Absolute overall work deadline reached; remaining budget reserved for owned cleanup');
    if (fs.existsSync(path.join(output, 'private/CANCEL'))) cancel('User cancellation file observed');
}, 500);
function hashFiles(directories, individual = []) {
    const result = {}, add = file => { result[path.relative(root, file).replaceAll('\\', '/')] = crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex'); };
    const visit = directory => { if (!fs.existsSync(directory)) return; for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
        if (['node_modules', '.git', 'dist', 'test-results', 'playwright-report', '.cache', '__pycache__'].includes(entry.name) || entry.name.endsWith('.pyc')) continue;
        const file = path.join(directory, entry.name);
        if (entry.isDirectory()) visit(file); else if (!/^(active-run|before-run)\.json$/.test(entry.name) && !entry.name.startsWith('.env')) add(file);
    } };
    directories.forEach(directory => visit(path.join(root, directory)));
    individual.forEach(file => { if (fs.existsSync(path.join(root, file))) add(path.join(root, file)); });
    return Object.fromEntries(Object.entries(result).sort(([a], [b]) => a.localeCompare(b)));
}
function hashes() {
    return hashFiles(['tamar-front/src', 'tamar-server/src', 'tamar-server/tests', 'tamar-server/scripts', 'tests', 'e2e', 'scripts'],
        fs.readdirSync(root).filter(name => /^(package(-lock)?\.json|.*(?:config|\.config)\.[cm]?[jt]s|(?:js|ts)config.*\.json|index\.html)$/.test(name)).concat(['tamar-server/package.json', 'tamar-server/package-lock.json']));
}
function distHashes() {
    const result = {}, visit = directory => { if (!fs.existsSync(directory)) return; for (const entry of fs.readdirSync(directory, { withFileTypes: true })) { const file = path.join(directory, entry.name); if (entry.isDirectory()) visit(file); else result[path.relative(root, file).replaceAll('\\', '/')] = crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex'); } };
    visit(path.join(root, 'tamar-front/dist')); return Object.fromEntries(Object.entries(result).sort(([a], [b]) => a.localeCompare(b)));
}
function saveStage(result) {
    stages.push(result); append('stages.jsonl', result); append('attempts/commands.jsonl', result);
    if (result.status !== 'PASS' && !firstFailureCode) firstFailureCode = result.code || 1;
    if (result.diagnostics) write(`diagnostics/${result.label}.json`, result.diagnostics);
    if (['TIMED_OUT', 'INTERRUPTED'].includes(result.status)) append('timeouts.jsonl', result);
}
function browserProgress() { try { return JSON.parse(fs.readFileSync(path.join(output, 'private/browser-progress.json'))); } catch { return null; } }
async function step(label, args, deadlineMs, { cwd = root, extra = {}, inactivityMs = budgets.ordinaryInactivity } = {}) {
    if (aborter.signal.aborted) throw aborter.signal.reason;
    currentStage = label;
    const result = await runCommand({ label, args, cwd, env: { ...env, ...extra }, logPath: path.join(output, 'logs', `${label}.log`), deadlineMs,
        inactivityMs: Math.min(inactivityMs, deadlineMs), signal: aborter.signal, onProgress: progress, getProgress: label === 'integrated-browser' ? browserProgress : () => null });
    saveStage(result);
    if (['TIMED_OUT', 'INTERRUPTED'].includes(result.status)) throw Error(`${label}: ${result.status}: ${result.reason}`);
    return result.status === 'PASS';
}
function startService(label, args) {
    const logPath = path.join(output, 'logs', `${label}.log`), stream = fs.createWriteStream(logPath, { flags: 'wx' }), startedAt = now();
    const child = spawn(process.execPath, args, { cwd: root, env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe', 'ipc'] }); child._tamarOwnedStartMs = Date.parse(startedAt);
    child.stdout.pipe(stream, { end: false }); child.stderr.pipe(stream, { end: false });
    const service = { label, child, stream, command: { executable: process.execPath, args, cwd: root }, logPath, startedAt, lastMeaningful: Date.now() };
    const outputProgress = chunk => { if (String(chunk).trim()) service.lastMeaningful = Date.now(); };
    child.stdout.on('data', outputProgress); child.stderr.on('data', outputProgress);
    child.on('error', error => { service.error = error.message; });
    services.push(service); progress({ kind: 'service-launched', stage: label, pid: child.pid, startedAt, logPath }); return service;
}
async function ready(service, deadlineMs, check) {
    const started = Date.now(), label = `${service.label}-startup`; currentStage = label; let heartbeat = started, status = 'PASS', reason = null;
    try {
        while (true) {
            if (aborter.signal.aborted) throw aborter.signal.reason;
            if (!alive(service.child) || service.error) throw Error(service.error || `${service.label} exited before readiness`);
            if (Date.now() - started >= deadlineMs) { status = 'TIMED_OUT'; throw Error('Absolute startup deadline exceeded'); }
            if (await check()) break;
            if (Date.now() - heartbeat >= 30000) {
                heartbeat = Date.now(); progress({ kind: 'supervisor-heartbeat', stage: label, pid: service.child.pid, elapsedMs: Date.now() - started,
                    lastMeaningfulProgressAt: new Date(service.lastMeaningful).toISOString(), lastMeaningfulAgeMs: Date.now() - service.lastMeaningful, currentScenario: null, completed: 0, remaining: 1 });
            }
            await delay(250);
        }
    } catch (error) { reason = error.message; if (status !== 'TIMED_OUT') status = aborter.signal.aborted ? 'INTERRUPTED' : 'FAIL'; }
    const result = { label, command: service.command, pid: service.child.pid, startedAt: new Date(started).toISOString(), endedAt: now(), durationMs: Date.now() - started,
        deadlineMs, logPath: service.logPath, status, code: status === 'PASS' ? 0 : status === 'TIMED_OUT' ? 124 : status === 'INTERRUPTED' ? 130 : 1, reason,
        ...(status !== 'PASS' ? { diagnostics: { logTail: boundedTail(service.logPath), limitBytes: 32768 } } : {}) };
    saveStage(result); progress({ kind: 'service-readiness', ...result }); if (status !== 'PASS') throw Error(`${label}: ${reason}`);
}
const focused = ['tamar-front/src/features/inquiries/__tests__/inquiryRemediation.test.js', 'tamar-front/src/features/inquiries/__tests__/inquiryRemediationComponents.test.js', 'tamar-front/src/features/inquiries/__tests__/fieldInputAudit.test.js', 'tamar-front/src/features/tickets/chat/__tests__/ticketChatEditRegression.test.js', 'tamar-front/src/features/sla/__tests__/sla-settings-card.v2.test.cjs', 'tamar-front/src/features/sla/__tests__/sla-contracts.v1.test.js', 'tamar-server/tests/sla-core.v1.test.cjs', 'tamar-front/src/features/settings/__tests__/fieldEditorDraft.test.js', 'tamar-front/src/features/settings/__tests__/autosaveAcceptance.test.js', 'tamar-front/src/features/settings/__tests__/templateContentReview.test.js', 'tamar-front/src/features/inquiries/__tests__/personalNumberInput.test.js', 'tamar-front/src/features/inquiries/__tests__/draftAutosaver.test.js', 'tests/typed-fields.test.js', 'tamar-server/tests/ticket-description.unit.test.cjs',
    'tamar-front/src/features/settings/__tests__/settingsContentFill.v4aq.test.cjs', 'tamar-front/src/features/settings/__tests__/settingsContentFit.v4ap.test.cjs', 'tamar-front/src/features/superAdmin/__tests__/metricPresentation.test.js', 'tamar-front/src/features/tickets/boards/__tests__/externalPriority.v4ao.test.js', 'tamar-front/src/features/tickets/__tests__/closureSummary.test.js', 'tamar-front/src/features/tickets/__tests__/inquiryView.v1.test.js', 'tamar-front/src/features/tickets/__tests__/reopenInquiryArchitecture.test.js', 'tamar-front/tests/settings-dashboard-ui.v1.test.cjs', 'tamar-front/tests/product-contracts.test.js', 'tests/dashboard-sla-chart.v2.test.cjs'];
const browserArgs = ['node_modules/@playwright/test/cli.js', 'test', '--config=e2e/system-e2e-remediation/audit.config.cjs'];
const plan = { runId, plannedAt: now(), scope: 'FULL_CURRENT_SUITE_NO_GREP_NO_VISUAL_PROFILE', budgetsMs: budgets, overallDeadlineAt: new Date(overallDeadline).toISOString(),
    rationale: { historicalBrowserPasses: 120, historicalPassingBrowserDurationMs: 1329832, historicalInterruptedAttemptsExcludedFromEstimate: 2, historicalServerMs: 74800, historicalBuildMs: 2200,
        browserAllowance: `Historical 22m10s plus expanded breakpoint/menu matrix, new connected/startup scenarios, observer cost and finite margin; configured hard browser deadline ${budgets.browser / 60000} minutes. See any run-specific BUDGET-DECISION.json.`,
        sla: { actualWorkerIntervalMs: 300000, observedHistoricalLongestMs: 231260, longestCurrentTestMs: 420000, meaningfulInactivityMs: budgets.browserInactivity, note: 'A silent wait for the real five-minute worker is expected; no shortened cadence or clock override.' } },
    stages: ['enumerate-tests', 'runtime-startup', 'frontend-suite', 'server-suite', 'server-extra', 'focused-units', 'harness-units', 'production-build', 'built-server-startup', 'integrated-browser', 'owned-cleanup'],
    cancellation: 'Ctrl+C or create private/CANCEL. No automatic retry. Inspect RESUME.md; create a new run for replay.',
    services: { ports: [38323, 38324, 38325, 38326, 38327], ownership: 'Fresh runtime; verified live ChildProcess handles and ancestry/creation identity for descendants', storage: 'Retained; no deletion' },
    powerSettings: 'Unchanged. Long timer gaps are recorded as possible sleep/resume or supervisor starvation.' };
write('RUN-PLAN.json', plan);
const distBefore = distHashes();
async function main() {
    candidate = hashes();
    const baselinePath = path.join(output, 'BASELINE.json');
    if (!fs.existsSync(baselinePath)) throw Error('Complete working-tree BASELINE.json required in selected output before acceptance');
    const baseline = JSON.parse(fs.readFileSync(baselinePath));
    const production = key => key.startsWith('tamar-front/src/') || key.startsWith('tamar-server/src/');
    const changedProduction = [...new Set([...Object.keys(baseline.hashes), ...Object.keys(candidate)])].filter(key => production(key) && baseline.hashes[key] !== candidate[key]).sort();
    const allowed = ['tamar-front/src/features/tickets/components/InquiryCategoriesDropdown.jsx', 'tamar-front/src/features/tickets/components/InquiryCategoryDialog.jsx'];
    write('PRODUCTION-SCOPE.json', { runId, comparison: 'Complete starting working tree, including uncommitted/untracked source', changedProduction, allowed,
        unchangedProductionCount: Object.keys(candidate).filter(key => production(key) && baseline.hashes[key] === candidate[key]).length });
    if (changedProduction.some(file => !allowed.includes(file))) throw Error('Production change outside authorized category components');
    write('CANDIDATE.json', { runId, at: now(), aggregate: crypto.createHash('sha256').update(JSON.stringify(candidate)).digest('hex'), hashes: candidate, scope: 'Application, server, tests, all e2e, scripts and root configuration; docs/evidence excluded' });
    progress({ kind: 'candidate-frozen', stage: 'enumerate-tests', sourceFiles: Object.keys(candidate).length });
    if (!(await step('enumerate-tests', [...browserArgs, '--list'], budgets.enumerate, { extra: { TAMAR_E2E_ENUMERATE: '1' } }))) throw Error('Test enumeration failed; no runtime launched');
    const selected = JSON.parse(fs.readFileSync(path.join(output, 'SELECTED-TESTS.json')));
    if (!selected.count) throw Error('Empty browser selection refused');
    plan.selectedTests = selected.count; plan.selectionFile = 'SELECTED-TESTS.json'; write('RUN-PLAN.json', plan);
    const runtime = startService('runtime', ['e2e/system-e2e-remediation/runtime.cjs']);
    await ready(runtime, budgets.startup, async () => fs.existsSync(path.join(output, 'private/runtime.json')));
    rt = JSON.parse(fs.readFileSync(path.join(output, 'private/runtime.json')));
    const owner = JSON.parse(fs.readFileSync(path.join(rt.temporary, 'owner.json')));
    if (owner.runId !== runId || owner.pid !== runtime.child.pid || rt.pid !== runtime.child.pid) throw Error('Runtime ownership mismatch');
    await step('frontend-suite', ['scripts/run-tests.cjs'], budgets.frontend, { cwd: path.join(root, 'tamar-front') });
    await step('server-suite', ['scripts/run-tests.js'], budgets.server, { cwd: path.join(root, 'tamar-server'), extra: { TEST_MONGODB_URI: rt.uri, NODE_ENV: 'test' } });
    const serverExtra = ['tests/p1-concurrent-bootstrap.integration.test.js', 'tests/p1-realtime-revocation.integration.test.js', 'tests/p1-settings-bootstrap.integration.test.js', 'tests/p1-socket-authorization.unit.test.js', 'tests/reopen-ticket.unit.test.cjs', 'tests/room-field-copy.unit.test.cjs', 'tests/sla-core.v1.test.cjs', 'tests/tamar-dashboard-dynamic-categories.unit.test.js', 'tests/tamar-external-priority-v4ao.unit.test.cjs', 'tests/ticket-description.unit.test.cjs'];
    await step('server-extra', ['--test', '--test-concurrency=1', ...serverExtra], budgets.serverExtra, { cwd: path.join(root, 'tamar-server'), extra: { TEST_MONGODB_URI: rt.uri, NODE_ENV: 'test' } });
    await step('focused-units', ['--test', ...focused], budgets.focused);
    await step('harness-units', ['--test', 'e2e/system-e2e-remediation/supervision.test.cjs', 'e2e/system-e2e-remediation/event-collector.test.cjs'], budgets.harness);
    const built = await step('production-build', ['tamar-front/node_modules/vite/bin/vite.js', 'build', 'tamar-front', '--outDir', path.join(output, 'private/build')], budgets.build, { extra: { VITE_TAMAR_LOCAL_PERSONAL_NUMBER_LOGIN: 'false' } });
    if (!built) throw Error('Production build failed; complete browser smoke requires a usable isolated build');
    const preview = startService('built-server', ['e2e/system-e2e-remediation/built-server.cjs']);
    await ready(preview, budgets.preview, async () => { try { return (await fetch(`http://127.0.0.1:${rt.ports.preview}`, { signal: AbortSignal.timeout(1500) })).ok; } catch { return false; } });
    await step('integrated-browser', browserArgs, budgets.browser, { inactivityMs: budgets.browserInactivity });
    finished = true;
}
async function portListening(port) { return new Promise(resolve => { const socket = net.connect({ port, host: '127.0.0.1' }); const finish = active => { socket.destroy(); resolve(active); }; socket.setTimeout(500, () => finish(false)); socket.once('connect', () => finish(true)); socket.once('error', () => finish(false)); }); }
async function cleanup() {
    currentStage = 'owned-cleanup'; const startedAt = now(), started = Date.now(), processes = [], cleanupDeadline = Math.min(started + budgets.cleanup, overallDeadline);
    for (const service of [...services].reverse()) {
        const remaining = cleanupDeadline - Date.now() - 1000;
        let result;
        if (remaining <= 0) result = { stopped: !alive(service.child), status: 'NOT_STOPPED_CLEANUP_DEADLINE' };
        else {
            const budgetMs = Math.min(remaining, service.label === 'runtime' ? 35000 : 10000);
            try { result = await within(stopOwnedChild(service.child, { budgetMs, graceMs: service.label === 'runtime' ? 25000 : 3000,
                requestStop: () => { if (service.child.connected) service.child.send({ type: 'tamar-owned-stop', runId }); } }), budgetMs, 'Aggregate cleanup remaining budget'); }
            catch (error) { result = { stopped: !alive(service.child), status: 'STOP_DEADLINE_OR_ERROR', error: error.message }; }
        }
        await within(new Promise(resolve => service.stream.end(resolve)), Math.max(1, Math.min(1000, cleanupDeadline - Date.now())), 'Service log flush').catch(() => {});
        processes.push({ label: service.label, pid: service.child.pid, startedAt: service.startedAt, exitCode: service.child.exitCode, signal: service.child.signalCode, stop: result });
    }
    const ports = await Promise.all([38323, 38324, 38325, 38326, 38327].map(async port => ({ port, listening: await portListening(port) })));
    // Observing a listener is diagnostic only: never kill its owner by port.
    write('OWNED-PROCESSES.json', { runId, at: now(), processes, portsAfterStop: ports, storage: 'Retained; never deleted', note: 'Any remaining listener is reported without targeting it by port' });
    const deadlineExceeded = Date.now() > cleanupDeadline;
    const unresolvedDescendants = processes.filter(process => process.stop.descendantStopVerified === false || process.stop.descendants?.some(item => !['ALREADY_EXITED', 'STOPPED_VERIFIED_OWNED_DESCENDANT'].includes(item.status)));
    const ok = processes.every(process => process.stop.stopped) && !unresolvedDescendants.length && !ports.some(port => port.listening) && !deadlineExceeded;
    saveStage({ label: 'owned-cleanup', command: { method: 'Owned service IPC then bounded verified-process stop' }, pid: process.pid, startedAt, endedAt: now(), durationMs: Date.now() - started, deadlineMs: budgets.cleanup, logPath: path.join(output, 'progress.jsonl'), status: deadlineExceeded ? 'TIMED_OUT' : ok ? 'PASS' : 'FAIL', code: deadlineExceeded ? 124 : ok ? 0 : 1 });
}
main().catch(error => {
    if (!firstFailureCode) firstFailureCode = aborter.signal.aborted ? 130 : 1;
    write('RUN-ERROR.json', { at: now(), stage: currentStage, message: scrub(error.stack || error.message), interrupted: aborter.signal.aborted });
    progress({ kind: 'run-error', stage: currentStage, message: error.message });
}).finally(async () => {
    try { await cleanup(); } catch (error) { firstFailureCode ||= 1; write('CLEANUP-ERROR.json', { at: now(), message: error.message }); }
    clearInterval(overallTimer);
    const after = hashes(), unchanged = candidate && JSON.stringify(candidate) === JSON.stringify(after), distAfter = distHashes(), distUnchanged = JSON.stringify(distBefore) === JSON.stringify(distAfter);
    write('CANDIDATE-AFTER.json', { runId, at: now(), aggregate: crypto.createHash('sha256').update(JSON.stringify(after)).digest('hex'), hashes: after });
    write('DIST-PRESERVATION.json', { unchanged: distUnchanged, before: distBefore, after: distAfter });
    if (!unchanged || !distUnchanged) firstFailureCode ||= 1;
    write('RUN-RESULT.json', { runId, startedAt: new Date(runStartedMs).toISOString(), finishedAt: now(), elapsedMs: Date.now() - runStartedMs, results: stages, candidateUnchanged: !!unchanged, distUnchanged,
        completedPlannedExecution: finished, executionOutcome: firstFailureCode ? aborter.signal.aborted ? 'INTERRUPTED' : stages.some(stage => stage.status === 'TIMED_OUT') ? 'TIMED_OUT' : 'FAIL' : 'PASS',
        productOutcome: 'REQUIRES_EVIDENCE_REVIEW', coverageCompleteness: 'REQUIRES_GROUP_MAPPING', originalFailureExitCode: firstFailureCode,
        scope: 'Full current suite requested. No global acceptance follows from an exit code; evaluate every group and explicit blockers.' });
    fs.writeFileSync(path.join(output, 'RESUME.md'), `# Resume instructions\n\nRun ${runId}; last stage: ${currentStage}.\n\nCompleted stages: ${stages.map(stage => `${stage.label}=${stage.status}`).join(', ')}.\n\nInspect RUN-RESULT.json, stages.jsonl, diagnostics, attempts/browser.jsonl and SELECTED-TESTS.json. Preserve this run and all failures. Verify OWNED-PROCESSES.json has no remaining owned runtime; never launch a duplicate. For replay, create a new run directory with a complete BASELINE.json and invoke node e2e/system-e2e-remediation/run.cjs --output <new directory>. A replay supplements evidence and does not change this command outcome. No automatic rerun, deletion or power-setting change occurs.\n`);
    process.exitCode = firstFailureCode; console.log(JSON.stringify({ runId, output, exitCode: firstFailureCode, candidateUnchanged: unchanged, storage: 'retained' }));
});
