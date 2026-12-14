// Package only this task's changes, never the checkout's unrelated edits.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const root=path.resolve(__dirname,'..');
const files=['tamar-front/src/main.jsx','tamar-front/src/responsiveTypography.css','tamar-front/src/features/dashboard/live/LiveBoard.jsx','tamar-front/src/features/dashboard/live/DataModePlacement.jsx','tamar-front/src/features/dashboard/live/liveBoardStyles.js','tamar-front/src/features/dashboard/live/liveTypography.css'];
const hash=b=>crypto.createHash('sha256').update(b).digest('hex');
const entries=files.map(name=>{const b=fs.readFileSync(path.join(root,name)),old=path.join(root,'Tamar-Typography-Evidence/source-before',name);return {Path:name,Before:fs.existsSync(old)?hash(fs.readFileSync(old)):null,After:hash(b),Content:b.toString('base64')};});
const payload=Buffer.from(JSON.stringify(entries)).toString('base64');
const template=String.raw`#requires -Version 5.1
[CmdletBinding()]
param([string]$Root = $PSScriptRoot, [string]$Restore, [switch]$SkipBuild)
$ErrorActionPreference = 'Stop'
$utf8 = New-Object System.Text.UTF8Encoding($false)
$stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
$runId = $stamp + '-' + [Guid]::NewGuid().ToString('N').Substring(0,8)
$lock = $null
$log = $null
function Log([string]$Message) {
    $line = '[' + (Get-Date -Format 's') + '] ' + $Message
    Write-Host $line
    if ($log) { [IO.File]::AppendAllText($log, $line + [Environment]::NewLine, $utf8) }
}
function Sha([string]$File) {
    if (!(Test-Path -LiteralPath $File -PathType Leaf)) { return $null }
    $sha = [Security.Cryptography.SHA256]::Create()
    $stream = [IO.File]::OpenRead($File)
    try { return ([BitConverter]::ToString($sha.ComputeHash($stream))).Replace('-','').ToLowerInvariant() }
    finally { $stream.Dispose(); $sha.Dispose() }
}
function SafePath([string]$Base, [string]$Relative) {
    if ([IO.Path]::IsPathRooted($Relative) -or $Relative -match '(^|[/\\])\.\.([/\\]|$)') { throw 'Unsafe manifest path.' }
    $full = [IO.Path]::GetFullPath((Join-Path $Base $Relative))
    $prefix = $Base.TrimEnd('\','/') + [IO.Path]::DirectorySeparatorChar
    if (!$full.StartsWith($prefix,[StringComparison]::OrdinalIgnoreCase)) { throw 'Path escapes installation root.' }
    $node = $full
    while ($node -and $node.Length -ge $Base.Length) {
        if (Test-Path -LiteralPath $node) {
            if ((Get-Item -LiteralPath $node -Force).Attributes -band [IO.FileAttributes]::ReparsePoint) { throw ('Reparse point refused: ' + $node) }
        }
        $node = Split-Path -Parent $node
    }
    return $full
}
function WriteBytes([string]$Target, [byte[]]$Bytes) {
    $parent = Split-Path -Parent $Target
    if (!(Test-Path -LiteralPath $parent)) { [IO.Directory]::CreateDirectory($parent) | Out-Null }
    $temp = $Target + '.typography-' + $runId + '.tmp'
    try {
        [IO.File]::WriteAllBytes($temp,$Bytes)
        if (Test-Path -LiteralPath $Target) { [IO.File]::Replace($temp,$Target,[NullString]::Value) }
        else { [IO.File]::Move($temp,$Target) }
    } finally { if (Test-Path -LiteralPath $temp) { Remove-Item -LiteralPath $temp -Force } }
}
try {
    $Root = (Resolve-Path -LiteralPath $Root).Path
    if ((Split-Path -Leaf $Root) -in @('tamar-front','tamar-server')) { $Root = Split-Path -Parent $Root }
    if (!(Test-Path -LiteralPath (Join-Path $Root 'tamar-front/package.json'))) {
        $matches = @(Get-ChildItem -LiteralPath $Root -Directory | Where-Object {
            (Test-Path -LiteralPath (Join-Path $_.FullName 'tamar-front/package.json')) -and
            (Test-Path -LiteralPath (Join-Path $_.FullName 'tamar-server/package.json'))
        })
        if ($matches.Count -ne 1) { throw 'Cannot uniquely locate tamar-front/tamar-server. Supply -Root.' }
        $Root = $matches[0].FullName
    }
    foreach ($name in @('tamar-front/package.json','tamar-server/package.json')) {
        $file = SafePath $Root $name
        if (!(Test-Path -LiteralPath $file)) { throw ('Missing package: ' + $file) }
        $package = [IO.File]::ReadAllText($file) | ConvertFrom-Json
        if (!$package.name) { throw ('Invalid package: ' + $file) }
    }
    $log = Join-Path $Root ('Tamar-Responsive-Typography-' + $runId + '.log')
    $lockPath = SafePath $Root '.tamar-responsive-typography.lock'
    $lock = [IO.File]::Open($lockPath,[IO.FileMode]::OpenOrCreate,[IO.FileAccess]::ReadWrite,[IO.FileShare]::None)
    Log ('PowerShell ' + $PSVersionTable.PSVersion + '; root=' + $Root)
    Log ('Front=' + (Join-Path $Root 'tamar-front') + '; server=' + (Join-Path $Root 'tamar-server'))
    $entries = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('__PAYLOAD__')) | ConvertFrom-Json
    if ($Restore) {
        $backup = (Resolve-Path -LiteralPath $Restore).Path
        $manifest = [IO.File]::ReadAllText((Join-Path $backup 'manifest.json')) | ConvertFrom-Json
        if ($manifest.Root -ne $Root -or $manifest.Kind -ne 'TamarResponsiveTypography-v1') { throw 'Backup belongs to a different installation or task.' }
        foreach ($entry in $manifest.Files) {
            $known = @($entries | Where-Object { $_.Path -eq $entry.Path -and $_.After -eq $entry.After -and $_.Before -eq $entry.Before })
            if ($known.Count -ne 1) { throw 'Unrecognized manifest entry.' }
            $target = SafePath $Root $entry.Path
            $current = Sha $target
            if ($current -ne $entry.After -and $current -ne $entry.Before) { throw ('Restore conflict; later edits preserved: ' + $entry.Path) }
            if ($entry.Before) {
                $saved = SafePath $backup $entry.Path
                if ((Sha $saved) -ne $entry.Before) { throw ('Backup checksum mismatch: ' + $entry.Path) }
            }
        }
        foreach ($entry in $manifest.Files) {
            $target = SafePath $Root $entry.Path
            if ((Sha $target) -eq $entry.Before) { Log ('Already restored: ' + $entry.Path); continue }
            if ($entry.Before) { WriteBytes $target ([IO.File]::ReadAllBytes((SafePath $backup $entry.Path))) }
            else { Remove-Item -LiteralPath $target -Force }
            Log ('Restored: ' + $entry.Path)
        }
    } else {
        $pending = @()
        foreach ($entry in $entries) {
            $target = SafePath $Root $entry.Path
            $current = Sha $target
            if ($current -eq $entry.After) { Log ('Already installed: ' + $entry.Path); continue }
            if ($current -ne $entry.Before) { throw ('Version conflict; no source files changed. Preserving: ' + $entry.Path) }
            $bytes = [Convert]::FromBase64String($entry.Content)
            $sha = [Security.Cryptography.SHA256]::Create()
            try { $payloadHash = ([BitConverter]::ToString($sha.ComputeHash($bytes))).Replace('-','').ToLowerInvariant() } finally { $sha.Dispose() }
            if ($payloadHash -ne $entry.After) { throw 'Embedded payload checksum mismatch.' }
            $pending += $entry
        }
        if ($pending.Count) {
            $backup = SafePath $Root ('.tamar-responsive-typography-backup-' + $runId)
            [IO.Directory]::CreateDirectory($backup) | Out-Null
            foreach ($entry in $pending) {
                if ($entry.Before) {
                    $saved = SafePath $backup $entry.Path
                    [IO.Directory]::CreateDirectory((Split-Path -Parent $saved)) | Out-Null
                    [IO.File]::Copy((SafePath $Root $entry.Path),$saved)
                    if ((Sha $saved) -ne $entry.Before) { throw 'Source changed during backup; install stopped.' }
                }
            }
            $manifest = @{Kind='TamarResponsiveTypography-v1'; Root=$Root; Created=(Get-Date -Format 'o'); Files=@($pending | Select-Object Path,Before,After)}
            [IO.File]::WriteAllText((Join-Path $backup 'manifest.json'),($manifest | ConvertTo-Json -Depth 6),$utf8)
            Log ('Backup and restore manifest: ' + $backup)
            foreach ($entry in $pending) {
                $target = SafePath $Root $entry.Path
                if ((Sha $target) -ne $entry.Before) { throw ('Concurrent edit; install stopped: ' + $entry.Path) }
                WriteBytes $target ([Convert]::FromBase64String($entry.Content))
                if ((Sha $target) -ne $entry.After) { throw ('Write verification failed: ' + $entry.Path) }
                Log ('Installed and verified: ' + $entry.Path)
            }
        } else { Log 'All source files already match. No source writes.' }
    }
    if (!$SkipBuild) {
        $front = Join-Path $Root 'tamar-front'
        if (!(Test-Path -LiteralPath (Join-Path $front 'node_modules/vite/package.json'))) { throw 'Dependencies missing. Source is backed up/applied; no npm install attempted. Build on a prepared machine, or use -SkipBuild.' }
        $npm = (Get-Command npm.cmd -ErrorAction Stop).Source
        Push-Location -LiteralPath $front
        try {
            Log 'Running npm run build using existing dependencies; no installation or download.'
            & $npm run build 2>&1 | ForEach-Object { Log ([string]$_) }
            if ($LASTEXITCODE -ne 0) { throw ('Build failed: ' + $LASTEXITCODE + '. Source backup retained at ' + $backup) }
        } finally { Pop-Location }
    } else { Log 'Build explicitly skipped; no build PASS claimed.' }
    Log 'Completed.'
} catch {
    $message = $_.Exception.Message
    if ($log) { [IO.File]::AppendAllText($log,'ERROR: ' + $message + [Environment]::NewLine,$utf8) }
    Write-Host ('ERROR: ' + $message) -ForegroundColor Red
    if ($backup) { Write-Host ('Backup retained: ' + $backup) -ForegroundColor Red }
    exit 1
} finally {
    if ($lock) { $lock.Dispose() }
}
`;
fs.writeFileSync(path.join(root,'Repair-Tamar-Responsive-Typography.ps1'), '\ufeff'+template.replace('__PAYLOAD__',payload));
fs.writeFileSync(path.join(root,'Tamar-Typography-Evidence/installation-payload.json'),JSON.stringify(entries.map(({Content,...e})=>e),null,2));
console.log('Packaged '+files.length+' production files.');
