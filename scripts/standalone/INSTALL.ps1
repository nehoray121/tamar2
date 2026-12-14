#requires -Version 5.1
[CmdletBinding()]
param(
    [string]$Cache,
    [switch]$Offline,
    [switch]$Reinstall
)
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
$root = (Resolve-Path -LiteralPath $PSScriptRoot).Path
$node = (Get-Command node.exe -CommandType Application | Select-Object -First 1).Source
$npm = Join-Path (Split-Path -Parent $node) 'npm.cmd'
if (!(Test-Path -LiteralPath $npm -PathType Leaf)) { throw 'Use a Node.js distribution with bundled npm.' }
if ((& $node --version) -ne 'v20.11.1') { throw 'Use Node.js 20.11.1.' }
$verify = Join-Path $root 'deployment/verify-dependencies.cjs'
$live = Join-Path $root 'node_modules'
if ((Test-Path -LiteralPath $live) -and ((Get-Item -LiteralPath $live -Force).Attributes -band [IO.FileAttributes]::ReparsePoint)) {
    throw 'The existing node_modules is linked. Move or preserve that link manually before proceeding.'
}
if (!$Reinstall -and (Test-Path -LiteralPath $live)) {
    & $node $verify $root
    if ($LASTEXITCODE -eq 0) { Write-Output 'DEPENDENCIES_REUSED'; return }
}
if ($Cache) { $Cache = (Resolve-Path -LiteralPath $Cache).Path }
$lockFile = [IO.FileStream]::new((Join-Path $root '.tamar-install.lock'), 'OpenOrCreate', 'ReadWrite', 'None', 4096, 'DeleteOnClose')
$stamp = [Guid]::NewGuid().ToString('N')
$stage = Join-Path $root ('.tamar-install-' + $stamp)
$backup = Join-Path $root ('node_modules.before-' + $stamp)
$replaced = $false
$installed = $false
try {
    [IO.Directory]::CreateDirectory($stage) | Out-Null
    foreach ($name in @('package.json','package-lock.json','.npmrc')) {
        $source = Join-Path $root $name
        if (Test-Path -LiteralPath $source -PathType Leaf) { Copy-Item -LiteralPath $source -Destination $stage }
    }
    $npmArgs = @('ci','--include=dev','--include=optional','--no-audit','--no-fund')
    if ($Offline) { $npmArgs += '--offline' }
    if ($Cache) { $npmArgs += @('--cache', $Cache) }
    Push-Location -LiteralPath $stage
    try {
        & $npm @npmArgs
        if ($LASTEXITCODE -ne 0) { throw 'npm ci failed in staging. Existing dependencies are still in place.' }
    } finally { Pop-Location }
    & $node $verify $root $stage
    if ($LASTEXITCODE -ne 0) { throw 'Dependency verification failed. Existing dependencies are still in place.' }
    if (Test-Path -LiteralPath $live) {
        [IO.Directory]::Move($live, $backup)
        $replaced = $true
    }
    try {
        [IO.Directory]::Move((Join-Path $stage 'node_modules'), $live)
        $installed = $true
        & $node $verify $root
        if ($LASTEXITCODE -ne 0) { throw 'Final dependency verification failed.' }
    } catch {
        if ($installed) { [IO.Directory]::Move($live, (Join-Path $stage 'node_modules')) }
        if ($replaced) { [IO.Directory]::Move($backup, $live) }
        throw
    }
    if ($replaced) { Write-Output ('DEPENDENCIES_BACKUP=' + $backup) }
    Write-Output 'DEPENDENCIES_INSTALLED'
} finally {
    $lockFile.Dispose()
    if ((Split-Path -Parent $stage) -eq $root -and (Split-Path -Leaf $stage) -eq ('.tamar-install-' + $stamp) -and (Test-Path -LiteralPath $stage)) {
        Remove-Item -LiteralPath $stage -Recurse -Force
    }
}
