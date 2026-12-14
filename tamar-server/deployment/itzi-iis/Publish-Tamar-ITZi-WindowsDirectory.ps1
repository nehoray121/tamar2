#requires -Version 5.1
[CmdletBinding()]
param(
    [string]$ServerPath,
    [Parameter(Mandatory)][string]$StagedMap,
    [Parameter(Mandatory)][ValidatePattern('^[a-fA-F0-9]{64}$')][string]$ApprovedSha256,
    [Parameter(Mandatory)][ValidatePattern('^(?:absent|[a-fA-F0-9]{64})$')][string]$ExpectedCurrent,
    [string]$DirectoryPath,
    [string]$NodePath = 'node.exe'
)
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
if (!$ServerPath) { $ServerPath = Join-Path $PSScriptRoot '../..' }
function Assert-LocalPath([string]$Path) {
    $full = [IO.Path]::GetFullPath($Path)
    if ($full -notmatch '^[A-Za-z]:\\') { throw 'Use local filesystem paths.' }
    for ($current = $full; $current; $current = Split-Path -Parent $current) {
        if ((Test-Path -LiteralPath $current) -and ((Get-Item -LiteralPath $current -Force).Attributes -band [IO.FileAttributes]::ReparsePoint)) {
            throw 'Linked paths are not supported.'
        }
        if ([IO.Path]::GetPathRoot($current) -eq $current) { break }
    }
    return $full
}
function Get-ContentHash([string]$Path) {
    if (!(Test-Path -LiteralPath $Path)) { return 'absent' }
    return (Get-FileHash -LiteralPath $Path -Algorithm SHA256).Hash.ToLowerInvariant()
}
$server = Assert-LocalPath $ServerPath
$inputMap = Assert-LocalPath $StagedMap
if (!$DirectoryPath) { $DirectoryPath = Join-Path $server 'itzi-windows-directory.json' }
$target = Assert-LocalPath $DirectoryPath
$directory = Split-Path -Parent $target
$validator = Assert-LocalPath (Join-Path $server 'scripts/itzi-windows-directory.js')
if ($inputMap -eq $target) { throw 'Use a separately reviewed staging file.' }
$lockPath = Assert-LocalPath ($target + '.publish.lock')
$lock = [IO.FileStream]::new($lockPath, [IO.FileMode]::CreateNew, [IO.FileAccess]::ReadWrite, [IO.FileShare]::None, 4096, [IO.FileOptions]::DeleteOnClose)
$generation = [Guid]::NewGuid().ToString('N')
$temp = Join-Path $directory ('itzi-windows-directory.' + $generation + '.tmp')
$backup = Join-Path $directory ('itzi-windows-directory.' + $generation + '.bak')
try {
    if ((Get-ContentHash $inputMap) -ne $ApprovedSha256) { throw 'Staged mapping digest differs from the approved digest.' }
    if ((Get-ContentHash $target) -ne $ExpectedCurrent) { throw 'The installed map has changed.' }
    $bytes = [IO.File]::ReadAllBytes($inputMap)
    if ($bytes.Length -ge 3 -and $bytes[0] -eq 239 -and $bytes[1] -eq 187 -and $bytes[2] -eq 191) {
        throw 'Use the mapping builder to create a UTF-8 candidate without a byte order mark.'
    }
    # Create in the protected destination directory so new files inherit its ACL.
    $stream = [IO.File]::Open($temp, [IO.FileMode]::CreateNew, [IO.FileAccess]::Write)
    try { $stream.Write($bytes, 0, $bytes.Length); $stream.Flush($true) } finally { $stream.Dispose() }
    if ((Get-ContentHash $temp) -ne $ApprovedSha256) { throw 'Staged mapping changed while being read.' }
    & $NodePath $validator verify $temp
    if ($LASTEXITCODE -ne 0) { throw 'Mapping validation failed.' }
    if ((Get-ContentHash $target) -ne $ExpectedCurrent) { throw 'The installed map changed during validation.' }
    if ($ExpectedCurrent -eq 'absent') { [IO.File]::Move($temp, $target) }
    else { [IO.File]::Replace($temp, $target, $backup) }
    if ((Get-ContentHash $target) -ne $ApprovedSha256) { throw 'Installed mapping digest differs from the approved digest.' }
    if ($ExpectedCurrent -ne 'absent') {
        if ((Get-ContentHash $backup) -ne $ExpectedCurrent) { throw 'Previous mapping backup digest changed.' }
        Write-Output "Previous mapping backup: $backup"
    }
    Write-Output 'Windows directory published.'
} finally {
    if ([IO.File]::Exists($temp)) { [IO.File]::Delete($temp) }
    $lock.Dispose()
}
