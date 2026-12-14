#requires -Version 5.1
<#
.SYNOPSIS
משחזר את תיקון הסרת כפתור האיפוס ממרכז השליטה בתמר.
.DESCRIPTION
קובץ עצמאי: החלפות ממוקדות מתוך התיקון המקורי, גיבוי מזוהה ולוגים.
CheckOnly אינו משנה את תיקיית היעד. הלוגים נשמרים בתיקיית TEMP נפרדת.
Force מתיר רק הבדלי רווחים בקטעי קוד מזוהים; קוד לא מוכר עוצר את כל ההתקנה.
Rollback דורש את BackupPath של ריצת ההתקנה ואינו דורס שינויים מאוחרים.
אין התקנת תלויות, שינוי Backend או גישה למסד קיים.
.EXAMPLE
.\Repair-Tamar-ControlCenter-RemoveReset-FORCE.ps1 -Root 'C:\Tamar Copy' -CheckOnly
.EXAMPLE
.\Repair-Tamar-ControlCenter-RemoveReset-FORCE.ps1 -Root 'C:\Tamar Copy'
.EXAMPLE
.\Repair-Tamar-ControlCenter-RemoveReset-FORCE.ps1 -Root 'C:\Tamar Copy' -Rollback -BackupPath 'C:\Tamar Copy\.tamar-backups\control-center-remove-reset\RUN-ID'
#>
[CmdletBinding(DefaultParameterSetName = 'Install')]
param(
    [Parameter(Mandatory = $true, Position = 0)]
    [ValidateNotNullOrEmpty()]
    [string]$Root,
    [Parameter(ParameterSetName = 'Install')]
    [switch]$CheckOnly,
    [Parameter(ParameterSetName = 'Install')]
    [switch]$Force,
    [Parameter(Mandatory = $true, ParameterSetName = 'Rollback')]
    [switch]$Rollback,
    [Parameter(Mandatory = $true, ParameterSetName = 'Rollback')]
    [ValidateNotNullOrEmpty()]
    [string]$BackupPath,
    [ValidateRange(30, 3600)]
    [int]$ValidationTimeoutSeconds = 600
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
# ממשק ל־System.IO המוסיף תחילית נתיב ארוך ב־Windows בלבד.
# הנתיבים במניפסט ובלוג נשארים רגילים; אין תלות חיצונית או שינוי במערכת.
if (-not ('TamarResetIO_v1' -as [type])) {
    Add-Type -TypeDefinition @'
using System;
using System.IO;
using System.Text;
using System.Collections.Generic;
public static class TamarResetIO_v1 {
    private static string Native(string path) {
        if (path == null || Environment.OSVersion.Platform != PlatformID.Win32NT || path.StartsWith(@"\\?\", StringComparison.Ordinal)) return path;
        if (!Path.IsPathRooted(path)) path = Path.GetFullPath(path);
        return path.StartsWith(@"\\", StringComparison.Ordinal) ? @"\\?\UNC\" + path.Substring(2) : @"\\?\" + path;
    }
    private static string Display(string path) {
        if (path == null) return null;
        if (path.StartsWith(@"\\?\UNC\", StringComparison.OrdinalIgnoreCase)) return @"\\" + path.Substring(8);
        return path.StartsWith(@"\\?\", StringComparison.Ordinal) ? path.Substring(4) : path;
    }
    public static string FullPath(string p) {
        string value = Display(p).Replace(Path.AltDirectorySeparatorChar, Path.DirectorySeparatorChar);
        if (!Path.IsPathRooted(value)) value = Path.Combine(Environment.CurrentDirectory, value);
        string root = Display(Path.GetPathRoot(Native(value)));
        List<string> parts = new List<string>();
        foreach (string part in value.Substring(root.Length).Split(new char[] { Path.DirectorySeparatorChar }, StringSplitOptions.RemoveEmptyEntries)) {
            if (part == ".") continue;
            if (part == "..") { if (parts.Count > 0) parts.RemoveAt(parts.Count - 1); }
            else parts.Add(part);
        }
        return root + String.Join(Path.DirectorySeparatorChar.ToString(), parts.ToArray());
    }
    public static string DirectoryName(string p) { return Display(Path.GetDirectoryName(Native(p))); }
    public static bool FileExists(string p) { return File.Exists(Native(p)); }
    public static bool DirectoryExists(string p) { return Directory.Exists(Native(p)); }
    public static FileAttributes FileGetAttributes(string p) { return File.GetAttributes(Native(p)); }
    public static byte[] FileReadAllBytes(string p) { return File.ReadAllBytes(Native(p)); }
    public static string FileReadAllText(string p, Encoding e) { return File.ReadAllText(Native(p), e); }
    public static void FileWriteAllBytes(string p, byte[] b) { File.WriteAllBytes(Native(p), b); }
    public static void FileWriteAllText(string p, string t, Encoding e) { File.WriteAllText(Native(p), t, e); }
    public static void FileAppendAllText(string p, string t, Encoding e) { File.AppendAllText(Native(p), t, e); }
    public static FileStream FileOpen(string p, FileMode m, FileAccess a, FileShare s) { return File.Open(Native(p), m, a, s); }
    public static void FileReplace(string s, string d, string b) { File.Replace(Native(s), Native(d), String.IsNullOrEmpty(b) ? null : Native(b)); }
    public static void FileMove(string s, string d) { File.Move(Native(s), Native(d)); }
    public static void FileDelete(string p) { File.Delete(Native(p)); }
    public static void FileCopy(string s, string d, bool o) { File.Copy(Native(s), Native(d), o); }
    public static DirectoryInfo DirectoryCreateDirectory(string p) { return Directory.CreateDirectory(Native(p)); }
    public static string[] DirectoryGetDirectories(string p) { return Array.ConvertAll(Directory.GetDirectories(Native(p)), Display); }
    public static string[] DirectoryGetFileSystemEntries(string p) { return Array.ConvertAll(Directory.GetFileSystemEntries(Native(p)), Display); }
}
'@
}
$script:Utf8 = New-Object System.Text.UTF8Encoding($false, $true)
try { [Console]::OutputEncoding = $script:Utf8 } catch { }
# מוגבל לתהליך הנוכחי; ללא שינוי Registry או מדיניות מערכת.
if ($PSVersionTable.PSVersion.Major -lt 6) {
    [AppContext]::SetSwitch('Switch.System.IO.UseLegacyPathHandling', $false)
    [AppContext]::SetSwitch('Switch.System.IO.BlockLongPaths', $false)
}
$script:RepairId = 'TAMAR-CONTROL-CENTER-REMOVE-RESET-20261118-v1'
$script:PayloadSha256 = '__PAYLOAD_SHA256__'
$script:RunId = [Guid]::NewGuid().ToString('D')
$script:ProjectRoot = $null
$script:BackupRoot = $null
$script:Payload = $null
$script:Lock = $null
$script:Manifest = $null
$script:Plan = New-Object 'System.Collections.Generic.List[object]'
$script:Committed = New-Object 'System.Collections.Generic.List[object]'
$script:ProtectedBefore = @{}
$script:ExitCode = 1
$script:LogsRoot = [IO.Path]::Combine([IO.Path]::GetTempPath(), 'Tamar-ControlCenter-RemoveReset', $script:RunId)
[void][TamarResetIO_v1]::DirectoryCreateDirectory($script:LogsRoot)
$script:LogPath = Join-Path $script:LogsRoot 'repair.log'
$script:SummaryPath = Join-Path $script:LogsRoot 'summary.json'
$script:Summary = [ordered]@{
    schema = 'Tamar.ControlCenter.RemoveReset.Run/1'; repairId = $script:RepairId; version = '1.0.0'
    runId = $script:RunId; mode = $(if ($Rollback) { 'Rollback' } elseif ($CheckOnly) { 'CheckOnly' } else { 'Install' })
    force = [bool]$Force; startedAt = [DateTimeOffset]::Now.ToString('o'); completedAt = $null
    root = $null; gitHead = $null; referenceGitHead = $null; payloadSha256 = $script:PayloadSha256
    status = 'STARTED'; repairRequired = $null; alreadyInstalled = $false; backupPath = $null
    rollbackOfRunId = $null; filesChecked = @(); changedFiles = @(); skippedFiles = @()
    actions = @(); errors = @(); errorDetails = @(); warnings = @(); validations = @(); logPath = $script:LogPath
}

function Write-Log([string]$Message, [ValidateSet('INFO','SUCCESS','WARNING','ERROR')][string]$Level = 'INFO') {
    $stamp = [DateTimeOffset]::Now.ToString('o')
    $line = '{0} [{1}] {2}' -f $stamp, $Level, $Message
    [TamarResetIO_v1]::FileAppendAllText($script:LogPath, $line + [Environment]::NewLine, $script:Utf8)
    $script:Summary.actions += [pscustomobject]@{ at = $stamp; level = $Level; message = $Message }
    if ($Level -eq 'WARNING') { $script:Summary.warnings += $Message }
    if ($Level -eq 'ERROR') { $script:Summary.errors += $Message }
    $color = @{ INFO = 'Blue'; SUCCESS = 'Green'; WARNING = 'Yellow'; ERROR = 'Red' }[$Level]
    Write-Host $line -ForegroundColor $color
}
function Write-Json([string]$Path, $Value) {
    [TamarResetIO_v1]::FileWriteAllText($Path, (ConvertTo-Json -InputObject $Value -Depth 60), $script:Utf8)
}
function Get-Sha256([byte[]]$Bytes) {
    $sha = [Security.Cryptography.SHA256]::Create()
    try { return [BitConverter]::ToString($sha.ComputeHash($Bytes)).Replace('-', '').ToLowerInvariant() }
    finally { $sha.Dispose() }
}
function Get-TextSha256([string]$Text) { return Get-Sha256 ($script:Utf8.GetBytes($Text)) }
function Get-NormalizedText([byte[]]$Bytes) {
    $text = $script:Utf8.GetString($Bytes)
    if ($text.StartsWith([string][char]0xFEFF, [StringComparison]::Ordinal)) { $text = $text.Substring(1) }
    return $text.Replace("`r`n", "`n")
}
function Assert-NoReparse([string]$Path) {
    $cursor = [TamarResetIO_v1]::FullPath($Path)
    while ($cursor) {
        try { $attributes = [TamarResetIO_v1]::FileGetAttributes($cursor) }
        catch [IO.FileNotFoundException] { $attributes = $null }
        catch [IO.DirectoryNotFoundException] { $attributes = $null }
        if ($null -ne $attributes -and ($attributes -band [IO.FileAttributes]::ReparsePoint)) { throw "SYMLINK_OR_JUNCTION: $cursor" }
        $parent = [TamarResetIO_v1]::DirectoryName($cursor)
        if ($parent -eq $cursor) { break }
        $cursor = $parent
    }
}
function Get-ProjectPath([string]$Relative) {
    if ([IO.Path]::IsPathRooted($Relative) -or $Relative -match '(^|[/\\])\.\.?([/\\]|$)') { throw "INVALID_RELATIVE_PATH: $Relative" }
    $parts = $Relative -split '[/\\]'
    foreach ($part in $parts) {
        if (!$part -or $part.IndexOfAny([IO.Path]::GetInvalidFileNameChars()) -ge 0) { throw "INVALID_PATH_PART: $Relative" }
    }
    $path = [TamarResetIO_v1]::FullPath([IO.Path]::Combine($script:ProjectRoot, ($parts -join [IO.Path]::DirectorySeparatorChar)))
    if (!$path.StartsWith($script:ProjectRoot + [IO.Path]::DirectorySeparatorChar, [StringComparison]::OrdinalIgnoreCase)) { throw "PATH_OUTSIDE_PROJECT: $Relative" }
    Assert-NoReparse $path
    return $path
}
function Resolve-TamarRoot([string]$InputPath) {
    $inputRoot = [TamarResetIO_v1]::FullPath($InputPath).TrimEnd([char[]]@('\','/'))
    Assert-NoReparse $inputRoot
    if (![TamarResetIO_v1]::DirectoryExists($inputRoot)) { throw "ROOT_NOT_FOUND: $inputRoot" }
    $candidates = New-Object 'System.Collections.Generic.List[string]'
    $candidates.Add($inputRoot)
    if ([IO.Path]::GetFileName($inputRoot) -in @('tamar-front','tamar-server')) { $candidates.Add([TamarResetIO_v1]::DirectoryName($inputRoot)) }
    $direct = @($candidates | Where-Object { [TamarResetIO_v1]::FileExists((Join-Path $_ 'tamar-front/package.json')) -and [TamarResetIO_v1]::FileExists((Join-Path $_ 'tamar-server/package.json')) })
    if ($direct.Count -eq 0) {
        foreach ($directory in [TamarResetIO_v1]::DirectoryGetDirectories($inputRoot)) {
            if ([TamarResetIO_v1]::FileExists((Join-Path $directory 'tamar-front/package.json')) -and [TamarResetIO_v1]::FileExists((Join-Path $directory 'tamar-server/package.json'))) { $candidates.Add($directory) }
        }
        $direct = @($candidates | Where-Object { [TamarResetIO_v1]::FileExists((Join-Path $_ 'tamar-front/package.json')) -and [TamarResetIO_v1]::FileExists((Join-Path $_ 'tamar-server/package.json')) })
    }
    if ($direct.Count -ne 1) { throw "AMBIGUOUS_OR_UNRECOGNIZED_ROOT: $inputRoot" }
    Assert-NoReparse $direct[0]
    return $direct[0]
}
function Read-Payload {
    $compressed = [Convert]::FromBase64String('__PAYLOAD__')
    $inputStream = New-Object IO.MemoryStream(,$compressed)
    $gzip = New-Object IO.Compression.GZipStream($inputStream, [IO.Compression.CompressionMode]::Decompress)
    $outputStream = New-Object IO.MemoryStream
    try { $gzip.CopyTo($outputStream); $bytes = $outputStream.ToArray() }
    finally { $gzip.Dispose(); $inputStream.Dispose(); $outputStream.Dispose() }
    if ((Get-Sha256 $bytes) -cne $script:PayloadSha256) { throw 'PAYLOAD_HASH_MISMATCH' }
    $value = $script:Utf8.GetString($bytes) | ConvertFrom-Json
    if ($value.schema -ne 1 -or $value.repairId -cne $script:RepairId -or @($value.files).Count -ne 7) { throw 'UNRECOGNIZED_PAYLOAD' }
    return $value
}
function Read-Code([byte[]]$Bytes, [string]$Relative) {
    $text = $script:Utf8.GetString($Bytes)
    $bom = $text.StartsWith([string][char]0xFEFF, [StringComparison]::Ordinal)
    if ($bom) { $text = $text.Substring(1) }
    $crlf = ([regex]::Matches($text, "`r`n")).Count
    $lf = ([regex]::Matches($text, '(?<!\r)\n')).Count
    if (($crlf -and $lf) -or $text.Replace("`r`n", '').Contains("`r")) { throw "MIXED_OR_UNSUPPORTED_NEWLINES: $Relative" }
    if ($text.Contains([string][char]0)) { throw "UNSUPPORTED_ENCODING: $Relative" }
    return [pscustomobject]@{ Text = $text.Replace("`r`n", "`n"); Bom = $bom; Newline = $(if ($crlf) { "`r`n" } else { "`n" }) }
}
function Encode-Code([string]$Text, $Format) {
    $value = $Text.Replace("`n", $Format.Newline)
    if ($Format.Bom) { $value = [string][char]0xFEFF + $value }
    return ,($script:Utf8.GetBytes($value))
}

# Force מזהה אותם tokens בלבד. מחרוזות והערות נשארות מדויקות;
# אין התאמה שחוצה קוד נוסף ואין מחיקה לפי שם כפתור בלבד.
function Get-FragmentPattern([string]$Fragment) {
    $tokenPattern = '(?s)(?:''(?:\\.|[^''\\])*''|"(?:\\.|[^"\\])*"|`(?:\\.|[^`\\])*`|//[^\n]*|/\*.*?\*/|[\p{L}\p{N}_$]+|=>|===|!==|==|!=|\?\.|\|\||&&|\+\+|--|\*\*|\S)'
    $tokens = @([regex]::Matches($Fragment.Trim(), $tokenPattern) | ForEach-Object {
        if ($_.Value -match '^[\p{L}\p{N}_$]+$') { '(?<![\p{L}\p{N}_$])' + [regex]::Escape($_.Value) + '(?![\p{L}\p{N}_$])' }
        else { [regex]::Escape($_.Value) }
    })
    $prefix = if ($Fragment -match '^[ \t]+\S') { '(?m)^[ \t]*' } else { '' }
    return $prefix + '(?<![\p{L}\p{N}_$])' + ($tokens -join '\s*') + '(?![\p{L}\p{N}_$])'
}
function Find-Fragment([string]$Text, [string]$Fragment, [bool]$Flexible) {
    if (!$Flexible) { return @([regex]::Matches($Text, [regex]::Escape($Fragment))) }
    return @([regex]::Matches($Text, (Get-FragmentPattern $Fragment), [Text.RegularExpressions.RegexOptions]::None, [TimeSpan]::FromSeconds(3)))
}
function Apply-FilePatches([string]$Text, $File, [bool]$Flexible) {
    $result = $Text
    $details = @()
    foreach ($patch in $File.patches) {
        $oldHits = @(); $newHits = @()
        foreach ($variant in $patch.variants) {
            if ($null -ne $variant.PSObject.Properties['context'] -and @(Find-Fragment $result $variant.context $true).Count -ne 1) { continue }
            $old = @(Find-Fragment $result $variant.before $Flexible)
            $new = @(Find-Fragment $result $variant.after $Flexible)
            foreach ($match in $old) { $oldHits += [pscustomobject]@{ Match = $match; Variant = $variant } }
            foreach ($match in $new) { $newHits += [pscustomobject]@{ Match = $match; Variant = $variant } }
        }
        if ($oldHits.Count -gt 1) { throw "DUPLICATE_PATCH_ANCHOR: $($File.path) / $($patch.id)" }
        if ($oldHits.Count -eq 1) {
            $hit = $oldHits[0]
            $outsideNew = @($newHits | Where-Object { $_.Match.Index -lt $hit.Match.Index -or $_.Match.Index -ge ($hit.Match.Index + $hit.Match.Length) })
            if ($outsideNew.Count) { throw "CONTRADICTORY_PATCH_STATES: $($File.path) / $($patch.id)" }
            $replacement = [string]$hit.Variant.after
            if ($Flexible) {
                $replacement = $replacement.Trim()
                if ($hit.Variant.before -match '^[ \t]+\S') { $replacement = [regex]::Match($hit.Match.Value, '^[ \t]*').Value + $replacement }
            }
            $result = $result.Substring(0, $hit.Match.Index) + $replacement + $result.Substring($hit.Match.Index + $hit.Match.Length)
            $details += [pscustomobject]@{ id = $patch.id; state = 'APPLY'; match = $(if ($Flexible) { 'TOKEN_WHITESPACE' } else { 'EXACT' }) }
        } elseif ($newHits.Count -eq 1) {
            $details += [pscustomobject]@{ id = $patch.id; state = 'ALREADY_INSTALLED'; match = $(if ($Flexible) { 'TOKEN_WHITESPACE' } else { 'EXACT' }) }
        } else { throw "UNRECOGNIZED_PATCH_CONTEXT: $($File.path) / $($patch.id); Force cannot remove unknown code" }
    }
    return [pscustomobject]@{ Text = $result; Patches = $details }
}
function Get-FilePlan($File) {
    $absolute = Get-ProjectPath $File.path
    $exists = [TamarResetIO_v1]::FileExists($absolute)
    if ([TamarResetIO_v1]::DirectoryExists($absolute)) { throw "FILE_IS_A_DIRECTORY: $($File.path)" }
    $before = $null; $beforeHash = $null
    if ($exists) { $before = [TamarResetIO_v1]::FileReadAllBytes($absolute); $beforeHash = Get-Sha256 $before }
    $details = @(); $compatibility = 'ORIGINAL_NEW_FILE'
    $createProperty = $File.PSObject.Properties['create']
    if ($null -ne $createProperty -and $createProperty.Value) {
        $after = [Convert]::FromBase64String($File.contentBase64)
        if ((Get-Sha256 $after) -cne $File.referenceAfterSha256) { throw "NEW_FILE_PAYLOAD_HASH_MISMATCH: $($File.path)" }
        if ($exists) {
            if ((Get-NormalizedText $before) -cne (Get-NormalizedText $after)) { throw "EXISTING_NEW_FILE_HAS_OTHER_CONTENT: $($File.path)" }
            $after = $before
        }
    } else {
        if (!$exists) { throw "REQUIRED_TARGET_MISSING: $($File.path)" }
        $format = Read-Code $before $File.path
        try { $transformed = Apply-FilePatches $format.Text $File $false; $compatibility = 'EXACT_PATCH_CONTEXT' }
        catch {
            if (!$Force) { throw }
            $transformed = Apply-FilePatches $format.Text $File $true
            $compatibility = 'FORCE_KNOWN_TOKENS_ONLY'
        }
        $details = @($transformed.Patches)
        $after = Encode-Code $transformed.Text $format
        $textHash = Get-TextSha256 $format.Text
        if ($textHash -eq $File.referenceBeforeTextSha256 -or $textHash -eq $File.referenceAfterTextSha256) { $compatibility = 'ORIGINAL_VERIFIED_REVISION' }
    }
    $afterHash = Get-Sha256 $after
    $status = if ($exists -and $beforeHash -eq $afterHash) { 'ALREADY_INSTALLED' } elseif ($exists) { 'UPDATE' } else { 'CREATE' }
    if ($status -ne 'ALREADY_INSTALLED' -and $exists -and ([TamarResetIO_v1]::FileGetAttributes($absolute) -band [IO.FileAttributes]::ReadOnly)) { throw "READ_ONLY_TARGET: $($File.path)" }
    return [pscustomobject]@{ Path = $File.path; Absolute = $absolute; Category = $File.category; Existed = $exists; Before = $before; After = $after
        BeforeHash = $beforeHash; AfterHash = $afterHash; Status = $status; Patches = $details; Compatibility = $compatibility }
}
function Get-PlannedText([string]$Relative) {
    $planned = @($script:Plan | Where-Object { $_.Path -ceq $Relative })
    if ($planned.Count -eq 1) { return Get-NormalizedText $planned[0].After }
    $absolute = Get-ProjectPath $Relative
    if (![TamarResetIO_v1]::FileExists($absolute)) { throw "REQUIRED_SUPPORT_FILE_MISSING: $Relative" }
    return Get-NormalizedText ([TamarResetIO_v1]::FileReadAllBytes($absolute))
}
function Assert-Project {
    foreach ($item in @(@{ path = 'tamar-front/package.json'; name = 'tamar-react-app' }, @{ path = 'tamar-server/package.json'; name = 'tamar-server' })) {
        $package = Get-PlannedText $item.path | ConvertFrom-Json
        if ($package.name -cne $item.name) { throw "UNRECOGNIZED_PACKAGE: $($item.path)" }
    }
    foreach ($relative in @('tamar-front/src','tamar-server/src')) {
        if (![TamarResetIO_v1]::DirectoryExists((Get-ProjectPath $relative))) { throw "SOURCE_FOLDER_MISSING: $relative" }
    }
}
function Get-ProductFiles([string]$Relative) {
    $folder = Get-ProjectPath $Relative
    foreach ($entry in [TamarResetIO_v1]::DirectoryGetFileSystemEntries($folder)) {
        Assert-NoReparse $entry
        $name = [IO.Path]::GetFileName($entry)
        $child = $Relative + '/' + $name
        if ([TamarResetIO_v1]::DirectoryExists($entry)) {
            if ($name -notin @('__tests__','tests','node_modules')) { Get-ProductFiles $child }
        } elseif ($name -match '\.(?:js|jsx|mjs|cjs|css|json)$' -and $name -notmatch '\.test\.') { $child }
    }
}
function Assert-StaticRepair {
    $selector = Get-PlannedText 'tamar-front/src/features/superAdmin/components/OrganizationalScopeSelector.jsx'
    $hook = Get-PlannedText 'tamar-front/src/features/superAdmin/hooks/useSuperAdminScope.js'
    $page = Get-PlannedText 'tamar-front/src/pages/SuperAdminPage/SuperAdminPage.jsx'
    if (([regex]::Matches($selector, '<ScopeSelect\b')).Count -ne 3) { throw 'ORGANIZATIONAL_SELECTORS_CHANGED' }
    foreach ($fragment in @(
        "onChange={(environmentId) => setScope({ environmentId, subEnvironmentId: '', roomId: '' })}",
        "onChange={(subEnvironmentId) => setScope({ subEnvironmentId, roomId: '' })}",
        'onChange={(roomId) => setScope({ roomId })}'
    )) { if (@(Find-Fragment $selector $fragment $true).Count -ne 1) { throw 'DEPENDENT_SCOPE_FILTER_CONTRACT_CHANGED' } }
    if ($hook -notmatch '\bsetScope\b' -or $hook -notmatch '\bsetActiveTab\b' -or $hook -notmatch '\bguidedScope\b') { throw 'SCOPE_HOOK_CONTRACT_CHANGED' }
    foreach ($tab in @('overview','operations','organization','users','control','audit')) {
        if ($page -notmatch ('case\s+[''"]' + $tab + '[''"]\s*:')) { throw "TAB_MISSING: $tab" }
    }
    $constants = Get-PlannedText 'tamar-front/src/features/superAdmin/constants.js'
    $tabIds = @([regex]::Matches($constants, '\bid\s*:\s*[''"]([^''"]+)[''"]') | ForEach-Object { $_.Groups[1].Value })
    if (($tabIds -join ',') -cne 'overview,operations,organization,users,control,audit') { throw 'SIX_TAB_CONTRACT_CHANGED' }
    foreach ($relative in @(Get-ProductFiles 'tamar-front/src')) {
        $text = Get-PlannedText $relative
        if ($text -match '\bresetScope\b' -or $text.Contains('איפוס לכל המערכת')) { throw "RESET_REFERENCE_REMAINS_OR_HAS_OTHER_USERS: $relative" }
    }
    foreach ($text in @($selector,$hook,$page)) {
        if ($text.Contains('איפוס סינונים')) { throw 'REPLACEMENT_RESET_CONTROL_PRESENT' }
    }
    $routes = Get-PlannedText 'tamar-server/src/api/routes/analytics.routes.js'
    if ($routes -notmatch 'router\.get\([''"]/control-center[''"]') { throw 'READ_ONLY_CONTROL_CENTER_ROUTE_NOT_RECOGNIZED' }
    $script:Summary.validations += [pscustomobject]@{ name = 'StaticRepair'; status = 'PASS'; detail = 'Button/callback absent; dependent scope selectors, six tabs and read-only API present' }
}
function Assert-LocalImports {
    foreach ($file in $script:Plan) {
        if ($file.Path -notmatch '\.(?:jsx?|mjs|cjs)$') { continue }
        $text = Get-NormalizedText $file.After
        $matches = @([regex]::Matches($text, '(?m)^\s*import\s+(?:[^;\n]*?\s+from\s+)?[''"](?<path>\.[^''"]+)[''"]'))
        $matches += @([regex]::Matches($text, '\brequire\(\s*[''"](?<path>\.[^''"]+)[''"]\s*\)'))
        foreach ($match in $matches) {
            $import = $match.Groups['path'].Value
            if ($import -match '(^|/)node_modules(/|$)') { continue }
            $absolute = [TamarResetIO_v1]::FullPath([IO.Path]::Combine([TamarResetIO_v1]::DirectoryName($file.Absolute), $import))
            if (!$absolute.StartsWith($script:ProjectRoot + [IO.Path]::DirectorySeparatorChar, [StringComparison]::OrdinalIgnoreCase)) { throw "IMPORT_OUTSIDE_ROOT: $($file.Path) -> $import" }
            $relative = $absolute.Substring($script:ProjectRoot.Length + 1).Replace('\','/')
            $available = @($script:Plan | Where-Object { $_.Path -ceq $relative }).Count -eq 1
            foreach ($suffix in @('','.js','.jsx','.mjs','.cjs','.json','/index.js')) {
                if ([TamarResetIO_v1]::FileExists((Get-ProjectPath ($relative + $suffix)))) { $available = $true; break }
            }
            if (!$available) { throw "LOCAL_IMPORT_MISSING: $($file.Path) -> $import" }
        }
    }
    $script:Summary.validations += [pscustomobject]@{ name = 'LocalImports'; status = 'PASS'; detail = 'Relative source imports resolve; optional installed dependencies checked separately' }
}
function Get-ProtectedSnapshot {
    $snapshot = @{}
    $targets = @($script:Payload.files | ForEach-Object { $_.path })
    foreach ($relative in @((Get-ProductFiles 'tamar-front/src')) + @((Get-ProductFiles 'tamar-server/src'))) {
        if ($relative -notin $targets) { $snapshot[$relative] = Get-Sha256 ([TamarResetIO_v1]::FileReadAllBytes((Get-ProjectPath $relative))) }
    }
    foreach ($relative in @('package.json','package-lock.json','tamar-front/package.json','tamar-front/package-lock.json','tamar-server/package.json','tamar-server/package-lock.json','tamar-front/.env','tamar-server/.env')) {
        $absolute = Get-ProjectPath $relative
        $snapshot[$relative] = if ([TamarResetIO_v1]::FileExists($absolute)) { Get-Sha256 ([TamarResetIO_v1]::FileReadAllBytes($absolute)) } else { 'ABSENT' }
    }
    return ,$snapshot
}
function Assert-ProtectedUnchanged {
    $after = Get-ProtectedSnapshot
    $all = @($script:ProtectedBefore.Keys) + @($after.Keys) | Sort-Object -Unique
    foreach ($key in $all) {
        if (!$script:ProtectedBefore.ContainsKey($key) -or !$after.ContainsKey($key) -or $script:ProtectedBefore[$key] -cne $after[$key]) { throw "PROTECTED_FILE_CHANGED: $key" }
    }
    $script:Summary.validations += [pscustomobject]@{ name = 'ProtectedSourceHashes'; status = 'PASS'; files = $after.Count; detail = 'Backend, authentication, router, other product files and environment/package files unchanged' }
}
function Save-Manifest {
    $path = Join-Path $script:BackupRoot 'manifest.json'
    Assert-NoReparse $path
    Write-Json $path $script:Manifest
}
function Assert-CurrentHash([string]$Relative, [bool]$ShouldExist, [string]$ExpectedHash) {
    $absolute = Get-ProjectPath $Relative
    if ([TamarResetIO_v1]::FileExists($absolute) -ne $ShouldExist -or [TamarResetIO_v1]::DirectoryExists($absolute)) { throw "CONCURRENT_FILE_CHANGE: $Relative" }
    if ($ShouldExist -and (Get-Sha256 ([TamarResetIO_v1]::FileReadAllBytes($absolute))) -cne $ExpectedHash) { throw "CONCURRENT_CONTENT_CHANGE: $Relative" }
}
function Write-Atomic([string]$Relative, [byte[]]$Bytes, [bool]$Existed, [string]$ExpectedHash) {
    Assert-CurrentHash $Relative $Existed $ExpectedHash
    $absolute = Get-ProjectPath $Relative
    [void][TamarResetIO_v1]::DirectoryCreateDirectory([TamarResetIO_v1]::DirectoryName($absolute))
    $stage = Join-Path $script:BackupRoot ('stage/' + [Guid]::NewGuid().ToString('N') + '.bin')
    Assert-NoReparse $stage
    [void][TamarResetIO_v1]::DirectoryCreateDirectory([TamarResetIO_v1]::DirectoryName($stage))
    [TamarResetIO_v1]::FileWriteAllBytes($stage, $Bytes)
    Assert-CurrentHash $Relative $Existed $ExpectedHash
    if ($Existed) { [TamarResetIO_v1]::FileReplace($stage, $absolute, $null) }
    else { [TamarResetIO_v1]::FileMove($stage, $absolute) }
    if ((Get-Sha256 ([TamarResetIO_v1]::FileReadAllBytes($absolute))) -cne (Get-Sha256 $Bytes)) { throw "POST_WRITE_HASH_MISMATCH: $Relative" }
}
function New-IdentifiedBackup {
    $script:BackupRoot = Get-ProjectPath ('.tamar-backups/control-center-remove-reset/' + $script:RunId)
    [void][TamarResetIO_v1]::DirectoryCreateDirectory($script:BackupRoot)
    $script:Summary.backupPath = $script:BackupRoot
    $entries = @()
    foreach ($file in @($script:Plan | Where-Object { $_.Status -ne 'ALREADY_INSTALLED' })) {
        Assert-CurrentHash $file.Path $file.Existed $file.BeforeHash
        $backupRelative = $null
        if ($file.Existed) {
            $backupRelative = 'files/' + $file.Path
            $backup = Join-Path $script:BackupRoot $backupRelative
            Assert-NoReparse $backup
            [void][TamarResetIO_v1]::DirectoryCreateDirectory([TamarResetIO_v1]::DirectoryName($backup))
            [TamarResetIO_v1]::FileWriteAllBytes($backup, $file.Before)
            if ((Get-Sha256 ([TamarResetIO_v1]::FileReadAllBytes($backup))) -cne $file.BeforeHash) { throw "BACKUP_HASH_MISMATCH: $($file.Path)" }
        }
        $entries += [pscustomobject]@{ path = $file.Path; category = $file.Category; existed = $file.Existed; backupRelative = $backupRelative
            beforeSha256 = $file.BeforeHash; afterSha256 = $file.AfterHash; patches = $file.Patches }
        Write-Log "גיבוי אומת: $($file.Path); קובץ קיים: $($file.Existed)"
    }
    $script:Manifest = [pscustomobject]@{ schema = 'Tamar.ControlCenter.RemoveReset.Backup/1'; repairId = $script:RepairId; payloadSha256 = $script:PayloadSha256
        runId = $script:RunId; createdAt = [DateTimeOffset]::Now.ToString('o'); root = $script:ProjectRoot; gitHead = $script:Summary.gitHead
        force = [bool]$Force; status = 'PREPARED'; files = $entries; logPath = $script:LogPath }
    Save-Manifest
    Write-Log "כל הגיבויים נוצרו ואומתו לפני שינוי קובצי המקור: $script:BackupRoot" 'SUCCESS'
}
function Recover-Install {
    $failed = $false
    $reverse = $script:Committed.ToArray(); [array]::Reverse($reverse)
    foreach ($file in $reverse) {
        try {
            $absolute = Get-ProjectPath $file.Path
            if ($file.Existed -and [TamarResetIO_v1]::FileExists($absolute) -and (Get-Sha256 ([TamarResetIO_v1]::FileReadAllBytes($absolute))) -ceq $file.BeforeHash) { continue }
            if (!$file.Existed -and ![TamarResetIO_v1]::FileExists($absolute)) { continue }
            Assert-CurrentHash $file.Path $true $file.AfterHash
            if ($file.Existed) { Write-Atomic $file.Path $file.Before $true $file.AfterHash }
            else { [TamarResetIO_v1]::FileDelete((Get-ProjectPath $file.Path)) }
            Write-Log "שוחזר לאחר כשל בכתיבה: $($file.Path)" 'WARNING'
        } catch { $failed = $true; Write-Log "נדרש שחזור ידני; לא נדרס קוד שהשתנה: $($_.Exception.Message)" 'ERROR' }
    }
    if ($script:Manifest) { $script:Manifest.status = if ($failed) { 'RECOVERY_INCOMPLETE' } else { 'AUTOMATICALLY_RESTORED' }; Save-Manifest }
    return !$failed
}
function Convert-NativeArgument([string]$Value) {
    if ($Value -and $Value -notmatch '[\s"]') { return $Value }
    return '"' + (($Value -replace '(\\*)"', '$1$1\"') -replace '(\\+)$', '$1$1') + '"'
}
function Invoke-ValidationProcess([string]$Name, [string]$Executable, [string[]]$Arguments, [string]$WorkingDirectory, [hashtable]$EnvironmentOverrides = @{}) {
    Write-Log "מריץ בדיקה: $Name"
    $stdoutFile = Join-Path $script:LogsRoot ($Name + '.stdout.log')
    $stderrFile = Join-Path $script:LogsRoot ($Name + '.stderr.log')
    $start = New-Object Diagnostics.ProcessStartInfo
    $start.FileName = $Executable; $start.Arguments = (@($Arguments | ForEach-Object { Convert-NativeArgument $_ }) -join ' ')
    $start.WorkingDirectory = $WorkingDirectory; $start.UseShellExecute = $false; $start.CreateNoWindow = $true
    $start.RedirectStandardOutput = $true; $start.RedirectStandardError = $true
    $start.StandardOutputEncoding = $script:Utf8; $start.StandardErrorEncoding = $script:Utf8
    foreach ($key in $EnvironmentOverrides.Keys) { $start.EnvironmentVariables[$key] = [string]$EnvironmentOverrides[$key] }
    $process = New-Object Diagnostics.Process
    $process.StartInfo = $start
    $began = [DateTimeOffset]::Now
    $status = 'FAIL'; $code = $null; $detail = $null
    try {
        if (!$process.Start()) { throw 'PROCESS_DID_NOT_START' }
        $outTask = $process.StandardOutput.ReadToEndAsync(); $errTask = $process.StandardError.ReadToEndAsync()
        if (!$process.WaitForExit($ValidationTimeoutSeconds * 1000)) {
            if (!$process.HasExited) {
                $killTree = $process.GetType().GetMethod('Kill', [type[]]@([bool]))
                if ($killTree) { [void]$killTree.Invoke($process, @($true)) }
                else {
                    $stop = New-Object Diagnostics.ProcessStartInfo
                    $stop.FileName = Join-Path $env:SystemRoot 'System32/taskkill.exe'; $stop.Arguments = '/PID ' + $process.Id + ' /T /F'
                    $stop.UseShellExecute = $false; $stop.CreateNoWindow = $true
                    $stopProcess = [Diagnostics.Process]::Start($stop); [void]$stopProcess.WaitForExit(10000); $stopProcess.Dispose()
                }
            }
            [void]$process.WaitForExit(10000)
            $detail = 'TIMEOUT'; throw "VALIDATION_TIMEOUT: $Name"
        }
        $process.WaitForExit()
        $code = $process.ExitCode
        if ($code -eq 0) { $status = 'PASS' }
        else { $detail = 'Exit code ' + $code }
    } catch { $detail = $_.Exception.Message }
    finally {
        if (Get-Variable outTask -Scope Local -ErrorAction SilentlyContinue) {
            if ($outTask.Wait(10000)) { [TamarResetIO_v1]::FileWriteAllText($stdoutFile, $outTask.GetAwaiter().GetResult(), $script:Utf8) }
            if ($errTask.Wait(10000)) { [TamarResetIO_v1]::FileWriteAllText($stderrFile, $errTask.GetAwaiter().GetResult(), $script:Utf8) }
        }
        $process.Dispose()
    }
    $script:Summary.validations += [pscustomobject]@{ name = $Name; status = $status; exitCode = $code; detail = $detail
        startedAt = $began.ToString('o'); elapsedMs = [int]([DateTimeOffset]::Now - $began).TotalMilliseconds; stdout = $stdoutFile; stderr = $stderrFile }
    Write-Log "$Name : $status $(if ($detail) { $detail })" $(if ($status -eq 'PASS') { 'SUCCESS' } else { 'ERROR' })
}
function Add-NotRun([string]$Name, [string]$Reason) {
    $script:Summary.validations += [pscustomobject]@{ name = $Name; status = 'NOT RUN'; detail = $Reason }
    Write-Log "$Name : NOT RUN — $Reason" 'WARNING'
}
function Invoke-RuntimeValidation {
    $node = Get-Command node.exe,node -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
    if (!$node) {
        foreach ($name in @('JavaScriptSyntax','FrontendTests','ProductionBuild','IsolatedBrowserE2E')) { Add-NotRun $name 'Node.js אינו מותקן; לא בוצעה התקנת תלויות' }
        return
    }
    $front = Get-ProjectPath 'tamar-front'
    $esbuild = Join-Path $front 'node_modules/esbuild'
    if ([TamarResetIO_v1]::FileExists((Join-Path $esbuild 'package.json'))) {
        $syntaxScript = Join-Path $script:LogsRoot 'syntax.cjs'
        $sourceFiles = @($script:Plan | Where-Object { $_.Path -match '\.(?:jsx?|cjs|mjs)$' } | ForEach-Object { $_.Absolute })
        $sourceJson = ConvertTo-Json -InputObject $sourceFiles -Compress
        $moduleJson = ConvertTo-Json -InputObject $esbuild -Compress
        $syntax = 'const fs=require("node:fs"),esbuild=require(' + $moduleJson + ');(async()=>{for(const file of ' + $sourceJson + '){await esbuild.transform(fs.readFileSync(file,"utf8"),{loader:file.endsWith(".jsx")?"jsx":"js",sourcefile:file});console.log("PASS "+file)}})().catch(e=>{console.error(e);process.exitCode=1});'
        [TamarResetIO_v1]::FileWriteAllText($syntaxScript, $syntax, $script:Utf8)
        Invoke-ValidationProcess 'JavaScriptSyntax' $node.Source @($syntaxScript) $front
    } else { Add-NotRun 'JavaScriptSyntax' 'esbuild אינו זמין בתלויות הפרויקט' }
    $testRunner = Get-ProjectPath 'tamar-front/scripts/run-tests.cjs'
    if ([TamarResetIO_v1]::FileExists($testRunner) -and [TamarResetIO_v1]::FileExists((Join-Path $front 'node_modules/vite/package.json')) -and [TamarResetIO_v1]::FileExists((Join-Path $esbuild 'package.json'))) {
        Invoke-ValidationProcess 'FrontendTests' $node.Source @($testRunner) $front
    } else { Add-NotRun 'FrontendTests' 'חסרים רץ הבדיקות או תלויות ה־Frontend' }
    $viteModule = Join-Path $front 'node_modules/vite/dist/node/index.js'
    if ([TamarResetIO_v1]::FileExists($viteModule) -and [TamarResetIO_v1]::FileExists((Get-ProjectPath 'tamar-front/.env')) -and [TamarResetIO_v1]::FileExists((Get-ProjectPath 'tamar-front/vite.config.js'))) {
        $buildScript = Join-Path $script:LogsRoot 'production-build.mjs'
        $buildOutput = Join-Path $script:LogsRoot 'production-build'
        $moduleJson = ConvertTo-Json -InputObject $viteModule -Compress
        $frontJson = ConvertTo-Json -InputObject $front -Compress
        $outJson = ConvertTo-Json -InputObject $buildOutput -Compress
        $build = 'import {pathToFileURL} from "node:url";const {build}=await import(pathToFileURL(' + $moduleJson + ').href);await build({root:' + $frontJson + ',mode:"production",build:{outDir:' + $outJson + ',emptyOutDir:false}});'
        [TamarResetIO_v1]::FileWriteAllText($buildScript, $build, $script:Utf8)
        Invoke-ValidationProcess 'ProductionBuild' $node.Source @($buildScript) $front @{ VITE_TAMAR_LOGIN_MODE = 'PROD'; VITE_API_BASE_URL = 'https://tamar-build-check.invalid' }
    } else { Add-NotRun 'ProductionBuild' 'חסרים Vite, קובץ תצורה או קובץ .env; ההגדרות לא שונו' }
    $e2eReason = $null
    foreach ($guard in $script:Payload.e2eGuards) {
        $absolute = Get-ProjectPath $guard.path
        if (![TamarResetIO_v1]::FileExists($absolute) -or (Get-TextSha256 (Get-NormalizedText ([TamarResetIO_v1]::FileReadAllBytes($absolute)))) -cne $guard.sha256) { $e2eReason = 'תשתית ה־MongoDB המבודדת אינה זהה לתשתית שאומתה'; break }
    }
    $mongo = Join-Path $env:ProgramFiles 'MongoDB/Server/8.3/bin/mongod.exe'
    if (![TamarResetIO_v1]::FileExists($mongo) -or ![TamarResetIO_v1]::FileExists((Join-Path $script:ProjectRoot 'node_modules/@playwright/test/package.json')) -or ![TamarResetIO_v1]::FileExists((Join-Path $script:ProjectRoot 'tamar-server/node_modules/mongoose/package.json'))) { $e2eReason = 'חסרים MongoDB 8.3, Playwright או תלויות השרת' }
    $browser = $null
    foreach ($item in @(@{ channel = 'chrome'; path = (Join-Path $env:ProgramFiles 'Google/Chrome/Application/chrome.exe') }, @{ channel = 'msedge'; path = (Join-Path ${env:ProgramFiles(x86)} 'Microsoft/Edge/Application/msedge.exe') })) {
        if ([TamarResetIO_v1]::FileExists($item.path)) { $browser = $item.channel; break }
    }
    if (!$browser) { $e2eReason = 'Chrome או Edge אינם מותקנים; לא הורד דפדפן' }
    if (![TamarResetIO_v1]::DirectoryExists((Join-Path $script:ProjectRoot '.git')) -and ![TamarResetIO_v1]::FileExists((Join-Path $script:ProjectRoot '.git'))) { $e2eReason = 'תשתית הראיות המקורית דורשת checkout עם Git' }
    if (@($script:Summary.validations | Where-Object { $_.status -eq 'FAIL' }).Count) { $e2eReason = 'בדיקה קודמת נכשלה; לא הופעלה סביבת שרת נוספת' }
    if ($e2eReason) { Add-NotRun 'IsolatedBrowserE2E' $e2eReason }
    else {
        Invoke-ValidationProcess 'IsolatedBrowserE2E' $node.Source @((Get-ProjectPath 'e2e/itzi/run-isolated.cjs'), '--', (Get-ProjectPath 'e2e/control-center-reset-removal/acceptance.cjs')) $script:ProjectRoot @{
            TAMAR_ITZI_ARTIFACT_ROOT = ('artifacts/control-center-reset-removal-installer/' + $script:RunId); TAMAR_TEST_BROWSER_CHANNEL = $browser; TAMAR_ITZI_MONGOD = $mongo
        }
    }
}
function Invoke-IdentifiedRollback {
    $directory = [TamarResetIO_v1]::FullPath($BackupPath).TrimEnd([char[]]@('\','/'))
    Assert-NoReparse $directory
    $manifestPath = Join-Path $directory 'manifest.json'
    Assert-NoReparse $manifestPath
    if (![TamarResetIO_v1]::FileExists($manifestPath)) { throw 'ROLLBACK_MANIFEST_MISSING' }
    $manifest = [TamarResetIO_v1]::FileReadAllText($manifestPath, $script:Utf8) | ConvertFrom-Json
    if ($manifest.schema -cne 'Tamar.ControlCenter.RemoveReset.Backup/1' -or $manifest.repairId -cne $script:RepairId -or $manifest.payloadSha256 -cne $script:PayloadSha256) { throw 'ROLLBACK_UNRECOGNIZED_MANIFEST' }
    $guid = [Guid]::Empty
    if (![Guid]::TryParse([string]$manifest.runId, [ref]$guid)) { throw 'ROLLBACK_INVALID_RUN_ID' }
    $expectedDirectory = Get-ProjectPath ('.tamar-backups/control-center-remove-reset/' + $manifest.runId)
    if (!$directory.Equals($expectedDirectory, [StringComparison]::OrdinalIgnoreCase) -or !$script:ProjectRoot.Equals([string]$manifest.root, [StringComparison]::OrdinalIgnoreCase)) { throw 'ROLLBACK_DIFFERENT_ROOT_OR_RUN' }
    $entries = @($manifest.files)
    if (!$entries.Count -or $entries.Count -gt 7 -or @($entries.path | Sort-Object -Unique).Count -ne $entries.Count) { throw 'ROLLBACK_INVALID_FILE_LIST' }
    $rollbackPlan = @()
    foreach ($entry in $entries) {
        $definition = @($script:Payload.files | Where-Object { $_.path -ceq $entry.path })
        if ($definition.Count -ne 1 -or $entry.afterSha256 -notmatch '^[a-f0-9]{64}$' -or $entry.existed -isnot [bool]) { throw "ROLLBACK_INVALID_ENTRY: $($entry.path)" }
        $original = $null
        if ($entry.existed) {
            if ($entry.backupRelative -cne ('files/' + $entry.path) -or $entry.beforeSha256 -notmatch '^[a-f0-9]{64}$') { throw 'ROLLBACK_INVALID_BACKUP_PATH' }
            $backup = Join-Path $directory $entry.backupRelative
            Assert-NoReparse $backup
            if (![TamarResetIO_v1]::FileExists($backup)) { throw "ROLLBACK_BACKUP_FILE_MISSING: $($entry.path)" }
            $original = [TamarResetIO_v1]::FileReadAllBytes($backup)
            if ((Get-Sha256 $original) -cne $entry.beforeSha256) { throw "ROLLBACK_BACKUP_HASH_MISMATCH: $($entry.path)" }
            if ($null -ne $definition[0].PSObject.Properties['create']) { throw 'ROLLBACK_CREATED_FILE_CANNOT_HAVE_PREIMAGE' }
            $format = Read-Code $original $entry.path
            $useFlexible = @($entry.patches | Where-Object { $_.match -eq 'TOKEN_WHITESPACE' }).Count -gt 0
            if ($useFlexible -and !$manifest.force) { throw 'ROLLBACK_FORCE_MODE_MISMATCH' }
            $replayed = Apply-FilePatches $format.Text $definition[0] $useFlexible
            $expectedAfter = Encode-Code $replayed.Text $format
        } else {
            if ($null -eq $definition[0].PSObject.Properties['create'] -or $entry.beforeSha256 -or $entry.backupRelative) { throw 'ROLLBACK_MISSING_PREIMAGE_FOR_EXISTING_SOURCE' }
            $expectedAfter = [Convert]::FromBase64String($definition[0].contentBase64)
        }
        if ((Get-Sha256 $expectedAfter) -cne $entry.afterSha256) { throw "ROLLBACK_MANIFEST_POSTIMAGE_MISMATCH: $($entry.path)" }
        $absolute = Get-ProjectPath $entry.path
        $exists = [TamarResetIO_v1]::FileExists($absolute)
        if ([TamarResetIO_v1]::DirectoryExists($absolute)) { throw "ROLLBACK_TARGET_IS_DIRECTORY: $($entry.path)" }
        $currentHash = if ($exists) { Get-Sha256 ([TamarResetIO_v1]::FileReadAllBytes($absolute)) } else { $null }
        $already = ($entry.existed -and $exists -and $currentHash -ceq $entry.beforeSha256) -or (!$entry.existed -and !$exists)
        if (!$already -and (!$exists -or $currentHash -cne $entry.afterSha256)) { throw "ROLLBACK_POSTINSTALL_EDITS: $($entry.path); no file will be overwritten" }
        $rollbackPlan += [pscustomobject]@{ Entry = $entry; Original = $original; Current = $(if ($exists) { [TamarResetIO_v1]::FileReadAllBytes($absolute) } else { $null }); Already = $already }
    }
    $script:BackupRoot = $directory; $script:Manifest = $manifest
    $script:Summary.backupPath = $directory; $script:Summary.rollbackOfRunId = $manifest.runId
    $script:Summary.filesChecked = @($rollbackPlan | ForEach-Object { [pscustomobject]@{ path = $_.Entry.path; status = $(if ($_.Already) { 'ALREADY_RESTORED' } else { 'RESTORE' }) } })
    $restored = New-Object 'System.Collections.Generic.List[object]'
    try {
        foreach ($item in $rollbackPlan) {
            if ($item.Already) { $script:Summary.skippedFiles += $item.Entry.path; continue }
            Assert-CurrentHash $item.Entry.path $true $item.Entry.afterSha256
            if ($item.Entry.existed) { Write-Atomic $item.Entry.path $item.Original $true $item.Entry.afterSha256 }
            else { [TamarResetIO_v1]::FileDelete((Get-ProjectPath $item.Entry.path)) }
            $restored.Add($item); $script:Summary.changedFiles += $item.Entry.path
            Write-Log "שוחזר מהגיבוי המזוהה: $($item.Entry.path)" 'SUCCESS'
        }
    } catch {
        $reverse = $restored.ToArray(); [array]::Reverse($reverse)
        foreach ($item in $reverse) {
            $entry = $item.Entry
            Write-Atomic $entry.path $item.Current ([bool]$entry.existed) $entry.beforeSha256
        }
        throw
    }
    foreach ($entry in $entries) { Assert-CurrentHash $entry.path ([bool]$entry.existed) $entry.beforeSha256 }
    $manifest.status = 'ROLLED_BACK'; Save-Manifest
    Assert-ProtectedUnchanged
    $script:Summary.status = 'ROLLED_BACK'; $script:ExitCode = 0
    Write-Log 'השחזור הסתיים ואומת מול גיבוי אותה ריצת התקנה.' 'SUCCESS'
}

try {
    Write-Log "התחלת ריצה $script:RunId; מצב: $($script:Summary.mode); Force=$([bool]$Force)"
    $script:Payload = Read-Payload
    $script:Summary.referenceGitHead = $script:Payload.referenceGitHead
    $script:ProjectRoot = Resolve-TamarRoot $Root
    $script:Summary.root = $script:ProjectRoot
    Write-Log "תיקיית תמר זוהתה: $script:ProjectRoot"
    Assert-Project
    $git = Get-Command git.exe,git -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($git -and ([TamarResetIO_v1]::FileExists((Join-Path $script:ProjectRoot '.git')) -or [TamarResetIO_v1]::DirectoryExists((Join-Path $script:ProjectRoot '.git')))) {
        $script:Summary.gitHead = [string](& $git.Source -C $script:ProjectRoot rev-parse --verify HEAD 2>$null)
    }
    if (!$CheckOnly) {
        $lockPath = Get-ProjectPath '.tamar-backups/control-center-remove-reset/install.lock'
        [void][TamarResetIO_v1]::DirectoryCreateDirectory([TamarResetIO_v1]::DirectoryName($lockPath))
        $script:Lock = [TamarResetIO_v1]::FileOpen($lockPath, [IO.FileMode]::OpenOrCreate, [IO.FileAccess]::ReadWrite, [IO.FileShare]::None)
    }
    $script:ProtectedBefore = Get-ProtectedSnapshot
    if ($Rollback) { Invoke-IdentifiedRollback }
    else {
        $conflicts = 0
        foreach ($file in $script:Payload.files) {
            try {
                $planned = Get-FilePlan $file
                $script:Plan.Add($planned)
                $script:Summary.filesChecked += [pscustomobject]@{ path = $planned.Path; category = $planned.Category; status = $planned.Status
                    beforeSha256 = $planned.BeforeHash; afterSha256 = $planned.AfterHash; compatibility = $planned.Compatibility; patches = $planned.Patches }
                Write-Log "$($planned.Status): $($planned.Path) [$($planned.Compatibility)]" $(if ($planned.Status -eq 'ALREADY_INSTALLED') { 'SUCCESS' } else { 'INFO' })
            } catch {
                $conflicts++
                $script:Summary.filesChecked += [pscustomobject]@{ path = $file.path; category = $file.category; status = 'CONFLICT'; error = $_.Exception.Message }
                Write-Log $_.Exception.Message 'ERROR'
            }
        }
        if ($conflicts) { $script:ExitCode = 2; throw 'PREFLIGHT_CONFLICT: no source files changed; Force never bypasses unknown code' }
        Assert-StaticRepair
        Assert-LocalImports
        $changes = @($script:Plan | Where-Object { $_.Status -ne 'ALREADY_INSTALLED' })
        $script:Summary.repairRequired = $changes.Count -gt 0
        $script:Summary.alreadyInstalled = $changes.Count -eq 0
        $script:Summary.skippedFiles = @($script:Plan | Where-Object { $_.Status -eq 'ALREADY_INSTALLED' } | ForEach-Object { $_.Path })
        if ($CheckOnly) {
            $script:Summary.status = if ($changes.Count) { 'CHECK_REQUIRED' } else { 'CHECK_ALREADY_INSTALLED' }
            foreach ($name in @('JavaScriptSyntax','FrontendTests','ProductionBuild','IsolatedBrowserE2E')) { Add-NotRun $name 'CheckOnly: לא הופעל קוד הפרויקט ולא נוצרו תוצרים בתיקיית היעד' }
            Assert-ProtectedUnchanged
            Write-Log "CheckOnly הושלם. נדרשים שינויים ב־$($changes.Count) קבצים. תיקיית היעד לא שונתה." 'SUCCESS'
            $script:ExitCode = 0
        } else {
            if ($changes.Count) {
                New-IdentifiedBackup
                try {
                    foreach ($file in $changes) {
                        $script:Committed.Add($file)
                        Write-Atomic $file.Path $file.After $file.Existed $file.BeforeHash
                        $script:Summary.changedFiles += $file.Path
                        Write-Log "נכתב ואומת: $($file.Path)" 'SUCCESS'
                    }
                    foreach ($file in $script:Plan) { Assert-CurrentHash $file.Path $true $file.AfterHash }
                    Assert-StaticRepair
                    Assert-LocalImports
                    Assert-ProtectedUnchanged
                    $script:Manifest.status = 'INSTALLED'; Save-Manifest
                } catch {
                    Write-Log ("כשל בכתיבה או באימות, מתחיל שחזור: " + $_.Exception.Message) 'ERROR'
                    $recovered = Recover-Install
                    $script:Summary.status = if ($recovered) { 'WRITE_FAILED_RESTORED' } else { 'WRITE_FAILED_MANUAL_RECOVERY_REQUIRED' }
                    $script:ExitCode = 4
                    throw
                }
            } else { Write-Log 'התיקון כבר מותקן. לא נכתבו קובצי מקור ולא נוצר גיבוי חדש.' 'SUCCESS' }
            Invoke-RuntimeValidation
            foreach ($file in $script:Plan) { Assert-CurrentHash $file.Path $true $file.AfterHash }
            Assert-ProtectedUnchanged
            if (@($script:Summary.validations | Where-Object { $_.status -eq 'FAIL' }).Count) {
                $script:Summary.status = 'INSTALLED_VALIDATION_FAILED'; $script:ExitCode = 3
                Write-Log 'התיקון הוחל; בדיקת ריצה נכשלה. הפרטים בלוג, והגיבוי זמין ל־Rollback.' 'ERROR'
            } else {
                $script:Summary.status = if ($changes.Count) { 'INSTALLED' } else { 'ALREADY_INSTALLED' }
                $script:ExitCode = 0
                Write-Log 'תיקון הסרת כפתור האיפוס הושלם ואומת.' 'SUCCESS'
            }
        }
    }
} catch {
    $script:Summary.errorDetails += [pscustomobject]@{ message = $_.Exception.Message; type = $_.Exception.GetType().FullName; stack = $_.ScriptStackTrace }
    if ($script:Summary.status -eq 'STARTED') { $script:Summary.status = if ($Rollback) { 'ROLLBACK_BLOCKED' } else { 'BLOCKED' } }
    if ($script:ExitCode -eq 1) { $script:ExitCode = if ($Rollback) { 5 } else { 2 } }
    Write-Log $_.Exception.Message 'ERROR'
} finally {
    if ($script:Lock) { $script:Lock.Dispose() }
    $script:Summary.completedAt = [DateTimeOffset]::Now.ToString('o')
    $script:Summary.exitCode = $script:ExitCode
    Write-Json $script:SummaryPath $script:Summary
    if ($script:BackupRoot) {
        try {
            $destination = Join-Path $script:BackupRoot ('logs/' + $script:RunId)
            Assert-NoReparse $destination
            [void][TamarResetIO_v1]::DirectoryCreateDirectory($destination)
            [TamarResetIO_v1]::FileCopy($script:LogPath, (Join-Path $destination 'repair.log'), $false)
            [TamarResetIO_v1]::FileCopy($script:SummaryPath, (Join-Path $destination 'summary.json'), $false)
        } catch {
            Write-Log "לא הועתקו הלוגים לתיקיית הגיבוי; העותק המלא נשמר ב־TEMP: $($_.Exception.Message)" 'WARNING'
            Write-Json $script:SummaryPath $script:Summary
        }
    }
    Write-Host ('SUMMARY_JSON=' + $script:SummaryPath) -ForegroundColor Blue
    if ($script:Summary.backupPath) { Write-Host ('BACKUP_PATH=' + $script:Summary.backupPath) -ForegroundColor Blue }
}
exit $script:ExitCode
