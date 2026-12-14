#requires -Version 5.1
[CmdletBinding()]
param(
    [Parameter(Mandatory=$true)][Uri]$BaseUrl,
    [ValidateSet('None','Windows')][string]$Authentication = 'Windows',
    [ValidatePattern('^[a-f0-9]{24}$')][string]$IntakeRequestId = '000000000000000000000000',
    [string]$FrozenBodyPath,
    [string]$OutputPath
)
Set-StrictMode -Version 2.0
$ErrorActionPreference='Stop'
if ($BaseUrl.Scheme -ne 'https' -or $BaseUrl.UserInfo -or $BaseUrl.Query -or $BaseUrl.Fragment) { throw 'BaseUrl must be HTTPS without credentials, query or fragment' }
Add-Type -AssemblyName System.Net.Http
$handler=New-Object Net.Http.HttpClientHandler
$handler.AllowAutoRedirect=$false
$handler.UseDefaultCredentials=($Authentication -eq 'Windows')
$http=New-Object Net.Http.HttpClient($handler)
$http.Timeout=[TimeSpan]::FromSeconds(30)
$request=$null
try {
    $path='/api/integrations/itzi/v2/intake-requests/' + $IntakeRequestId
    $method=[Net.Http.HttpMethod]::Get
    $bytes=$null
    if ($FrozenBodyPath) {
        $bytes=[IO.File]::ReadAllBytes((Resolve-Path -LiteralPath $FrozenBodyPath).Path)
        if ($bytes.Length -gt 262144) { throw 'Frozen JSON exceeds the existing 256 KiB limit; do not truncate it' }
        $utf8=New-Object Text.UTF8Encoding($false,$true)
        $body=$utf8.GetString($bytes) | ConvertFrom-Json
        if ($body.schemaVersion -ne 2 -or $body.externalRequestId -cnotmatch '^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$') { throw 'Use the original schemaVersion 2 frozen request with its original externalRequestId' }
        $path='/api/integrations/itzi/v2/intake-requests'; $method=[Net.Http.HttpMethod]::Post
    }
    $request=New-Object Net.Http.HttpRequestMessage($method,($BaseUrl.AbsoluteUri.TrimEnd('/') + $path))
    if ($bytes) {
        $request.Content=New-Object Net.Http.ByteArrayContent(,$bytes)
        $request.Content.Headers.ContentType=New-Object Net.Http.Headers.MediaTypeHeaderValue('application/json')
        $request.Content.Headers.ContentType.CharSet='utf-8'
        $request.Headers.Add('Idempotency-Key',[string]$body.externalRequestId)
    }
    $response=$http.SendAsync($request).GetAwaiter().GetResult()
    try {
        $text=$response.Content.ReadAsStringAsync().GetAwaiter().GetResult()
        $code=$null; $intake=$null; $state=$null
        try { $json=$text | ConvertFrom-Json; if ($json.PSObject.Properties['code']) { $code=$json.code }; if ($json.PSObject.Properties['intakeRequestId']) { $intake=$json.intakeRequestId }; if ($json.PSObject.Properties['status']) { $state=$json.status } } catch { }
        function Header([string]$Name) { if ($response.Headers.Contains($Name)) { return [string]::Join(',', $response.Headers.GetValues($Name)) }; return $null }
        $result=[ordered]@{ TimeUtc=[DateTime]::UtcNow.ToString('o'); Authentication=$Authentication; Method=$method.Method; HttpStatus=[int]$response.StatusCode;
            Layer=(Header 'X-Tamar-ITZi-Layer'); Gateway=(Header 'X-Tamar-ITZi-Gateway');
            ChallengeSchemes=@($response.Headers.WwwAuthenticate | ForEach-Object Scheme); Code=$code; IntakeRequestId=$intake; IntakeStatus=$state;
            Accepted=([int]$response.StatusCode -in @(200,201) -and [bool]$intake) }
        # Only bounded error codes/receipt identifiers; never a response body,
        # Authorization, challenge token, Windows name or requester details.
        foreach ($key in @('Layer','Gateway','Code','IntakeRequestId','IntakeStatus')) { if ($result[$key] -and $result[$key] -cnotmatch '^[A-Za-z0-9_-]{1,100}$') { $result[$key]='REDACTED' } }
        $safe=$result | ConvertTo-Json -Depth 4
        if ($OutputPath) { [IO.File]::WriteAllText([IO.Path]::GetFullPath($OutputPath),$safe,(New-Object Text.UTF8Encoding($false))) }
        $safe
    } finally { $response.Dispose() }
} catch { throw 'Connection test failed before a readable HTTP response. Check DNS, TLS, proxy and server availability; no credential or request body was logged.' }
finally { if ($request) { $request.Dispose() }; $http.Dispose(); $handler.Dispose() }
