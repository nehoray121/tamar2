#requires -Version 5.1
[CmdletBinding()]
param(
    [ValidateSet('Apply','Verify','Rollback')][string]$Mode = 'Verify',
    [Parameter(Mandatory)][string]$Target,
    [string]$Backup
)
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
$source = (Resolve-Path -LiteralPath $PSScriptRoot).Path
$targetRoot = (Resolve-Path -LiteralPath $Target).Path
$manifestPath = Join-Path $source 'standalone-manifest.json'
$manifest = Get-Content -Raw -Encoding UTF8 -LiteralPath $manifestPath | ConvertFrom-Json
$utf8 = [Text.UTF8Encoding]::new($false)

function Assert-NoLink([string]$File) {
    for ($current = $File; $current; $current = [IO.Path]::GetDirectoryName($current)) {
        if ((Test-Path -LiteralPath $current) -and ((Get-Item -LiteralPath $current -Force).Attributes -band [IO.FileAttributes]::ReparsePoint)) {
            throw "Linked path refused: $current"
        }
    }
}
function Safe-Path([string]$Base, [string]$Relative) {
    if ($Relative -notmatch '^[^\/:]+(?:/[^\/:]+)*$' -or $Relative -match '(?:^|/)(?:\.{1,2}|[^/]*[. ])(?:/|$)' -or
        $Relative -match '[<>|?*"\x00-\x1f]' -or $Relative -match '(?:^|/)(?:CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:[./]|$)') {
        throw "Unsafe relative path: $Relative"
    }
    $full = Join-Path $Base $Relative
    Assert-NoLink $full
    return $full
}
function Protected([string]$Relative) {
    return $Relative -match '(?i)(?:^|/)(?:\.env(?:\.[^/]+)?|web\.config|applicationHost\.config|itzi-iis-public\.json|itzi-windows-directory\.json|nonce[s]?|replay|data|certificates?|secrets?|node_modules|bin|dist)(?:/|$)|\.(?:pfx|p12|pem|key|cer|crt)$'
}
function Preserve-Existing([string]$Relative) {
    return $Relative -match '(?i)(?:^|/)(?:sharePoint(?:CurrentUser|Profile)\.js|\.npmrc)$'
}
function Hash([string]$File) {
    if (!(Test-Path -LiteralPath $File)) { return 'absent' }
    if (!(Test-Path -LiteralPath $File -PathType Leaf)) { throw "Expected a file: $File" }
    return (Get-FileHash -LiteralPath $File -Algorithm SHA256).Hash.ToLowerInvariant()
}
function Atomic-Copy([string]$From, [string]$To) {
    $parent = [IO.Path]::GetDirectoryName($To)
    [IO.Directory]::CreateDirectory($parent) | Out-Null
    $temp = Join-Path $parent ('.tamar-replace-' + [Guid]::NewGuid().ToString('N'))
    $replacedFile = $temp + '.old'
    try {
        [IO.File]::Copy($From, $temp, $false)
        if ([IO.File]::Exists($To)) { [IO.File]::Replace($temp, $To, $replacedFile) }
        else { [IO.File]::Move($temp, $To) }
    } finally {
        if ([IO.File]::Exists($temp)) { [IO.File]::Delete($temp) }
        if ([IO.File]::Exists($replacedFile)) { [IO.File]::Delete($replacedFile) }
    }
}
function Save-Journal($Rows, [string]$Path) {
    [IO.File]::WriteAllText($Path, ([ordered]@{
        kind = 'tamar-standalone-v1'
        target = $targetRoot
        component = $manifest.component
        files = @($Rows)
    } | ConvertTo-Json -Depth 6), $utf8)
}

Assert-NoLink $source
Assert-NoLink $targetRoot
if ($source -eq $targetRoot -and $Mode -eq 'Apply') { throw 'Apply from an extracted package outside the live component.' }
if ((Split-Path -Leaf $targetRoot) -ne $manifest.component) { throw 'Target folder must match the package component.' }
if ($Mode -ne 'Verify') {
    if (!$Backup) { throw 'Supply a backup directory outside the component.' }
    $backupRoot = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($Backup)
    if ($backupRoot -eq $targetRoot -or $backupRoot.StartsWith($targetRoot + [IO.Path]::DirectorySeparatorChar, [StringComparison]::OrdinalIgnoreCase)) {
        throw 'Backup directory must be outside the target component.'
    }
    Assert-NoLink $backupRoot
    $journal = Join-Path $backupRoot 'journal.json'
}
$seen = @{}
$rows = @(
    foreach ($entry in $manifest.files) {
        $relative = [string]$entry.path
        if ($seen.ContainsKey($relative) -or (Protected $relative) -or $entry.sha256 -notmatch '^[a-f0-9]{64}$') {
            throw "Invalid manifest entry: $relative"
        }
        $seen[$relative] = $true
        $from = Safe-Path $source $relative
        $to = Safe-Path $targetRoot $relative
        if ($Mode -eq 'Apply' -and (Hash $from) -ne $entry.sha256) { throw "Package hash mismatch: $relative" }
        $before = Hash $to
        if ((Preserve-Existing $relative) -and $before -ne 'absent') { continue }
        [pscustomobject]@{ path = $relative; before = $before; after = $entry.sha256 }
    }
)
if ($Mode -eq 'Verify') {
    foreach ($row in $rows) { if ($row.before -ne $row.after) { throw ("Verification failed: " + $row.path) } }
    Write-Output 'VERIFY PASS'
    return
}
$lock = [IO.FileStream]::new((Join-Path $targetRoot '.tamar-overwrite.lock'), 'OpenOrCreate', 'ReadWrite', 'None', 4096, 'DeleteOnClose')
try {
    if ($Mode -eq 'Apply') {
        if (Test-Path -LiteralPath $backupRoot) { throw 'Use a new backup directory for Apply.' }
        [IO.Directory]::CreateDirectory($backupRoot) | Out-Null
        foreach ($row in $rows) {
            $to = Safe-Path $targetRoot $row.path
            if ((Hash $to) -ne $row.before) { throw "Target changed during preflight: $($row.path)" }
            if ($row.before -eq 'absent' -or $row.before -eq $row.after) { continue }
            $saved = Safe-Path $backupRoot ('files/' + $row.path)
            Atomic-Copy $to $saved
            if ((Hash $saved) -ne $row.before) { throw "Backup verification failed: $($row.path)" }
        }
        Save-Journal $rows $journal
        foreach ($row in $rows) {
            if ($row.before -eq $row.after) { continue }
            $to = Safe-Path $targetRoot $row.path
            if ((Hash $to) -ne $row.before) { throw "Target changed after backup: $($row.path)" }
            $from = Safe-Path $source $row.path
            if ((Hash $from) -ne $row.after) { throw "Package changed after preflight: $($row.path)" }
            Atomic-Copy $from $to
        }
        foreach ($row in $rows) {
            if ((Hash (Safe-Path $targetRoot $row.path)) -ne $row.after) { throw "Apply verification failed: $($row.path)" }
        }
        Write-Output ('APPLY AND VERIFY PASS. Backup ' + $backupRoot)
        return
    }
    Assert-NoLink $journal
    $savedJournal = Get-Content -Raw -Encoding UTF8 -LiteralPath $journal | ConvertFrom-Json
    if ($savedJournal.kind -ne 'tamar-standalone-v1' -or $savedJournal.target -ne $targetRoot -or $savedJournal.component -ne $manifest.component) {
        throw 'Backup belongs to another target.'
    }
    $restore = @($savedJournal.files | Where-Object { $_.before -ne $_.after })
    foreach ($row in $restore) {
        if (!$seen.ContainsKey([string]$row.path) -or (Protected $row.path) -or
            ((Preserve-Existing $row.path) -and $row.before -ne 'absent') -or
            $row.before -notmatch '^(?:absent|[a-f0-9]{64})$' -or $row.after -notmatch '^[a-f0-9]{64}$') {
            throw 'Unsafe backup journal entry.'
        }
        $to = Safe-Path $targetRoot $row.path
        if ((Hash $to) -notin @($row.before, $row.after)) { throw "Later edit prevents rollback: $($row.path)" }
        if ($row.before -ne 'absent' -and (Hash (Safe-Path $backupRoot ('files/' + $row.path))) -ne $row.before) {
            throw "Backup hash mismatch: $($row.path)"
        }
    }
    foreach ($row in $restore) {
        $to = Safe-Path $targetRoot $row.path
        $current = Hash $to
        if ($current -eq $row.before) { continue }
        if ($current -ne $row.after) { throw "Later edit prevents rollback: $($row.path)" }
        if ($row.before -eq 'absent') { [IO.File]::Delete($to) }
        else { Atomic-Copy (Safe-Path $backupRoot ('files/' + $row.path)) $to }
    }
    foreach ($row in $restore) {
        if ((Hash (Safe-Path $targetRoot $row.path)) -ne $row.before) { throw "Rollback verification failed: $($row.path)" }
    }
    Write-Output 'ROLLBACK AND VERIFY PASS'
} finally { $lock.Dispose() }
