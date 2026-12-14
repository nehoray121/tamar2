#requires -Version 5.1
<# Offline HashRouter + startup retry repair. Generated payload includes MIT
   React Router packages and contextual source edits. No network or npm install.
   Usage: .\Repair-Tamar-HashRouter.ps1 -ProjectPath C:\Tamar
   Restore: same script -ProjectPath C:\Tamar -RestoreFrom <backup directory>
#>
[CmdletBinding()]
param(
    [string]$ProjectPath = $PSScriptRoot,
    [string]$RestoreFrom,
    [switch]$ForceRestore
)
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
$utf8 = New-Object System.Text.UTF8Encoding($false, $true)
$rootPath = [IO.Path]::GetFullPath($ProjectPath).TrimEnd([IO.Path]::DirectorySeparatorChar)
$runPath = Join-Path $rootPath ('.tamar-backups\hashrouter-startup-' + (Get-Date -Format 'yyyyMMdd-HHmmss') + '-' + [Guid]::NewGuid().ToString('N').Substring(0,8))
$logPath = $null
$written = New-Object 'System.Collections.Generic.List[object]'
$planned = New-Object 'System.Collections.Generic.List[object]'

function Log([string]$Message, [string]$Level = 'INFO') {
    $line = '[' + (Get-Date -Format 'o') + '] [' + $Level + '] ' + $Message
    if ($logPath) { [IO.File]::AppendAllText($logPath, $line + [Environment]::NewLine, $utf8) }
    if ($Level -eq 'ERROR') { Write-Host $line -ForegroundColor Red } else { Write-Host $line }
}
function Hash([byte[]]$Bytes) {
    $sha = [Security.Cryptography.SHA256]::Create()
    try { return ([BitConverter]::ToString($sha.ComputeHash($Bytes))).Replace('-', '').ToLowerInvariant() }
    finally { $sha.Dispose() }
}
function SafePath([string]$Relative) {
    if ([IO.Path]::IsPathRooted($Relative)) { throw "Absolute payload path rejected: $Relative" }
    $path = [IO.Path]::GetFullPath((Join-Path $rootPath $Relative))
    if (-not $path.StartsWith($rootPath + [IO.Path]::DirectorySeparatorChar, [StringComparison]::OrdinalIgnoreCase)) { throw "Path escapes project: $Relative" }
    $cursor = $path
    while ($cursor -and $cursor.Length -ge $rootPath.Length) {
        if (Test-Path -LiteralPath $cursor) {
            if ((Get-Item -LiteralPath $cursor -Force).Attributes -band [IO.FileAttributes]::ReparsePoint) { throw "Refusing to write through junction/symlink: $cursor" }
        }
        if ($cursor -eq $rootPath) { break }
        $cursor = [IO.Path]::GetDirectoryName($cursor)
    }
    return $path
}
function TextOf([byte[]]$Bytes) { return $utf8.GetString($Bytes).TrimStart([char]0xFEFF).Replace("`r`n", "`n") }
function Occurrences([string]$Text, [string]$Needle) {
    if (-not $Needle.Length) { return 0 }
    $count = 0; $start = 0
    while (($start = $Text.IndexOf($Needle, $start, [StringComparison]::Ordinal)) -ge 0) { $count++; $start += $Needle.Length }
    return $count
}
function Plan([string]$Relative, [byte[]]$Bytes, [string]$Group) {
    $path = SafePath $Relative
    $exists = Test-Path -LiteralPath $path -PathType Leaf
    $before = if ($exists) { [IO.File]::ReadAllBytes($path) } else { $null }
    if ($exists -and (Hash $before) -eq (Hash $Bytes)) { Log "[$Group] UNCHANGED $Relative"; return }
    $planned.Add([pscustomobject]@{ Path=$Relative; Absolute=$path; Bytes=$Bytes; Original=$before; Existed=$exists; Group=$Group; AfterHash=(Hash $Bytes) })
    Log "[$Group] PLANNED $Relative"
}
function SetProperty($Object, [string]$Name, $Value) {
    $existing = $Object.PSObject.Properties[$Name]
    if ($null -ne $existing -and ($existing.Value | ConvertTo-Json -Depth 100 -Compress) -eq ($Value | ConvertTo-Json -Depth 100 -Compress)) { return }
    $Object | Add-Member -MemberType NoteProperty -Name $Name -Value $Value -Force
}
function LoadPayload {
    $compressed = [Convert]::FromBase64String('__PAYLOAD__')
    $payloadStream = New-Object IO.MemoryStream(,$compressed)
    $gzip = New-Object IO.Compression.GZipStream($payloadStream, [IO.Compression.CompressionMode]::Decompress)
    $reader = New-Object IO.StreamReader($gzip, $utf8)
    try { return $reader.ReadToEnd() | ConvertFrom-Json }
    finally { $reader.Dispose(); $gzip.Dispose(); $payloadStream.Dispose() }
}
function RestoreBackup([string]$Directory) {
    $backupRoot = [IO.Path]::GetFullPath($Directory)
    $manifest = Get-Content -LiteralPath (Join-Path $backupRoot 'manifest.json') -Raw -Encoding UTF8 | ConvertFrom-Json
    if ($manifest.ProjectPath -ne $rootPath) { throw 'Backup belongs to a different project. Use its original ProjectPath.' }
    # Validate the entire restore before touching any source file.
    foreach ($item in $manifest.Files) {
        $target = SafePath $item.Path
        $backupFile = [IO.Path]::GetFullPath((Join-Path (Join-Path $backupRoot 'files') $item.Path))
        if (-not $backupFile.StartsWith((Join-Path $backupRoot 'files') + [IO.Path]::DirectorySeparatorChar, [StringComparison]::OrdinalIgnoreCase)) { throw 'Unsafe backup entry' }
        if ($item.Existed -and (-not (Test-Path -LiteralPath $backupFile) -or (Hash ([IO.File]::ReadAllBytes($backupFile))) -ne $item.BeforeHash)) { throw "Backup corrupt: $($item.Path)" }
        $exists = Test-Path -LiteralPath $target -PathType Leaf
        $hash = if ($exists) { Hash ([IO.File]::ReadAllBytes($target)) } else { $null }
        if (($item.Existed -and $hash -eq $item.BeforeHash) -or (-not $item.Existed -and -not $exists)) { Log "[RESTORE] UNCHANGED $($item.Path)"; continue }
        if (-not $ForceRestore -and $hash -ne $item.AfterHash) { throw "File changed after repair: $($item.Path). Restore refused; review first, then use -ForceRestore if intended." }
        if ($item.Existed) { Plan $item.Path ([IO.File]::ReadAllBytes($backupFile)) 'RESTORE' }
        else {
            $planned.Add([pscustomobject]@{ Path=$item.Path; Absolute=$target; Bytes=$null; Original=([IO.File]::ReadAllBytes($target)); Existed=$true; Group='RESTORE-DELETE'; AfterHash=$null })
        }
    }
}

function VerifyRepair {
        $routerCount = 0
        Get-ChildItem -LiteralPath (Join-Path $rootPath 'tamar-front/src') -Recurse -File | Where-Object { $_.Extension -match '^\.(js|jsx|ts|tsx)$' -and $_.FullName -notmatch '[\\/]__tests__[\\/]' } | ForEach-Object {
            $source = [IO.File]::ReadAllText($_.FullName, $utf8)
            $routerCount += [regex]::Matches($source, '<HashRouter\b').Count
            if ($source -match '\b(BrowserRouter|createBrowserRouter|createHashRouter|RouterProvider)\b|history\.(pushState|replaceState)\s*\(') { throw "Parallel routing found: $($_.FullName)" }
        }
        if ($routerCount -ne 1) { throw "Expected exactly one HashRouter, found $routerCount" }
        Push-Location (Join-Path $rootPath 'tamar-front')
        try {
            & $nodeCommand.Source -e "const r=require('react-router-dom');if(typeof r.HashRouter!=='function')throw Error('HashRouter unavailable');console.log('Offline React Router load verified')" 2>&1 | ForEach-Object { Log "[VERIFY] $_" }
            if ($LASTEXITCODE -ne 0) { throw 'Offline React Router dependency verification failed' }
            & $nodeCommand.Source --check src/store/session.store.js 2>&1 | ForEach-Object { Log "[VERIFY] $_" }
            if ($LASTEXITCODE -ne 0) { throw 'Session store syntax verification failed' }
        } finally { Pop-Location }
}


try {
    if (-not (Test-Path -LiteralPath (Join-Path $rootPath 'tamar-front/package.json'))) { throw 'ProjectPath must contain tamar-front/package.json' }
    $null = SafePath 'tamar-front/package.json'
    $null = SafePath '.tamar-backups/probe'
    [IO.Directory]::CreateDirectory($runPath) | Out-Null
    $logPath = Join-Path $runPath 'repair.log'
    Log "Project: $rootPath; PowerShell $($PSVersionTable.PSVersion); offline mode"
    if ($RestoreFrom) { RestoreBackup $RestoreFrom }
    else {
        $payload = LoadPayload
        $nodeCommand = Get-Command node -ErrorAction Stop
        foreach ($dependency in @('react','react-dom','zustand')) {
            if (-not (Test-Path -LiteralPath (Join-Path $rootPath ('tamar-front/node_modules/' + $dependency + '/package.json')))) { throw "Existing project dependency missing: $dependency. Restore/install the project's existing dependencies before this offline repair." }
        }
        foreach ($file in $payload.Sources) {
            $target = SafePath $file.Path
            $exists = Test-Path -LiteralPath $target -PathType Leaf
            if (-not $exists -and -not $file.NewFile) { throw "Required source missing: $($file.Path)" }
            $original = if ($exists) { [IO.File]::ReadAllBytes($target) } else { $null }
            $text = if ($exists) { TextOf $original } else { '' }
            if ($file.NewFile) {
                if ($exists -and $text -ne $file.After) { throw "Existing new file differs; refusing to overwrite local edits: $($file.Path)" }
                $text = $file.After
            } else {
                foreach ($hunk in $file.Hunks) {
                    $newCount = Occurrences $text $hunk.After
                    if ($newCount -eq 1) { continue }
                    $oldCount = Occurrences $text $hunk.Before
                    if ($oldCount -ne 1 -or $newCount -gt 1) { throw "Ambiguous/local conflict in $($file.Path). Nothing has been applied. See log." }
                    $offset = $text.IndexOf($hunk.Before, [StringComparison]::Ordinal)
                    $text = $text.Substring(0,$offset) + $hunk.After + $text.Substring($offset + $hunk.Before.Length)
                }
            }
            if ($exists -and $text -eq (TextOf $original)) { Log "[$($file.Group)] UNCHANGED $($file.Path)"; continue }
            # Keep each existing file's newline style and UTF-8 BOM policy.
            if ($exists -and $utf8.GetString($original).Contains("`r`n")) { $text = $text.Replace("`n", "`r`n") }
            $encoding = New-Object System.Text.UTF8Encoding(($exists -and $original.Length -ge 3 -and $original[0] -eq 239 -and $original[1] -eq 187 -and $original[2] -eq 191))
            $bytes = $encoding.GetPreamble() + $encoding.GetBytes($text)
            Plan $file.Path $bytes $file.Group
        }
        # Update only the new dependency/lock entries; preserve unrelated versions,
        # scripts, overrides and locally added dependencies.
        foreach ($relative in @('tamar-front/package.json','tamar-front/package-lock.json')) {
            $rawJson = Get-Content -LiteralPath (SafePath $relative) -Raw -Encoding UTF8
            # Windows PowerShell 5.1 cannot deserialize the lockfile's empty key.
            $rawJson = [regex]::Replace($rawJson, '(?m)^(\s*)""(\s*:)', '$1"__tamar_root_package__"$2')
            $json = $rawJson | ConvertFrom-Json
            $beforeJson = $json | ConvertTo-Json -Depth 100
            if ($relative.EndsWith('package.json')) {
                SetProperty $json.dependencies 'react-router-dom' $payload.RouterVersion
            } else {
                if ($json.lockfileVersion -ne 3) { throw 'Expected npm lockfileVersion 3; refusing to regenerate unrelated dependencies offline.' }
                SetProperty $json.packages.__tamar_root_package__.dependencies 'react-router-dom' $payload.RouterVersion
                foreach ($entry in $payload.LockEntries.PSObject.Properties) { SetProperty $json.packages $entry.Name $entry.Value }
            }
            $afterJson = $json | ConvertTo-Json -Depth 100
            if ($beforeJson -eq $afterJson) { Log "[HASHROUTER] UNCHANGED $relative" }
            else { Plan $relative ($utf8.GetBytes($afterJson.Replace('"__tamar_root_package__"', '""') + [Environment]::NewLine)) 'HASHROUTER' }
        }
        foreach ($module in $payload.Modules) {
            foreach ($file in $module.Files) {
                $bytes = [Convert]::FromBase64String($file.Data)
                if ((Hash $bytes) -ne $file.Hash) { throw "Embedded dependency corrupt: $($file.Path)" }
                Plan ('tamar-front/node_modules/' + $module.Name + '/' + $file.Path) $bytes 'HASHROUTER-OFFLINE-DEPENDENCY'
            }
        }
    }
    if (-not $planned.Count) { if (-not $RestoreFrom) { VerifyRepair }; Log 'No changes required. Verification completed successfully.'; exit 0 }
    # Back up EVERY original before the first mutation. A failure leaves source
    # untouched; a later write/verification failure automatically rolls it back.
    $entries = @()
    foreach ($item in $planned) {
        if ($item.Existed) {
            $backupFile = Join-Path (Join-Path $runPath 'files') $item.Path
            [IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($backupFile)) | Out-Null
            [IO.File]::WriteAllBytes($backupFile, $item.Original)
            if ((Hash ([IO.File]::ReadAllBytes($backupFile))) -ne (Hash $item.Original)) { throw "Backup verification failed: $($item.Path)" }
        }
        $entries += [pscustomobject]@{ Path=$item.Path; Existed=$item.Existed; BeforeHash=$(if ($item.Existed) { Hash $item.Original } else { $null }); AfterHash=$item.AfterHash; Group=$item.Group }
        Log "[$($item.Group)] BACKUP $($item.Path) (existed=$($item.Existed))"
    }
    $manifest = [pscustomobject]@{ ProjectPath=$rootPath; Created=(Get-Date -Format 'o'); Files=$entries }
    [IO.File]::WriteAllText((Join-Path $runPath 'manifest.json'), ($manifest | ConvertTo-Json -Depth 10), $utf8)
    foreach ($item in $planned) {
        # Detect another editor changing a file after preflight, before overwriting.
        $exists = Test-Path -LiteralPath $item.Absolute -PathType Leaf
        if ($exists -ne $item.Existed -or ($exists -and (Hash ([IO.File]::ReadAllBytes($item.Absolute))) -ne (Hash $item.Original))) { throw "Concurrent change detected: $($item.Path)" }
        $written.Add($item)
        if ($item.Group -eq 'RESTORE-DELETE') { Remove-Item -LiteralPath $item.Absolute -Force }
        else {
            [IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($item.Absolute)) | Out-Null
            [IO.File]::WriteAllBytes($item.Absolute, $item.Bytes)
            if ((Hash ([IO.File]::ReadAllBytes($item.Absolute))) -ne $item.AfterHash) { throw "Write verification failed: $($item.Path)" }
        }
        Log "[$($item.Group)] CHANGED $($item.Path)"
    }
    if (-not $RestoreFrom) { VerifyRepair }
    Log "SUCCESS: $($written.Count) verified file changes. Backup and log: $runPath"
    Log "Restore: & '$PSCommandPath' -ProjectPath '$rootPath' -RestoreFrom '$runPath'"
    exit 0
} catch {
    Log $_.Exception.Message 'ERROR'
    for ($index = $written.Count - 1; $index -ge 0; $index--) {
        $item = $written[$index]
        try {
            if ($item.Existed) { [IO.File]::WriteAllBytes($item.Absolute, $item.Original) }
            elseif (Test-Path -LiteralPath $item.Absolute) { Remove-Item -LiteralPath $item.Absolute -Force }
            Log "ROLLED BACK $($item.Path)"
        } catch { Log "ROLLBACK FAILED $($item.Path): $($_.Exception.Message); use backup $runPath" 'ERROR' }
    }
    Log "FAILED. No success claimed. Log/backup: $runPath" 'ERROR'
    exit 1
}
