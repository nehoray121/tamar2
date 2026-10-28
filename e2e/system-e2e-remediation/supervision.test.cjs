const test = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { superviseChild, waitForExit, stopOwnedChild } = require('./supervision.cjs');

function child(source) { const result = spawn(process.execPath, ['-e', source], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] }); result._tamarOwnedStartMs = Date.now(); return result; }
async function supervise(source, overrides = {}) {
    const { waitForFirstOutput = false, ...supervisorOverrides } = overrides;
    const process = child(source), progress = [], controller = new AbortController();
    if (waitForFirstOutput) {
        try {
            await new Promise((resolve, reject) => {
                const finish = error => {
                    clearTimeout(timer); process.stdout.removeListener('data', ready);
                    process.removeListener('error', failed); process.removeListener('exit', exited);
                    error ? reject(error) : resolve();
                };
                const ready = () => finish(), failed = error => finish(error), exited = () => finish(Error('Output fixture exited before readiness'));
                const timer = setTimeout(() => finish(Error('Output fixture readiness exceeded5000ms')), 5000);
                process.stdout.once('data', ready); process.once('error', failed); process.once('exit', exited);
            });
        } catch (error) {
            const stopped = await stopOwnedChild(process);
            assert.equal(stopped.stopped, true, 'Failed readiness must close its owned fixture');
            throw error;
        }
    }
    const initialListeners = { exit: process.listenerCount('exit'), error: process.listenerCount('error'), data: process.stdout.listenerCount('data') };
    const result = await superviseChild(process, { label: 'harness-probe', command: { args: ['-e', source] }, deadlineMs: 2000, inactivityMs: 1500, heartbeatMs: 25,
        signal: controller.signal, onProgress: item => progress.push(item), ...supervisorOverrides });
    assert.equal(process.listenerCount('exit'), initialListeners.exit);
    assert.equal(process.listenerCount('error'), initialListeners.error);
    assert.equal(process.stdout.listenerCount('data'), initialListeners.data);
    const after = progress.length; await new Promise(resolve => setTimeout(resolve, 60));
    assert.equal(progress.length, after, 'supervisor interval must not keep emitting after completion');
    return { result, progress, process };
}
test('supervisor preserves success and records command/PID/times', async () => {
    const { result } = await supervise('console.log("done")');
    assert.equal(result.status, 'PASS'); assert.equal(result.code, 0); assert.ok(result.pid); assert.ok(result.startedAt); assert.ok(result.endedAt);
});
test('supervisor preserves the original nonzero child exit', async () => {
    const { result } = await supervise('process.exit(7)'); assert.equal(result.status, 'FAIL'); assert.equal(result.code, 7);
});
test('silent hung child times out with bounded diagnostics and is stopped', async () => {
    const { result, process } = await supervise('setInterval(()=>{},1000)', { deadlineMs: 150, inactivityMs: 1000 });
    assert.equal(result.status, 'TIMED_OUT'); assert.equal(result.code, 124); assert.match(result.reason, /Absolute/);
    assert.ok(result.diagnostics); assert.equal(result.stop.stopped, true); assert.ok(process.exitCode !== null || process.signalCode !== null);
});
test('meaningful inactivity differs from live supervisor heartbeats', async () => {
    const { result, progress } = await supervise('setInterval(()=>{},1000)', { deadlineMs: 1000, inactivityMs: 130 });
    assert.equal(result.status, 'TIMED_OUT'); assert.match(result.reason, /inactivity/);
    assert.ok(progress.some(item => item.kind === 'supervisor-heartbeat')); assert.equal(result.meaningfulCount, 0);
});
test('continuing output never resets the absolute stage deadline', async () => {
    const { result } = await supervise('setTimeout(()=>setInterval(()=>console.log("still alive"),10),250)', { deadlineMs: 180, inactivityMs: 1000, waitForFirstOutput: true });
    assert.equal(result.status, 'TIMED_OUT'); assert.match(result.reason, /Absolute/); assert.ok(result.meaningfulCount > 0);
    assert.equal(result.deadlineMs, 180, 'Readiness must not enlarge the measured absolute deadline');
});
test('cancellation interrupts child and removes AbortSignal listener', async () => {
    const controller = new AbortController();
    const { getEventListeners } = require('node:events');
    const timer = setTimeout(() => controller.abort('explicit harness cancellation'), 150);
    const { result } = await supervise('setInterval(()=>{},1000)', { signal: controller.signal }); clearTimeout(timer);
    assert.equal(result.status, 'INTERRUPTED'); assert.equal(result.code, 130); assert.equal(getEventListeners(controller.signal, 'abort').length, 0);
});
test('already aborted signal still stops the owned child', async () => {
    const controller = new AbortController(); controller.abort('before launch');
    const { result } = await supervise('setInterval(()=>{},1000)', { signal: controller.signal }); assert.equal(result.status, 'INTERRUPTED');
});
test('throwing stop handler cannot strand the supervisor and falls back to owned cleanup', async () => {
    const { result, process } = await supervise('setInterval(()=>{},1000)', { deadlineMs: 100, stop: async () => { throw Error('Injected shutdown failure'); } });
    assert.equal(result.status, 'TIMED_OUT'); assert.match(result.stop.error, /Injected/); assert.equal(result.stop.stopped, true);
    assert.ok(process.exitCode !== null || process.signalCode !== null);
});
test('hung stop handler is bounded and falls back to owned cleanup', async () => {
    const { result } = await supervise('setInterval(()=>{},1000)', { deadlineMs: 100, stopBudgetMs: 100, stop: () => new Promise(() => {}) });
    assert.equal(result.status, 'TIMED_OUT'); assert.match(result.stop.error, /exceeded/); assert.equal(result.stop.stopped, true);
});
test('bounded exit wait cleans its listener on timeout and natural exit', async () => {
    const process = child('setTimeout(()=>{},150)'); const before = process.listenerCount('exit');
    assert.equal(await waitForExit(process, 10), false); assert.equal(process.listenerCount('exit'), before);
    assert.equal(await waitForExit(process, 1000), true); assert.equal(process.listenerCount('exit'), before);
});
test('process tree requires ancestry and rejects a child older than its parent', () => {
    const { descendants } = require('./owned-processes.cjs');
    const rows = [{ pid: 1, parentPid: 99, createdAt: '2026-01-01T00:00:01Z' }, { pid: 2, parentPid: 1, createdAt: '2026-01-01T00:00:02Z' },
        { pid: 3, parentPid: 2, createdAt: '2026-01-01T00:00:03Z' }, { pid: 4, parentPid: 1, createdAt: '2025-01-01T00:00:00Z' }, { pid: 5, parentPid: 99, createdAt: '2026-01-01T00:00:04Z' }];
    assert.deepEqual(descendants(rows, 1).map(row => row.pid), [1, 2, 3]); assert.deepEqual(descendants(rows, 999), []);
});

// Regression for RV-RUNNER-PROGRESS-01: reporter metadata cannot impersonate
// a supervisor heartbeat or replace the authoritative wall-clock/PID fields.
test('scenario snapshot keeps separate timestamps while supervisor reports current heartbeat/counts', async () => {
    const scenarioProgress = { at: '2001-01-01T00:00:00.000Z', kind: 'scenario-begin', currentScenario: 'synthetic-scenario', completed: 2, remaining: 3, total: 5,
        pid: -1, stage: 'reporter-must-not-override-stage', elapsedMs: -1, deadlineAt: '2001-01-01T00:00:00.000Z' };
    const observedAfter = Date.now();
    const { result, progress, process } = await supervise('setTimeout(()=>{},200)', { getProgress: () => scenarioProgress });
    assert.equal(result.status, 'PASS');
    assert.equal(progress[0].kind, 'stage-start');
    assert.ok(progress.some(row => row.kind === 'supervisor-heartbeat'));
    assert.equal(progress.at(-1).kind, 'stage-end');
    for (const row of progress) {
        assert.ok(Date.parse(row.at) >= observedAfter); assert.equal(row.pid, process.pid); assert.equal(row.stage, 'harness-probe'); assert.ok(row.elapsedMs >= 0);
        assert.ok(Date.parse(row.deadlineAt) >= observedAfter); assert.equal(row.currentScenario, 'synthetic-scenario');
        assert.equal(row.completed, 2); assert.equal(row.remaining, 3); assert.equal(row.total, 5);
        assert.deepEqual(row.scenarioProgress, scenarioProgress);
    }
});
test('enumeration reporter writes a selection but no stale execution progress snapshot', () => {
    const fs = require('node:fs'), path = require('node:path'), os = require('node:os'), { spawnSync } = require('node:child_process');
    const output = fs.mkdtempSync(path.join(os.tmpdir(), 'tamar-reporter-list-probe-'));
    fs.mkdirSync(path.join(output, 'private')); const pointer = path.join(output, 'private/run.json');
    fs.writeFileSync(pointer, JSON.stringify({ runId: 'reporter-list-unit', output }));
    const script = 'process.argv.push("--list"); const Reporter = require(' + JSON.stringify(path.join(__dirname, 'reporter.cjs')) + '); const reporter = new Reporter(); reporter.onBegin({grep:/.*/},{allTests:()=>[]}); reporter.onEnd({status:"passed"});';
    const result = spawnSync(process.execPath, ['-e', script], { env: { ...process.env, TAMAR_E2E_RUN_POINTER: pointer }, windowsHide: true, encoding: 'utf8', timeout: 3000 });
    assert.equal(result.status, 0, result.stderr || result.error?.message);
    assert.ok(fs.existsSync(path.join(output, 'SELECTED-TESTS.json')));
    assert.equal(fs.existsSync(path.join(output, 'private/browser-progress.json')), false);
    assert.equal(fs.existsSync(path.join(output, 'browser-progress.jsonl')), false);
    // Owned temporary evidence is deliberately retained, never recursively deleted.
});


test('completed operation output preserves a progressing command beyond its inactivity window', async () => {
    const source = 'console.log("READY");let completed=0;const timer=setInterval(()=>{completed++;console.log(JSON.stringify({event:"operation-complete",completed}));if(completed===4){clearInterval(timer);setTimeout(()=>process.exit(0),25)}},200)';
    const { result } = await supervise(source, { waitForFirstOutput: true, deadlineMs: 2000, inactivityMs: 300 });
    assert.equal(result.status, 'PASS'); assert.equal(result.code, 0);
    assert.ok(result.durationMs > result.inactivityMs, 'Actual finite operations continue beyond one inactivity window');
    assert.ok(result.meaningfulCount > 1, 'READY was observed before supervision; completed operations must advance progress');
    assert.equal(result.deadlineMs, 2000); assert.equal(result.inactivityMs, 300);
});
