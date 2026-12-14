[CmdletBinding()]
param(
    [Parameter(Mandatory = $true)][string]$ServerPath,
    [Parameter(Mandatory = $true)][string]$SiteName,
    [Parameter(Mandatory = $true)][string]$StagingPath,
    [Parameter(Mandatory = $true)][string]$TrustDirectory,
    [Parameter(Mandatory = $true)][ValidatePattern('^[A-Za-z0-9][A-Za-z0-9-]{0,14}$')][string]$AdDomain,
    [Parameter(Mandatory = $true)][string[]]$AllowedOrigin,
    [switch]$AllowNtlm
)
$ErrorActionPreference = 'Stop'
$utf8 = New-Object Text.UTF8Encoding($false)
$backend = (Resolve-Path -LiteralPath $ServerPath).ProviderPath
$configPath = Join-Path $backend 'web.config'
$trust = [IO.Path]::GetFullPath($TrustDirectory).TrimEnd('\')
$stage = [IO.Path]::GetFullPath($StagingPath).TrimEnd('\')
foreach ($candidate in @($backend, $trust, $stage)) {
    if ($candidate -notmatch '^[A-Za-z]:\\.+') { throw 'Use an absolute local path.' }
    for ($ancestor = $candidate; $ancestor; $ancestor = [IO.Path]::GetDirectoryName($ancestor)) {
        if ((Test-Path -LiteralPath $ancestor) -and
            ((Get-Item -LiteralPath $ancestor -Force).Attributes -band [IO.FileAttributes]::ReparsePoint)) {
            throw "Linked path refused: $ancestor"
        }
    }
}
if ($trust.StartsWith($backend + '\', [StringComparison]::OrdinalIgnoreCase) -or
    $stage.StartsWith($backend + '\', [StringComparison]::OrdinalIgnoreCase) -or
    (Test-Path -LiteralPath $trust) -or (Test-Path -LiteralPath $stage)) {
    throw 'Use new trust and staging directories outside the Tamar tree and all IIS content roots.'
}
if ($stage -eq $trust -or $stage.StartsWith($trust + '\') -or $trust.StartsWith($stage + '\')) {
    throw 'Use separate trust and staging directory trees.'
}
$appcmd = Join-Path $env:windir 'System32\inetsrv\appcmd.exe'
function IIS([string[]]$Arguments) {
    $answer = & $appcmd @Arguments
    if ($LASTEXITCODE -ne 0) { throw 'Failed to inspect IIS configuration.' }
    return $answer
}
if (!(Test-Path -LiteralPath $appcmd)) { throw 'Run on the approved IIS server.' }
$scopedApp = "$SiteName/"
$poolName = IIS @('list','app',$scopedApp,'/text:applicationPool')
$physical = [Environment]::ExpandEnvironmentVariables((IIS @('list','vdir',$scopedApp,'/text:physicalPath')))
if ([IO.Path]::GetFullPath($physical).TrimEnd('\') -ne $backend) { throw 'The IIS root application must point exactly to tamar-server.' }
$bindings = IIS @('list','site',$SiteName,'/text:bindings')
if ($bindings -notmatch '(?:^|[ ,])https/') { throw 'An existing HTTPS binding is required.' }
$poolApps = @(IIS @('list','app',"/apppool.name:$poolName",'/text:app.name'))
if ($poolApps.Count -ne 1 -or $poolApps[0] -ne $scopedApp) { throw 'Use a dedicated Tamar application pool.' }
if ((IIS @('list','apppool',$poolName,'/text:managedRuntimeVersion')) -ne 'v4.0' -or
    (IIS @('list','apppool',$poolName,'/text:managedPipelineMode')) -ne 'Integrated' -or
    (IIS @('list','apppool',$poolName,'/text:processModel.maxProcesses')) -ne '1') {
    throw 'Use Integrated .NET CLR v4.0 and a single IIS worker process.'
}
$moduleList = (IIS @('list','module',"/app.name:$scopedApp")) -join "`n"
foreach ($required in @('WindowsAuthenticationModule', 'RewriteModule', 'iisnode')) {
    if ($moduleList -notmatch ('(?im)^MODULE\s+"' + [regex]::Escape($required) + '"')) {
        throw "Missing module in the Tamar application: $required"
    }
}
$origins = @($AllowedOrigin | ForEach-Object {
    $url = [uri]$_
    if (!$url.IsAbsoluteUri -or $url.Scheme -ne 'https' -or $url.IsLoopback -or $url.UserInfo -or
        $url.Query -or $url.Fragment -or $url.AbsolutePath -ne '/' -or $_.Contains('*')) { throw 'Supply explicit HTTPS origins.' }
    $url.GetLeftPart([UriPartial]::Authority)
} | Sort-Object -Unique)

# Isolate the private HMAC key and the mutable nonce marker directory.
$poolSid = [Security.Principal.NTAccount]::new('IIS APPPOOL', $poolName).Translate([Security.Principal.SecurityIdentifier])
function New-ProtectedDirectory([string]$Path, [Security.AccessControl.FileSystemRights]$PoolRights) {
    [IO.Directory]::CreateDirectory($Path) | Out-Null
    $acl = New-Object Security.AccessControl.DirectorySecurity
    $acl.SetAccessRuleProtection($true, $false)
    foreach ($sid in @('S-1-5-18', 'S-1-5-32-544')) {
        $principal = [Security.Principal.SecurityIdentifier]::new($sid)
        $acl.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new($principal, 'FullControl', 'ContainerInherit,ObjectInherit', 'None', 'Allow'))
    }
    $acl.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new($poolSid, $PoolRights, 'ContainerInherit,ObjectInherit', 'None', 'Allow'))
    Set-Acl -LiteralPath $Path -AclObject $acl
}

$web = New-Object Xml.XmlDocument
$web.PreserveWhitespace = $true
$web.XmlResolver = $null
$web.Load($configPath)
if (!$web.SelectSingleNode('/configuration/system.webServer/handlers/add[@modules="iisnode" and @path="src/server.js"]') -or
    !$web.SelectSingleNode('/configuration/system.webServer/rewrite/rules')) {
    throw 'Existing src/server.js iisnode handler and rewrite rules are required.'
}
function Element([Xml.XmlNode]$Parent, [string]$Name) {
    $child = $Parent.SelectSingleNode($Name)
    if (!$child) { $child = $Parent.AppendChild($web.CreateElement($Name)) }
    return $child
}
function Append([Xml.XmlNode]$Parent, [string]$Name, [hashtable]$Values) {
    $child = $Parent.AppendChild($web.CreateElement($Name))
    foreach ($key in $Values.Keys) { $child.SetAttribute($key, $Values[$key]) }
    return $child
}
$server = $web.SelectSingleNode('/configuration/system.webServer')
$iisnode = Element $server 'iisnode'
$workers = $iisnode.GetAttribute('nodeProcessCountPerApplication')
if ($workers -and $workers -ne '1') { throw 'Review the existing iisnode worker count before staging.' }
$promoted = @($iisnode.GetAttribute('promoteServerVars').Split(',') | ForEach-Object { $_.Trim() } | Where-Object { $_ })
$requiredVariables = @('LOGON_USER','AUTH_USER','AUTH_TYPE')
$iisnode.SetAttribute('promoteServerVars', ((@($promoted + $requiredVariables | Select-Object -Unique)) -join ','))
$iisnode.SetAttribute('nodeProcessCountPerApplication','1')
$iisnode.SetAttribute('debuggingEnabled','false')
$iisnode.SetAttribute('devErrorsEnabled','false')
$modules = Element $server 'modules'
if ($modules.SelectSingleNode('*[@name="TamarWindowsAuthentication"]')) { throw 'A Windows bridge is already registered.' }
Append $modules 'add' @{ name='TamarWindowsAuthentication'; type='Tamar.WindowsAuthentication.AuthenticationModule, Tamar.WindowsAuthentication'; preCondition='integratedMode' } | Out-Null
$settingsFile = Join-Path $trust 'windows.json'
$keyPath = Join-Path $trust 'bridge.key'
$replay = Join-Path $trust 'nonce'
$appSettings = Element $web.DocumentElement 'appSettings'
if ($appSettings.SelectSingleNode('add[@key="Tamar.WindowsAuthentication.SettingsPath"]')) { throw 'Windows settings are already registered.' }
Append $appSettings 'add' @{ key='Tamar.WindowsAuthentication.SettingsPath'; value=$settingsFile } | Out-Null
$systemWeb = Element $web.DocumentElement 'system.web'
$identity = Element $systemWeb 'identity'
if ($identity.GetAttribute('impersonate') -eq 'true') { throw 'Existing ASP.NET impersonation requires review.' }
$identity.SetAttribute('impersonate','false')

$rules = $server.SelectSingleNode('rewrite/rules')
if ($rules.SelectSingleNode('rule[@name="Tamar-Reject-Client-IIS-Identity"]')) { throw 'Review the registered identity-header rule before staging.' }
$guard = $web.CreateElement('rule')
$guard.SetAttribute('name', 'Tamar-Reject-Client-IIS-Identity')
$guard.SetAttribute('stopProcessing', 'true')
Append $guard 'match' @{ url='.*' } | Out-Null
$guardConditions = Element $guard 'conditions'
Append $guardConditions 'add' @{
    input='{ALL_RAW}'; pattern='(?:^|[\r\n])[ \t]*(?:x-iisnode-[^:\r\n]+|x-tamar-windows-proof)[ \t]*:';
    ignoreCase='true'
} | Out-Null
Append $guard 'action' @{ type='CustomResponse'; statusCode='400';
    statusReason='Untrusted identity header'; statusDescription='Client-supplied IIS identity headers are forbidden.' } | Out-Null
[void]$rules.PrependChild($guard)

[IO.Directory]::CreateDirectory($stage) | Out-Null
$compiler = Join-Path $env:windir 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
$modulePath = Join-Path $stage 'Tamar.WindowsAuthentication.dll'
$source = Join-Path $PSScriptRoot 'TamarWindowsAuthenticationModule.cs'
& $compiler /nologo /target:library "/out:$modulePath" /reference:System.Web.dll /reference:System.Configuration.dll /reference:System.Web.Extensions.dll $source
if ($LASTEXITCODE -ne 0) { throw 'Offline bridge compilation failed.' }
New-ProtectedDirectory $trust 'ReadAndExecute'
New-ProtectedDirectory $replay 'Modify'
$key = New-Object byte[] 32
$generator = [Security.Cryptography.RandomNumberGenerator]::Create()
try {
    $generator.GetBytes($key)
    [IO.File]::WriteAllText($keyPath, [Convert]::ToBase64String($key), $utf8)
} finally {
    $generator.Dispose()
    [Array]::Clear($key, 0, $key.Length)
}
$settings = @{ Domain=$AdDomain; KeyPath=$keyPath; AllowNtlm=[bool]$AllowNtlm }
[IO.File]::WriteAllText($settingsFile, ($settings | ConvertTo-Json), $utf8)
$web.Save((Join-Path $stage 'web.config'))
[IO.File]::WriteAllText((Join-Path $stage 'server-env-values.txt'), ((@(
    'NODE_ENV=production', 'AUTH_MODE=windows', "AD_DOMAIN=$AdDomain",
    "WINDOWS_AUTH_KEY_PATH=$keyPath", "WINDOWS_AUTH_REPLAY_DIRECTORY=$replay",
    "WINDOWS_AUTH_TRUST_BOUNDARY_VERIFIED=false",
    ('CLIENT_ORIGINS=' + ($origins -join ','))
)) -join "`r`n"), $utf8)
Get-FileHash -Algorithm SHA256 -Path $configPath, (Join-Path $stage 'web.config'), $modulePath
Write-Output "Staged IIS files in $stage. The running IIS configuration was not modified."
