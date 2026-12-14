#requires -Version 5.1
<# Automatic offline stages. Output is local files only. Never imports a database. #>
[CmdletBinding()]
param(
    [Parameter(Mandatory=$true)][string]$OutputDirectory,
    [string]$CaptureDirectory,
    [string]$DecisionsPath,
    [string]$TargetCodeDirectory,
    [ValidateSet('contains','suffix')][string]$DatabaseSelectorMode = 'contains'
)
Set-StrictMode -Version 2
$ErrorActionPreference = 'Stop'
$engine = Join-Path $PSScriptRoot 'Convert-TamarLegacy-V4.ps1'
$root = [IO.Path]::GetFullPath($OutputDirectory)
$stamp = [guid]::NewGuid().ToString('N')
$stage = 'SelfTest'
$result = @{ status='FAILED'; stage=$stage; exitCode=3; targetDirectory=$null; migrationReady=$false; selector=@{mode=$DatabaseSelectorMode;value='-3'} }
function Read-Result([string]$folder,[string]$name) {
    return Get-Content -Raw -Encoding UTF8 -LiteralPath (Join-Path $folder $name) | ConvertFrom-Json
}
function Run-Stage([string]$name,[string]$folder,[hashtable]$extra,[int[]]$accepted) {
    $script:stage = $name
    $args = @{Stage=$name;OutputDirectory=$folder;ConsoleDetail='Summary';DatabaseSelectorMode=$DatabaseSelectorMode;DatabaseSelectorValue='-3'}
    foreach ($key in $extra.Keys) { $args[$key]=$extra[$key] }
    & $engine @args *>&1 | Tee-Object -FilePath (Join-Path $root ($stamp+'-'+$name+'.log'))
    if ($LASTEXITCODE -notin $accepted) { throw ('Stage '+$name+' failed with exit '+$LASTEXITCODE) }
}
function Assert-Scope([string]$folder) {
    $capture=Read-Result $folder 'capture.json'
    if ($capture.scope.databaseSelector.mode -cne $DatabaseSelectorMode -or $capture.scope.databaseSelector.value -cne '-3') {
        throw 'Capture selector differs. A suffix capture does not cover contains. Use a fresh output for the wider source.'
    }
    foreach ($db in $capture.databases) {
        $matches = if ($DatabaseSelectorMode -eq 'contains') { $db.name.Contains('-3') } else { $db.name.EndsWith('-3',[StringComparison]::Ordinal) }
        if (-not $matches) { throw 'Capture contains a database outside the selected scope.' }
    }
}
try {
    if (-not (Test-Path -LiteralPath $engine -PathType Leaf)) { throw 'Extract the full offline package beside this launcher.' }
    if (-not (Test-Path -LiteralPath $root)) { New-Item -ItemType Directory -Path $root | Out-Null }
    Write-Host ('Selection: '+$DatabaseSelectorMode+' literal -3')
    Run-Stage 'SelfTest' (Join-Path $root ('SelfTest-'+$stamp)) @{} @(0)
    if (-not $CaptureDirectory) {
        $CaptureDirectory=Join-Path $root 'Export'
        if (-not (Test-Path -LiteralPath $CaptureDirectory)) {
            if (-not $env:TAMAR_SOURCE_URI) { throw 'Set TAMAR_SOURCE_URI for read-only source access, or provide CaptureDirectory.' }
            $inspect=Join-Path $root ('Inspect-'+$stamp)
            Run-Stage 'Inspect' $inspect @{} @(0)
            Assert-Scope $inspect
            Run-Stage 'Export' $CaptureDirectory @{} @(2)
        }
    }
    $CaptureDirectory=[IO.Path]::GetFullPath($CaptureDirectory)
    Assert-Scope $CaptureDirectory
    $captureState=Read-Result $CaptureDirectory 'run-state.json'
    $captureSummary=Read-Result $CaptureDirectory 'summary.json'
    if ($captureState.state -cne 'SEALED' -or $captureSummary.captureComplete -ne $true) { throw 'Interrupted/incomplete export retained. Use a new output directory.' }
    $plan=Join-Path $root ('Plan-'+$stamp)
    $extra=@{CaptureDirectory=$CaptureDirectory}
    if ($DecisionsPath) { $extra.DecisionsPath=[IO.Path]::GetFullPath($DecisionsPath) }
    if ($TargetCodeDirectory) { $extra.TargetCodeDirectory=[IO.Path]::GetFullPath($TargetCodeDirectory) }
    Run-Stage 'Plan' $plan $extra @(0,2)
    $planned=Read-Result $plan 'plan-summary.json'
    $result.captureDirectory=$CaptureDirectory
    $result.planDirectory=$plan
    $result.blockingCount=$planned.blockingCount
    $result.targetCodeMatches=$planned.targetCodeMatches
    if ($planned.canAttemptConversion -ne $true) {
        $result.status='WAITING_FOR_VERIFIED_MAPPING_OR_TARGET'; $result.exitCode=2
    } else {
        $converted=Join-Path $root 'Converted'
        if (-not (Test-Path -LiteralPath $converted)) { Run-Stage 'Convert' $converted $extra @(2) }
        $summary=Read-Result $converted 'summary.json'
        if ($summary.conversionComplete -ne $true -or $summary.targetDocumentsCreatedInFiles -le 0) { throw 'No complete converted target exists.' }
        if ((Get-FileHash -LiteralPath (Join-Path $converted 'mapping.used.ejson')).Hash -ne (Get-FileHash -LiteralPath (Join-Path $plan 'mapping.proposal.ejson')).Hash) { throw 'Existing conversion uses different decisions. Use a new output directory.' }
        Run-Stage 'Verify' $converted @{} @(0)
        $result.status='LOCAL_FILES_VERIFIED_REHEARSAL_REQUIRED'; $result.exitCode=0
        $result.targetDirectory=Join-Path $converted 'target'
        $result.targetDocuments=$summary.targetDocumentsCreatedInFiles
    }
} catch {
    $result.status='FAILED'; $result.exitCode=3
    Write-Host $_.Exception.Message -ForegroundColor Red
} finally {
    $result.stage=$stage
    if (Test-Path -LiteralPath $root -PathType Container) {
        $result | ConvertTo-Json -Depth 8 | Set-Content -Encoding UTF8 -LiteralPath (Join-Path $root 'RESULT.json')
    }
}
exit $result.exitCode
