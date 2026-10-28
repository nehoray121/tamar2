'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { execFile } = require('node:child_process');
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
function parseStat(text) {
    const end = text.lastIndexOf(')'), start = text.indexOf('(');
    if (start < 1 || end < start) throw Error('Invalid Linux process stat');
    const fields = text.slice(end + 1).trim().split(/\s+/);
    const pid = Number(text.slice(0, start).trim()), parentPid = Number(fields[1]), startTicks = fields[19];
    if (!Number.isSafeInteger(pid) || pid < 1 || !Number.isSafeInteger(parentPid) || parentPid < 0 || !/^\d+$/.test(startTicks || '')) throw Error('Invalid Linux process identity');
    return { pid, parentPid, startTicks, state: fields[0] };
}
function readProcess(pid, { readFileSync = fs.readFileSync } = {}) {
    if (!Number.isSafeInteger(pid) || pid < 1) throw Error('Invalid process PID');
    try { return parseStat(readFileSync(`/proc/${pid}/stat`, 'utf8')); }
    catch (error) { if (['ENOENT', 'ESRCH'].includes(error.code)) return null; throw error; }
}
function ownedTree(rows, rootPid) {
    const root = rows.find(row => row.pid === rootPid);
    if (!root) return [];
    const found = [{ ...root, depth: 0 }], seen = new Set([rootPid]);
    for (let index = 0; index < found.length; index++) for (const row of rows) {
        const parent = found[index];
        if (row.parentPid === parent.pid && !seen.has(row.pid) && BigInt(row.startTicks) >= BigInt(parent.startTicks)) {
            found.push({ ...row, depth: parent.depth + 1 }); seen.add(row.pid);
        }
    }
    return found;
}
async function captureLinuxTree(child, { timeoutMs = 6000, read = readProcess, list = () => fs.readdirSync('/proc'), parentPid = process.pid, now = Date.now } = {}) {
    if (child.exitCode !== null || child.signalCode !== null) return { supported: true, platform: 'linux', processes: [], reason: 'Root already exited; descendant discovery refused' };
    const started = now(), root = read(child.pid);
    if (!root || root.parentPid !== parentPid || (child._tamarOwnedLinuxStartTicks && child._tamarOwnedLinuxStartTicks !== root.startTicks)) {
        return { supported: true, platform: 'linux', processes: [], reason: 'Root PID/start/parent ownership mismatch' };
    }
    child._tamarOwnedLinuxStartTicks = root.startTicks;
    const rows = [];
    for (const name of list()) {
        if (now() - started >= timeoutMs) throw Error('Linux owned process snapshot deadline exceeded');
        if (/^[1-9]\d*$/.test(name)) { const row = read(Number(name)); if (row) rows.push(row); }
    }
    const after = read(child.pid);
    if (!after || after.startTicks !== root.startTicks || child.exitCode !== null || child.signalCode !== null) {
        return { supported: true, platform: 'linux', processes: [], reason: 'Root exited or identity changed during capture' };
    }
    return { supported: true, platform: 'linux', verifiedAt: new Date().toISOString(), rootPid: root.pid, rootStartTicks: root.startTicks, processes: ownedTree(rows, root.pid) };
}
function sendOwnedSignal(target, value, timeoutMs) {
    // pidfd pins the process, avoiding a PID-reuse race between checking /proc
    // and signalling. Fail if the approved Linux runtime lacks this primitive.
    return new Promise((resolve, reject) => execFile('/usr/bin/python3', ['-I', path.join(__dirname, 'linux-owned-signal.py'), String(target.pid), target.startTicks, value],
        { timeout: Math.max(1, timeoutMs), maxBuffer: 8192, windowsHide: true }, (error, stdout) => {
            if (error) return reject(error);
            try { const result = JSON.parse(stdout); if (!['SIGNALLED_OWNED_PIDFD', 'ALREADY_EXITED'].includes(result.status)) throw Error('Unverified Linux signal'); resolve(result); }
            catch (failure) { reject(failure); }
        }));
}
async function stopLinuxDescendants(snapshot, { timeoutMs = 6000, read = readProcess, signal = sendOwnedSignal, sleep = pause, now = Date.now } = {}) {
    if (snapshot.platform !== 'linux' || !snapshot.rootPid || !snapshot.rootStartTicks) throw Error('Verified Linux ownership snapshot required');
    const deadline = now() + timeoutMs, results = [];
    const targets = snapshot.processes.filter(row => row.depth > 0).sort((a, b) => b.depth - a.depth);
    for (const target of targets) {
        const current = () => { const row = read(target.pid); return !row || row.state === 'Z' ? null : row; };
        let row = current();
        if (!row) { results.push({ pid: target.pid, status: 'ALREADY_EXITED' }); continue; }
        // An established descendant may be reparented when its parent exits.
        // PID + immutable kernel start ticks still identify the same owned process.
        if (row.startTicks !== target.startTicks) { results.push({ pid: target.pid, status: 'IDENTITY_CHANGED_STOP_REFUSED' }); continue; }
        if (now() >= deadline) { results.push({ pid: target.pid, status: 'NOT_STOPPED_BUDGET_EXHAUSTED' }); continue; }
        try {
            await signal(target, 'SIGTERM', Math.max(1, deadline - now()));
            const graceDeadline = Math.min(deadline, now() + 1000);
            while ((row = current()) && row.startTicks === target.startTicks && now() < graceDeadline) await sleep(Math.min(50, graceDeadline - now()));
            if (row && row.startTicks === target.startTicks && now() < deadline) {
                await signal(target, 'SIGKILL', Math.max(1, deadline - now()));
                while ((row = current()) && row.startTicks === target.startTicks && now() < deadline) await sleep(Math.min(50, deadline - now()));
            }
            results.push({ pid: target.pid, status: !row || row.startTicks !== target.startTicks ? 'STOPPED_VERIFIED_OWNED_DESCENDANT' : 'NOT_STOPPED_BUDGET_EXHAUSTED' });
        } catch (error) {
            results.push({ pid: target.pid, status: error.code === 'ESRCH' ? 'ALREADY_EXITED' : 'STOP_FAILED', ...(error.code !== 'ESRCH' ? { error: error.message } : {}) });
        }
    }
    return results;
}
module.exports = { parseStat, readProcess, ownedTree, captureLinuxTree, stopLinuxDescendants, sendOwnedSignal };
