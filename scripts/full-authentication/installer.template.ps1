#requires -Version 5.1
[CmdletBinding()]
param(
    [Parameter(Mandatory=$true)][string]$TamarPath,
    [ValidateSet('Install','Verify','Rollback')][string]$Mode='Install',
    [string]$BackupDirectory
)
Set-StrictMode -Version Latest
$ErrorActionPreference='Stop'
# Source repair only. Production assets must be rebuilt with the existing local
# production configuration. No environment file, database or dependency is changed.
# The audit release decision is BLOCKED pending organizational identity validation.
$package=@'
__PAYLOAD__
'@
$payloadHash='__PAYLOAD_HASH__'
$lock=$null
$log=$null
$exitCode=1
function Hash-Bytes([byte[]]$Bytes) {
    $sha=[Security.Cryptography.SHA256]::Create()
    try { return [BitConverter]::ToString($sha.ComputeHash($Bytes)).Replace('-','').ToLowerInvariant() }
    finally { $sha.Dispose() }
}
function Hash-File([string]$Path) {
    $stream=[IO.File]::OpenRead($Path)
    $sha=[Security.Cryptography.SHA256]::Create()
    try { return [BitConverter]::ToString($sha.ComputeHash($stream)).Replace('-','').ToLowerInvariant() }
    finally { $sha.Dispose(); $stream.Dispose() }
}
function Checked-Path([string]$Base,[string]$Relative) {
    if ($Relative -notmatch '^[A-Za-z0-9_.-]+(/[A-Za-z0-9_.-]+)*$') { throw "Invalid relative path: $Relative" }
    $candidate=$Base
    foreach($part in $Relative.Split('/')) {
        if($part -in @('.','..')) { throw 'Parent traversal refused' }
        $candidate=Join-Path $candidate $part
        if(Test-Path -LiteralPath $candidate) {
            if((Get-Item -LiteralPath $candidate -Force).Attributes -band [IO.FileAttributes]::ReparsePoint) { throw "Reparse point refused: $candidate" }
        }
    }
    return $candidate
}
function Log([string]$Message) {
    $line='{0:o} {1}' -f [DateTimeOffset]::Now,$Message
    Write-Host $line
    if($log) { Add-Content -LiteralPath $log -Value $line -Encoding UTF8 }
}
function Atomic-Write([string]$Target,[byte[]]$Bytes,[string]$Hash) {
    $temporary=$Target+'.tamar-'+[Guid]::NewGuid().ToString('N')+'.tmp'
    $previous=$temporary+'.previous'
    try {
        [IO.File]::WriteAllBytes($temporary,$Bytes)
        if((Hash-File $temporary) -ne $Hash) { throw "Staged SHA-256 mismatch: $Target" }
        if(Test-Path -LiteralPath $Target) { [IO.File]::Replace($temporary,$Target,$previous) }
        else { [IO.File]::Move($temporary,$Target) }
        if((Hash-File $Target) -ne $Hash) { throw "Installed SHA-256 mismatch: $Target" }
    } finally {
        if(Test-Path -LiteralPath $temporary) { Remove-Item -LiteralPath $temporary -Force }
        if(Test-Path -LiteralPath $previous) { Remove-Item -LiteralPath $previous -Force }
    }
}
function Write-Journal($Manifest,[string]$Backup) {
    $bytes=[Text.Encoding]::UTF8.GetBytes(($Manifest | ConvertTo-Json -Depth 8))
    Atomic-Write (Join-Path $Backup 'manifest.json') $bytes (Hash-Bytes $bytes)
}
function Read-Journal([string]$Backup) {
    $full=[IO.Path]::GetFullPath($Backup)
    if(-not $full.StartsWith($state+[IO.Path]::DirectorySeparatorChar,[StringComparison]::OrdinalIgnoreCase)) { throw 'Backup must be beneath this project repair directory' }
    $relative=$full.Substring($state.Length+1).Replace('\','/')
    $checked=Checked-Path $state $relative
    $manifest=Get-Content -LiteralPath (Join-Path $checked 'manifest.json') -Raw -Encoding UTF8 | ConvertFrom-Json
    if($manifest.version -ne 1 -or $manifest.root -ne $root -or $manifest.packageHash -ne $payloadHash) { throw 'Backup does not belong to this project and repair package' }
    $paths=@($payload.files | ForEach-Object { $_.path })
    if(@($manifest.files).Count -ne $paths.Count) { throw 'Incomplete backup manifest' }
    $seen=@{}
    foreach($entry in $manifest.files) {
        if($entry.path -notin $paths -or $seen.ContainsKey($entry.path)) { throw 'Unexpected or duplicate backup entry' }
        $seen[$entry.path]=$true
        $source=Checked-Path $checked $entry.path
        if((Hash-File $source) -ne $entry.originalHash) { throw "Backup SHA-256 mismatch: $($entry.path)" }
        $null=Checked-Path $root $entry.path
    }
    return $manifest
}
function Restore-Journal($Manifest,[string]$Backup) {
    # Validate every backup before changing any application file.
    $null=Read-Journal $Backup
    foreach($entry in $Manifest.files) {
        $target=Checked-Path $root $entry.path
        if((Test-Path -LiteralPath $target) -and (Hash-File $target) -notin @($entry.originalHash,$entry.installedHash)) { throw "Recovery refused: concurrent edit preserved: $($entry.path)" }
    }
    foreach($entry in $Manifest.files) {
        $target=Checked-Path $root $entry.path
        if((Test-Path -LiteralPath $target) -and (Hash-File $target) -eq $entry.originalHash) { Log "UNCHANGED $($entry.path)"; continue }
        $source=Checked-Path $Backup $entry.path
        Atomic-Write $target ([IO.File]::ReadAllBytes($source)) $entry.originalHash
        Log "RESTORED $($entry.path)"
    }
    $Manifest.status='ROLLED_BACK'
    Write-Journal $Manifest $Backup
}
try {
    $root=[IO.Path]::GetFullPath((Get-Item -LiteralPath $TamarPath -Force).FullName).TrimEnd('\','/')
    $ancestor=Get-Item -LiteralPath $root -Force
    while($ancestor) {
        if($ancestor.Attributes -band [IO.FileAttributes]::ReparsePoint) { throw 'Project ancestry contains a reparse point' }
        $ancestor=$ancestor.Parent
    }
    $state=Checked-Path $root '.tamar-full-login-repair'
    [IO.Directory]::CreateDirectory($state) | Out-Null
    $lock=[IO.File]::Open((Checked-Path $state 'repair.lock'),'OpenOrCreate','ReadWrite','None')
    $run=[DateTime]::UtcNow.ToString('yyyyMMddTHHmmssfffZ')+'-'+[Guid]::NewGuid().ToString('N').Substring(0,8)
    $log=Join-Path $state ($run+'.log')
    Log "START $Mode - $root - PowerShell $($PSVersionTable.PSVersion)"
    $compressed=[Convert]::FromBase64String(($package -replace '\s',''))
    if((Hash-Bytes $compressed) -ne $payloadHash) { throw 'Embedded package SHA-256 mismatch' }
    $inputStream=New-Object IO.MemoryStream(,$compressed)
    $gzip=New-Object IO.Compression.GZipStream($inputStream,[IO.Compression.CompressionMode]::Decompress)
    $reader=New-Object IO.StreamReader($gzip,[Text.Encoding]::UTF8)
    try { $payload=$reader.ReadToEnd() | ConvertFrom-Json } finally { $reader.Dispose(); $gzip.Dispose(); $inputStream.Dispose() }
    foreach($oldBackup in Get-ChildItem -LiteralPath $state -Directory -Filter 'backup-*') {
        $journal=Read-Journal $oldBackup.FullName
        if($journal.status -in @('PREPARED','INSTALLING')) {
            Log "RECOVERING INTERRUPTED INSTALL $($oldBackup.FullName)"
            Restore-Journal $journal $oldBackup.FullName
        }
    }
    if($Mode -eq 'Rollback') {
        if(-not $BackupDirectory) {
            $committed=@(Get-ChildItem -LiteralPath $state -Directory -Filter 'backup-*' | Sort-Object Name -Descending | Where-Object { (Read-Journal $_.FullName).status -eq 'COMMITTED' })
            if(-not $committed.Count) { throw 'No committed backup is available' }
            $BackupDirectory=$committed[0].FullName
        }
        $manifest=Read-Journal $BackupDirectory
        foreach($entry in $manifest.files) {
            $target=Checked-Path $root $entry.path
            if((Test-Path -LiteralPath $target) -and (Hash-File $target) -notin @($entry.installedHash,$entry.originalHash)) { throw "Rollback refused: file changed since installation: $($entry.path)" }
        }
        Restore-Journal $manifest $BackupDirectory
        Log 'ROLLBACK VERIFIED'
    } else {
        $failures=0
        foreach($dependency in $payload.dependencies) {
            try {
                $file=Checked-Path $root $dependency.path
                if((Hash-File $file) -notin $dependency.hashes) { throw 'Unsupported dependency version' }
                Log "COMPATIBLE $($dependency.path)"
            } catch { $failures++; Log "MISSING OR INCOMPATIBLE COMPONENT $($dependency.path): $($_.Exception.Message)" }
        }
        $entries=@()
        foreach($record in $payload.files) {
            try {
                $target=Checked-Path $root $record.path
                $bytes=[Convert]::FromBase64String($record.content)
                if((Hash-Bytes $bytes) -ne $record.sha256) { throw 'Embedded file SHA-256 mismatch' }
                if(-not(Test-Path -LiteralPath $target -PathType Leaf)) { throw 'Required file is missing' }
                $hash=Hash-File $target
                if($Mode -eq 'Verify') {
                    if($hash -ne $record.sha256) { throw 'Installed SHA-256 mismatch' }
                } elseif($hash -notin (@($record.allowedHashes)+@($record.sha256))) { throw 'Unsupported source version; existing edits have been preserved' }
                $entries+= [pscustomobject]@{ path=$record.path; target=$target; bytes=$bytes; sha256=$record.sha256; originalHash=$hash }
                Log "CHECKED $($record.path)"
            } catch { $failures++; Log "PREFLIGHT FAILED $($record.path): $($_.Exception.Message)" }
        }
        if($failures) { throw "Preflight found $failures failure(s). No requested application files were overwritten." }
        if($Mode -eq 'Verify') { Log 'VERIFY PASSED: every payload and compatibility hash matched' }
        elseif(@($entries | Where-Object { $_.originalHash -ne $_.sha256 }).Count -eq 0) { Log 'ALREADY INSTALLED: no application files changed' }
        else {
            $node=Get-Command node -CommandType Application | Select-Object -First 1
            $nodeVersion=& $node.Source --version
            if($LASTEXITCODE -ne 0 -or [Version]$nodeVersion.TrimStart('v') -lt [Version]'20.11.1') { throw 'Node.js 20.11.1 or newer is required for syntax validation' }
            $backup=Join-Path $state ('backup-'+$run)
            [IO.Directory]::CreateDirectory($backup) | Out-Null
            $files=@()
            foreach($entry in $entries) {
                $copy=Checked-Path $backup $entry.path
                [IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($copy)) | Out-Null
                [IO.File]::Copy($entry.target,$copy)
                if((Hash-File $copy) -ne $entry.originalHash) { throw "Backup verification failed: $($entry.path)" }
                $files+=[pscustomobject]@{ path=$entry.path; originalHash=$entry.originalHash; installedHash=$entry.sha256 }
                Log "BACKED UP $($entry.path)"
            }
            $manifest=[pscustomobject]@{ version=1; root=$root; packageHash=$payloadHash; status='PREPARED'; files=$files }
            Write-Journal $manifest $backup
            $manifest.status='INSTALLING'; Write-Journal $manifest $backup
            try {
                foreach($entry in $entries) {
                    if((Hash-File $entry.target) -ne $entry.originalHash) { throw "Concurrent edit detected: $($entry.path)" }
                    Atomic-Write $entry.target $entry.bytes $entry.sha256
                    Log "INSTALLED $($entry.path)"
                    & $node.Source --check $entry.target 2>&1 | ForEach-Object { Log "NODE $_" }
                    if($LASTEXITCODE -ne 0) { throw "Node syntax validation failed: $($entry.path)" }
                }
                $manifest.status='COMMITTED'; Write-Journal $manifest $backup
                Log "INSTALL VERIFIED. Backup: $backup"
                Log 'Restart the existing development process, or rebuild production assets offline using your existing production configuration before deploying.'
            } catch {
                $originalError=$_.Exception.Message
                Log "INSTALL FAILED: $originalError - restoring the complete backup"
                Restore-Journal $manifest $backup
                throw "Installation was rolled back: $originalError"
            }
        }
    }
    Log 'DONE. Environment files and databases were not changed.'
    $exitCode=0
} catch {
    $message=$_.Exception.Message
    Write-Host ("ERROR: "+$message) -ForegroundColor Red
    if($log) { Add-Content -LiteralPath $log -Value ("ERROR: "+$message) -Encoding UTF8 }
} finally { if($lock) { $lock.Dispose() } }
exit $exitCode
