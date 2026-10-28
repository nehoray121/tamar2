// Windows descendants are stopped only after an ancestry and creation-time
// snapshot rooted in our still-live ChildProcess handle. Never target by name.
const { execFile } = require('node:child_process');
function powershell(source, timeoutMs = 6000) {
    const encoded = Buffer.from(source, 'utf16le').toString('base64');
    return new Promise((resolve, reject) => execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', encoded],
        { windowsHide: true, timeout: Math.max(1, timeoutMs), maxBuffer: 2 * 1024 * 1024 }, (error, stdout) => error ? reject(error) : resolve(stdout.trim())));
}
function descendants(rows, rootPid) {
    const root = rows.find(row => row.pid === rootPid);
    if (!root) return [];
    const found = [{ ...root, depth: 0 }], seen = new Set([rootPid]);
    for (let at = 0; at < found.length; at++) {
        const parent = found[at];
        for (const row of rows) if (row.parentPid === parent.pid && !seen.has(row.pid) && Date.parse(row.createdAt) >= Date.parse(parent.createdAt)) {
            found.push({ ...row, depth: parent.depth + 1 }); seen.add(row.pid);
        }
    }
    return found;
}
async function captureOwnedTree(child, { timeoutMs = 6000 } = {}) {
    if (process.platform === 'linux') return require('./linux-owned-processes.cjs').captureLinuxTree(child, { timeoutMs });
    if (process.platform !== 'win32') return { supported: false, reason: 'Only the live child handle is stopped on this host', processes: [] };
    if (child.exitCode !== null || child.signalCode !== null) return { supported: true, processes: [], reason: 'Root already exited; descendant discovery refused' };
    const raw = await powershell("@(Get-CimInstance Win32_Process | ForEach-Object { [pscustomobject]@{ pid=[int]$_.ProcessId; parentPid=[int]$_.ParentProcessId; createdAt=$_.CreationDate.ToUniversalTime().ToString('o') } }) | ConvertTo-Json -Compress", timeoutMs);
    const rows = JSON.parse(raw), tree = descendants(rows, child.pid), root = tree[0];
    if (!root || !child._tamarOwnedStartMs || Math.abs(Date.parse(root.createdAt) - child._tamarOwnedStartMs) > 10000) {
        return { supported: true, processes: [], reason: 'Root creation-time ownership check failed; descendant stop refused' };
    }
    return { supported: true, verifiedAt: new Date().toISOString(), rootPid: child.pid, rootStartedAt: new Date(child._tamarOwnedStartMs).toISOString(), processes: tree };
}
async function stopVerifiedDescendants(snapshot, { timeoutMs = 6000 } = {}) {
    if (snapshot.platform === 'linux') return require('./linux-owned-processes.cjs').stopLinuxDescendants(snapshot, { timeoutMs });
    const targets = snapshot.processes.filter(row => row.depth > 0).sort((a, b) => b.depth - a.depth);
    if (!targets.length) return [];
    const serialized = Buffer.from(JSON.stringify(targets), 'utf8').toString('base64');
    const source = `$targets = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${serialized}')) | ConvertFrom-Json
@($targets | ForEach-Object {
    $target = $_; $current = Get-CimInstance Win32_Process -Filter ('ProcessId=' + [int]$target.pid)
    if ($null -eq $current) { [pscustomobject]@{pid=$target.pid;status='ALREADY_EXITED'} }
    elseif ($current.CreationDate.ToUniversalTime().ToString('o') -ceq $target.createdAt -and [int]$current.ParentProcessId -eq [int]$target.parentPid) {
        Stop-Process -Id ([int]$target.pid) -ErrorAction Stop
        [pscustomobject]@{pid=$target.pid;status='STOPPED_VERIFIED_OWNED_DESCENDANT'}
    } else { [pscustomobject]@{pid=$target.pid;status='IDENTITY_CHANGED_STOP_REFUSED'} }
}) | ConvertTo-Json -Compress`;
    const raw = await powershell(source, timeoutMs); return raw ? [].concat(JSON.parse(raw)) : [];
}
module.exports = { captureOwnedTree, stopVerifiedDescendants, descendants };
