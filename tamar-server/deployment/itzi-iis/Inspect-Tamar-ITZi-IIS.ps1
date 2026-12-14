#requires -Version 5.1
[CmdletBinding()]
param(
    [uri]$BaseUrl,
    [string]$SiteName,
    [ValidatePattern('^/(?:[A-Za-z0-9_.-]+(?:/[A-Za-z0-9_.-]+)*)?$')][string]$ApplicationPath = '/',
    [ValidatePattern('^/(?:[A-Za-z0-9_.-]+/)*[A-Za-z0-9_.-]+$')][string]$SharePointComparisonPath = '/api/auth/me',
    [ValidateRange(2, 60)][int]$TimeoutSeconds = 12,
    [switch]$SkipHttp,
    [switch]$SkipSpn,
    [string]$NonceDirectory,
    [string]$OutputPath
)
Set-StrictMode -Version 2.0
$ErrorActionPreference = 'Stop'
if (!$BaseUrl) { $BaseUrl = [uri](Read-Host 'HTTPS Tamar application URL') }
if (!$BaseUrl.IsAbsoluteUri -or $BaseUrl.Scheme -ne 'https' -or $BaseUrl.UserInfo -or $BaseUrl.Query -or $BaseUrl.Fragment) {
    throw 'Enter an HTTPS application URL without credentials, query or fragment.'
}
if ($BaseUrl.DnsSafeHost -notmatch '^[A-Za-z0-9.-]{1,253}$') { throw 'The diagnostic expects a DNS host or IPv4 address.' }
if (!$SiteName) { $SiteName = Read-Host 'Local IIS site name. Press Enter for HTTP-only diagnostics' }
if ($SharePointComparisonPath -match '/(?:\.{1,2})(?:/|$)|^/api/integrations/itzi(?:/|$)') { throw 'Use a normal Tamar comparison path.' }

$checks = New-Object 'System.Collections.Generic.List[object]'
function Record([string]$Name, [string]$State, [string]$Detail, $Facts = $null) {
    $checks.Add([pscustomobject]@{ Name = $Name; State = $State; Detail = $Detail; Facts = $Facts })
}
function Read-Authentication($Config) {
    $base = 'system.webServer/security/authentication/'
    $windows = $Config.GetSection($base + 'windowsAuthentication')
    $anonymous = $Config.GetSection($base + 'anonymousAuthentication')
    $providers = @($windows.GetCollection('providers') | ForEach-Object { [string]$_.GetAttributeValue('value') })
    [pscustomobject]@{
        Windows = [bool]$windows.GetAttributeValue('enabled')
        Anonymous = [bool]$anonymous.GetAttributeValue('enabled')
        Negotiate = @($providers | Where-Object { $_ -eq 'Negotiate' }).Count
        NTLM = @($providers | Where-Object { $_ -eq 'NTLM' }).Count
        DuplicateSets = @($providers | Group-Object | Where-Object { $_.Count -gt 1 }).Count
        UnknownProviders = @($providers | Where-Object { $_ -notin @('Negotiate','NTLM') }).Count
        FirstIsNegotiate = ($providers.Count -gt 0 -and $providers[0] -eq 'Negotiate')
        UseKernelMode = [bool]$windows.GetAttributeValue('useKernelMode')
        UseAppPoolCredentials = [bool]$windows.GetAttributeValue('useAppPoolCredentials')
    }
}
function Read-LocalConfiguration {
    if (!$SiteName) { Record 'IIS_EFFECTIVE_CONFIG' 'NOT_VERIFIED' 'Select a site while running on the IIS host.'; return $null }
    $manager = $null
    try {
        $mwa = Join-Path $env:windir 'System32/inetsrv/Microsoft.Web.Administration.dll'
        if (!(Test-Path -LiteralPath $mwa -PathType Leaf)) { Record 'IIS_EFFECTIVE_CONFIG' 'NOT_VERIFIED' 'Local IIS management library is unavailable.'; return $null }
        Add-Type -Path $mwa
        $manager = New-Object Microsoft.Web.Administration.ServerManager
        $site = $manager.Sites[$SiteName]
        if (!$site) { Record 'IIS_EFFECTIVE_CONFIG' 'FAIL' 'Local IIS site was not found.'; return $null }
        $app = $site.Applications[$ApplicationPath]
        if (!$app) { Record 'IIS_EFFECTIVE_CONFIG' 'FAIL' 'Selected application was not found.'; return $null }
        $prefix = $ApplicationPath.TrimEnd('/')
        $apiConfig = $manager.GetWebConfiguration($SiteName, $prefix + '/api/integrations/itzi/v2')
        $entryConfig = $manager.GetWebConfiguration($SiteName, $prefix + '/itzi-windows-entry')
        $publicConfig = $manager.GetWebConfiguration($SiteName, $prefix + $SharePointComparisonPath)
        $itziAuth = Read-Authentication $apiConfig
        $entryAuth = Read-Authentication $entryConfig
        $publicAuth = Read-Authentication $publicConfig
        $entryPresent = $null -ne $app.VirtualDirectories['/itzi-windows-entry']
        $providerOk = $itziAuth.Negotiate -eq 1 -and $itziAuth.NTLM -eq 1 -and $itziAuth.FirstIsNegotiate -and !$itziAuth.DuplicateSets -and !$itziAuth.UnknownProviders
        Record 'ITZI_IIS_AUTHENTICATION' $(if ($itziAuth.Windows -and !$itziAuth.Anonymous) { 'PASS' } else { 'FAIL' }) 'Effective authentication for the IT-Zi route.' $itziAuth
        Record 'WINDOWS_PROVIDERS' $(if ($providerOk) { 'PASS' } else { 'FAIL' }) 'Expected one Negotiate entry before one NTLM entry.'
        Record 'SHAREPOINT_ROUTE_CONFIG' $(if (!$publicAuth.Windows) { 'PASS' } else { 'REVIEW' }) 'Authentication on the normal Tamar comparison path. Existing organization policy still applies.' $publicAuth
        Record 'BRIDGE_REWRITE_TARGET' $(if ($entryPresent -and $entryAuth.Windows -and !$entryAuth.Anonymous) { 'PASS' } else { 'REVIEW' }) 'Effective authentication and virtual directory for the existing bridge rewrite target.'
        $pool = $manager.ApplicationPools[$app.ApplicationPoolName]
        if (!$pool) { Record 'APP_POOL' 'FAIL' 'Selected application does not have a readable app pool.'; return $null }
        $dedicated = @($manager.Sites | ForEach-Object { $_.Applications } | Where-Object { $_.ApplicationPoolName -eq $pool.Name }).Count -eq 1
        $poolFacts = [ordered]@{
            IdentityType = [string]$pool.ProcessModel.IdentityType
            Dedicated = $dedicated
            IntegratedPipeline = [string]$pool.ManagedPipelineMode -eq 'Integrated'
            ManagedFramework4 = [string]$pool.ManagedRuntimeVersion -eq 'v4.0'
            WorkerCount = [int]$pool.ProcessModel.MaxProcesses
        }
        $poolOk = $poolFacts.Dedicated -and $poolFacts.IntegratedPipeline -and $poolFacts.ManagedFramework4 -and $poolFacts.WorkerCount -eq 1
        Record 'APP_POOL' $(if ($poolOk) { 'PASS' } else { 'REVIEW' }) 'Only app-pool type and compatibility details are recorded.' $poolFacts
        try {
            $iisnode = $entryConfig.GetSection('system.webServer/iisnode')
            $configured = [string]$iisnode.GetAttributeValue('promoteServerVars')
            $entries = @($configured -split ',' | ForEach-Object { $_.Trim() })
            $promoted = [ordered]@{}
            foreach ($key in @('AUTH_USER','AUTH_TYPE','LOGON_USER')) { $promoted[$key] = $entries -contains $key }
            Record 'IISNODE_PROMOTE_SERVER_VARS' $(if ($promoted.AUTH_USER -and $promoted.AUTH_TYPE -and $promoted.LOGON_USER) { 'PASS' } else { 'REVIEW' }) 'Contract setting. The signed bridge reads IIS server variables itself and Node verifies the proof.' $promoted
        } catch { Record 'IISNODE_PROMOTE_SERVER_VARS' 'NOT_VERIFIED' 'Effective iisnode configuration is not readable.' }
        try {
            $nodeCount = [int]$entryConfig.GetSection('system.webServer/iisnode').GetAttributeValue('nodeProcessCountPerApplication')
            Record 'IISNODE_PROCESS_LAYOUT' 'REVIEW' 'All Node processes and IIS workers must use the same private local replay directory. Verify the effective process count and isolated listener on this host.' ([ordered]@{
                ConfiguredNodeProcesses = $nodeCount; ConfiguredIisWorkers = $poolFacts.WorkerCount
            })
        } catch { Record 'IISNODE_PROCESS_LAYOUT' 'NOT_VERIFIED' 'The effective Node process count is not readable.' }
        try {
            $rootPath = [Environment]::ExpandEnvironmentVariables($app.VirtualDirectories['/'].PhysicalPath)
            $backend = Get-Item -LiteralPath $rootPath
            $dll = Test-Path -LiteralPath (Join-Path $backend.FullName 'bin/Tamar.ITZi.Authentication.dll') -PathType Leaf
            $trust = Test-Path -LiteralPath (Join-Path $backend.FullName 'itzi-iis-public.json') -PathType Leaf
            $modules = @($apiConfig.GetSection('system.webServer/modules').GetCollection() | ForEach-Object { [string]$_.GetAttributeValue('name') })
            $moduleEnabled = $modules -contains 'TamarITZiAuthentication'
            Record 'BRIDGE_COMPONENTS' $(if ($dll -and $trust -and $moduleEnabled) { 'PASS' } else { 'FAIL' }) 'The module, local assembly and public proof file are present only when these checks pass.' ([ordered]@{ Module = $moduleEnabled; Assembly = $dll; PublicTrustFile = $trust })
        } catch { Record 'BRIDGE_COMPONENTS' 'NOT_VERIFIED' 'Cannot read the effective module or application directory.' }
        $identity = $null
        if (($itziAuth.UseAppPoolCredentials -or !$itziAuth.UseKernelMode) -and $poolFacts.IdentityType -eq 'SpecificUser') {
            $identity = ([string]$pool.ProcessModel.UserName -split '\\')[-1].Split('@')[0]
        } elseif ($itziAuth.UseKernelMode -or $poolFacts.IdentityType -in @('ApplicationPoolIdentity','NetworkService','LocalSystem')) {
            $identity = $env:COMPUTERNAME + '$'
        }
        return [pscustomobject]@{ ExpectedSpnOwner = $identity }
    } catch {
        Record 'IIS_EFFECTIVE_CONFIG' 'NOT_VERIFIED' ('Configuration read failed (' + $_.Exception.GetType().Name + '). Run on IIS with read access.')
        return $null
    } finally { if ($manager) { $manager.Dispose() } }
}
function Read-ReplayStore {
    if (!$NonceDirectory -and $env:ProgramData) { $NonceDirectory = Join-Path $env:ProgramData 'Tamar/ITZi-Authentication/replay' }
    if ($NonceDirectory -notmatch '^[A-Za-z]:[\\/]') {
        Record 'REPLAY_STORE' 'REVIEW' 'Supply the local drive path used by Node for the replay store.'
        return
    }
    $current = [IO.Path]::GetFullPath($NonceDirectory)
    $item = Get-Item -LiteralPath $current -ErrorAction SilentlyContinue
    if (!$item -or !$item.PSIsContainer) {
        Record 'REPLAY_STORE' 'REVIEW' 'The selected replay directory is missing or unreadable. Node rejects IT-Zi proofs until the store is available.'
        return
    }
    for ($parent = $item; $parent; $parent = $parent.Parent) {
        if ($parent.Attributes -band [IO.FileAttributes]::ReparsePoint) {
            Record 'REPLAY_STORE' 'FAIL' 'The replay directory contains a linked path.'
            return
        }
    }
    Record 'REPLAY_STORE' 'REVIEW' 'The local directory exists. Review the ACL and verify that all worker processes use this same directory. The diagnostic did not write a test marker.'
}
function Read-Spn($LocalConfig) {
    if ($SkipSpn) { Record 'HTTP_SPN' 'NOT_VERIFIED' 'Domain lookup was skipped explicitly.'; return }
    if ($BaseUrl.DnsSafeHost -notmatch '\.[A-Za-z][A-Za-z0-9-]*$') { Record 'HTTP_SPN' 'NOT_VERIFIED' 'Supply a DNS FQDN to check the HTTP service principal.'; return }
    $root = $domain = $query = $found = $null
    try {
        Add-Type -AssemblyName System.DirectoryServices
        $root = New-Object System.DirectoryServices.DirectoryEntry('LDAP://RootDSE')
        $name = [string]$root.Properties['defaultNamingContext'].Value
        if (!$name) { throw [InvalidOperationException]::new() }
        $domain = New-Object System.DirectoryServices.DirectoryEntry('LDAP://' + $name)
        $query = New-Object System.DirectoryServices.DirectorySearcher($domain)
        $query.Filter = '(servicePrincipalName=HTTP/' + $BaseUrl.DnsSafeHost + ')'
        $query.ClientTimeout = [TimeSpan]::FromSeconds($TimeoutSeconds)
        $query.ServerTimeLimit = [TimeSpan]::FromSeconds($TimeoutSeconds)
        [void]$query.PropertiesToLoad.Add('sAMAccountName')
        $found = $query.FindAll()
        $count = $found.Count
        $match = $null
        if ($count -eq 1 -and $LocalConfig -and $LocalConfig.ExpectedSpnOwner) {
            $match = @($found[0].Properties['samaccountname']) -contains $LocalConfig.ExpectedSpnOwner
        }
        $state = if ($count -gt 1 -or $match -eq $false) { 'FAIL' } elseif ($count -eq 1 -and $match -eq $true) { 'PASS' } else { 'REVIEW' }
        Record 'HTTP_SPN' $state 'Exact HTTP SPN in the current AD domain. Forest-wide uniqueness and implicit HOST mappings require organizational verification.' ([ordered]@{ ExactRegistrations = $count; MatchesExpectedAccount = $match })
    } catch { Record 'HTTP_SPN' 'NOT_VERIFIED' ('Read-only AD query unavailable (' + $_.Exception.GetType().Name + ').') }
    finally { foreach ($object in @($found,$query,$domain,$root)) { if ($object) { $object.Dispose() } } }
}
function Read-Tls {
    $socket = New-Object Net.Sockets.TcpClient
    $ssl = $null
    try {
        $task = $socket.ConnectAsync($BaseUrl.DnsSafeHost, $BaseUrl.Port)
        if (!$task.Wait([TimeSpan]::FromSeconds($TimeoutSeconds))) { throw [TimeoutException]::new() }
        $stream = $socket.GetStream()
        $stream.ReadTimeout = 1000 * $TimeoutSeconds
        $stream.WriteTimeout = 1000 * $TimeoutSeconds
        $ssl = New-Object Net.Security.SslStream($stream, $false)
        $ssl.AuthenticateAsClient($BaseUrl.DnsSafeHost)
        $version = [string]$ssl.SslProtocol
        Record 'TLS' $(if ($version -in @('Tls12','Tls13')) { 'PASS' } else { 'FAIL' }) 'Direct TLS negotiation with host and certificate validation.' ([ordered]@{ Negotiated = $version })
    } catch { Record 'TLS' 'FAIL' ('Direct TLS or trust validation failed (' + $_.Exception.GetType().Name + ').') }
    finally { if ($ssl) { $ssl.Dispose() }; $socket.Dispose() }
}
function Get-Marker($Headers, [string]$Name, [string[]]$Allowed) {
    if (!$Headers.Contains($Name)) { return $null }
    $value = @($Headers.GetValues($Name))
    if ($value.Count -ne 1 -or $value[0] -cnotin $Allowed) { return 'unrecognized' }
    return $value[0]
}
function Read-KerberosCache {
    if ($BaseUrl.DnsSafeHost -notmatch '\.[A-Za-z][A-Za-z0-9-]*$') {
        Record 'KERBEROS_SERVICE_TICKET' 'NOT_VERIFIED' 'Use a DNS FQDN to inspect the HTTP Kerberos ticket cache.'
        return
    }
    try {
        $klist = Join-Path $env:windir 'System32/klist.exe'
        if (!(Test-Path -LiteralPath $klist -PathType Leaf)) { throw [InvalidOperationException]::new() }
        $lines = & $klist tickets 2>&1
        if ($LASTEXITCODE -ne 0) { throw [InvalidOperationException]::new() }
        $spn = 'HTTP/' + [regex]::Escape($BaseUrl.DnsSafeHost) + '(?=\s|@|$)'
        $present = [bool]($lines | Where-Object { $_ -match $spn } | Select-Object -First 1)
        Record 'KERBEROS_SERVICE_TICKET' $(if ($present) { 'PASS' } else { 'REVIEW' }) 'Read-only cache lookup in the current logon session. A cached ticket is not evidence that this particular request used Kerberos.' ([ordered]@{ HttpSpnCached = $present })
    } catch { Record 'KERBEROS_SERVICE_TICKET' 'NOT_VERIFIED' 'Cannot inspect the current session Kerberos ticket cache.' }
}
function Read-Http([string]$Path, [string]$Scheme, [string]$Label) {
    $handler = New-Object Net.Http.HttpClientHandler
    $handler.AllowAutoRedirect = $false
    $handler.UseCookies = $false
    $handler.UseProxy = $false
    $handler.PreAuthenticate = $false
    if ($Scheme -ne 'Anonymous') {
        $credentials = New-Object Net.CredentialCache
        $scope = [uri]($BaseUrl.GetLeftPart([UriPartial]::Path).TrimEnd('/') + '/')
        $credentials.Add($scope, $Scheme, [Net.CredentialCache]::DefaultNetworkCredentials)
        $handler.Credentials = $credentials
    }
    $http = New-Object Net.Http.HttpClient($handler)
    $http.Timeout = [TimeSpan]::FromSeconds($TimeoutSeconds)
    $response = $null
    try {
        $requestUri = [uri]($BaseUrl.GetLeftPart([UriPartial]::Path).TrimEnd('/') + $Path)
        $response = $http.GetAsync($requestUri, [Net.Http.HttpCompletionOption]::ResponseHeadersRead).GetAwaiter().GetResult()
        $data = [ordered]@{
            Status = [int]$response.StatusCode
            Challenges = @($response.Headers.WwwAuthenticate | ForEach-Object Scheme | Where-Object { $_ -in @('Negotiate','NTLM','Bearer','Basic') } | Sort-Object -Unique)
            Layer = Get-Marker $response.Headers 'X-Tamar-ITZi-Layer' @('node','iis-bridge')
            Gateway = Get-Marker $response.Headers 'X-Tamar-ITZi-Gateway' @('iis-windows')
        }
        $windowsChallenge = ($data.Challenges -contains 'Negotiate') -or ($data.Challenges -contains 'NTLM')
        $state = if ($Label -eq 'ITZI_ANONYMOUS_HTTP') {
            if ($data.Status -eq 401 -and $windowsChallenge) { 'PASS' } else { 'FAIL' }
        } elseif ($Scheme -ne 'Anonymous') {
            if ($data.Gateway -eq 'iis-windows' -and $data.Layer -eq 'node' -and $data.Status -in @(200,403,404)) { 'PASS' } else { 'FAIL' }
        } else {
            if (!$windowsChallenge -and !$data.Gateway -and !$data.Layer -and $data.Status -in @(200,401,403)) { 'PASS' } else { 'REVIEW' }
        }
        Record $Label $state 'GET probe. Only the HTTP status, recognized challenge scheme and bridge markers are recorded.' $data
        return $data
    } catch { Record $Label 'FAIL' ('Request did not complete (' + $_.Exception.GetType().Name + ').'); return $null }
    finally { if ($response) { $response.Dispose() }; $http.Dispose() }
}
Add-Type -AssemblyName System.Net.Http
$local = Read-LocalConfiguration
Read-Spn $local
Read-ReplayStore
if ($SkipHttp) {
    Record 'TLS_HTTP_RUNTIME' 'NOT_VERIFIED' 'HTTP and TLS probes were skipped explicitly.'
} else {
    Read-Tls
    $route = '/api/integrations/itzi/v2/catalog'
    [void](Read-Http $route 'Anonymous' 'ITZI_ANONYMOUS_HTTP')
    $negotiated = Read-Http $route 'Negotiate' 'ITZI_NEGOTIATE_HTTP'
    Read-KerberosCache
    $ntlm = Read-Http $route 'NTLM' 'ITZI_NTLM_HTTP'
    [void](Read-Http $SharePointComparisonPath 'Anonymous' 'SHAREPOINT_COMPARISON_HTTP')
    $signedResponses = @(@($negotiated, $ntlm) | Where-Object { $_ -and $_.Gateway -eq 'iis-windows' -and $_.Layer -eq 'node' -and $_.Status -in @(200,403,404) })
    if ($signedResponses.Count -gt 0) {
        Record 'SIGNED_IIS_TO_NODE_GATE' 'PASS' 'A scheme-specific Windows request reached the Node route past the signed trust gate.' $signedResponses.Count
    } else {
        Record 'SIGNED_IIS_TO_NODE_GATE' 'NOT_VERIFIED' 'No authenticated Node response observed through the bridge.'
    }
}
Record 'WINDOWS_PROTOCOL_AND_VARIABLES' 'NOT_VERIFIED' 'Challenge headers cannot prove which protocol a token used or which server variables were populated. Verify each mechanism and variable presence from authorized IIS and Windows security diagnostics, recording only protocol and presence.'
$payload = [ordered]@{
    TimeUtc = [DateTime]::UtcNow.ToString('o')
    PowerShell = $PSVersionTable.PSVersion.ToString()
    Checks = @($checks.ToArray())
}
$json = $payload | ConvertTo-Json -Depth 7
if ($OutputPath) {
    [IO.File]::WriteAllText([IO.Path]::GetFullPath($OutputPath), $json, (New-Object Text.UTF8Encoding($false)))
}
$json
if (@($checks | Where-Object { $_.State -eq 'FAIL' }).Count) { exit 1 }
exit 0
