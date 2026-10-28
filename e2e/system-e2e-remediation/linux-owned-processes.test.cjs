'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const { parseStat, readProcess, ownedTree, captureLinuxTree, stopLinuxDescendants } = require('./linux-owned-processes.cjs');
const row = (pid, parentPid, startTicks, state = 'S') => ({ pid, parentPid, startTicks: String(startTicks), state });
const snapshot = processes => ({ platform: 'linux', rootPid: 10, rootStartTicks: '100', processes });
test('kernel stat parser tolerates spaces and parentheses in process name without losing identity', () => {
    const fields = ['S', '9', ...Array(17).fill('0'), '123456789012345'];
    assert.deepEqual(parseStat('10 (node (worker)) ' + fields.join(' ')), row(10, 9, '123456789012345'));
    assert.throws(() => parseStat('not a process'));
});
test('ownership traversal includes only descendants born after their parent', () => {
    const rows = [row(10, 1, 100), row(11, 10, 101), row(12, 11, 102), row(13, 10, 99), row(14, 1, 103)];
    assert.deepEqual(ownedTree(rows, 10).map(r => [r.pid, r.depth]), [[10, 0], [11, 1], [12, 2]]);
});
test('capture requires live owned root, correct parent and stable kernel creation time', async () => {
    const child = { pid: 10, exitCode: null, signalCode: null };
    const rows = [row(10, 5, 100), row(11, 10, 101)], read = pid => rows.find(r => r.pid === pid);
    const result = await captureLinuxTree(child, { read, list: () => ['10', '11', 'self'], parentPid: 5 });
    assert.equal(result.rootStartTicks, '100'); assert.equal(result.processes.length, 2);
    rows[0].startTicks = '200';
    assert.equal((await captureLinuxTree(child, { read, list: () => ['10'], parentPid: 5 })).rootPid, undefined);
});
test('PID reuse never receives a signal', async () => {
    const signals = [];
    const result = await stopLinuxDescendants(snapshot([{ ...row(11, 10, 101), depth: 1 }]), { read: () => row(11, 1, 999), signal: (...args) => signals.push(args) });
    assert.deepEqual(signals, []); assert.equal(result[0].status, 'IDENTITY_CHANGED_STOP_REFUSED');
});
test('established descendant can be closed after reparenting, with exact start ticks', async () => {
    const signals = []; let running = true;
    const result = await stopLinuxDescendants(snapshot([{ ...row(11, 10, 101), depth: 1 }]), {
        read: () => running ? row(11, 1, 101) : null, signal: (target, value) => { signals.push([target.pid, value]); running = false; }
    });
    assert.deepEqual(signals, [[11, 'SIGTERM']]); assert.equal(result[0].status, 'STOPPED_VERIFIED_OWNED_DESCENDANT');
});
test('unresponsive descendants fail within the absolute budget', async () => {
    let clock = 0; const signals = [];
    const result = await stopLinuxDescendants(snapshot([{ ...row(11, 10, 101), depth: 1 }]), {
        timeoutMs: 1100, read: () => row(11, 10, 101), signal: (target, value) => signals.push([target.pid, value]), now: () => clock, sleep: async ms => { clock += ms; }
    });
    assert.equal(clock, 1100); assert.deepEqual(signals, [[11, 'SIGTERM'], [11, 'SIGKILL']]);
    assert.equal(result[0].status, 'NOT_STOPPED_BUDGET_EXHAUSTED');
});
test('an already exited or zombie descendant is not signalled', async () => {
    const result = await stopLinuxDescendants(snapshot([{ ...row(11, 10, 101), depth: 1 }]), { read: () => row(11, 1, 101, 'Z'), signal: () => assert.fail('must not signal zombie') });
    assert.equal(result[0].status, 'ALREADY_EXITED');
});

test('pidfd helper completion uses the remaining absolute stop budget without extending it', async () => {
    let clock = 0, exited = false; const calls = [];
    const result = await stopLinuxDescendants(snapshot([{ ...row(11, 10, 101), depth: 1 }]), {
        timeoutMs: 5000, now: () => clock, read: () => exited ? null : row(11, 1, 101),
        sleep: async ms => { clock += ms; },
        signal: async (target, value, timeoutMs) => {
            calls.push({ pid: target.pid, signal: value, timeoutMs, at: clock });
            assert.equal(timeoutMs, 5000 - clock, 'Helper completion must retain the actual remaining deadline');
            clock += 1500;
            if (value === 'SIGKILL') exited = true;
        }
    });
    assert.deepEqual(calls, [
        { pid: 11, signal: 'SIGTERM', timeoutMs: 5000, at: 0 },
        { pid: 11, signal: 'SIGKILL', timeoutMs: 2500, at: 2500 }
    ]);
    assert.equal(clock, 4000);
    assert.equal(result[0].status, 'STOPPED_VERIFIED_OWNED_DESCENDANT');
});

test('a pidfd helper exhausting the absolute budget remains a failure without a later signal', async () => {
    let clock = 0; const calls = [];
    const result = await stopLinuxDescendants(snapshot([{ ...row(11, 10, 101), depth: 1 }]), {
        timeoutMs: 5000, now: () => clock, read: () => row(11, 1, 101),
        sleep: async () => assert.fail('No grace or later signal after helper deadline'),
        signal: async (target, value, timeoutMs) => {
            calls.push({ pid: target.pid, signal: value, timeoutMs });
            assert.equal(timeoutMs, 5000);
            clock += timeoutMs;
            throw Error('Owned helper completion deadline exceeded');
        }
    });
    assert.deepEqual(calls, [{ pid: 11, signal: 'SIGTERM', timeoutMs: 5000 }]);
    assert.equal(clock, 5000);
    assert.equal(result[0].status, 'STOP_FAILED');
    assert.match(result[0].error, /completion deadline exceeded/);
});
test('Linux kernel pidfd closes only the created descendant after its parent exits', { skip: process.platform !== 'linux', timeout: 30000 }, async t => {
    const { spawn } = require('node:child_process');
    const grandchildCode = "process.on('SIGTERM',()=>{});process.stdout.write('ready');setInterval(()=>{},1000)";
    const childCode = `const{spawn}=require('node:child_process');const c=spawn(process.execPath,['-e',${JSON.stringify(grandchildCode)}],{stdio:['ignore','pipe','ignore']});c.stdout.once('data',()=>process.stdout.write(JSON.stringify({pid:c.pid})+'\\n'));setInterval(()=>{},1000)`;
    const child = spawn(process.execPath, ['-e', childCode], { stdio: ['ignore', 'pipe', 'pipe'], env: { PATH: process.env.PATH } });
    let tree;
    t.after(async () => {
        if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
        if (tree) await stopLinuxDescendants(tree, { timeoutMs: 5000 });
    });
    const descendantPid = await new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(Error('Owned child readiness timeout')), 10000);
        child.once('error', error => { clearTimeout(timer); reject(error); });
        child.stdout.once('data', data => { clearTimeout(timer); try { resolve(JSON.parse(String(data)).pid); } catch (error) { reject(error); } });
    });
    tree = await captureLinuxTree(child);
    assert.equal(tree.rootPid, child.pid);
    assert.ok(tree.processes.some(row => row.pid === descendantPid && row.depth === 1));
    const exited = new Promise(resolve => child.once('exit', resolve)); child.kill('SIGTERM'); await exited;
    const result = await stopLinuxDescendants(tree, { timeoutMs: 5000 });
    assert.equal(result.find(row => row.pid === descendantPid).status, 'STOPPED_VERIFIED_OWNED_DESCENDANT', JSON.stringify(result));
    const remaining = readProcess(descendantPid);
    assert.ok(!remaining || remaining.state === 'Z');
});
