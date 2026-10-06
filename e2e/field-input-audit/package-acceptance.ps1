$ErrorActionPreference = 'Stop'
$acceptanceWorkspace = (Resolve-Path -LiteralPath '.').Path
$acceptanceManifestRelative = 'artifacts/field-input-audit/acceptance/package-manifest.json'
$acceptanceManifest = Get-Content -LiteralPath $acceptanceManifestRelative -Raw | ConvertFrom-Json
$acceptanceZipPath = [IO.Path]::GetFullPath((Join-Path $acceptanceWorkspace 'artifacts/field-input-audit/field-input-audit-acceptance.zip'))
if (-not $acceptanceZipPath.StartsWith($acceptanceWorkspace + [IO.Path]::DirectorySeparatorChar)) { throw 'Zip outside workspace' }
$acceptanceStream = [IO.File]::Open($acceptanceZipPath, [IO.FileMode]::Create)
$acceptanceZip = [IO.Compression.ZipArchive]::new($acceptanceStream, [IO.Compression.ZipArchiveMode]::Create)
try {
    $acceptanceEntries = @($acceptanceManifest.files.path) + @($acceptanceManifestRelative)
    if (@($acceptanceEntries | Select-Object -Unique).Count -ne $acceptanceEntries.Count) { throw 'Duplicate archive entry' }
    foreach ($acceptanceRelative in $acceptanceEntries) {
        $acceptanceSource = [IO.Path]::GetFullPath((Join-Path $acceptanceWorkspace $acceptanceRelative))
        if (-not $acceptanceSource.StartsWith($acceptanceWorkspace + [IO.Path]::DirectorySeparatorChar)) { throw 'Entry outside workspace' }
        [IO.Compression.ZipFileExtensions]::CreateEntryFromFile($acceptanceZip, $acceptanceSource, $acceptanceRelative, [IO.Compression.CompressionLevel]::Optimal) | Out-Null
    }
} finally { $acceptanceZip.Dispose(); $acceptanceStream.Dispose() }
$acceptanceRead = [IO.Compression.ZipFile]::OpenRead($acceptanceZipPath)
try {
    if ($acceptanceRead.Entries.Count -ne $acceptanceEntries.Count) { throw 'Entry count mismatch' }
    foreach ($acceptanceFile in $acceptanceManifest.files) {
        $acceptanceEntry = $acceptanceRead.GetEntry($acceptanceFile.path)
        if ($null -eq $acceptanceEntry -or $acceptanceEntry.Length -ne $acceptanceFile.bytes) { throw "Archive size mismatch: $($acceptanceFile.path)" }
        $acceptanceEntryStream = $acceptanceEntry.Open()
        try {
            $acceptanceHash = [Convert]::ToHexString([Security.Cryptography.SHA256]::HashData($acceptanceEntryStream)).ToLowerInvariant()
            if ($acceptanceHash -ne $acceptanceFile.sha256) { throw "Archive content mismatch: $($acceptanceFile.path)" }
        } finally { $acceptanceEntryStream.Dispose() }
    }
} finally { $acceptanceRead.Dispose() }
[ordered]@{ path=$acceptanceZipPath; entries=$acceptanceEntries.Count; bytes=(Get-Item -LiteralPath $acceptanceZipPath).Length; sha256=(Get-FileHash -LiteralPath $acceptanceZipPath -Algorithm SHA256).Hash; allEntryHashesVerified=$true } | ConvertTo-Json | Set-Content -LiteralPath 'artifacts/field-input-audit/acceptance/package-verification.json'
Get-Content -LiteralPath 'artifacts/field-input-audit/acceptance/package-verification.json'
