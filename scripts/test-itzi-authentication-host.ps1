#requires -Version 7.0
# Exercises the actual packaged PS7 -> built-in PS5.1 host boundary without IIS.
$ErrorActionPreference='Stop'
$scriptPath=Join-Path (Split-Path -Parent $PSScriptRoot) 'Repair-Tamar-ITZi-Authentication.ps1'
$tokens=$null; $errors=$null
$ast=[Management.Automation.Language.Parser]::ParseFile($scriptPath,[ref]$tokens,[ref]$errors)
if ($errors) { throw 'Installer parse failed' }
$definition=$ast.Find({ param($node) $node -is [Management.Automation.Language.FunctionDefinitionAst] -and $node.Name -eq 'Invoke-IisConfiguration' },$true)
Invoke-Expression $definition.Extent.Text
$utf8=New-Object Text.UTF8Encoding($false)
$root='C:\synthetic\נתיב עם רווח'
$SiteName='אתר בדיקה'; $ApplicationPath='/backend'
$AllowedWindowsGroupSid='S-1-5-21-111-222-333-444'
$ConnectionId='0123456789abcdef01234567'
$CheckOnly=$true; $RestoreIisBackup=''
$lines=New-Object Collections.ArrayList
function Log([string]$Message) { $lines.Add($Message) | Out-Null }
$code=@'
param($TamarPath,$SiteName,$ApplicationPath,$AllowedWindowsGroupSid,$ConnectionId,[switch]$CheckOnly,$RestoreBackup)
if ($PSVersionTable.PSVersion.Major -ne 5) { throw 'Not Windows PowerShell' }
if ($TamarPath -ne 'C:\synthetic\נתיב עם רווח' -or $SiteName -ne 'אתר בדיקה' -or $ApplicationPath -ne '/backend') { throw 'Unicode arguments changed' }
if (!$CheckOnly -or $AllowedWindowsGroupSid -ne 'S-1-5-21-111-222-333-444' -or $ConnectionId -ne '0123456789abcdef01234567') { throw 'Typed parameters changed' }
Write-Output 'HOST_HOP_PASS'
'@
$entries=@([pscustomobject]@{Path='deployment/itzi-iis/Configure-Tamar-ITZi-IIS.ps1'; Content=[Convert]::ToBase64String($utf8.GetBytes($code))})
try { Invoke-IisConfiguration } catch { $lines | ForEach-Object { Write-Output $_ }; throw }
if (($lines -join '') -notmatch 'HOST_HOP_PASS') { throw 'Child result missing' }
Write-Output 'PS7 to PS5.1 host transfer passed: Unicode, switches, connection ID; no credentials or IIS changes.'
