'use strict';
const fs = require('node:fs'), path = require('node:path'), os = require('node:os'), crypto = require('node:crypto'), assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const root = path.resolve(__dirname, '../..');
const output = process.env.TAMAR_INSTALLER_TEST_OUTPUT || path.join(root, 'artifacts/full-authentication-20261124/installer-tests');
fs.mkdirSync(output, { recursive: true });
const delivery = path.join(root, 'artifacts/full-authentication-20261124/delivery');
const manifest = JSON.parse(fs.readFileSync(path.join(delivery, 'manifest.json')));
const script = path.join(delivery, 'Repair-Tamar-Full-Login-OVERWRITE.ps1');
const sourceRoot = path.join(root, 'artifacts/full-authentication-20261124/integrated-candidate');
const sha = file => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const shells = [process.env.SystemRoot + '/System32/WindowsPowerShell/v1.0/powershell.exe', process.env.TAMAR_PWSH || 'pwsh.exe'];
const report = [];
for (const shell of shells) {
    const lab = fs.mkdtempSync(path.join(os.tmpdir(), 'tamar-login-installer-\u05ea\u05de\u05e8-'));
    const reset = () => {
        for (const file of [...manifest.files, ...manifest.dependencies]) {
            const target = path.join(lab, file.path); fs.mkdirSync(path.dirname(target), { recursive: true });
            const baseline = path.join(root, 'artifacts/full-authentication-20261124/baseline', file.path);
            fs.copyFileSync(manifest.files.some(f => f.path === file.path) ? baseline : path.join(sourceRoot, file.path), target);
        }
        fs.writeFileSync(path.join(lab, '.env'), 'SYNTHETIC_ENVIRONMENT=preserved\r\n');
    };
    const call = (mode, expected = 0, file = script, extra = []) => {
        const result = spawnSync(shell, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', file, '-TamarPath', lab, '-Mode', mode, ...extra], { windowsHide: true, encoding: 'utf8', timeout: 30000 });
        const name = path.basename(shell) + '-' + report.length + '-' + mode;
        fs.writeFileSync(path.join(output, name + '.log'), (result.stdout || '') + (result.stderr || '') + (result.error?.stack || ''));
        report.push({ shell, mode, expected, actual: result.status, log: name + '.log' });
        assert.equal(result.status, expected, name + ': ' + result.stdout + result.stderr);
    };
    const original = () => { for (const file of manifest.files) assert.ok(file.allowedHashes.includes(sha(path.join(lab, file.path)))); };
    const installed = () => { for (const file of manifest.files) assert.equal(sha(path.join(lab, file.path)), file.sha256); };
    reset(); original(); call('Install'); installed(); call('Verify'); call('Install'); installed();
    assert.equal(fs.readFileSync(path.join(lab, '.env'), 'utf8'), 'SYNTHETIC_ENVIRONMENT=preserved\r\n');
    call('Rollback'); original(); call('Verify', 1);
    // A failed install must never erase a different editor's new content.
    const concurrentFault = path.join(output,path.basename(shell)+'-concurrent-fault.ps1');
    const otherPath = manifest.files[1].path;
    fs.writeFileSync(concurrentFault,fs.readFileSync(script,'utf8').replace('Log "INSTALLED $($entry.path)"',
        'Log "INSTALLED $($entry.path)"\r\n                    [IO.File]::AppendAllText((Join-Path $root "'+otherPath+'"), "`n// SYNTHETIC CONCURRENT EDIT`n")\r\n                    throw "SYNTHETIC CONCURRENT FAILURE"'));
    call('Install',1,concurrentFault);
    const otherFile=path.join(lab,otherPath), concurrentHash=sha(otherFile);
    assert.ok(fs.readFileSync(otherFile,'utf8').includes('SYNTHETIC CONCURRENT EDIT'),'Recovery erased a concurrent edit');
    call('Verify',1); assert.equal(sha(otherFile),concurrentHash);
    fs.copyFileSync(path.join(root,'artifacts/full-authentication-20261124/baseline',otherPath),otherFile);
    call('Verify',1); original();
    // Missing dependencies and unsupported custom edits fail before mutation.
    const missing = path.join(lab, manifest.dependencies[2].path); fs.renameSync(missing, missing + '.held');
    call('Install', 1); original(); fs.renameSync(missing + '.held', missing);
    const custom = path.join(lab, manifest.files[0].path); fs.appendFileSync(custom, '\n// Unreviewed local change\n');
    const customHash = sha(custom); call('Install', 1); assert.equal(sha(custom), customHash); reset();
    // Inject an exception into a derived lab script after the first actual write.
    const faulty = path.join(output, path.basename(shell) + '-fault.ps1');
    fs.writeFileSync(faulty, fs.readFileSync(script, 'utf8').replace('Log "INSTALLED $($entry.path)"', 'Log "INSTALLED $($entry.path)"\r\n                    throw "SYNTHETIC INSTALL FAILURE"'));
    call('Install', 1, faulty); original();
    call('Install'); installed();
    const backups = fs.readdirSync(path.join(lab, '.tamar-full-login-repair')).filter(name => name.startsWith('backup-')).sort();
    const backup = path.join(lab, '.tamar-full-login-repair', backups.at(-1));
    const journalPath = path.join(backup, 'manifest.json');
    const journal = JSON.parse(fs.readFileSync(journalPath, 'utf8').replace(/^\uFEFF/, ''));
    journal.status = 'INSTALLING'; fs.writeFileSync(journalPath, JSON.stringify(journal));
    call('Verify', 1); original(); // Interrupted install recovered before verification.
    call('Install'); installed();
    fs.appendFileSync(custom, '\n// Changed after installation\n');
    const changedHash = sha(custom); call('Verify', 1); call('Rollback', 1); assert.equal(sha(custom), changedHash);
    fs.copyFileSync(path.join(delivery, 'files', manifest.files[0].path), custom);
    call('Rollback'); original();
    report.push({ shell, result: 'PASS', syntheticLab: lab, environmentPreserved: true, cases: ['install', 'verify', 'reinstall', 'rollback', 'missing component', 'custom edit refusal', 'partial failure recovery', 'interrupted journal recovery', 'modified rollback refusal','concurrent edit preserved during automatic recovery'] });
}
fs.writeFileSync(path.join(output, 'results.json'), JSON.stringify(report, null, 2));
console.log(JSON.stringify({ passed: true, invocations: report.filter(row => row.mode).length }));
