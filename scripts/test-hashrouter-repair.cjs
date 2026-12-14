'use strict';
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { spawnSync } = require('node:child_process');
const root = path.resolve(__dirname, '..');
const backup = path.join(root, '.tamar-hashrouter-backup-20261108-140555');
const output = fs.mkdtempSync(path.join(root, 'artifacts/hashrouter-installer-'));
const script = path.join(root, 'Repair-Tamar-HashRouter.ps1');
const sha = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
function walk(dir) {
    return fs.readdirSync(dir, { withFileTypes: true }).flatMap(entry => entry.isDirectory() ? walk(path.join(dir, entry.name)) : [path.join(dir, entry.name)]);
}
function snapshot(directory) {
    return Object.fromEntries(walk(directory).filter(file => !file.includes(path.sep + '.tamar-backups' + path.sep)).map(file => [path.relative(directory, file), sha(fs.readFileSync(file))]));
}
function fixture(name) {
    const directory = path.join(output, name); fs.mkdirSync(directory);
    fs.cpSync(path.join(root, 'tamar-front/src'), path.join(directory, 'tamar-front/src'), { recursive: true });
    for (const file of walk(backup)) {
        const target = path.join(directory, path.relative(backup, file));
        fs.mkdirSync(path.dirname(target), { recursive: true }); fs.copyFileSync(file, target);
    }
    // New files must really be installed, not inherited from the working copy.
    for (const relative of ['tamar-front/src/app/routing/HashNavigationBridge.jsx', 'tamar-front/src/app/routing/tamarNavigation.js', 'tamar-front/src/features/auth/startupRetry.js']) fs.unlinkSync(path.join(directory, relative));
    for (const dependency of ['react', 'react-dom', 'scheduler', 'zustand']) fs.cpSync(path.join(root, 'tamar-front/node_modules', dependency), path.join(directory, 'tamar-front/node_modules', dependency), { recursive: true });
    fs.appendFileSync(path.join(directory, 'tamar-front/src/main.jsx'), '\n// שינוי מקומי בלתי קשור נשמר\n');
    const pkgPath = path.join(directory, 'tamar-front/package.json');
    const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8')); pkg.scripts['local-custom-command'] = 'echo preserved'; fs.writeFileSync(pkgPath, JSON.stringify(pkg, null, 2));
    return directory;
}
let serial = 0;
function invoke(executable, directory, extra = [], expected = 0) {
    const result = spawnSync(executable, ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', script, '-ProjectPath', directory, ...extra], { encoding: 'utf8', windowsHide: true, maxBuffer: 20 * 1024 * 1024 });
    fs.writeFileSync(path.join(output, 'run-' + (++serial) + '.log'), result.stdout + result.stderr);
    assert.equal(result.status, expected, (result.stdout + result.stderr).slice(-6000));
    return result;
}
const results = [];
for (const executable of ['powershell.exe', 'pwsh.exe']) {
    const directory = fixture(executable.replace('.exe', ''));
    const before = snapshot(directory);
    invoke(executable, directory);
    const installed = snapshot(directory);
    assert.ok(fs.readFileSync(path.join(directory, 'tamar-front/src/main.jsx'), 'utf8').includes('שינוי מקומי בלתי קשור נשמר'));
    assert.equal(JSON.parse(fs.readFileSync(path.join(directory, 'tamar-front/package.json'), 'utf8')).scripts['local-custom-command'], 'echo preserved');
    const backupDirectory = path.join(directory, '.tamar-backups', fs.readdirSync(path.join(directory, '.tamar-backups'))[0]);
    invoke(executable, directory); assert.deepEqual(snapshot(directory), installed, 'second run must be byte-idempotent');
    invoke(executable, directory, ['-RestoreFrom', backupDirectory]); assert.deepEqual(snapshot(directory), before, 'restore must recover exact original bytes and remove added files');
    results.push({ executable, apply: true, localChangesPreserved: true, idempotent: true, restoredExactBytes: true });
}
const conflict = fixture('conflict');
const conflictFile = path.join(conflict, 'tamar-front/src/main.jsx');
fs.writeFileSync(conflictFile, fs.readFileSync(conflictFile, 'utf8').replace('render(<App />)', 'render(<CustomApp />)'));
const conflictBefore = snapshot(conflict); invoke('powershell.exe', conflict, [], 1); assert.deepEqual(snapshot(conflict), conflictBefore);
results.push({ overlappingConflictRefusedBeforeMutation: true });
const partial = fixture('partial');
fs.copyFileSync(path.join(root, 'tamar-front/src/main.jsx'), path.join(partial, 'tamar-front/src/main.jsx'));
invoke('powershell.exe', partial);
assert.equal((fs.readFileSync(path.join(partial, 'tamar-front/src/main.jsx'), 'utf8').match(/<HashRouter\b/g) || []).length, 1);
results.push({ partialRepairCompletedWithoutDuplicateRouter: true });
const partialBackup = path.join(partial, '.tamar-backups', fs.readdirSync(path.join(partial, '.tamar-backups'))[0]);
fs.appendFileSync(path.join(partial, 'tamar-front/src/store/session.store.js'), '\n// edit after installation\n');
const afterEdit = snapshot(partial);
invoke('powershell.exe', partial, ['-RestoreFrom', partialBackup], 1);
assert.deepEqual(snapshot(partial), afterEdit, 'restore must protect changes made after installation');
invoke('powershell.exe', partial, ['-RestoreFrom', partialBackup, '-ForceRestore']);
results.push({ laterEditProtected: true, explicitForcedRestore: true });
const parallel = fixture('parallel-router');
fs.writeFileSync(path.join(parallel, 'tamar-front/src/unrelatedRouter.jsx'), "import { BrowserRouter } from 'react-router-dom';\n");
const parallelBefore = snapshot(parallel);
invoke('powershell.exe', parallel, [], 1);
assert.deepEqual(snapshot(parallel), parallelBefore, 'verification failure must roll back all writes');
results.push({ extraRouterRejectedAndAllChangesRolledBack: true });
fs.writeFileSync(path.join(output, 'result.json'), JSON.stringify(results, null, 2));
console.log(JSON.stringify({ output, results }));
