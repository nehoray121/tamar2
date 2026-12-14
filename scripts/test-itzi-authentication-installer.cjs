// Reuses the independently exercised transactional installer acceptance suite,
// with a fresh owned checkout per PowerShell engine. No IIS/real ENV/DB changes.
const fs = require('node:fs'), path = require('node:path'), cp = require('node:child_process'), assert = require('node:assert/strict');
const root = path.resolve(__dirname, '..');
const source = fs.readFileSync(path.join(__dirname, 'test-itzi-p0-installer.cjs'), 'utf8');
const stamp = new Date().toISOString().replace(/[:.]/g, '-');
for (const variant of ['current', 'before-bridge']) for (const [name, shell] of [['ps51', 'C:/Windows/System32/WindowsPowerShell/v1.0/powershell.exe'], ['ps7', process.env.ITZI_TEST_PWSH || 'C:/Program Files/PowerShell/7/pwsh.exe']]) {
    assert.ok(fs.existsSync(shell), 'PowerShell engine must exist: ' + shell);
    let test = source.replaceAll('ITZI-P0-Contract', 'ITZi-Authentication').replaceAll('ITZI-P0', 'ITZi-Authentication').replaceAll('itzi-p0-contract', 'itzi-windows-only')
        .replaceAll('ITZI_P0_INSTALLER_EVIDENCE_DIR', 'ITZI_AUTH_INSTALLER_EVIDENCE_DIR')
        .replaceAll('tamar-server/src/modules/itzi/validation.js', 'tamar-server/src/modules/itzi/http/externalErrorHandler.js')
        .replaceAll('PowerShell 5.1', name)
        .replace("const ps = 'C:/Windows/System32/WindowsPowerShell/v1.0/powershell.exe';", 'const ps = ' + JSON.stringify(shell) + ';')
        .replace("const root = path.resolve(__dirname, '..')", 'const root = ' + JSON.stringify(root))
        .replace('const json = logs.length ? JSON.parse(fs.readFileSync(path.join(dir, logs.at(-1)))) : null;', 'const reportPath = result.stdout.match(/ REPORT ([^\\r\\n]+\\.json)/)?.[1]; const json = reportPath ? JSON.parse(fs.readFileSync(reportPath)) : null;')
        .replace(".length, entries.length);\n    entries.forEach", ".length, entries.filter(entry => entry.Before !== entry.After).length);\n    entries.forEach");
    if (variant === 'before-bridge') {
        const old = JSON.parse(fs.readFileSync(path.join(root, 'artifacts/itzi-authentication/installation-manifest.json')));
        test = test.replace("const folder = path.resolve", 'const oldEntries = ' + JSON.stringify(old) + ';\nfor (const entry of entries) { const earlier=oldEntries.find(item=>item.Path===entry.Path); if(earlier) entry.Before=earlier.Before; }\nconst folder = path.resolve')
            .replace('else fs.copyFileSync(path.join(baseline, entry.Path), target);', "else fs.copyFileSync(path.join(oldEntries.some(item=>item.Path===entry.Path) ? path.join(root,'artifacts/itzi-authentication/baseline') : baseline, entry.Path), target);");
    }
    const directory = path.join(root, 'artifacts/itzi-windows-only');
    const file = path.join(directory, 'installer-test-' + variant + '-' + name + '-' + stamp + '.cjs');
    fs.writeFileSync(file, test);
    const result = cp.spawnSync(process.execPath, [file], { cwd: root, stdio: 'inherit', windowsHide: true,
        env: { ...process.env, ITZI_AUTH_INSTALLER_EVIDENCE_DIR: 'artifacts/itzi-windows-only/installer-' + variant + '-' + name + '-' + stamp } });
    if (result.status !== 0) process.exit(result.status || 1);
}
