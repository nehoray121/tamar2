param([Parameter(Mandatory=$true)][string]$Directory)
$ErrorActionPreference='Stop'
$results=@()
foreach($name in @('Repair-Tamar-Full-Login-OVERWRITE.ps1','Repair-Tamar-Full-Authentication-OVERWRITE.ps1','Word-extracted-script.ps1','Word-native-copied-script.ps1')) {
    $tokens=$null; $parseErrors=$null
    $null=[System.Management.Automation.Language.Parser]::ParseFile((Join-Path $Directory $name),[ref]$tokens,[ref]$parseErrors)
    $results+=@{ file=$name; errors=$parseErrors.Count; powershell=$PSVersionTable.PSVersion.ToString() }
    if($parseErrors.Count) { throw ($parseErrors | Out-String) }
}
$results | ConvertTo-Json
