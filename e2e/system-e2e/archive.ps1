$ErrorActionPreference = 'Stop'
$auditRun = Get-Content -LiteralPath (Join-Path $PSScriptRoot 'active-run.json') -Raw | ConvertFrom-Json
$artifactRoot = [IO.Path]::GetFullPath($auditRun.output)
$manifest = Get-Content -LiteralPath (Join-Path $artifactRoot 'MANIFEST.sha256.json') -Raw | ConvertFrom-Json
$zipPath = Join-Path (Split-Path -Parent $artifactRoot) 'tamar-system-e2e-acceptance.zip'
Add-Type -AssemblyName System.IO.Compression
$stream = [IO.File]::Open($zipPath, [IO.FileMode]::Create, [IO.FileAccess]::ReadWrite, [IO.FileShare]::None)
$archive = [IO.Compression.ZipArchive]::new($stream, [IO.Compression.ZipArchiveMode]::Create, $false)
try {
    foreach ($name in @($manifest.files.path) + @('MANIFEST.sha256.json')) {
        $source = [IO.Path]::GetFullPath((Join-Path $artifactRoot $name))
        if (-not $source.StartsWith($artifactRoot + [IO.Path]::DirectorySeparatorChar, [StringComparison]::OrdinalIgnoreCase)) { throw "Entry outside artifact root: $name" }
        $entry = $archive.CreateEntry($name.Replace('\', '/'), [IO.Compression.CompressionLevel]::Optimal)
        $inputFile = [IO.File]::OpenRead($source)
        $outputFile = $entry.Open()
        try { $inputFile.CopyTo($outputFile) } finally { $inputFile.Dispose(); $outputFile.Dispose() }
    }
} finally { $archive.Dispose(); $stream.Dispose() }
$zipRead = [IO.Compression.ZipFile]::OpenRead($zipPath)
$mismatches = [Collections.Generic.List[string]]::new()
try {
    $manifestEntry = $zipRead.GetEntry('MANIFEST.sha256.json')
    $reader = [IO.StreamReader]::new($manifestEntry.Open())
    try { $archivedManifest = $reader.ReadToEnd() | ConvertFrom-Json } finally { $reader.Dispose() }
    foreach ($expected in $archivedManifest.files) {
        $entry = $zipRead.GetEntry($expected.path)
        if ($null -eq $entry) { $mismatches.Add("Missing: $($expected.path)"); continue }
        $entryStream = $entry.Open(); $sha = [Security.Cryptography.SHA256]::Create()
        try { $actualHash = [Convert]::ToHexString($sha.ComputeHash($entryStream)).ToLowerInvariant() } finally { $entryStream.Dispose(); $sha.Dispose() }
        if ($entry.Length -ne $expected.bytes -or $actualHash -ne $expected.sha256) { $mismatches.Add("Mismatch: $($expected.path)") }
    }
    if ($zipRead.Entries.Count -ne ($archivedManifest.files.Count + 1)) { $mismatches.Add('Unexpected archive entry count') }
    $entryCount = $zipRead.Entries.Count
} finally { $zipRead.Dispose() }
$verification = [ordered]@{ runId=$auditRun.runId; verifiedAt=(Get-Date).ToUniversalTime().ToString('o'); zipPath=$zipPath; bytes=(Get-Item -LiteralPath $zipPath).Length; sha256=(Get-FileHash -LiteralPath $zipPath -Algorithm SHA256).Hash.ToLowerInvariant(); archivedEntries=$entryCount; checkedManifestEntries=$archivedManifest.files.Count; mismatches=@($mismatches); passed=($mismatches.Count -eq 0); method='Manifest parsed from archive, SHA256 computed over every archived uncompressed entry stream; size and extra-entry check' }
$verification | ConvertTo-Json -Depth 8 | Set-Content -LiteralPath (Join-Path $artifactRoot 'ZIP-VERIFICATION.json') -Encoding utf8
$verification | ConvertTo-Json -Depth 8
if ($mismatches.Count) { throw 'Archive validation failed' }
