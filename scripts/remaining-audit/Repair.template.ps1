#requires -Version 5.1
<#
.SYNOPSIS
Applies only TAMAR AUD-002/003/008/009/010 source/test/documentation repairs.
.DESCRIPTION
Offline, self-contained, idempotent. Never invokes MongoDB, npm, IIS or services.
All files are preflighted before writing; unrelated exact-context edits survive.
Ambiguous/conflicting edits abort. Changed files receive byte-for-byte backups.
.PARAMETER CheckOnly
Validate the complete patch and report changes without modifying source files.
#>
[CmdletBinding()]
param([string]$Root = $PSScriptRoot, [switch]$CheckOnly)
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
$script:RepairLog = $null
$script:RepairRoot = [IO.Path]::GetFullPath($Root).TrimEnd([IO.Path]::DirectorySeparatorChar)
$runId = (Get-Date -Format 'yyyyMMdd-HHmmss') + '-' + [guid]::NewGuid().ToString('N')
$encoding = New-Object Text.UTF8Encoding($false, $true)
function Log([string]$Action, [string]$Detail) {
    $line = '{0:o} [{1}] {2}' -f (Get-Date), $Action, $Detail
    Write-Host $line
    if ($script:RepairLog) { [IO.File]::AppendAllText($script:RepairLog, $line + [Environment]::NewLine, $encoding) }
}
function SafePath([string]$Relative) {
    if ([IO.Path]::IsPathRooted($Relative) -or $Relative -match '(^|[\\/])\.\.([\\/]|$)' -or $Relative.Contains(':')) { throw "Unsafe payload path: $Relative" }
    $full = [IO.Path]::GetFullPath([IO.Path]::Combine($script:RepairRoot, $Relative.Replace('/', [IO.Path]::DirectorySeparatorChar)))
    if (-not $full.StartsWith($script:RepairRoot + [IO.Path]::DirectorySeparatorChar, [StringComparison]::OrdinalIgnoreCase)) { throw "Path escapes target: $Relative" }
    $cursor = $full
    while ($cursor -and $cursor.Length -ge $script:RepairRoot.Length) {
        if (Test-Path -LiteralPath $cursor) {
            if (((Get-Item -LiteralPath $cursor -Force).Attributes -band [IO.FileAttributes]::ReparsePoint) -ne 0) { throw "Reparse point refused: $cursor" }
        }
        $cursor = [IO.Path]::GetDirectoryName($cursor)
    }
    return $full
}
function HashBytes([byte[]]$Bytes) {
    $sha = [Security.Cryptography.SHA256]::Create()
    try { return ([BitConverter]::ToString($sha.ComputeHash($Bytes))).Replace('-', '').ToLowerInvariant() } finally { $sha.Dispose() }
}
function Matches([object[]]$Lines, [object[]]$Block) {
    $hits = New-Object 'Collections.Generic.List[int]'
    for ($i = 0; $i -le $Lines.Count - $Block.Count; $i++) {
        $same = $true
        for ($j = 0; $j -lt $Block.Count; $j++) { if ($Lines[$i + $j] -cne $Block[$j]) { $same = $false; break } }
        if ($same) { $hits.Add($i) }
    }
    return ,$hits.ToArray()
}
function MergeBytes($Entry, [byte[]]$Existing) {
    $text = $encoding.GetString($Existing)
    $bom = $text.StartsWith([string][char]0xFEFF, [StringComparison]::Ordinal)
    if ($bom) { $text = $text.Substring(1) }
    $newline = if ($text.Contains("`r`n")) { "`r`n" } else { "`n" }
    if ($text.Replace("`r`n", '').Contains("`r")) { throw "Unsupported line endings: $($Entry.path)" }
    [object[]]$lines = $text.Replace("`r`n", "`n").Split([char]10)
    foreach ($hunk in $Entry.hunks) {
        $before = Matches $lines @($hunk.before)
        $after = Matches $lines @($hunk.after)
        if ($before.Count -eq 0 -and $after.Count -eq 1) { continue }
        if ($before.Count -ne 1 -or $after.Count -ne 0) { throw "Conflicting or ambiguous local edits: $($Entry.path) (source matches=$($before.Count), target matches=$($after.Count)). No source files changed during preflight." }
        $at = $before[0]
        $merged = New-Object 'Collections.Generic.List[object]'
        for ($i = 0; $i -lt $at; $i++) { $merged.Add($lines[$i]) }
        foreach ($line in $hunk.after) { $merged.Add($line) }
        for ($i = $at + $hunk.before.Count; $i -lt $lines.Count; $i++) { $merged.Add($lines[$i]) }
        $lines = $merged.ToArray()
    }
    $result = [string]::Join($newline, [string[]]$lines)
    if ($bom) { $result = [char]0xFEFF + $result }
    return ,$encoding.GetBytes($result)
}
function AtomicWrite([string]$Target, [byte[]]$Bytes) {
    $temp = $Target + '.tamar-repair-' + [guid]::NewGuid().ToString('N')
    try {
        [IO.File]::WriteAllBytes($temp, $Bytes)
        if ([IO.File]::Exists($Target)) { [IO.File]::Replace($temp, $Target, [NullString]::Value) }
        else { [IO.File]::Move($temp, $Target) }
    } finally { if ([IO.File]::Exists($temp)) { [IO.File]::Delete($temp) } }
}
$applied = New-Object 'Collections.Generic.List[object]'
try {
    if (-not (Test-Path -LiteralPath $script:RepairRoot -PathType Container)) { throw 'Root must be an existing TAMAR checkout.' }
    foreach ($marker in @('tamar-front/package.json', 'tamar-server/package.json')) {
        if (-not (Test-Path -LiteralPath (SafePath $marker) -PathType Leaf)) { throw "Not a TAMAR root: missing $marker" }
    }
    $logDir = SafePath '.tamar-remaining-audit-logs'
    [IO.Directory]::CreateDirectory($logDir) | Out-Null
    $script:RepairLog = Join-Path $logDir ($runId + '.log')
    Log 'START' "Root=$script:RepairRoot CheckOnly=$CheckOnly; no database/service actions"
    $packed = [Convert]::FromBase64String('__PAYLOAD__')
    $inputStream = New-Object IO.MemoryStream(,$packed)
    $gzip = New-Object IO.Compression.GZipStream($inputStream, [IO.Compression.CompressionMode]::Decompress)
    $outputStream = New-Object IO.MemoryStream
    try { $gzip.CopyTo($outputStream); $json = $outputStream.ToArray() }
    finally { $gzip.Dispose(); $inputStream.Dispose(); $outputStream.Dispose() }
    if ((HashBytes $json) -ne '__PAYLOAD_HASH__') { throw 'Embedded payload integrity failure' }
    $payload = $encoding.GetString($json) | ConvertFrom-Json
    $plan = New-Object 'Collections.Generic.List[object]'
    foreach ($entry in $payload.files) {
        $target = SafePath $entry.path
        [byte[]]$afterBytes = [Convert]::FromBase64String($entry.afterBytes)
        if ((HashBytes $afterBytes) -ne $entry.afterHash) { throw "Target integrity failure: $($entry.path)" }
        $exists = [IO.File]::Exists($target)
        $currentHash = $null
        if ($exists) {
            [byte[]]$beforeBytes = [IO.File]::ReadAllBytes($target)
            $currentHash = HashBytes $beforeBytes
            if ($currentHash -eq $entry.afterHash) { Log 'SKIP' $entry.path; continue }
            if ($null -eq $entry.beforeHash) { throw "New file conflicts with existing local file: $($entry.path)" }
            if ($currentHash -ne $entry.beforeHash) {
                $afterBytes = MergeBytes $entry $beforeBytes
                if ((HashBytes $afterBytes) -eq $currentHash) { Log 'SKIP-MERGED' $entry.path; continue }
                Log 'MERGE' "Preserving unrelated edits: $($entry.path)"
            }
        } elseif ($null -ne $entry.beforeHash) { throw "Required source file missing: $($entry.path)" }
        $plan.Add([pscustomobject]@{ path=$entry.path; target=$target; bytes=$afterBytes; existed=$exists; beforeHash=$currentHash; afterHash=(HashBytes $afterBytes) })
        Log 'PREFLIGHT' $entry.path
    }
    Log 'PLAN' "$($plan.Count) file(s) to change"
    if ($CheckOnly -or $plan.Count -eq 0) { Log 'SUCCESS' 'No source writes requested/necessary'; exit 0 }
    $backupRelative = '.tamar-remaining-audit-backups/' + $runId
    $backupRoot = SafePath $backupRelative
    [IO.Directory]::CreateDirectory($backupRoot) | Out-Null
    $journal = @($plan | Select-Object path, existed, beforeHash, afterHash)
    [IO.File]::WriteAllText((Join-Path $backupRoot 'manifest.json'), (ConvertTo-Json -InputObject $journal -Depth 5), $encoding)
    # Back up and revalidate the entire batch before the first source write.
    foreach ($item in $plan) {
        $null = SafePath $item.path
        $backup = SafePath ($backupRelative + '/' + $item.path)
        if ($item.existed) {
            if ((HashBytes ([IO.File]::ReadAllBytes($item.target))) -ne $item.beforeHash) { throw "File changed after preflight: $($item.path)" }
            [IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($backup)) | Out-Null
            [IO.File]::Copy($item.target, $backup, $false)
            Log 'BACKUP' $item.path
        } elseif (Test-Path -LiteralPath $item.target) { throw "File appeared after preflight: $($item.path)" }
    }
    foreach ($item in $plan) {
        $null = SafePath $item.path
        if ($item.existed -and (HashBytes ([IO.File]::ReadAllBytes($item.target))) -ne $item.beforeHash) { throw "Concurrent edit refused: $($item.path)" }
        if (-not $item.existed -and (Test-Path -LiteralPath $item.target)) { throw "Concurrent new file refused: $($item.path)" }
        [IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($item.target)) | Out-Null
        AtomicWrite $item.target $item.bytes
        $applied.Add($item)
        Log 'WRITE' "$($item.path) SHA256=$($item.afterHash)"
    }
    Log 'SUCCESS' "$($applied.Count) file(s) repaired; backup=$backupRoot"
    exit 0
} catch {
    $failure = $_.Exception.Message
    Log 'ERROR' $failure
    foreach ($item in @($applied.ToArray()) | Sort-Object -Property path -Descending) {
        try {
            $null = SafePath $item.path
            if ((HashBytes ([IO.File]::ReadAllBytes($item.target))) -ne $item.afterHash) { throw 'Concurrent edit detected; restore manually from backup' }
            if ($item.existed) { AtomicWrite $item.target ([IO.File]::ReadAllBytes((SafePath ($backupRelative + '/' + $item.path)))) }
            else { [IO.File]::Delete($item.target) }
            Log 'ROLLBACK' $item.path
        } catch { Log 'ROLLBACK-ERROR' "$($item.path): $($_.Exception.Message)" }
    }
    Write-Error -Message $failure -ErrorAction Continue
    exit 1
}
