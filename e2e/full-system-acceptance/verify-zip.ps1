param([Parameter(Mandatory=$true)][string]$Source,[Parameter(Mandatory=$true)][string]$Zip,[Parameter(Mandatory=$true)][string]$ManifestSha,[Parameter(Mandatory=$true)][string]$Result)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.IO.Compression.FileSystem
Add-Type -AssemblyName System.IO.Compression
if (Test-Path -LiteralPath $Zip) { throw 'Refuse to overwrite archive' }
$sourceRoot = [System.IO.Path]::GetFullPath($Source).TrimEnd('\','/')
$sourcePrefix = $sourceRoot + [System.IO.Path]::DirectorySeparatorChar
$writing = [System.IO.Compression.ZipFile]::Open($Zip, [System.IO.Compression.ZipArchiveMode]::Create)
try {
    # Windows PowerShell's legacy CreateFromDirectory emits backslashes.
    # Specify each portable entry name explicitly; verification remains strict.
    foreach ($file in (Get-ChildItem -LiteralPath $sourceRoot -Recurse -File | Sort-Object FullName)) {
        if (-not $file.FullName.StartsWith($sourcePrefix, [System.StringComparison]::OrdinalIgnoreCase)) { throw 'Source escaped package directory' }
        $entryName = $file.FullName.Substring($sourcePrefix.Length).Replace('\','/')
        [System.IO.Compression.ZipFileExtensions]::CreateEntryFromFile($writing, $file.FullName, $entryName, [System.IO.Compression.CompressionLevel]::Optimal) | Out-Null
    }
} finally { $writing.Dispose() }
$archive = [System.IO.Compression.ZipFile]::OpenRead($Zip)
try {
    $manifestEntry = $archive.GetEntry('SHA256SUMS.json')
    if ($null -eq $manifestEntry) { throw 'Missing manifest' }
    $stream = $manifestEntry.Open()
    try { $hash = [System.Security.Cryptography.SHA256]::Create(); $actualManifest = [BitConverter]::ToString($hash.ComputeHash($stream)).Replace('-','').ToLowerInvariant() } finally { $stream.Dispose(); $hash.Dispose() }
    if ($actualManifest -ne $ManifestSha) { throw 'Manifest hash mismatch' }
    $reader = [System.IO.StreamReader]::new($manifestEntry.Open())
    try { $manifest = $reader.ReadToEnd() | ConvertFrom-Json } finally { $reader.Dispose() }
    $seen = [System.Collections.Generic.HashSet[string]]::new([System.StringComparer]::Ordinal)
    $expected = @{}
    foreach ($file in $manifest.files) { $expected[$file.path] = $file }
    foreach ($entry in $archive.Entries) {
        if (-not $seen.Add($entry.FullName)) { throw "Duplicate entry: $($entry.FullName)" }
        if ($entry.FullName -match '(^/|\\|(^|/)\.\.(/|$)|^[A-Za-z]:)') { throw 'Unsafe entry path' }
        if ($entry.FullName -eq 'SHA256SUMS.json') { continue }
        $file = $expected[$entry.FullName]
        if ($null -eq $file) { throw "Unmanifested entry: $($entry.FullName)" }
        if ($entry.Length -ne $file.size) { throw "Size mismatch: $($entry.FullName)" }
        $stream = $entry.Open()
        try { $hash = [System.Security.Cryptography.SHA256]::Create(); $digest = [BitConverter]::ToString($hash.ComputeHash($stream)).Replace('-','').ToLowerInvariant() } finally { $stream.Dispose(); $hash.Dispose() }
        if ($digest -ne $file.sha256) { throw "Content mismatch: $($entry.FullName)" }
    }
    if ($archive.Entries.Count -ne $manifest.files.Count + 1) { throw 'Missing or extra ZIP entries' }
    $entryCount = $archive.Entries.Count
} finally { $archive.Dispose() }
$item = Get-Item -LiteralPath $Zip
$zipStream = [System.IO.File]::OpenRead($Zip)
try { $hash = [System.Security.Cryptography.SHA256]::Create(); $zipDigest = [BitConverter]::ToString($hash.ComputeHash($zipStream)).Replace('-','').ToLowerInvariant() } finally { $zipStream.Dispose(); $hash.Dispose() }
$verification = [ordered]@{status='PASS'; verifiedAt=[DateTime]::UtcNow.ToString('o'); file=$item.Name; path=$item.FullName; bytes=$item.Length; sha256=$zipDigest; entries=$entryCount; contentEntriesVerified=$manifest.files.Count; manifestSha256=$ManifestSha; everyEntryVerified=$true; duplicateEntries=0; missingEntries=0; extraEntries=0; unsafePaths=0}
$verification | ConvertTo-Json -Depth 8 | Set-Content -LiteralPath $Result -Encoding UTF8
$verification | ConvertTo-Json -Compress
