// Offline installer verification. Creates only fresh owned directories under artifacts.
const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto'), cp = require('node:child_process'), assert = require('node:assert/strict');
const root = path.resolve(__dirname, '..'), baseline = path.join(root, 'artifacts/itzi-p0-contract/baseline');
const entries = JSON.parse(fs.readFileSync(path.join(root, 'artifacts/itzi-p0-contract/installation-manifest.json')));
const folder = path.resolve(root, process.env.ITZI_P0_INSTALLER_EVIDENCE_DIR || 'artifacts/itzi-p0-contract/installer-' + new Date().toISOString().replace(/[:.]/g, '-'));
assert.ok(folder.startsWith(path.join(root, 'artifacts/itzi-p0-contract') + path.sep));
assert.equal(fs.existsSync(folder), false, 'Installer tests require a new empty owned directory');
fs.mkdirSync(folder, { recursive: true });
const ps = 'C:/Windows/System32/WindowsPowerShell/v1.0/powershell.exe';
const script = path.join(root, 'Repair-Tamar-ITZI-P0-Contract.ps1');
const hash = file => fs.existsSync(file) ? crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex') : 'absent';
const report = { powershell: ps, scriptSha256: hash(script), tests: [] };
const save = () => fs.writeFileSync(path.join(folder, 'report.json'), JSON.stringify(report, null, 2));
function copyBefore(name) {
    const dir = path.join(folder, name); assert.ok(dir.startsWith(folder + path.sep)); fs.mkdirSync(dir);
    // Full source directories without dependencies, ENV or compiled deployment.
    for (const relative of ['tamar-server/src', 'tamar-server/scripts', 'tamar-server/tests', 'tamar-front/src', 'e2e/itzi']) {
        fs.cpSync(path.join(root, relative), path.join(dir, relative), { recursive: true });
    }
    for (const relative of ['tamar-server/package.json', 'tamar-front/package.json']) fs.copyFileSync(path.join(root, relative), path.join(dir, relative));
    for (const entry of entries) {
        const target = path.join(dir, entry.Path); assert.ok(target.startsWith(dir + path.sep));
        fs.mkdirSync(path.dirname(target), { recursive: true });
        if (entry.Before === 'absent') { if (fs.existsSync(target)) fs.unlinkSync(target); }
        else fs.copyFileSync(path.join(baseline, entry.Path), target);
        assert.equal(hash(target), entry.Before);
    }
    fs.writeFileSync(path.join(dir, 'tamar-server/.env'), 'SYNTHETIC_SENTINEL=keep\r\n');
    fs.writeFileSync(path.join(dir, 'unrelated.txt'), 'preserve unrelated file');
    return dir;
}
function invoke(dir, extra = [], scriptOverride) {
    const args = ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', scriptOverride || script, ...(!scriptOverride ? ['-TamarPath', dir, ...extra] : [])];
    const result = cp.spawnSync(ps, args, { encoding: 'utf8', windowsHide: true, timeout: 120000, maxBuffer: 8 * 1024 * 1024 });
    fs.writeFileSync(path.join(folder, 'command-' + report.tests.length + '.log'), result.stdout + result.stderr);
    if (result.error) throw result.error;
    const logs = fs.readdirSync(dir).filter(name => /^Tamar-ITZI-P0-.*\.json$/.test(name)).sort();
    const json = logs.length ? JSON.parse(fs.readFileSync(path.join(dir, logs.at(-1)))) : null;
    assert.equal(fs.readFileSync(path.join(dir, 'tamar-server/.env'), 'utf8'), 'SYNTHETIC_SENTINEL=keep\r\n');
    assert.equal(fs.readFileSync(path.join(dir, 'unrelated.txt'), 'utf8'), 'preserve unrelated file');
    return { ...result, json };
}
function step(name, fn) {
    try { fn(); report.tests.push({ name, status: 'PASS' }); console.log('PASS ' + name); }
    catch (error) { report.tests.push({ name, status: 'FAIL', error: error.stack }); save(); throw error; }
    save();
}
const clean = copyBefore('clean');
step('PowerShell 5.1 CheckOnly preserves all preimages', () => {
    const result = invoke(clean, ['-CheckOnly']); assert.equal(result.status, 0, result.stdout + result.stderr);
    assert.ok(result.json.CheckOnly); entries.forEach(entry => assert.equal(hash(path.join(clean, entry.Path)), entry.Before));
});
let backup;
step('Clean supported baseline installs every final byte and verifies OpenAPI', () => {
    const result = invoke(clean); assert.equal(result.status, 0, result.stdout + result.stderr);
    assert.equal(result.json.Success, true); assert.equal(result.json.Files.filter(row => row.Status === 'CHANGED_VERIFIED').length, entries.length);
    entries.forEach(entry => assert.equal(hash(path.join(clean, entry.Path)), entry.After)); backup = result.json.Backup;
});
step('Second install changes no source files and creates no duplicate backup', () => {
    const result = invoke(clean); assert.equal(result.status, 0, result.stdout + result.stderr);
    assert.equal(result.json.Files.filter(row => row.Status === 'ALREADY_UPDATED').length, entries.length); assert.equal(result.json.Backup, null);
});
step('Explicit restore recovers all old bytes and removes only newly installed files', () => {
    const result = invoke(clean, ['-RestoreBackup', backup]); assert.equal(result.status, 0, result.stdout + result.stderr);
    entries.forEach(entry => assert.equal(hash(path.join(clean, entry.Path)), entry.Before));
});
const conflict = copyBefore('conflict'), conflictedPath = 'tamar-server/src/modules/itzi/validation.js';
fs.appendFileSync(path.join(conflict, conflictedPath), '\n// Independent local edit must survive.\n');
const conflictedHash = hash(path.join(conflict, conflictedPath));
step('Unknown file blocks the entire runtime group; independent documentation proceeds; exit is nonzero', () => {
    const result = invoke(conflict); assert.equal(result.status, 1); assert.equal(result.json.Success, false);
    for (const entry of entries.filter(e => e.Group !== 'documentation')) assert.equal(hash(path.join(conflict, entry.Path)), entry.Path === conflictedPath ? conflictedHash : entry.Before);
    assert.ok(result.json.Files.some(row => row.Status === 'CONFLICT'));
    assert.ok(result.json.Files.some(row => row.Group === 'documentation' && row.Status === 'CHANGED_VERIFIED'));
});
const rollback = copyBefore('rollback'), lockTarget = path.join(rollback, conflictedPath);
const quote = value => "'" + value.replaceAll("'", "''") + "'";
const lockScript = path.join(folder, 'hold-file.ps1');
fs.writeFileSync(lockScript, '\ufeff' + `$f=[IO.File]::Open(${quote(lockTarget)},[IO.FileMode]::Open,[IO.FileAccess]::Read,[IO.FileShare]::Read)\r\ntry { & ${quote(ps)} -NoProfile -NonInteractive -ExecutionPolicy Bypass -File ${quote(script)} -TamarPath ${quote(rollback)}; $c=$LASTEXITCODE } finally { $f.Dispose() }\r\nexit $c\r\n`);
step('Mid-group write failure rolls back already written runtime files and reports failure', () => {
    const result = invoke(rollback, [], lockScript); assert.equal(result.status, 1, result.stdout + result.stderr);
    assert.equal(result.json.Success, false); assert.ok(result.json.Files.some(row => row.Status === 'ROLLED_BACK'));
    entries.filter(entry => entry.Group !== 'documentation').forEach(entry => assert.equal(hash(path.join(rollback, entry.Path)), entry.Before));
});
report.pass = report.tests.filter(test => test.status === 'PASS').length; report.fail = report.tests.length - report.pass; save(); console.log(JSON.stringify({ folder, pass: report.pass, fail: report.fail }));
