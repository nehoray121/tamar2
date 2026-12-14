[CmdletBinding()]
param(
    [Parameter(Mandatory = $true)][ValidateSet('Apply','Verify','Rollback')][string]$Action,
    [Parameter(Mandatory = $true)][string]$TamarPath,
    [string]$Package,
    [string]$PackageSha256,
    [string]$ExpectedTargetSha256,
    [string]$BackupId
)
$ErrorActionPreference = 'Stop'
$root = (Resolve-Path -LiteralPath $TamarPath).ProviderPath
$state = Join-Path $root '.tamar-windows-overwrite'

function Assert-LocalPath([string]$Path) {
    if ($Path -notmatch '^[A-Za-z]:[\\/]') { throw 'Use paths on a local drive.' }
    while ($Path) {
        if ((Test-Path -LiteralPath $Path) -and
            ((Get-Item -LiteralPath $Path -Force).Attributes -band [IO.FileAttributes]::ReparsePoint)) {
            throw "Linked path refused: $Path"
        }
        $Path = [IO.Path]::GetDirectoryName($Path)
    }
}
function Target([string]$Relative) {
    if ($Relative -ne 'tamar-server/scripts/check-deployment.js' -and
        $Relative -notmatch '^(?:tamar-(?:front|server)/src/|deployment/tamar-windows-iis/)(?:[a-z0-9_-]+/)*[a-z0-9_.-]+\.(?:js|cjs|cs|ps1)$') {
        throw "Unexpected payload path: $Relative"
    }
    $full = Join-Path $root ($Relative.Replace('/', '\'))
    Assert-LocalPath $full
    return $full
}
function Hash([string]$Path) {
    if (Test-Path -LiteralPath $Path -PathType Leaf) { return (Get-FileHash -LiteralPath $Path -Algorithm SHA256).Hash }
    if (Test-Path -LiteralPath $Path) { throw "Expected a file: $Path" }
    return '-'
}
function Copy-Verified([string]$From, [string]$To, [string]$Sha) {
    $folder = Split-Path -Parent $To
    [IO.Directory]::CreateDirectory($folder) | Out-Null
    $temp = Join-Path $folder ('.tamar-write-' + [Guid]::NewGuid().ToString('N'))
    $old = "$temp.previous"
    try {
        [IO.File]::Copy($From, $temp)
        if ((Hash $temp) -ne $Sha) { throw "SHA-256 mismatch: $From" }
        if ([IO.File]::Exists($To)) { [IO.File]::Replace($temp, $To, $old) }
        else { [IO.File]::Move($temp, $To) }
        if ((Hash $To) -ne $Sha) { throw "Verification failed: $To" }
    } finally {
        [IO.File]::Delete($temp)
        [IO.File]::Delete($old)
    }
}
function Restore-Files($Saved, [string]$Folder) {
    if ($Saved.root -ne $root) { throw 'Backup belongs to another Tamar installation.' }
    foreach ($row in $Saved.files) {
        $file = Target $row.path
        if ($row.index -notmatch '^\d+$') { throw 'Invalid backup entry.' }
        if ((Hash $file) -notin @($row.before, $row.after)) { throw "Changed after install: $($row.path)" }
        if ($row.before -ne '-' -and (Hash (Join-Path $Folder "$($row.index).bak")) -ne $row.before) {
            throw "Invalid backup checksum: $($row.path)"
        }
    }
    foreach ($row in $Saved.files) {
        $file = Target $row.path
        if ((Hash $file) -eq $row.before) { continue }
        if ($row.before -eq '-') { [IO.File]::Delete($file) }
        else { Copy-Verified (Join-Path $Folder "$($row.index).bak") $file $row.before }
    }
}
Assert-LocalPath $root
Assert-LocalPath $state
if (!(Test-Path (Join-Path $root 'tamar-server/package.json')) -or !(Test-Path (Join-Path $root 'tamar-front/package.json'))) {
    throw 'TamarPath must contain tamar-server and tamar-front.'
}
if ($Action -ne 'Verify') { [IO.Directory]::CreateDirectory($state) | Out-Null }
$lock = $null
$archive = $null
$utf8 = New-Object Text.UTF8Encoding($false)
try {
    if ($Action -ne 'Verify') {
        $lock = [IO.File]::Open((Join-Path $state 'install.lock'), 'OpenOrCreate', 'ReadWrite', 'None')
    }
    if ($Action -eq 'Rollback') {
        if ($BackupId -notmatch '^[0-9a-f]{32}$') { throw 'Supply the BackupId printed by Apply.' }
        $backup = Join-Path $state $BackupId
        Assert-LocalPath $backup
        $saved = [IO.File]::ReadAllText((Join-Path $backup 'state.json')) | ConvertFrom-Json
        Restore-Files $saved $backup
        Write-Output "ROLLBACK VERIFIED $BackupId"
        return
    }
    if (!$Package -or $PackageSha256 -notmatch '^[0-9a-f]{64}$') { throw 'Supply -Package and its independently recorded -PackageSha256.' }
    $zip = (Resolve-Path -LiteralPath $Package).ProviderPath
    Assert-LocalPath $zip
    Add-Type -AssemblyName System.IO.Compression
    $packageStream = [IO.File]::Open($zip, 'Open', 'Read', 'Read')
    try {
        if ((Get-FileHash -InputStream $packageStream -Algorithm SHA256).Hash -ne $PackageSha256) { throw 'Package SHA-256 mismatch.' }
        $packageStream.Position = 0
        $archive = [IO.Compression.ZipArchive]::new($packageStream, [IO.Compression.ZipArchiveMode]::Read, $false)
        $reader = [IO.StreamReader]::new($archive.GetEntry('manifest.json').Open(), $utf8)
        try { $manifest = $reader.ReadToEnd() | ConvertFrom-Json } finally { $reader.Dispose() }
        if ($manifest.kind -ne 'TamarWindowsOverwrite1' -or @($manifest.files).Count -eq 0) { throw 'Unexpected package manifest.' }
        $seen = @{}
        $index = 0
        $rows = foreach ($entry in $manifest.files) {
            $file = Target $entry.path
            if ($seen.ContainsKey($file) -or $entry.sha256 -notmatch '^[0-9a-f]{64}$') { throw 'Invalid or duplicate payload manifest entry.' }
            $seen[$file] = $true
            $stream = $archive.GetEntry('payload/' + $entry.path).Open()
            try {
                if ((Get-FileHash -InputStream $stream -Algorithm SHA256).Hash -ne $entry.sha256) { throw "Payload SHA-256 mismatch: $($entry.path)" }
            } finally { $stream.Dispose() }
            [pscustomobject]@{ path = $entry.path; before = (Hash $file); after = $entry.sha256.ToUpperInvariant(); index = $index++ }
        }
        $snapshot = $utf8.GetBytes(((@($rows | ForEach-Object { "$($_.path) $($_.before)" })) -join "`n"))
        $algorithm = [Security.Cryptography.SHA256]::Create()
        try { $currentHash = [BitConverter]::ToString($algorithm.ComputeHash($snapshot)).Replace('-', '') }
        finally { $algorithm.Dispose() }
        $rows | Format-Table path, before, after
        Write-Output "TARGET SHA-256 $currentHash"
        if (@($rows | Where-Object { $_.before -ne $_.after }).Count -eq 0) { Write-Output 'VERIFIED installed'; return }
        if ($Action -eq 'Verify') { Write-Output 'VERIFIED package; review existing files before Apply'; return }
        if ($currentHash -ne $ExpectedTargetSha256) { throw 'Target changed or was not reviewed. Run Verify and review the differences.' }
        $BackupId = [Guid]::NewGuid().ToString('N')
        $backup = Join-Path $state $BackupId
        [IO.Directory]::CreateDirectory($backup) | Out-Null
        $saved = [pscustomobject]@{ root = $root; files = @($rows) }
        foreach ($row in $rows) {
            $file = Target $row.path
            if ((Hash $file) -ne $row.before) { throw "Target changed during backup: $($row.path)" }
            if ($row.before -ne '-') {
                Copy-Verified $file (Join-Path $backup "$($row.index).bak") $row.before
            }
        }
        [IO.File]::WriteAllText((Join-Path $backup 'state.json'), ($saved | ConvertTo-Json -Depth 4), $utf8)
        Write-Output "BACKUP ID $BackupId"
        try {
            foreach ($row in $rows) {
                if ($row.before -eq $row.after) { continue }
                $file = Target $row.path
                if ((Hash $file) -ne $row.before) { throw "Target changed during install: $($row.path)" }
                $stage = Join-Path $backup "$($row.index).new"
                $input = $archive.GetEntry('payload/' + $row.path).Open()
                $output = [IO.File]::Create($stage)
                try { $input.CopyTo($output) } finally { $output.Dispose(); $input.Dispose() }
                Copy-Verified $stage $file $row.after
                [IO.File]::Delete($stage)
            }
        } catch {
            Restore-Files $saved $backup
            throw
        }
        Write-Output "APPLY VERIFIED $BackupId"
    } finally {
        if ($archive) { $archive.Dispose() }
        $packageStream.Dispose()
    }
} finally {
    if ($lock) { $lock.Dispose() }
}
