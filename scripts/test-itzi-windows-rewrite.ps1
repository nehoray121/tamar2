#requires -Version 5.1
# Executes the actual XML transformation in isolation; never opens IIS/MWA.
param([string]$Installer)
$ErrorActionPreference='Stop'
$root=Split-Path -Parent $PSScriptRoot
if (!$Installer) { $Installer = Join-Path $root 'deployment\itzi-iis\Configure-Tamar-ITZi-IIS.ps1' }
$source=[IO.File]::ReadAllText((Resolve-Path -LiteralPath $Installer).Path)
$start=$source.IndexOf('    $appSettings = $web.SelectSingleNode')
$end=$source.IndexOf('    if (!$entryDirectory)', $start)
if ($start -lt 0 -or $end -lt 0) { throw 'XML transformation not found' }
$transform=[ScriptBlock]::Create($source.Substring($start,$end-$start))
[xml]$web=@'
<configuration>
  <appSettings><add key="Unrelated" value="keep" /></appSettings>
  <system.webServer>
    <security><authentication><anonymousAuthentication enabled="true" /><windowsAuthentication enabled="false" /></authentication></security>
    <handlers><add name="iisnode" path="src/server.js" verb="*" modules="iisnode" /></handlers>
    <modules><add name="ExistingModule" type="Existing.Module" /></modules>
    <rewrite><rules><rule name="ExistingCatchAll"><match url=".*" /><action type="Rewrite" url="src/server.js" /></rule></rules></rewrite>
    <iisnode nodeProcessCountPerApplication="4" />
  </system.webServer>
</configuration>
'@
$originalRule=$web.SelectSingleNode('//rule').OuterXml
$originalSecurity=$web.SelectSingleNode('//security').OuterXml
$settingsPath='C:\ProgramData\Tamar\ITZi-Authentication\synthetic\connection.xml'
$webRow=$null; $captured=$null
function Write-Tracked($row,[byte[]]$bytes) { $script:captured=$bytes }
for ($iteration=0; $iteration -lt 2; $iteration++) {
    & $transform
    [xml]$installed=[Text.Encoding]::UTF8.GetString($captured)
    if ($installed.SelectSingleNode('//rule[@name="ExistingCatchAll"]').OuterXml -ne $originalRule) { throw 'Normal rewrite changed' }
    if ($installed.SelectSingleNode('//security').OuterXml -ne $originalSecurity) { throw 'Normal authentication changed' }
    if ($installed.SelectNodes('//rule').Count -ne 2 -or $installed.SelectSingleNode('//rules').FirstChild.GetAttribute('name') -ne 'Tamar-ITZi-Windows-Only') { throw 'Wrong rule order or duplicate' }
    $integration=$installed.SelectSingleNode('//rule[@name="Tamar-ITZi-Windows-Only"]')
    $pattern=$integration.SelectSingleNode('match').GetAttribute('url')
    if ('api/integrations/itzi/v2/intake-requests' -notmatch $pattern -or 'api/auth/me' -match $pattern -or 'api/integrations/itzi/v20/intake-requests' -match $pattern) { throw 'Rewrite scope escaped ITZ' }
    if ($integration.SelectSingleNode('action').GetAttribute('url') -ne 'itzi-windows-entry/server.js') { throw 'Wrong native Windows target' }
    if ($installed.SelectNodes('//handlers/add').Count -ne 2 -or $installed.SelectNodes('//modules/add[@name="TamarITZiAuthentication"]').Count -ne 1) { throw 'Handler or module duplicated' }
    if ($installed.SelectSingleNode('//iisnode').GetAttribute('nodeProcessCountPerApplication') -ne '1') { throw 'Replay cache requires one node process' }
    if ($installed.SelectSingleNode('//httpErrors').GetAttribute('existingResponse') -ne 'PassThrough') { throw 'Error envelope would be lost' }
}
Write-Output ('REWRITE_PASS PowerShell=' + $PSVersionTable.PSVersion + '; original auth/rules preserved; ITZ scope only; reapply idempotent; no IIS mutations')
