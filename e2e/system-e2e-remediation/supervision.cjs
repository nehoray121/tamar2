// Test infrastructure only. Deadlines are absolute wall-clock deadlines: output
// and supervisor heartbeats never extend a stage's hard budget.
const fs = require('node:fs');
const { spawn } = require('node:child_process');
const { captureOwnedTree, stopVerifiedDescendants } = require('./owned-processes.cjs');
const iso = () => new Date().toISOString();
const alive = child => child.exitCode === null && child.signalCode === null;
const scrub = value => String(value).replace(/Bearer\s+\S+/gi, 'Bearer [REDACTED]').replace(/eyJ[\w-]+\.[\w-]+\.[\w-]+/g, '[REDACTED_TOKEN]');

function boundedTail(file, bytes = 32768) {
    if (!file || !fs.existsSync(file)) return '';
    const descriptor = fs.openSync(file, 'r');
    try {
        const length = fs.fstatSync(descriptor).size, buffer = Buffer.alloc(Math.min(length, bytes));
        fs.readSync(descriptor, buffer, 0, buffer.length, Math.max(0, length - buffer.length));
        return scrub(buffer.toString('utf8'));
    } finally { fs.closeSync(descriptor); }
}

function waitForExit(child, timeoutMs) {
    if (!alive(child)) return Promise.resolve(true);
    return new Promise(resolve => {
        const finish = exited => { clearTimeout(timer); child.removeListener('exit', onExit); resolve(exited); };
        const onExit = () => finish(true);
        const timer = setTimeout(() => finish(false), timeoutMs);
        child.once('exit', onExit);
    });
}

function within(promise, timeoutMs, label) {
    return new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error(`${label} exceeded ${timeoutMs}ms`)), Math.max(1, timeoutMs));
        Promise.resolve(promise).then(value => { clearTimeout(timer); resolve(value); }, error => { clearTimeout(timer); reject(error); });
    });
}

async function stopOwnedChild(child, { graceMs = 3000, requestStop, budgetMs = 15000 } = {}) {
    // A live ChildProcess object is the ownership authority. Never discover a
    // target by port/process name, and never act on a recycled, exited PID.
    if (!alive(child)) return { stopped: true, method: 'already-exited' };
    const stopStarted = Date.now(), deadline = stopStarted + budgetMs, remaining = () => Math.max(0, deadline - Date.now());
    const errors = [];
    // Keep time for signalling and exit verification, but do not reserve the
    // entire short fallback budget before ownership can be established.
    const shutdownReserveMs = Math.min(3000, Math.ceil(budgetMs * 2 / 3));
    const ownership = await captureOwnedTree(child, { timeoutMs: Math.min(6000, Math.max(1, remaining() - shutdownReserveMs)) }).catch(error => ({ supported: false, processes: [], reason: `Ownership inspection failed: ${error.message}` }));
    const linuxRoot = process.platform === 'linux' ? ownership.processes.find(row => row.pid === child.pid && row.depth === 0) : null;
    if (process.platform === 'linux' && (!ownership.rootPid || !linuxRoot)) {
        return { stopped: !alive(child), method: 'linux-unverified-root-stop-refused', ownership, descendants: [], descendantStopVerified: false, errors: ['Linux root identity could not be verified; no PID signal sent'], budgetMs, durationMs: Date.now() - stopStarted };
    }
    const signalOwnedRoot = async value => process.platform === 'linux'
        ? require('./linux-owned-processes.cjs').sendOwnedSignal(linuxRoot, value, Math.max(1, remaining()))
        : child.kill(value);
    let method = process.platform === 'linux' ? 'owned-pidfd-SIGTERM' : 'owned-handle-SIGTERM';
    if (requestStop) {
        try { await within(Promise.resolve().then(requestStop), Math.max(1, Math.min(1000, remaining())), 'Graceful stop request'); }
        catch (error) { errors.push(error.message); }
        if (await waitForExit(child, Math.min(graceMs, Math.max(1, remaining() - 3000)))) method = 'owned-graceful-stop';
    }
    try { if (alive(child)) await signalOwnedRoot('SIGTERM'); } catch (error) { errors.push(error.message); }
    if (!(await waitForExit(child, Math.min(graceMs, Math.max(1, remaining() - 2000)))) && alive(child)) {
        try { await signalOwnedRoot('SIGKILL'); method = process.platform === 'linux' ? 'owned-pidfd-SIGKILL' : 'owned-handle-SIGKILL'; } catch (error) { errors.push(error.message); }
    }
    const stopped = await waitForExit(child, Math.min(1000, Math.max(1, remaining() - 1000)));
    const descendants = remaining() > 0 ? await stopVerifiedDescendants(ownership, { timeoutMs: remaining() }).catch(error => [{ status: 'STOP_FAILED', message: error.message }])
        : [{ status: 'NOT_STOPPED_BUDGET_EXHAUSTED' }];
    const descendantStopVerified = !!ownership.rootPid && descendants.every(result => ['ALREADY_EXITED', 'STOPPED_VERIFIED_OWNED_DESCENDANT'].includes(result.status));
    return { stopped, method, ownership, descendants, descendantStopVerified, errors, budgetMs, durationMs: Date.now() - stopStarted, deadlineExceeded: Date.now() > deadline };
}

function superviseChild(child, options) {
    const { label, command, logPath, deadlineMs, inactivityMs, heartbeatMs = 30000,
        signal, onProgress = () => {}, getProgress = () => null, stop = stopOwnedChild, stopBudgetMs = 15000 } = options;
    for (const [name, value] of Object.entries({ deadlineMs, inactivityMs, heartbeatMs, stopBudgetMs })) {
        if (!Number.isFinite(value) || value <= 0) throw Error(`${name} must be finite and positive`);
    }
    const started = Date.now();
    let lastMeaningful = started, lastMeaningfulKind = 'stage-start', previousProgress = '', priorTick = started;
    let finishing = false, lastHeartbeat = started, heartbeatCount = 0, meaningfulCount = 0;
    const interruptions = [];
    return new Promise(resolve => {
        const progress = kind => {
            const scenarioProgress = getProgress();
            return { at: iso(), kind, stage: label, pid: child.pid, elapsedMs: Date.now() - started,
                deadlineAt: new Date(started + deadlineMs).toISOString(), lastMeaningfulProgressAt: new Date(lastMeaningful).toISOString(),
                lastMeaningfulProgressKind: lastMeaningfulKind, lastMeaningfulAgeMs: Date.now() - lastMeaningful,
                heartbeatCount, meaningfulCount, currentScenario: scenarioProgress?.currentScenario ?? null,
                completed: scenarioProgress?.completed ?? 0, remaining: scenarioProgress?.remaining ?? 1, total: scenarioProgress?.total ?? 1,
                scenarioProgress };
        };
        const meaningful = kind => { lastMeaningful = Date.now(); lastMeaningfulKind = kind; meaningfulCount++; };
        const output = chunk => { if (String(chunk).trim()) meaningful('child-output'); };
        const cleanup = () => {
            clearInterval(tick); child.removeListener('exit', exit); child.removeListener('error', error);
            child.stdout?.removeListener('data', output); child.stderr?.removeListener('data', output);
            signal?.removeEventListener('abort', cancelled);
        };
        const finish = async (status, code, childSignal, reason) => {
            if (finishing) return; finishing = true;
            const finalProgress = progress('stage-end');
            if (!getProgress()) Object.assign(finalProgress, { completed: 1, remaining: 0 });
            cleanup();
            // Capture before stopping: otherwise shutdown output can hide the
            // last useful lines of a silent or blocked command.
            const diagnostics = status === 'TIMED_OUT' || status === 'INTERRUPTED'
                ? { progress: finalProgress, logTail: boundedTail(logPath), limitBytes: 32768 } : undefined;
            let stopResult = { stopped: true, method: 'natural-exit' };
            if (alive(child)) {
                try { stopResult = await within(Promise.resolve().then(() => stop(child, { budgetMs: stopBudgetMs })), stopBudgetMs, 'Owned child shutdown'); }
                catch (error) {
                    // A shutdown error must never leave the supervisor promise
                    // unresolved. The live owned handle gets one bounded fallback.
                    let fallback; try { fallback = await within(stopOwnedChild(child, { budgetMs: 3000, graceMs: 500 }), 3500, 'Fallback owned shutdown'); }
                    catch (fallbackError) { fallback = { stopped: !alive(child), error: fallbackError.message }; }
                    stopResult = { stopped: fallback.stopped, error: error.message, fallback };
                }
            }
            const result = { label, command, pid: child.pid ?? null, startedAt: new Date(started).toISOString(), endedAt: iso(),
                durationMs: Date.now() - started, deadlineMs, inactivityMs, logPath, status, code, signal: childSignal || child.signalCode,
                reason: reason || null, lastMeaningfulProgressAt: new Date(lastMeaningful).toISOString(), meaningfulCount, heartbeatCount,
                interruptions, stop: stopResult, ...(diagnostics ? { diagnostics } : {}) };
            onProgress({ ...finalProgress, status, code, reason }); resolve(result);
        };
        const exit = (code, childSignal) => finish(code === 0 ? 'PASS' : 'FAIL', code, childSignal, code === 0 ? null : 'Child returned nonzero exit status');
        const error = err => finish('FAIL', 1, null, `Spawn error: ${err.code || err.message}`);
        const cancelled = () => finish('INTERRUPTED', 130, null, String(signal.reason?.message || signal.reason || 'Cancellation requested'));
        child.once('exit', exit); child.once('error', error);
        child.stdout?.on('data', output); child.stderr?.on('data', output);
        signal?.addEventListener('abort', cancelled, { once: true });
        const tick = setInterval(() => {
            const now = Date.now(), gap = now - priorTick; priorTick = now;
            if (gap > Math.max(heartbeatMs * 2, 10000)) {
                const interruption = { at: iso(), observedTimerGapMs: gap, classification: 'POSSIBLE_HOST_SLEEP_OR_SUPERVISOR_STARVATION' };
                interruptions.push(interruption); onProgress({ ...progress('host-interruption'), ...interruption });
            }
            const current = getProgress(), serialized = JSON.stringify(current);
            if (serialized !== previousProgress && current) { previousProgress = serialized; meaningful('scenario-progress'); }
            if (now - started >= deadlineMs) return void finish('TIMED_OUT', 124, null, 'Absolute stage deadline exceeded');
            if (now - lastMeaningful >= inactivityMs) return void finish('TIMED_OUT', 124, null, 'Meaningful progress inactivity budget exceeded');
            if (now - lastHeartbeat >= heartbeatMs) { lastHeartbeat = now; heartbeatCount++; onProgress(progress('supervisor-heartbeat')); }
        }, Math.min(250, heartbeatMs, deadlineMs, inactivityMs));
        onProgress(progress('stage-start'));
        if (signal?.aborted) cancelled();
        else if (!alive(child)) exit(child.exitCode, child.signalCode);
    });
}

async function runCommand({ executable = process.execPath, args, cwd, env, logPath, ...options }) {
    const stream = fs.createWriteStream(logPath, { flags: 'wx' });
    const spawnedAt = Date.now();
    const child = spawn(executable, args, { cwd, env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe', 'ipc'] });
    child._tamarOwnedStartMs = spawnedAt;
    child.stdout.pipe(stream, { end: false }); child.stderr.pipe(stream, { end: false });
    options.onSpawn?.(child);
    const result = await superviseChild(child, { ...options, command: { executable, args, cwd }, logPath });
    try { await within(new Promise(resolve => stream.end(resolve)), 1000, 'Finite stage log flush'); }
    catch (error) { result.logFlushError = error.message; if (result.status === 'PASS') { result.status = 'FAIL'; result.code = 1; } }
    return result;
}

module.exports = { superviseChild, runCommand, stopOwnedChild, waitForExit, boundedTail, alive, scrub, within };
