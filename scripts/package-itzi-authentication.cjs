const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto'), zlib = require('node:zlib');
const root = path.resolve(__dirname, '..'), baseline = path.join(root, 'artifacts/itzi-windows-only/baseline');
const previous = JSON.parse(fs.readFileSync(path.join(root, 'artifacts/itzi-authentication/installation-manifest.json')));
const hash = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
const runtime = [
    'tamar-server/src/app.js', 'tamar-server/src/api/routes/index.js', 'tamar-server/src/modules/itzi/ItziService.js', 'tamar-server/src/modules/itzi/http/windowsConnection.js',
    'tamar-server/src/modules/itzi/http/itzi.routes.js', 'tamar-server/src/modules/itzi/http/externalErrorHandler.js',
    'tamar-server/scripts/write-itzi-openapi.js', 'tamar-server/scripts/itzi-authentication-openapi.js', 'docs/itzi-openapi.json',
    'deployment/itzi-iis/TamarItziAuthenticationModule.cs', 'deployment/itzi-iis/Configure-Tamar-ITZi-IIS.ps1', 'deployment/itzi-iis/Test-Tamar-ITZi-Connection.ps1'
];
const tests = ['tamar-server/tests/itzi-authentication.integration.test.cjs', 'tamar-server/tests/itzi-windows-contract.unit.test.cjs', 'deployment/itzi-iis/AuthenticationPolicyTests.cs', 'e2e/itzi/run-authentication-browser.cjs', 'e2e/itzi/fixture.cjs', 'e2e/itzi/windows-fixture.cjs', 'e2e/itzi/acceptance-browser-runtime.cjs'];
const documentation = ['docs/Tamar_Contract_Support_v2.1.md', 'docs/Tamar-ITZi-Authentication.he.md'];
const entries = Object.entries({ runtime, tests, documentation }).flatMap(([Group, files]) => files.map(Path => {
    const bytes = fs.readFileSync(path.join(root, Path)), before = path.join(baseline, Path);
    const Before = fs.existsSync(before) ? hash(fs.readFileSync(before)) : 'absent';
    const earlier = previous.find(entry => entry.Path === Path);
    return { Path, Group, Before, AcceptedBefore: [...new Set([Before, ...(earlier ? [earlier.Before] : [])])], After: hash(bytes), Content: bytes.toString('base64') };
})).filter(entry => entry.AcceptedBefore.some(value => value !== entry.After));
let template = fs.readFileSync(path.join(__dirname, 'itzi-p0-installer.template.ps1'), 'utf8')
    .replaceAll('ITZI-P0', 'ITZi-Authentication').replaceAll('itzi-p0', 'itzi-authentication').replaceAll('IT-Zi P0', 'IT-Zi authentication')
    .replace('[string]$RestoreBackup\n', '[string]$RestoreBackup\n');
template = template.replace('[string]$RestoreBackup\r\n', '[string]$RestoreBackup\n');
template = template.replace('[string]$RestoreBackup\n', `[string]$RestoreBackup,
    [switch]$ConfigureIis,
    [string]$SiteName,
    [string]$ApplicationPath = '/',
    [string]$AllowedWindowsGroupSid,
    [string]$ConnectionId,
    [string]$RestoreIisBackup
`);
if (!template.includes('[switch]$ConfigureIis')) throw Error('Parameter insertion failed');

// Accept only exact reviewed preimages from either before or after the earlier
// authentication patch. The journal records the ACTUAL preimage for rollback.
template = template.replace("$_.Before -eq $item.Before", "@($_.AcceptedBefore) -contains $item.Before")
    .replace("elseif ($state -eq $entry.Before)", "elseif (@($entry.AcceptedBefore) -contains $state)")
    .replace("elseif ($status -eq 'PENDING') { $pending.Add($entry) | Out-Null }", "elseif ($status -eq 'PENDING') { $entry.Before=$state; $pending.Add($entry) | Out-Null }");
if (!template.includes('$entry.Before=$state') || !template.includes('@($_.AcceptedBefore) -contains $item.Before')) throw Error('Preimage compatibility insertion failed');
template = template.replace('Set-StrictMode -Version 2.0', `# Source installation is the default. -ConfigureIis explicitly configures IIS
# using the embedded offline bridge helper. No service-wide iisreset is used.
Set-StrictMode -Version 2.0`);
template = template.replace('function Check-Code($Entries) {', `function Invoke-IisConfiguration {
    $helper = @($entries | Where-Object Path -eq 'deployment/itzi-iis/Configure-Tamar-ITZi-IIS.ps1')[0]
    $code = $utf8.GetString([Convert]::FromBase64String($helper.Content))
    $arguments = @{ TamarPath=$root; SiteName=$SiteName; ApplicationPath=$ApplicationPath; AllowedWindowsGroupSid=$AllowedWindowsGroupSid;
        ConnectionId=$ConnectionId; CheckOnly=[bool]$CheckOnly; RestoreBackup=$RestoreIisBackup }
    & ([ScriptBlock]::Create($code)) @arguments
}
function Check-Code($Entries) {`);
template = template.replace('    & ([ScriptBlock]::Create($code)) @arguments', () => `    if ($PSVersionTable.PSVersion.Major -lt 6) { & ([ScriptBlock]::Create($code)) @arguments; return }
    # IIS administration uses the Windows .NET Framework assembly. From PS7,
    # invoke the built-in x64 Windows PowerShell host. Parameters are public
    # connection-policy identifiers; there is no application credential.
    $childCode=@'
$ErrorActionPreference='Stop'
$ProgressPreference='SilentlyContinue'
$env:PSModulePath=[IO.Path]::Combine($PSHOME,'Modules')
[Console]::InputEncoding=New-Object Text.UTF8Encoding($false)
[Console]::OutputEncoding=New-Object Text.UTF8Encoding($false)
try {
    $inputData=[Console]::In.ReadToEnd() | ConvertFrom-Json
    $parameters=@{}
    foreach ($property in $inputData.Arguments.PSObject.Properties) { $parameters[$property.Name]=$property.Value }
    & ([ScriptBlock]::Create($inputData.Code)) @parameters
    exit 0
} catch { Write-Error 'IIS configuration failed. See the protected IIS installation log; no credential was printed.'; exit 1 }
'@
    $info=New-Object Diagnostics.ProcessStartInfo
    $info.FileName=Join-Path $env:windir 'System32\\WindowsPowerShell\\v1.0\\powershell.exe'
    $info.Arguments='-NoProfile -NonInteractive -OutputFormat Text -ExecutionPolicy Bypass -EncodedCommand ' + [Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes($childCode))
    $info.UseShellExecute=$false; $info.CreateNoWindow=$true
    $info.RedirectStandardInput=$true; $info.RedirectStandardOutput=$true; $info.RedirectStandardError=$true
    $info.StandardInputEncoding=New-Object Text.UTF8Encoding($false)
    $info.StandardOutputEncoding=New-Object Text.UTF8Encoding($false)
    $info.StandardErrorEncoding=New-Object Text.UTF8Encoding($false)
    $process=New-Object Diagnostics.Process; $process.StartInfo=$info
    try {
        $process.Start() | Out-Null
        $stdout=$process.StandardOutput.ReadToEndAsync(); $stderr=$process.StandardError.ReadToEndAsync()
        $process.StandardInput.Write((@{ Code=$code; Arguments=$arguments } | ConvertTo-Json -Depth 5 -Compress))
        $process.StandardInput.Close(); $process.WaitForExit()
        Log $stdout.GetAwaiter().GetResult(); Log $stderr.GetAwaiter().GetResult()
        if ($process.ExitCode -ne 0) { throw 'IIS configuration failed in the Windows PowerShell host' }
    } finally { $process.Dispose() }
`);
template = template.replace('foreach ($entry in $Entries) {\n', 'foreach ($entry in $Entries) {\n');
template = template.replace("if ($entry.Path -match '\\.(js|cjs|mjs)$') {", () => `if ($entry.Path -match '\\.ps1$') {
            $tokens=$null; $errors=$null
            [Management.Automation.Language.Parser]::ParseFile((Safe-Path $root $entry.Path),[ref]$tokens,[ref]$errors) | Out-Null
            if ($errors) { throw ('PowerShell syntax check failed: ' + $entry.Path) }
        }
        if ($entry.Path -match '\\.(js|cjs|mjs)$') {`);
template = template.replace('if ($RestoreBackup) {', `if ($RestoreIisBackup) {
        if ($RestoreBackup -or $ConfigureIis -or $CheckOnly) { throw 'Choose one restore operation' }
        Invoke-IisConfiguration
        Log 'IIS_RESTORE_COMPLETE'
    } elseif ($RestoreBackup) {`);
template = template.replace("if ($failed) { Log 'INCOMPLETE", "if (!$failed -and $ConfigureIis) { Invoke-IisConfiguration; Log 'IIS_CONFIGURATION_STEP_COMPLETE: perform real HTTPS acceptance before enabling ITZ Windows mode.' }\n        if ($failed) { Log 'INCOMPLETE");
template = template.replaceAll('Frontend build and normal service restart are still required; no deployment or database changes were performed.', 'Restart the normal Node application after source installation. IIS is configured only with -ConfigureIis; target HTTPS acceptance is still required. No database changes were performed.')
    .replaceAll('Rebuild frontend and restart through the normal deployment process.', 'Restart through the normal deployment process. Restore IIS separately before removing an installed bridge.')
    .replace('SourceOnly=$true;', 'SourceOnly=(!$ConfigureIis -and !$RestoreIisBackup); IisConfigurationRequested=[bool]$ConfigureIis; RealIisAcceptance=\'NOT_RUN\';');
template = template.replace(/<#([\s\S]*?)#>/, `<#
.SYNOPSIS
Offline IT-Zi authentication repair with exact source preimages, backup and rollback.
.DESCRIPTION
Default: source only. Accepts exact reviewed P0 or later authentication preimages;
the earlier authentication bridge does not need to be installed first.
Does not edit ENV or DB. ITZ authentication is Windows Negotiate ONLY.
-ConfigureIis: on the TARGET IIS server, configure the included Windows connection
bridge using the EXISTING connection-policy ID, preserving scopes and replay.
Requires elevated x64 PowerShell, existing HTTPS/iisnode/Windows Auth/.NET Framework,
a dedicated application pool. Windows is required on the ITZ namespace and its
dedicated rewrite alias only; existing normal Tamar authentication is retained.
Never disables application/integration authorization. Never downloads anything.
-CheckOnly: source/IIS preflight; logs and protected backup directory may be created.
-RestoreBackup: restore source. -RestoreIisBackup: restore protected IIS snapshot
only when no later configuration edits would be overwritten. Restore IIS FIRST.
.EXAMPLE
.\\Repair-Tamar-ITZi-Authentication.ps1 -TamarPath 'C:\\Tamar' -CheckOnly
.EXAMPLE
.\\Repair-Tamar-ITZi-Authentication.ps1 -TamarPath 'C:\\Tamar' -ConfigureIis -SiteName 'Tamar' -AllowedWindowsGroupSid 'S-1-5-21-111-222-333-444' -ConnectionId '0123456789abcdef01234567'
#>`);
const bytes = Buffer.from(JSON.stringify(entries));
const script = '\ufeff' + template.replace('__PAYLOAD__', zlib.gzipSync(bytes, { level: 9 }).toString('base64')).replace('__PAYLOAD_HASH__', hash(bytes)).replace(/\r?\n/g, '\r\n');
fs.writeFileSync(path.join(root, 'Repair-Tamar-ITZi-Authentication.ps1'), script);
fs.writeFileSync(path.join(root, 'artifacts/itzi-windows-only/installation-manifest.json'), JSON.stringify(entries.map(({ Content, ...entry }) => entry), null, 2));
console.log(JSON.stringify({ files: entries.length, bytes: Buffer.byteLength(script), sha256: hash(Buffer.from(script)) }));
