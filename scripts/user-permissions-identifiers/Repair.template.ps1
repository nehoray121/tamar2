#requires -Version 5.1
<#
.SYNOPSIS
מתקין בדריסה מלאה תיקון הרשאות משתמשים ומזהי חשבון ללא מגבלת אורך או סוג תווים.
.DESCRIPTION
קובץ עצמאי עם תוכן מלא וחתימות SHA256. דורס רק את קובצי המוצר המפורטים במטען,
גם אם תוכנם שונה. שומר גיבוי מדויק ומניפסט לפני כתיבה. אינו נוגע ב־env או במסד.
CheckOnly מציג את השינויים ללא כתיבה. Build מפעיל את בניית הפרונט לפי התצורה הקיימת.
Rollback משחזר גיבוי של אותה תיקייה; Force מתיר גם שחזור מעל שינוי מאוחר בקבצים.
#>
[CmdletBinding(DefaultParameterSetName = 'Install')]
param(
    [string]$Root = $PSScriptRoot,
    [Parameter(ParameterSetName = 'Install')][switch]$CheckOnly,
    [Parameter(ParameterSetName = 'Install')][switch]$Build,
    [Parameter(Mandatory = $true, ParameterSetName = 'Rollback')][switch]$Rollback,
    [Parameter(Mandatory = $true, ParameterSetName = 'Rollback')][string]$BackupPath,
    [switch]$Force
)
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
$repairId = 'TAMAR-USER-SCOPE-AND-OPAQUE-IDENTIFIERS-20261121'
$utf8 = New-Object System.Text.UTF8Encoding($false)
function Hash-Bytes([byte[]]$Bytes) {
    $algorithm = [Security.Cryptography.SHA256]::Create()
    try { return [BitConverter]::ToString($algorithm.ComputeHash($Bytes)).Replace('-', '').ToLowerInvariant() }
    finally { $algorithm.Dispose() }
}
function Hash-File([string]$Path) { return Hash-Bytes ([IO.File]::ReadAllBytes($Path)) }
if (-not (Test-Path -LiteralPath $Root -PathType Container)) { throw 'תיקיית הפרויקט אינה קיימת.' }
$resolvedRoot = [IO.Path]::GetFullPath((Resolve-Path -LiteralPath $Root).Path).TrimEnd([IO.Path]::DirectorySeparatorChar)
foreach ($marker in @('tamar-front/package.json', 'tamar-server/package.json')) {
    if (-not (Test-Path -LiteralPath (Join-Path $resolvedRoot $marker) -PathType Leaf)) { throw 'Root חייבת להיות תיקיית פרויקט תמר.' }
}
function Contained-Path([string]$Relative) {
    if ([IO.Path]::IsPathRooted($Relative)) { throw 'נתיב מוחלט אינו מורשה במטען.' }
    $full = [IO.Path]::GetFullPath((Join-Path $resolvedRoot $Relative))
    $prefix = $resolvedRoot + [IO.Path]::DirectorySeparatorChar
    if (-not $full.StartsWith($prefix, [StringComparison]::OrdinalIgnoreCase)) { throw 'נתיב חורג מתיקיית הפרויקט.' }
    $cursor = $full
    while ($cursor -and $cursor -ne $resolvedRoot) {
        if (Test-Path -LiteralPath $cursor) {
            if (((Get-Item -LiteralPath $cursor -Force).Attributes -band [IO.FileAttributes]::ReparsePoint) -ne 0) { throw 'נתיב קובץ התיקון עובר בקישור מערכת קבצים.' }
        }
        $cursor = [IO.Path]::GetDirectoryName($cursor)
    }
    return $full
}
function Write-Atomic([string]$Path, [byte[]]$Bytes) {
    [IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($Path)) | Out-Null
    $staged = $Path + '.tamar-repair-' + [Guid]::NewGuid().ToString('N') + '.tmp'
    try { [IO.File]::WriteAllBytes($staged, $Bytes); Move-Item -LiteralPath $staged -Destination $Path -Force }
    finally { if (Test-Path -LiteralPath $staged) { Remove-Item -LiteralPath $staged -Force } }
}
if ($Rollback) {
    $resolvedBackup = [IO.Path]::GetFullPath((Resolve-Path -LiteralPath $BackupPath).Path)
    $backupPrefix = (Join-Path $resolvedRoot '.tamar-user-fix-backups') + [IO.Path]::DirectorySeparatorChar
    if (-not $resolvedBackup.StartsWith($backupPrefix, [StringComparison]::OrdinalIgnoreCase)) { throw 'הגיבוי אינו שייך לתיקיית הפרויקט.' }
    $manifest = Get-Content -LiteralPath (Join-Path $resolvedBackup 'manifest.json') -Raw -Encoding UTF8 | ConvertFrom-Json
    if ($manifest.repairId -ne $repairId -or $manifest.root -ne $resolvedRoot) { throw 'מניפסט הגיבוי אינו תואם לתיקון ולפרויקט.' }
    foreach ($file in $manifest.files) {
        $destination = Contained-Path $file.path
        if (-not $Force -and ((-not (Test-Path -LiteralPath $destination -PathType Leaf)) -or (Hash-File $destination) -ne $file.afterSha256)) { throw 'קובץ השתנה לאחר ההתקנה. לשחזור דורסני מפורש השתמש ב־Force.' }
        if ($file.existed -and (Hash-File (Join-Path $resolvedBackup $file.backupRelative)) -ne $file.beforeSha256) { throw 'חתימת קובץ הגיבוי אינה תואמת.' }
    }
    foreach ($file in $manifest.files) {
        $destination = Contained-Path $file.path
        if ($file.existed) { Write-Atomic $destination ([IO.File]::ReadAllBytes((Join-Path $resolvedBackup $file.backupRelative))) }
        elseif (Test-Path -LiteralPath $destination) { Remove-Item -LiteralPath $destination -Force }
    }
    Write-Output (@{ status = 'ROLLED_BACK'; root = $resolvedRoot; backupPath = $resolvedBackup } | ConvertTo-Json -Compress)
    return
}
$compressed = [Convert]::FromBase64String('__PAYLOAD__')
$inputStream = New-Object IO.MemoryStream(,$compressed)
$gzip = New-Object IO.Compression.GZipStream($inputStream, [IO.Compression.CompressionMode]::Decompress)
$buffer = New-Object IO.MemoryStream
try { $gzip.CopyTo($buffer); $payloadBytes = $buffer.ToArray() }
finally { $gzip.Dispose(); $inputStream.Dispose(); $buffer.Dispose() }
if ((Hash-Bytes $payloadBytes) -ne '__PAYLOAD_SHA256__') { throw 'חתימת המטען אינה תקינה.' }
$payload = $utf8.GetString($payloadBytes) | ConvertFrom-Json
if ($payload.schema -ne 1 -or $payload.repairId -ne $repairId) { throw 'סוג המטען אינו תקין.' }
$plan = @()
foreach ($file in $payload.files) {
    $destination = Contained-Path $file.path
    $bytes = [Convert]::FromBase64String($file.content)
    if ((Hash-Bytes $bytes) -ne $file.sha256) { throw 'חתימת קובץ במטען אינה תקינה.' }
    if (Test-Path -LiteralPath $destination -PathType Container) { throw 'נתיב קובץ יעד תפוס בידי תיקייה. לא בוצעה כתיבה.' }
    $exists = Test-Path -LiteralPath $destination -PathType Leaf
    $before = if ($exists) { Hash-File $destination } else { $null }
    if ($before -ne $file.sha256) { $plan += [pscustomobject]@{ path = $file.path; destination = $destination; bytes = $bytes; existed = $exists; beforeSha256 = $before; afterSha256 = $file.sha256 } }
}
if ($CheckOnly) {
    Write-Output (@{ status = 'CHECK_ONLY'; changedFiles = @($plan | ForEach-Object { $_.path }); root = $resolvedRoot } | ConvertTo-Json -Depth 4 -Compress)
    return
}
if ($Build) {
    $npm = Get-Command npm.cmd -ErrorAction Stop
    if (-not (Test-Path -LiteralPath (Join-Path $resolvedRoot 'tamar-front/node_modules') -PathType Container)) { throw 'לבנייה נדרשות התלויות הקיימות של הפרונט. לא בוצעה התקנה.' }
}
$backup = $null
$written = @()
if ($plan.Count) {
    $runId = [DateTime]::UtcNow.ToString('yyyyMMdd-HHmmss') + '-' + [Guid]::NewGuid().ToString('N').Substring(0, 8)
    $backup = Contained-Path ('.tamar-user-fix-backups/' + $runId)
    [IO.Directory]::CreateDirectory($backup) | Out-Null
    $records = @()
    foreach ($file in $plan) {
        $backupRelative = 'files/' + $file.path
        if ($file.existed) {
            $backupFile = Join-Path $backup $backupRelative
            [IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($backupFile)) | Out-Null
            [IO.File]::WriteAllBytes($backupFile, [IO.File]::ReadAllBytes($file.destination))
            if ((Hash-File $backupFile) -ne $file.beforeSha256) { throw 'הקובץ השתנה בזמן הגיבוי. ההתקנה נעצרה לפני כתיבה.' }
        }
        $records += @{ path = $file.path; existed = $file.existed; beforeSha256 = $file.beforeSha256; afterSha256 = $file.afterSha256; backupRelative = $backupRelative }
    }
    [IO.File]::WriteAllText((Join-Path $backup 'manifest.json'), (@{ repairId = $repairId; runId = $runId; root = $resolvedRoot; files = $records } | ConvertTo-Json -Depth 6), $utf8)
    try {
        foreach ($file in $plan) { Write-Atomic $file.destination $file.bytes; $written += $file }
        foreach ($file in $plan) { if ((Hash-File $file.destination) -ne $file.afterSha256) { throw 'אימות קובץ לאחר כתיבה נכשל.' } }
    } catch {
        $installError = $_
        foreach ($file in $written) {
            if ($file.existed) { Write-Atomic $file.destination ([IO.File]::ReadAllBytes((Join-Path $backup ('files/' + $file.path)))) }
            elseif (Test-Path -LiteralPath $file.destination) { Remove-Item -LiteralPath $file.destination -Force }
        }
        throw $installError
    }
}
if ($Build) {
    & $npm.Source --prefix (Join-Path $resolvedRoot 'tamar-front') run build
    if ($LASTEXITCODE -ne 0) { throw ('הקוד הותקן, אך הבנייה נכשלה. הגיבוי: ' + $backup) }
}
Write-Host 'תיקון הקוד הותקן. יש להפעיל מחדש את שרת תמר. לפריסה יש לבנות את הפרונט לפי התצורה הקיימת, או להשתמש ב־Build.'
Write-Output (@{ status = $(if ($plan.Count) { 'INSTALLED' } else { 'ALREADY_INSTALLED' }); root = $resolvedRoot; backupPath = $backup; changedFiles = @($plan | ForEach-Object { $_.path }); buildRequested = [bool]$Build } | ConvertTo-Json -Depth 4 -Compress)
