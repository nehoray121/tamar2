#requires -Version 5.1
[CmdletBinding()]
param(
    [string]$ServerPath,
    [string]$SiteName,
    [string]$ApplicationPath = '/',
    [string]$AllowedWindowsGroupSid,
    [ValidatePattern('^[a-f0-9]{24}$')][string]$ConnectionId,
    [switch]$CheckOnly,
    [string]$RestoreBackup
)
Set-StrictMode -Version 2.0
$ErrorActionPreference = 'Stop'
if (!$ServerPath) { $ServerPath = Join-Path $PSScriptRoot '../..' }
$utf8 = New-Object Text.UTF8Encoding($false)
$run = (Get-Date -Format 'yyyyMMdd-HHmmss') + '-' + [Guid]::NewGuid().ToString('N').Substring(0,8)
$manifest = $null
$backup = $null
$logFile = $null
$manager = $null
$lockHandle = $null
function Hash([string]$Path) {
    if (!(Test-Path -LiteralPath $Path)) { return 'absent' }
    return (Get-FileHash -LiteralPath $Path -Algorithm SHA256).Hash.ToLowerInvariant()
}
function Log([string]$Message) {
    $line = [DateTime]::UtcNow.ToString('o') + ' ' + $Message
    Write-Host $line
    if ($script:logFile) { [IO.File]::AppendAllText($script:logFile,$line + [Environment]::NewLine,$utf8) }
}
function Protect-Directory([string]$Path, [string]$PoolSid) {
    [IO.Directory]::CreateDirectory($Path) | Out-Null
    $acl = New-Object Security.AccessControl.DirectorySecurity
    $acl.SetAccessRuleProtection($true,$false)
    foreach ($sid in @('S-1-5-18','S-1-5-32-544')) {
        $rule = New-Object Security.AccessControl.FileSystemAccessRule((New-Object Security.Principal.SecurityIdentifier($sid)),'FullControl','ContainerInherit,ObjectInherit','None','Allow')
        $acl.AddAccessRule($rule)
    }
    if ($PoolSid) {
        $rule = New-Object Security.AccessControl.FileSystemAccessRule((New-Object Security.Principal.SecurityIdentifier($PoolSid)),'ReadAndExecute','ContainerInherit,ObjectInherit','None','Allow')
        $acl.AddAccessRule($rule)
    }
    Set-Acl -LiteralPath $Path -AclObject $acl
}
function Save-Manifest { [IO.File]::WriteAllText((Join-Path $script:backup 'manifest.json'),($script:manifest | ConvertTo-Json -Depth 8),$utf8) }
function Save-Before([string]$Path) {
    $ancestor = $Path
    while ($ancestor) {
        if ((Test-Path -LiteralPath $ancestor) -and ((Get-Item -LiteralPath $ancestor -Force).Attributes -band [IO.FileAttributes]::ReparsePoint)) { throw 'Linked target refused' }
        $ancestor = [IO.Path]::GetDirectoryName($ancestor)
    }
    $hash = Hash $Path
    $name = 'file-' + $script:manifest.Files.Count
    if ($hash -ne 'absent') { Copy-Item -LiteralPath $Path -Destination (Join-Path $script:backup $name) }
    $row = [pscustomobject]@{ Path=$Path; Before=$hash; After=$hash; BackupFile=$name; Written=$false }
    $script:manifest.Files.Add($row) | Out-Null
    Save-Manifest
    return $row
}
function Write-Tracked($Row,[byte[]]$Bytes) {
    if ((Hash $Row.Path) -ne $Row.Before) { throw 'Concurrent configuration edit; refusing overwrite' }
    [IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($Row.Path)) | Out-Null
    $sha = [Security.Cryptography.SHA256]::Create()
    try { $Row.After = [BitConverter]::ToString($sha.ComputeHash($Bytes)).Replace('-','').ToLowerInvariant() } finally { $sha.Dispose() }
    $Row.Written = $true
    Save-Manifest
    $temp = $Row.Path + '.itzi-' + $run
    try {
        [IO.File]::WriteAllBytes($temp,$Bytes)
        if ($Row.Before -eq 'absent') { [IO.File]::Move($temp,$Row.Path) } else { [IO.File]::Replace($temp,$Row.Path,[NullString]::Value) }
    } finally { if ([IO.File]::Exists($temp)) { [IO.File]::Delete($temp) } }
}
function Restore-Files($Saved,[string]$Directory) {
    # Preflight EVERY file before restoring any, including the whole apphost
    # snapshot. A later IIS change must never be silently overwritten.
    foreach ($row in $Saved.Files) {
        if (!$row.Written) { continue }
        $current = Hash $row.Path
        if ($current -ne $row.Before -and $current -ne $row.After) { throw ('Concurrent change prevents restore: ' + $row.Path) }
        if ($row.Before -ne 'absent' -and (Hash (Join-Path $Directory $row.BackupFile)) -ne $row.Before) { throw 'Backup checksum mismatch' }
    }
    $rows = @($Saved.Files); [Array]::Reverse($rows)
    foreach ($row in $rows) {
        if (!$row.Written) { continue }
        if ((Hash $row.Path) -eq $row.Before) { continue }
        if ($row.Before -eq 'absent') { [IO.File]::Delete($row.Path) }
        else { [IO.File]::WriteAllBytes($row.Path,[IO.File]::ReadAllBytes((Join-Path $Directory $row.BackupFile))) }
    }
}
try {
    if (![Environment]::Is64BitProcess) { throw 'Use 64-bit PowerShell' }
    $principal = New-Object Security.Principal.WindowsPrincipal([Security.Principal.WindowsIdentity]::GetCurrent())
    if (!$principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) { throw 'Run elevated on the IIS server (no downloads or feature installation are performed)' }
    $root = [IO.Path]::GetFullPath((Resolve-Path -LiteralPath $ServerPath).Path).TrimEnd('\','/')
    $backend = $root
    $apphost = Join-Path $env:windir 'System32\inetsrv\config\applicationHost.config'
    $mwa = Join-Path $env:windir 'System32\inetsrv\Microsoft.Web.Administration.dll'
    if (!(Test-Path -LiteralPath $mwa)) { throw 'IIS is not installed on this computer' }
    $privateRoot = Join-Path $env:ProgramData 'Tamar\ITZi-Authentication'
    foreach ($path in @($root,$backend,$privateRoot)) {
        $ancestor = $path
        while ($ancestor) {
            if ((Test-Path -LiteralPath $ancestor) -and ((Get-Item -LiteralPath $ancestor -Force).Attributes -band [IO.FileAttributes]::ReparsePoint)) { throw 'Linked installation/configuration paths are refused' }
            $ancestor = [IO.Path]::GetDirectoryName($ancestor)
        }
    }
    Protect-Directory $privateRoot ''
    $lockHandle = [IO.File]::Open((Join-Path $privateRoot 'configure.lock'),'OpenOrCreate','ReadWrite','None')
    $backup = Join-Path $privateRoot ('backup-' + $run)
    Protect-Directory $backup ''
    $logFile = Join-Path $backup 'installation.log'
    Log ('START PowerShell=' + $PSVersionTable.PSVersion)
    if ($RestoreBackup) {
        $restore = [IO.Path]::GetFullPath((Resolve-Path -LiteralPath $RestoreBackup).Path)
        if (!$restore.StartsWith($privateRoot + '\',[StringComparison]::OrdinalIgnoreCase)) { throw 'Restore must use a protected IT-Zi IIS backup' }
        $saved = Get-Content -LiteralPath (Join-Path $restore 'manifest.json') -Raw | ConvertFrom-Json
        if ($saved.Kind -ne 'Tamar-ITZi-IIS-v1' -or ($saved.Root -ne $root -and (Join-Path $saved.Root 'tamar-server') -ne $backend)) { throw 'Backup belongs to another installation' }
        if ($CheckOnly) { throw 'CheckOnly cannot restore' }
        Restore-Files $saved $restore
        Log 'RESTORED IIS settings, assembly and encrypted connection file. Verify application restart and target acceptance.'
        return
    }
    if (!$SiteName -or !$AllowedWindowsGroupSid -or !$ConnectionId -or $ApplicationPath -notmatch '^/(?:[A-Za-z0-9_-]+(?:/[A-Za-z0-9_-]+)*)?$') { throw 'Supply SiteName, ApplicationPath, AllowedWindowsGroupSid and existing ConnectionId' }
    $group = New-Object Security.Principal.SecurityIdentifier($AllowedWindowsGroupSid)
    if ($group.Value -notmatch '^S-1-5-21-\d+-\d+-\d+-\d+$') { throw 'Use an explicit domain/local AD group SID, not Everyone/Anonymous/Authenticated Users' }
    [xml]$redirection = Get-Content -LiteralPath (Join-Path (Split-Path -Parent $apphost) 'redirection.config') -Raw
    $redirectNode = $redirection.SelectSingleNode('/configuration/configurationRedirection')
    if ($redirectNode -and $redirectNode.GetAttribute('enabled') -eq 'true') { throw 'Shared IIS configuration requires separate reviewed deployment' }
    Add-Type -Path $mwa
    $manager = New-Object Microsoft.Web.Administration.ServerManager
    $site = $manager.Sites[$SiteName]
    if (!$site) { throw 'IIS site not found' }
    $application = $site.Applications[$ApplicationPath]
    if (!$application) { throw 'IIS application not found' }
    $physical = [Environment]::ExpandEnvironmentVariables($application.VirtualDirectories['/'].PhysicalPath)
    if ([IO.Path]::GetFullPath($physical).TrimEnd('\','/') -ne $backend) { throw 'Selected IIS application must point exactly to TamarPath\tamar-server' }
    if (@($site.Bindings | Where-Object Protocol -eq 'https').Count -eq 0) { throw 'An existing HTTPS binding and valid certificate are required' }
    $pool = $manager.ApplicationPools[$application.ApplicationPoolName]
    $poolApps = @($manager.Sites | ForEach-Object { $_.Applications } | Where-Object ApplicationPoolName -eq $pool.Name)
    if ($poolApps.Count -ne 1) { throw 'Use a dedicated Tamar application pool before configuring the bridge' }
    $poolAccount = New-Object Security.Principal.NTAccount('IIS APPPOOL',$pool.Name)
    $poolSid = $poolAccount.Translate([Security.Principal.SecurityIdentifier]).Value
    $config = $manager.GetApplicationHostConfiguration()
    $location = $SiteName + $(if ($ApplicationPath -eq '/') { '' } else { $ApplicationPath })
    if ($pool.ProcessModel.MaxProcesses -gt 1) { throw 'Use one IIS worker process for the request-proof replay cache' }
    $entryDirectory = $application.VirtualDirectories['/itzi-windows-entry']
    if ($entryDirectory -and [IO.Path]::GetFullPath([Environment]::ExpandEnvironmentVariables($entryDirectory.PhysicalPath)).TrimEnd('\','/') -ne (Join-Path $backend 'src')) { throw 'The reserved Windows entry virtual directory already points elsewhere' }
    $globalNames = @($config.GetSection('system.webServer/globalModules').GetCollection() | ForEach-Object { $_.GetAttributeValue('name') })
    if ($globalNames -notcontains 'WindowsAuthenticationModule') { throw 'Install the IIS Windows Authentication role service using approved offline media first' }
    $webPath = Join-Path $backend 'web.config'
    [xml]$web = Get-Content -LiteralPath $webPath -Raw
    if (!($web.configuration.'system.webServer'.handlers.add | Where-Object modules -eq 'iisnode')) { throw 'Expected the existing iisnode handler; no unreviewed rewrite replacement is performed' }
    $source = Join-Path $PSScriptRoot 'TamarItziAuthenticationModule.cs'
    $compiler = Join-Path $env:windir 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
    if (!(Test-Path -LiteralPath $compiler)) { throw 'The local .NET Framework 4 compiler is required; nothing will be downloaded' }
    $dll = Join-Path $backend 'bin\Tamar.ITZi.Authentication.dll'
    $settingsDir = Join-Path $privateRoot ('connection-' + ($poolSid -replace '[^A-Za-z0-9-]',''))
    $settingsPath = Join-Path $settingsDir 'connection.xml'
    $publicPath = Join-Path $backend 'itzi-iis-public.json'
    Log ('PREFLIGHT_OK site=' + $SiteName + ' application=' + $ApplicationPath + ' Windows Negotiate only')
    if ($CheckOnly) { Log 'CHECK_ONLY: IIS and trust files were not changed'; return }
    Add-Type -AssemblyName System.Security
    # A local IIS signing key proves request integrity to Node. It is never an
    # application credential and is never issued to ITZ or supplied by an admin.
    $csp = New-Object Security.Cryptography.CspParameters
    $csp.ProviderType=24; $csp.Flags=[Security.Cryptography.CspProviderFlags]::CreateEphemeralKey
    $rsa = New-Object Security.Cryptography.RSACryptoServiceProvider(2048,$csp)
    $rsa.PersistKeyInCsp=$false
    try {
        $public = $rsa.ExportParameters($false)
        $clear = [Text.Encoding]::UTF8.GetBytes($rsa.ToXmlString($true))
        try { $cipher = [Convert]::ToBase64String([Security.Cryptography.ProtectedData]::Protect($clear,$null,[Security.Cryptography.DataProtectionScope]::LocalMachine)) } finally { [Array]::Clear($clear,0,$clear.Length) }
        $publicJson = @{ version=1; clientId=$ConnectionId; publicKey=@{kty='RSA'; n=[Convert]::ToBase64String($public.Modulus).TrimEnd('=').Replace('+','-').Replace('/','_'); e=[Convert]::ToBase64String($public.Exponent).TrimEnd('=').Replace('+','-').Replace('/','_')} } | ConvertTo-Json -Depth 4
    } finally { $rsa.Dispose() }
    $compiled = Join-Path $backup 'Tamar.ITZi.Authentication.dll'
    & $compiler /nologo /target:library ('/out:' + $compiled) /reference:System.Web.dll /reference:System.Configuration.dll /reference:System.Security.dll $source
    if ($LASTEXITCODE -ne 0) { throw 'Offline bridge compilation failed' }
    $manifest = [pscustomobject]@{ Kind='Tamar-ITZi-IIS-v1'; Root=$root; Files=(New-Object Collections.ArrayList); Complete=$false }
    $hostRow = Save-Before $apphost
    $webRow = Save-Before $webPath
    $dllRow = Save-Before $dll
    Protect-Directory $settingsDir $poolSid
    $settingsRow = Save-Before $settingsPath
    $publicRow = Save-Before $publicPath
    $settingsXml = '<connection version="2" connectionId="' + $ConnectionId + '" allowedGroupSid="' + $group.Value + '">' + $cipher + '</connection>'
    Write-Tracked $settingsRow $utf8.GetBytes($settingsXml)
    Write-Tracked $publicRow $utf8.GetBytes($publicJson)
    Write-Tracked $dllRow ([IO.File]::ReadAllBytes($compiled))
    $appSettings = $web.SelectSingleNode('/configuration/appSettings')
    if (!$appSettings) { $appSettings=$web.CreateElement('appSettings'); $web.configuration.AppendChild($appSettings) | Out-Null }
    $setting = $appSettings.SelectSingleNode('add[@key="Tamar.ITZi.ConnectionFile"]')
    if (!$setting) { $setting=$web.CreateElement('add'); $setting.SetAttribute('key','Tamar.ITZi.ConnectionFile'); $appSettings.AppendChild($setting) | Out-Null }
    $setting.SetAttribute('value',$settingsPath)
    $server = $web.SelectSingleNode('/configuration/system.webServer')
    $modules = $server.SelectSingleNode('modules')
    if (!$modules) { $modules=$web.CreateElement('modules'); $server.AppendChild($modules) | Out-Null }
    foreach ($existing in @($modules.SelectNodes('*[@name="TamarITZiAuthentication"]'))) { $modules.RemoveChild($existing) | Out-Null }
    $remove = $web.CreateElement('remove'); $remove.SetAttribute('name','TamarITZiAuthentication'); $modules.AppendChild($remove) | Out-Null
    $module = $web.CreateElement('add'); $module.SetAttribute('name','TamarITZiAuthentication'); $module.SetAttribute('type','Tamar.ITZi.AuthenticationModule, Tamar.ITZi.Authentication'); $module.SetAttribute('preCondition','integratedMode'); $modules.AppendChild($module) | Out-Null
    $httpErrors = $server.SelectSingleNode('httpErrors')
    if (!$httpErrors) { $httpErrors=$web.CreateElement('httpErrors'); $server.AppendChild($httpErrors) | Out-Null }
    $httpErrors.SetAttribute('existingResponse','PassThrough')
    # Use a dedicated rewrite target/virtual alias for Windows authentication.
    # It resolves to the SAME physical server.js (iisnode keys apps by path).
    # Normal Tamar URLs retain their existing IIS authentication configuration.
    $rules=$server.SelectSingleNode('rewrite/rules')
    if (!$rules) { throw 'Existing URL Rewrite rules are required' }
    foreach ($old in @($rules.SelectNodes('rule[@name="Tamar-ITZi-Windows-Only"]'))) { $rules.RemoveChild($old) | Out-Null }
    $rule=$web.CreateElement('rule'); $rule.SetAttribute('name','Tamar-ITZi-Windows-Only'); $rule.SetAttribute('stopProcessing','true')
    $match=$web.CreateElement('match'); $match.SetAttribute('url','^api/integrations/itzi/v2(?:/.*)?$'); $rule.AppendChild($match) | Out-Null
    $action=$web.CreateElement('action'); $action.SetAttribute('type','Rewrite'); $action.SetAttribute('url','itzi-windows-entry/server.js'); $action.SetAttribute('appendQueryString','true'); $rule.AppendChild($action) | Out-Null
    $rules.PrependChild($rule) | Out-Null
    $handlers=$server.SelectSingleNode('handlers')
    foreach ($old in @($handlers.SelectNodes('*[@name="TamarITZiWindowsNode"]'))) { $handlers.RemoveChild($old) | Out-Null }
    $handler=$web.CreateElement('add'); $handler.SetAttribute('name','TamarITZiWindowsNode'); $handler.SetAttribute('path','itzi-windows-entry/server.js'); $handler.SetAttribute('verb','*'); $handler.SetAttribute('modules','iisnode'); $handler.SetAttribute('resourceType','Unspecified'); $handlers.PrependChild($handler) | Out-Null
    $iisnode=$server.SelectSingleNode('iisnode')
    if (!$iisnode) { throw 'Existing iisnode configuration is required' }
    $iisnode.SetAttribute('nodeProcessCountPerApplication','1')
    $stream = New-Object IO.MemoryStream
    try { $web.Save($stream); Write-Tracked $webRow $stream.ToArray() } finally { $stream.Dispose() }
    if (!$entryDirectory) { $application.VirtualDirectories.Add('/itzi-windows-entry',(Join-Path $backend 'src')) | Out-Null }
    foreach ($scope in @(($location + '/api/integrations/itzi/v2'), ($location + '/itzi-windows-entry'))) {
        $windows = $config.GetSection('system.webServer/security/authentication/windowsAuthentication',$scope)
        $windows.SetAttributeValue('enabled',$true)
        $providers = $windows.GetCollection('providers'); $providers.Clear()
        foreach ($provider in @('Negotiate','NTLM')) {
            $element=$providers.CreateElement('add'); $element.SetAttributeValue('value',$provider); $providers.Add($element)
        }
        $config.GetSection('system.webServer/security/authentication/anonymousAuthentication',$scope).SetAttributeValue('enabled',$false)
    }
    $pool.ManagedRuntimeVersion = 'v4.0'; $pool.ManagedPipelineMode = 'Integrated'
    if ((Hash $apphost) -ne $hostRow.Before) { throw 'Concurrent applicationHost.config edit; refusing commit' }
    # MWA commits the native configuration. Record its exact postimage for safe restore.
    $hostRow.Written=$true; Save-Manifest
    $manager.CommitChanges()
    $hostRow.After=Hash $apphost; $hostRow.Written=$true; Save-Manifest
    foreach ($row in $manifest.Files) { if ((Hash $row.Path) -ne $row.After) { throw 'Installed file checksum mismatch' } }
    $manifest.Complete=$true; Save-Manifest
    Log ('CONFIGURED. Backup=' + $backup + '. Target IIS Windows Negotiate acceptance is still required; no live request was created.')
} catch {
    Log ('FAILED: ' + $_.Exception.Message)
    if ($manifest) {
        try { Restore-Files $manifest $backup; Log 'ROLLED_BACK tracked changes' } catch { Log ('RESTORE_REQUIRES_REVIEW: ' + $_.Exception.Message) }
    }
    throw
} finally {
    if ($manager) { $manager.Dispose() }
    if ($lockHandle) { $lockHandle.Dispose() }
}
