param([string]$Root='C:\Users\nehor\Desktop\tamar',[ValidateSet('None','PDF','XPS')][string]$ExportFormat='None')
$ErrorActionPreference='Stop'
$delivery=Join-Path $Root 'artifacts/full-authentication-20261124/delivery'
$render=Join-Path $Root 'artifacts/full-authentication-20261124/word-render'
[IO.Directory]::CreateDirectory($render) | Out-Null
$word=$null
$document=$null
try {
    $word=New-Object -ComObject Word.Application
    $word.Visible=$false
    $word.DisplayAlerts=0
    $document=$word.Documents.Open((Join-Path $delivery 'Repair-Tamar-Full-Login-OVERWRITE.docx'),$false,$true)
    if($document.ContentControls.Count -ne 1) { throw 'Expected one continuous content control' }
    $text=$document.ContentControls.Item(1).Range.Text
    $bytes=[Text.Encoding]::ASCII.GetBytes($text.Replace("`r","`r`n"))
    $copy=Join-Path $delivery 'Word-native-copied-script.ps1'
    [IO.File]::WriteAllBytes($copy,$bytes)
    $original=[IO.File]::ReadAllBytes((Join-Path $delivery 'Repair-Tamar-Full-Login-OVERWRITE.ps1'))
    if([Convert]::ToBase64String($bytes) -ne [Convert]::ToBase64String($original)) { throw 'Native Word copy differs from original script' }
    $tokens=$null; $errors=$null
    $null=[System.Management.Automation.Language.Parser]::ParseFile($copy,[ref]$tokens,[ref]$errors)
    if($errors.Count) { throw ($errors | Out-String) }
    @{ nativeWordCopyIdentical=$true; contentControls=$document.ContentControls.Count; parserErrors=$errors.Count; bytes=$bytes.Length } | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $delivery 'word-native-verification.json') -Encoding UTF8
    if($ExportFormat -eq 'PDF') { $document.ExportAsFixedFormat((Join-Path $render 'Repair-Tamar-Full-Login-OVERWRITE.pdf'),17) }
    if($ExportFormat -eq 'XPS') { $document.ExportAsFixedFormat((Join-Path $render 'Repair-Tamar-Full-Login-OVERWRITE.xps'),18) }
} finally {
    if($document) { $document.Close(0); [void][Runtime.InteropServices.Marshal]::ReleaseComObject($document) }
    if($word) { $word.Quit(); [void][Runtime.InteropServices.Marshal]::ReleaseComObject($word) }
}
