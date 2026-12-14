#requires -Version 5.1
<#
.SYNOPSIS
Installs the reviewed IT-Zi P0 source repair offline, with backups and rollback.
.DESCRIPTION
Contains all changed server, frontend, OpenAPI and test files. No downloads,
npm install, ENV edits, database access, credentials, service changes or Git writes.
Only exact reviewed preimages or exact final files are accepted. Dependent runtime
files form one transaction. Documentation can proceed independently after conflicts.
Stop Tamar application processes before installation. After success, build the
frontend with the existing production configuration and restart the normal service.
.EXAMPLE
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\Repair-Tamar-ITZI-P0-Contract.ps1 -TamarPath 'C:\Tamar'
.EXAMPLE
.\Repair-Tamar-ITZI-P0-Contract.ps1 -TamarPath 'C:\Tamar' -CheckOnly
.EXAMPLE
.\Repair-Tamar-ITZI-P0-Contract.ps1 -TamarPath 'C:\Tamar' -RestoreBackup 'C:\Tamar\.tamar-itzi-p0-backup-RUNID'
#>
[CmdletBinding()]
param(
    [Parameter(Mandatory=$true)][string]$TamarPath,
    [switch]$CheckOnly,
    [string]$RestoreBackup
)
Set-StrictMode -Version 2.0
$ErrorActionPreference = 'Stop'
$utf8 = New-Object System.Text.UTF8Encoding($false, $true)
$runId = (Get-Date -Format 'yyyyMMdd-HHmmss') + '-' + [Guid]::NewGuid().ToString('N').Substring(0,8)
$lock = $null
$log = $null
$backup = $null
$reportFile = $null
$failed = $false
$rows = New-Object System.Collections.ArrayList
$journal = New-Object System.Collections.ArrayList
$payload = '__PAYLOAD__'
$payloadHash = '__PAYLOAD_HASH__'

function Log([string]$Message) {
    $line = [DateTime]::UtcNow.ToString('o') + ' ' + $Message
    Write-Host $line
    if ($script:log) { [IO.File]::AppendAllText($script:log, $line + [Environment]::NewLine, $utf8) }
}
function Hash-Bytes([byte[]]$Bytes) {
    $sha = [Security.Cryptography.SHA256]::Create()
    try { return [BitConverter]::ToString($sha.ComputeHash($Bytes)).Replace('-','').ToLowerInvariant() }
    finally { $sha.Dispose() }
}
function Hash-File([string]$File) {
    if ([IO.File]::Exists($File)) { return Hash-Bytes ([IO.File]::ReadAllBytes($File)) }
    if (Test-Path -LiteralPath $File) { throw ('Expected a file: ' + $File) }
    return 'absent'
}
function Safe-Path([string]$Base, [string]$Relative) {
    if ([IO.Path]::IsPathRooted($Relative) -or $Relative -match '(^|[/\\])\.\.?([/\\]|$)|:') { throw 'Unsafe relative path' }
    $full = [IO.Path]::GetFullPath([IO.Path]::Combine($Base,$Relative))
    $prefix = $Base.TrimEnd('\','/') + [IO.Path]::DirectorySeparatorChar
    if (!$full.StartsWith($prefix,[StringComparison]::OrdinalIgnoreCase)) { throw 'Target leaves installation root' }
    $ancestor = $full
    while ($ancestor -and $ancestor.Length -ge $Base.Length) {
        if (Test-Path -LiteralPath $ancestor) {
            if ((Get-Item -LiteralPath $ancestor -Force).Attributes -band [IO.FileAttributes]::ReparsePoint) { throw ('Linked target refused: ' + $Relative) }
        }
        $ancestor = [IO.Path]::GetDirectoryName($ancestor)
    }
    return $full
}
function Write-Atomic([string]$Target, [byte[]]$Bytes, [string]$Expected) {
    [IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($Target)) | Out-Null
    $temp = $Target + '.itzi-p0-' + $runId + '.tmp'
    try {
        [IO.File]::WriteAllBytes($temp,$Bytes)
        if ((Hash-File $Target) -ne $Expected) { throw ('Concurrent edit: ' + $Target) }
        if ($Expected -eq 'absent') { [IO.File]::Move($temp,$Target) }
        else { [IO.File]::Replace($temp,$Target,[NullString]::Value) }
    } finally { if ([IO.File]::Exists($temp)) { [IO.File]::Delete($temp) } }
}
function Save-Journal {
    $data = @{ Kind='Tamar-ITZI-P0-v1'; Root=$root; PayloadHash=$payloadHash; Files=@($journal.ToArray()) }
    [IO.File]::WriteAllText((Join-Path $backup 'manifest.json'),($data | ConvertTo-Json -Depth 8),$utf8)
}
function Restore-Rows($Entries, [string]$Directory) {
    # Validate every preimage first. Never overwrite an intervening user edit.
    foreach ($entry in $Entries) {
        $target = Safe-Path $root $entry.Path
        $state = Hash-File $target
        if ($state -ne $entry.Before -and $state -ne $entry.After) { throw ('Restore conflict; retain backup for manual recovery: ' + $entry.Path) }
        if ($entry.Before -ne 'absent' -and (Hash-File (Safe-Path $Directory $entry.Path)) -ne $entry.Before) { throw ('Backup checksum mismatch: ' + $entry.Path) }
    }
    $reverse = @($Entries); [Array]::Reverse($reverse)
    foreach ($entry in $reverse) {
        $target = Safe-Path $root $entry.Path
        if ((Hash-File $target) -eq $entry.Before) { continue }
        if ($entry.Before -eq 'absent') {
            if ((Hash-File $target) -ne $entry.After) { throw ('Concurrent edit during restore: ' + $entry.Path) }
            [IO.File]::Delete($target)
        } else { Write-Atomic $target ([IO.File]::ReadAllBytes((Safe-Path $Directory $entry.Path))) $entry.After }
        if ((Hash-File $target) -ne $entry.Before) { throw ('Restore verification failed: ' + $entry.Path) }
        Log ('RESTORED ' + $entry.Path)
    }
}
function Check-Code($Entries) {
    $node = (Get-Command node.exe -ErrorAction Stop).Source
    foreach ($entry in $Entries) {
        if ($entry.Path -match '\.(js|cjs|mjs)$') {
            $target = Safe-Path $root $entry.Path
            $previousPreference = $ErrorActionPreference
            try {
                $ErrorActionPreference = 'Continue'
                & $node --check $target 2>&1 | ForEach-Object { Log ([string]$_) }
                $code = $LASTEXITCODE
            } finally { $ErrorActionPreference = $previousPreference }
            if ($code -ne 0) { throw ('JavaScript syntax check failed: ' + $entry.Path) }
        }
    }
    if (@($Entries | Where-Object { $_.Group -eq 'runtime' }).Count) {
        $probe = 'const fs=require("fs"),p=require("path"),a=require("assert/strict");const r=process.argv[1];a.deepEqual(require(p.join(r,"tamar-server/scripts/write-itzi-openapi.js")),JSON.parse(fs.readFileSync(p.join(r,"docs/itzi-openapi.json"),"utf8")));'
        # Use a temporary JS file to avoid PowerShell 5.1 native quote rewriting.
        $probePath = Safe-Path $root ('.tamar-itzi-p0-probe-' + $runId + '.cjs')
        try {
            [IO.File]::WriteAllText($probePath,$probe.Replace('process.argv[1]','process.argv[2]'),$utf8)
            $previousPreference = $ErrorActionPreference
            try {
                $ErrorActionPreference = 'Continue'
                & $node $probePath $root 2>&1 | ForEach-Object { Log ([string]$_) }
                $code = $LASTEXITCODE
            } finally { $ErrorActionPreference = $previousPreference }
            if ($code -ne 0) { throw 'OpenAPI reproducibility check failed' }
        } finally { if ([IO.File]::Exists($probePath)) { [IO.File]::Delete($probePath) } }
    }
}

try {
    $root = [IO.Path]::GetFullPath((Resolve-Path -LiteralPath $TamarPath).Path).TrimEnd('\','/')
    foreach ($package in @('tamar-server/package.json','tamar-front/package.json')) {
        if (![IO.File]::Exists((Safe-Path $root $package))) { throw ('TamarPath must contain both projects: ' + $package) }
    }
    $lock = [IO.File]::Open((Safe-Path $root '.tamar-itzi-p0.lock'),[IO.FileMode]::OpenOrCreate,[IO.FileAccess]::ReadWrite,[IO.FileShare]::None)
    $log = Safe-Path $root ('Tamar-ITZI-P0-' + $runId + '.log')
    $reportFile = Safe-Path $root ('Tamar-ITZI-P0-' + $runId + '.json')
    Log ('START PowerShell=' + $PSVersionTable.PSVersion + ' root=' + $root)
    $compressed = [Convert]::FromBase64String($payload)
    $inputStream = New-Object IO.MemoryStream(,$compressed)
    $gzip = New-Object IO.Compression.GZipStream($inputStream,[IO.Compression.CompressionMode]::Decompress)
    $outputStream = New-Object IO.MemoryStream
    try { $gzip.CopyTo($outputStream); $bytes = $outputStream.ToArray() }
    finally { $gzip.Dispose(); $inputStream.Dispose(); $outputStream.Dispose() }
    if ((Hash-Bytes $bytes) -ne $payloadHash) { throw 'Embedded manifest checksum mismatch' }
    $entries = $utf8.GetString($bytes) | ConvertFrom-Json
    foreach ($entry in $entries) {
        Safe-Path $root $entry.Path | Out-Null
        if ((Hash-Bytes ([Convert]::FromBase64String($entry.Content))) -ne $entry.After) { throw ('Embedded file checksum mismatch: ' + $entry.Path) }
    }
    if ($RestoreBackup) {
        if ($CheckOnly) { throw 'Choose CheckOnly or RestoreBackup, not both' }
        $restore = [IO.Path]::GetFullPath((Resolve-Path -LiteralPath $RestoreBackup).Path)
        $relative = $restore.Substring($root.Length).TrimStart('\','/')
        if ((Safe-Path $root $relative) -ne $restore -or !(Split-Path -Leaf $restore).StartsWith('.tamar-itzi-p0-backup-')) { throw 'Restore requires an IT-Zi P0 backup inside TamarPath' }
        $saved = $utf8.GetString([IO.File]::ReadAllBytes((Safe-Path $restore 'manifest.json'))) | ConvertFrom-Json
        if ($saved.Kind -ne 'Tamar-ITZI-P0-v1' -or $saved.Root -ne $root -or $saved.PayloadHash -ne $payloadHash) { throw 'Backup does not belong to this installation/payload' }
        foreach ($item in $saved.Files) {
            $known = @($entries | Where-Object { $_.Path -eq $item.Path -and $_.Before -eq $item.Before -and $_.After -eq $item.After })
            if ($known.Count -ne 1) { throw 'Unrecognized backup entry' }
        }
        Restore-Rows @($saved.Files) $restore
        Log 'RESTORE_COMPLETE. Rebuild frontend and restart through the normal deployment process.'
    } else {
        $runtimeOk = $true
        foreach ($group in @('runtime','tests','documentation')) {
            $groupEntries = @($entries | Where-Object { $_.Group -eq $group })
            if (!$groupEntries.Count) { continue }
            $pending = New-Object System.Collections.ArrayList
            $groupRows = New-Object System.Collections.ArrayList
            $conflict = $false
            foreach ($entry in $groupEntries) {
                $target = Safe-Path $root $entry.Path
                $state = Hash-File $target
                $status = if ($state -eq $entry.After) { 'ALREADY_UPDATED' } elseif ($state -eq $entry.Before) { 'PENDING' } else { 'CONFLICT' }
                $row = [pscustomobject]@{ Path=$entry.Path; Group=$group; Status=$status; Before=$state; ExpectedBefore=$entry.Before; ExpectedAfter=$entry.After; Message='' }
                $rows.Add($row) | Out-Null; $groupRows.Add($row) | Out-Null
                if ($status -eq 'CONFLICT') { $conflict = $true; Log ('CONFLICT preserve unknown file: ' + $entry.Path) }
                elseif ($status -eq 'PENDING') { $pending.Add($entry) | Out-Null }
                else { Log ('ALREADY_UPDATED ' + $entry.Path) }
            }
            if ($conflict -or ($group -eq 'tests' -and !$runtimeOk)) {
                $failed = $true; if ($group -eq 'runtime') { $runtimeOk = $false }
                foreach ($row in $groupRows) { if ($row.Status -eq 'PENDING') { $row.Status='BLOCKED_DEPENDENCY_GROUP' } }
                Log ('BLOCKED ' + $group + ': no files in this dependent group were changed; independent documentation may continue.')
                continue
            }
            if ($CheckOnly) {
                foreach ($row in $groupRows) { if ($row.Status -eq 'PENDING') { $row.Status='READY_TO_APPLY' } }
                Log ('CHECK_ONLY ' + $group); continue
            }
            $started = New-Object System.Collections.ArrayList
            try {
                if ($pending.Count) {
                    if (!$backup) { $backup = Safe-Path $root ('.tamar-itzi-p0-backup-' + $runId); [IO.Directory]::CreateDirectory($backup) | Out-Null }
                    foreach ($entry in $pending) {
                        $target = Safe-Path $root $entry.Path
                        if ((Hash-File $target) -ne $entry.Before) { throw ('Concurrent edit before backup: ' + $entry.Path) }
                        if ($entry.Before -ne 'absent') {
                            $copy = Safe-Path $backup $entry.Path
                            [IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($copy)) | Out-Null
                            [IO.File]::Copy($target,$copy,$false)
                            if ((Hash-File $copy) -ne $entry.Before) { throw ('Backup verification failed: ' + $entry.Path) }
                        }
                        $journal.Add([pscustomobject]@{ Path=$entry.Path; Before=$entry.Before; After=$entry.After; Group=$group }) | Out-Null
                    }
                    Save-Journal
                    foreach ($entry in $pending) {
                        $started.Add($entry) | Out-Null
                        Write-Atomic (Safe-Path $root $entry.Path) ([Convert]::FromBase64String($entry.Content)) $entry.Before
                        if ((Hash-File (Safe-Path $root $entry.Path)) -ne $entry.After) { throw ('Installed checksum mismatch: ' + $entry.Path) }
                        Log ('CHANGED ' + $entry.Path)
                    }
                }
                if ($group -ne 'documentation') { Check-Code $groupEntries }
                foreach ($entry in $groupEntries) { if ((Hash-File (Safe-Path $root $entry.Path)) -ne $entry.After) { throw ('Final checksum mismatch: ' + $entry.Path) } }
                foreach ($row in $groupRows) { if ($row.Status -eq 'PENDING') { $row.Status='CHANGED_VERIFIED' } }
                Log ('VERIFIED ' + $group)
            } catch {
                $failed = $true; if ($group -eq 'runtime') { $runtimeOk = $false }
                $failureMessage = $_.Exception.Message
                Log ('FAILED ' + $group + ': ' + $failureMessage)
                try {
                    if ($started.Count) { Restore-Rows @($started.ToArray()) $backup }
                    foreach ($row in $groupRows) { if ($row.Status -eq 'PENDING') { $row.Status='ROLLED_BACK'; $row.Message=$failureMessage } }
                } catch { Log ('ROLLBACK_FAILED: ' + $_.Exception.Message); throw }
            }
        }
        if ($failed) { Log 'INCOMPLETE: inspect the JSON report and log. No full-success claim.' }
        elseif ($CheckOnly) { Log 'PREFLIGHT_COMPLETE: no source files changed.' }
        else { Log 'SOURCE_INSTALL_COMPLETE: every packaged source file matches the reviewed final SHA-256. Frontend build and normal service restart are still required; no deployment or database changes were performed.' }
    }
} catch {
    $failed = $true
    Log ('ERROR: ' + $_.Exception.Message)
} finally {
    if ($reportFile) {
        $report = @{ Kind='Tamar-ITZI-P0-install-result'; RunId=$runId; Success=(!$failed); CheckOnly=[bool]$CheckOnly; Restore=[bool]$RestoreBackup;
            SourceOnly=$true; FrontendBuild='NOT_RUN'; DatabaseChanges=$false; Backup=$backup; Log=$log; Files=@($rows.ToArray()) }
        [IO.File]::WriteAllText($reportFile,($report | ConvertTo-Json -Depth 8),$utf8)
        Log ('REPORT ' + $reportFile)
    }
    if ($lock) { $lock.Dispose() }
}
if ($failed) { exit 1 }
exit 0
