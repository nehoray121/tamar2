const fs = require('node:fs'), path = require('node:path'), zlib = require('node:zlib');
const root = path.resolve(__dirname, '..');
const kinds = {
    'tamar-server/src/modules/tickets/domain/typedFieldValidation.js': 'typed',
    'tamar-server/src/modules/tickets/services/TicketService.js': 'ticketService',
    'tamar-server/src/modules/tickets/models/Ticket.js': 'schema',
    'tamar-server/src/modules/tickets/services/ticketDto.js': 'dto',
    'tamar-server/src/modules/settings/services/SettingsService.js': 'settings',
    'tamar-front/src/features/inquiries/domain/typedFieldValues.js': 'frontTyped',
    'tamar-front/src/features/inquiries/layout/InquiryFormField.jsx': 'formField',
    'tamar-front/src/pages/TicketListPage/TicketModal.jsx': 'modal',
    'tamar-server/tests/itzi-contract.unit.test.cjs': 'contractTest',
    'tamar-server/tests/phase4-ticket-http.integration.test.js': 'httpContractTest',
    'tamar-server/src/modules/tickets/domain/historicalFieldPolicy.js': 'owned',
    'tamar-server/src/modules/tickets/domain/fieldDefinitionContract.js': 'owned',
    'tamar-front/src/features/inquiries/domain/historicalFields.js': 'owned',
    'tamar-server/tests/historical-required-fields.unit.test.cjs': 'owned',
    'tamar-server/tests/historical-required-fields.integration.test.cjs': 'owned',
    'tamar-front/src/features/inquiries/__tests__/historicalFields.test.js': 'owned'
};
const files = Object.fromEntries(Object.entries(kinds).map(([file, kind]) => {
    let source = fs.readFileSync(path.join(root, file), 'utf8');
    if (kind === 'owned' && !source.startsWith('// Tamar historical field compatibility v1')) {
        source = '// Tamar historical field compatibility v1\n' + source;
        fs.writeFileSync(path.join(root, file), source);
    }
    return [file, { kind, source }];
}));
const payload = { version: 1, engine: fs.readFileSync(path.join(__dirname, 'historical-fields-installer.cjs'), 'utf8'), files };
const encoded = zlib.gzipSync(JSON.stringify(payload)).toString('base64').match(/.{1,120}/g).join('\n');
const ps = `#Requires -Version 5.1
<#
Standalone, offline source repair. Requires the project's existing Node.js,
@babel/parser and esbuild dependencies. No MongoDB connections, installations,
service restarts or production build-directory changes are performed.
Usage: .\\Repair-Tamar-Historical-Required-Fields.ps1 -ProjectPath 'C:\\path\\tamar'
Restore: add -RestoreFrom 'C:\\path\\tamar\\.tamar-historical-required-backups\\RUN'
#>
[CmdletBinding()]
param(
    [Parameter()][string]$ProjectPath = $PSScriptRoot,
    [Parameter()][string]$RestoreFrom
)
$ErrorActionPreference = 'Stop'
$temporary = $null
try {
    $resolvedProject = (Resolve-Path -LiteralPath $ProjectPath).Path
    $node = (Get-Command node -ErrorAction Stop).Source
    $packed = @'
${encoded}
'@
    $bytes = [Convert]::FromBase64String(($packed -replace '\\s',''))
    $memory = New-Object System.IO.MemoryStream(,$bytes)
    $gzip = New-Object System.IO.Compression.GZipStream($memory, [System.IO.Compression.CompressionMode]::Decompress)
    $reader = New-Object System.IO.StreamReader($gzip, [Text.Encoding]::UTF8)
    try { $json = $reader.ReadToEnd() } finally { $reader.Dispose(); $gzip.Dispose(); $memory.Dispose() }
    $payload = $json | ConvertFrom-Json
    $temporary = Join-Path ([IO.Path]::GetTempPath()) ('tamar-historical-repair-' + [Guid]::NewGuid().ToString('N'))
    [IO.Directory]::CreateDirectory($temporary) | Out-Null
    $utf8 = New-Object System.Text.UTF8Encoding($false)
    $enginePath = Join-Path $temporary 'repair.cjs'
    $payloadPath = Join-Path $temporary 'payload.json'
    [IO.File]::WriteAllText($enginePath, $payload.engine, $utf8)
    [IO.File]::WriteAllText($payloadPath, $json, $utf8)
    Write-Host 'Checking Tamar structure and preparing structural repair...' -ForegroundColor Cyan
    if ($RestoreFrom) { & $node $enginePath $resolvedProject $payloadPath $RestoreFrom }
    else { & $node $enginePath $resolvedProject $payloadPath }
    if ($LASTEXITCODE -ne 0) { throw 'Repair failed. See the detailed LOG in .tamar-historical-required-backups. Automatic rollback was attempted after any applied changes.' }
    Write-Host 'Tamar historical field repair/restore completed successfully.' -ForegroundColor Green
    Write-Host 'No application services or IIS were restarted.' -ForegroundColor Green
} catch {
    Write-Host ('ERROR: ' + $_.Exception.Message) -ForegroundColor Red
    exit 1
} finally {
    if ($temporary) {
        # Only the two exact helper files created by this invocation are removed.
        foreach ($name in @('repair.cjs', 'payload.json')) {
            $helper = Join-Path $temporary $name
            if (Test-Path -LiteralPath $helper) { Remove-Item -LiteralPath $helper -Force }
        }
        [IO.Directory]::Delete($temporary, $false)
    }
}
`;
fs.writeFileSync(path.join(root, 'Repair-Tamar-Historical-Required-Fields.ps1'), '\ufeff' + ps);
fs.writeFileSync(path.join(root, 'artifacts/historical-required-fields/installer-payload.json'), JSON.stringify(payload));
console.log('Packaged ' + Object.keys(files).length + ' source/test files; standalone PS1 written.');
