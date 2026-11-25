"""Package the reviewed before/after source snapshots into an offline PS 5.1 script."""
import base64
import gzip
import hashlib
import json
from pathlib import Path

root = Path(__file__).resolve().parents[1]
evidence = root / 'artifacts/tamar-ui-repair-20261101'
files = json.loads((evidence / 'source-files.json').read_text())
test = 'tamar-front/src/features/settings/__tests__/settingsContentFit.v4ap.test.cjs'
if test not in files:
    files.append(test)
digest = lambda s: hashlib.sha256(s.replace('\r\n', '\n').lstrip('\ufeff').encode('utf-8')).hexdigest()
payload = []
for file in files:
    before = (evidence / 'before' / file).read_text(encoding='utf-8-sig')
    after = (root / file).read_text(encoding='utf-8-sig')
    payload.append(dict(Path=file.removeprefix('tamar-front/'), Before=digest(before), After=digest(after), Content=after))
encoded = base64.b64encode(gzip.compress(json.dumps(payload, ensure_ascii=False).encode('utf-8'), mtime=0)).decode()
template = r'''#Requires -Version 5.1
<#
.SYNOPSIS
Apply the tested Tamar settings, dashboard and switch UI repair offline.
.EXAMPLE
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\Repair-Tamar-UI.ps1 -TamarPath "C:\Projects\tamar"
.EXAMPLE
.\Repair-Tamar-UI.ps1 -TamarPath "C:\Projects\tamar" -RestoreFrom "C:\Projects\tamar\tamar-front\.tamar-ui-backups\20261101-180000-abc12345"
.NOTES
Windows PowerShell 5.1 / PowerShell 7. No network, Git, Node or administrator
rights required. Only known before/after file versions are accepted. All files
are checked before any write. Unknown versions abort without overwriting them.
Restore also checks every target and refuses to overwrite later edits.
#>
[CmdletBinding()]
param(
    [Parameter(Mandatory = $true)][ValidateNotNullOrEmpty()][string]$TamarPath,
    [string]$RestoreFrom
)
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
$utf8 = New-Object System.Text.UTF8Encoding($false, $true)
$repairId = 'tamar-ui-20261101-v1'

function Get-TextHash([string]$Value) {
    $normal = $Value.TrimStart([char]0xFEFF).Replace("`r`n", "`n")
    $sha = [Security.Cryptography.SHA256]::Create()
    try { return ([BitConverter]::ToString($sha.ComputeHash($utf8.GetBytes($normal)))).Replace('-', '').ToLowerInvariant() }
    finally { $sha.Dispose() }
}
function Get-BytesHash([byte[]]$Bytes) {
    $sha = [Security.Cryptography.SHA256]::Create()
    try { return ([BitConverter]::ToString($sha.ComputeHash($Bytes))).Replace('-', '').ToLowerInvariant() }
    finally { $sha.Dispose() }
}
function Get-SafePath([string]$Base, [string]$Relative) {
    if ([IO.Path]::IsPathRooted($Relative)) { throw "Invalid absolute payload path: $Relative" }
    $full = [IO.Path]::GetFullPath((Join-Path $Base $Relative))
    $prefix = $Base.TrimEnd('\', '/') + [IO.Path]::DirectorySeparatorChar
    if (!$full.StartsWith($prefix, [StringComparison]::OrdinalIgnoreCase)) { throw "Path escapes project: $Relative" }
    return $full
}
function Write-Atomic([string]$Path, [byte[]]$Bytes) {
    $temporary = $Path + '.' + [Guid]::NewGuid().ToString('N') + '.tmp'
    try {
        [IO.File]::WriteAllBytes($temporary, $Bytes)
        for ($attempt = 0; $attempt -lt 5; $attempt++) {
            try {
                [IO.File]::Replace($temporary, $Path, [NullString]::Value)
                return
            } catch [IO.IOException] {
                if ($attempt -eq 4) { throw }
                # A scanner/editor may briefly hold a newly created file.
                Start-Sleep -Milliseconds 200
            }
        }
    } finally {
        if (Test-Path -LiteralPath $temporary) { Remove-Item -LiteralPath $temporary -Force }
    }
}
try {
    $given = (Resolve-Path -LiteralPath $TamarPath).ProviderPath
    $candidates = @(@($given, (Join-Path $given 'tamar-front')) | Where-Object {
        (Test-Path -LiteralPath (Join-Path $_ 'package.json') -PathType Leaf) -and
        (Test-Path -LiteralPath (Join-Path $_ 'src/pages/SettingsPage/SettingsPage.jsx') -PathType Leaf)
    })
    if (@($candidates).Count -ne 1) { throw 'Cannot uniquely identify the frontend. Pass the Tamar project root or its tamar-front directory.' }
    $front = [IO.Path]::GetFullPath([string]$candidates[0])
    $package = [IO.File]::ReadAllText((Join-Path $front 'package.json'), $utf8) | ConvertFrom-Json
    if ($package.name -ne 'tamar-react-app') { throw "Unexpected frontend package: $($package.name)" }
    Write-Host "Frontend: $front"

    # Complete payload, compressed solely to keep this standalone script portable.
    $encoded = @'
__PAYLOAD__
'@
    $inputStream = New-Object IO.MemoryStream(,[Convert]::FromBase64String($encoded))
    $gzipStream = New-Object IO.Compression.GZipStream($inputStream, [IO.Compression.CompressionMode]::Decompress)
    $reader = New-Object IO.StreamReader($gzipStream, $utf8)
    try { $updates = $reader.ReadToEnd() | ConvertFrom-Json }
    finally { $reader.Dispose(); $gzipStream.Dispose(); $inputStream.Dispose() }

    $plan = @()
    $problems = @()
    if ($RestoreFrom) {
        $backup = (Resolve-Path -LiteralPath $RestoreFrom).ProviderPath
        $manifestPath = Join-Path $backup 'manifest.json'
        $manifest = [IO.File]::ReadAllText($manifestPath, $utf8) | ConvertFrom-Json
        if ($manifest.RepairId -ne $repairId) { throw 'This backup belongs to a different repair.' }
        foreach ($entry in @($manifest.Files)) {
            $known = @($updates | Where-Object { $_.Path -eq $entry.Path })
            if ($known.Count -ne 1) { throw "Unknown file in backup manifest: $($entry.Path)" }
            $target = Get-SafePath $front $entry.Path
            $saved = Get-SafePath (Join-Path $backup 'files') $entry.Path
            if (!(Test-Path -LiteralPath $target -PathType Leaf) -or !(Test-Path -LiteralPath $saved -PathType Leaf)) {
                $problems += "Missing target or backup: $($entry.Path)"; continue
            }
            $original = [IO.File]::ReadAllBytes($saved)
            if ((Get-BytesHash $original) -ne $entry.BeforeBytes) { $problems += "Backup checksum mismatch: $($entry.Path)"; continue }
            $current = [IO.File]::ReadAllBytes($target)
            $hash = Get-BytesHash $current
            if ($hash -eq $entry.BeforeBytes) { Write-Host "Already restored: $($entry.Path)"; continue }
            if ($hash -ne $entry.AfterBytes) { $problems += "File changed after repair; restore refused: $($entry.Path)"; continue }
            $plan += [pscustomobject]@{ Path=$entry.Path; Target=$target; Before=$current; After=$original; CurrentHash=$hash }
        }
    } else {
        foreach ($update in $updates) {
            if ((Get-TextHash $update.Content) -ne $update.After) { throw "Embedded payload checksum mismatch: $($update.Path)" }
            $target = Get-SafePath $front $update.Path
            if (!(Test-Path -LiteralPath $target -PathType Leaf)) { $problems += "Missing file: $($update.Path)"; continue }
            $bytes = [IO.File]::ReadAllBytes($target)
            $current = $utf8.GetString($bytes)
            $hash = Get-TextHash $current
            if ($hash -eq $update.After) { Write-Host "Already repaired: $($update.Path)"; continue }
            if ($hash -ne $update.Before) { $problems += "Unsupported file version (existing edits preserved): $($update.Path)"; continue }
            $text = $update.Content.Replace("`r`n", "`n")
            if ($current.Contains("`r`n")) { $text = $text.Replace("`n", "`r`n") }
            if ($current.StartsWith([string][char]0xFEFF)) { $text = [string][char]0xFEFF + $text }
            $plan += [pscustomobject]@{ Path=$update.Path; Target=$target; Before=$bytes; After=$utf8.GetBytes($text); CurrentHash=(Get-BytesHash $bytes) }
        }
    }
    if ($problems.Count) { throw ("Preflight failed. NO files were changed.`n - " + ($problems -join "`n - ")) }
    if (!$plan.Count) { Write-Host 'SUCCESS: All files are already in the requested state. No files changed.' -ForegroundColor Green; exit 0 }

    if (!$RestoreFrom) {
        $backup = Join-Path $front ('.tamar-ui-backups/' + (Get-Date -Format 'yyyyMMdd-HHmmss') + '-' + [Guid]::NewGuid().ToString('N').Substring(0,8))
        [IO.Directory]::CreateDirectory($backup) | Out-Null
        $entries = @()
        foreach ($item in $plan) {
            $saved = Get-SafePath (Join-Path $backup 'files') $item.Path
            [IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($saved)) | Out-Null
            [IO.File]::WriteAllBytes($saved, $item.Before)
            $entries += [pscustomobject]@{ Path=$item.Path; BeforeBytes=$item.CurrentHash; AfterBytes=(Get-BytesHash $item.After) }
        }
        $manifest = [pscustomobject]@{ RepairId=$repairId; Frontend=$front; Created=(Get-Date).ToString('o'); Files=$entries }
        [IO.File]::WriteAllText((Join-Path $backup 'manifest.json'), ($manifest | ConvertTo-Json -Depth 8), $utf8)
        Write-Host "Backup: $backup" -ForegroundColor Cyan
    }
    # Detect concurrent changes again, after preflight and before the first write.
    foreach ($item in $plan) {
        if ((Get-BytesHash ([IO.File]::ReadAllBytes($item.Target))) -ne $item.CurrentHash) { throw "File changed during preflight; no update applied: $($item.Path)" }
    }
    $written = @()
    try {
        foreach ($item in $plan) {
            Write-Atomic $item.Target $item.After
            $written += $item
            if ((Get-BytesHash ([IO.File]::ReadAllBytes($item.Target))) -ne (Get-BytesHash $item.After)) { throw "Write verification failed: $($item.Path)" }
            Write-Host "Updated: $($item.Path)"
        }
    } catch {
        $failure = $_
        foreach ($item in $written) { Write-Atomic $item.Target $item.Before }
        throw "Update failed; written files rolled back. Backup: $backup. Cause: $failure"
    }
    if ($RestoreFrom) { Write-Host "SUCCESS: Restored $($plan.Count) files from $backup" -ForegroundColor Green }
    else {
        Write-Host "SUCCESS: Repaired $($plan.Count) files. Backup: $backup" -ForegroundColor Green
        Write-Host 'Run the usual frontend build after applying the source repair.'
    }
    exit 0
} catch {
    [Console]::Error.WriteLine('FAILED: ' + $_.Exception.Message)
    exit 1
}
'''
script = template.replace('__PAYLOAD__', '\n'.join(encoded[i:i+120] for i in range(0, len(encoded), 120)))
(root / 'Repair-Tamar-UI.ps1').write_text(script, encoding='utf-8-sig', newline='\r\n')
(evidence / 'source-files.json').write_text(json.dumps(files, indent=2), encoding='utf-8')
print(f'Packaged {len(payload)} source/test files; {len(script)} characters')
