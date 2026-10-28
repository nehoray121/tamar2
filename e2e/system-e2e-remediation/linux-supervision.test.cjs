'use strict';
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
const { EventEmitter } = require('node:events');
function fixture(verified, inspectionMs = 0, signalMs = 0) {
    const child = new EventEmitter(); Object.assign(child, { pid: 42, exitCode: null, signalCode: null, kill() { assert.fail('Raw PID signal must never be used on Linux'); } });
    const signals = [], signalBudgets = [], root = { pid: 42, parentPid: 4, startTicks: '123456', depth: 0 };
    let clock = 0;
    class Clock extends Date { static now() { return clock; } }
    const modules = {
        'node:fs': fs, 'node:child_process': {},
        './owned-processes.cjs': {
            captureOwnedTree: async (_child, { timeoutMs }) => {
                // Model a finite ownership inspection using the allocated deadline.
                // This is a deterministic budget probe; real kernel coverage is separate.
                if (inspectionMs > timeoutMs) throw Error('Ownership inspection exceeded its allocated budget');
                clock += inspectionMs;
                return verified ? { platform: 'linux', rootPid: 42, rootStartTicks: root.startTicks, processes: [root] } : { supported: false, processes: [] };
            },
            stopVerifiedDescendants: async () => []
        },
        './linux-owned-processes.cjs': { sendOwnedSignal: async (target, value, timeoutMs) => {
            signalBudgets.push(timeoutMs);
            clock += Math.min(signalMs, timeoutMs);
            if (signalMs > timeoutMs) throw Error('Signal helper completion exceeded its allocated budget');
            signals.push({ ...target, signal: value }); child.signalCode = value; child.emit('exit');
        } }
    };
    const context = vm.createContext({ require(name) { assert.ok(Object.hasOwn(modules, name)); return modules[name]; }, module: { exports: {} },
        process: { platform: 'linux' }, Date: Clock, setTimeout, clearTimeout, setInterval, clearInterval, console });
    vm.runInContext(fs.readFileSync(path.join(__dirname, 'supervision.cjs'), 'utf8'), context, { timeout: 1000 });
    return { child, signals, signalBudgets, stop: context.module.exports.stopOwnedChild };
}
test('Linux root stop uses pidfd identity instead of ChildProcess.kill PID signalling', async () => {
    const { child, signals, stop } = fixture(true);
    const result = await stop(child);
    assert.equal(result.stopped, true); assert.equal(result.descendantStopVerified, true);
    assert.deepEqual(signals, [{ pid: 42, parentPid: 4, startTicks: '123456', depth: 0, signal: 'SIGTERM' }]);
});
test('Linux root stop refuses unverified acquisition without a raw-PID fallback', async () => {
    const { child, signals, stop } = fixture(false);
    const result = await stop(child);
    assert.equal(result.stopped, false); assert.equal(result.descendantStopVerified, false);
    assert.deepEqual(signals, []);
});

test('bounded fallback reserves time for ownership inspection without extending its shutdown budget', async () => {
    const { child, signals, stop } = fixture(true, 250);
    const result = await stop(child, { budgetMs: 3000, graceMs: 500 });
    assert.equal(result.stopped, true, JSON.stringify(result));
    assert.equal(result.descendantStopVerified, true);
    assert.equal(result.budgetMs, 3000);
    assert.equal(result.deadlineExceeded, false);
    assert.deepEqual(signals, [{ pid: 42, parentPid: 4, startTicks: '123456', depth: 0, signal: 'SIGTERM' }]);
});

test('Linux signal helper may finish after one second while remaining inside the absolute fallback budget', async () => {
    const { child, signals, signalBudgets, stop } = fixture(true, 250, 1250);
    const result = await stop(child, { budgetMs: 3000, graceMs: 500 });
    assert.equal(result.stopped, true, JSON.stringify(result));
    assert.equal(result.errors.length, 0);
    assert.equal(result.budgetMs, 3000);
    assert.equal(result.durationMs, 1500);
    assert.equal(result.deadlineExceeded, false);
    assert.equal(signalBudgets.length, 1);
    assert.ok(signalBudgets[0] >= 1250 && signalBudgets[0] <= 2750);
    assert.deepEqual(signals, [{ pid: 42, parentPid: 4, startTicks: '123456', depth: 0, signal: 'SIGTERM' }]);
});
