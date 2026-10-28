$ErrorActionPreference = 'Stop'
$probeWorkspace = (Resolve-Path -LiteralPath '.').Path
$probeRoot = [IO.Path]::GetFullPath((Join-Path $probeWorkspace 'artifacts/field-input-audit/package-unit-probe'))
if (-not $probeRoot.StartsWith($probeWorkspace + [IO.Path]::DirectorySeparatorChar)) { throw 'Probe outside workspace' }
$probeFiles = @(
    'package.json',
    'tamar-front/src/features/settings/__tests__/templateContentReview.test.js',
    'tamar-front/src/features/settings/services/settingsRepository.js',
    'tamar-front/src/features/settings/constants/settingsDefaults.js',
    'tamar-front/src/features/settings/utils/retiredSystemFields.js',
    'tamar-front/src/features/settings/api/settingsApi.js',
    'tamar-front/src/features/tickets/boards/api/authenticatedHttpClient.js',
    'tamar-front/src/features/tickets/boards/api/boardApiErrors.js',
    'tamar-front/src/features/notifications/notificationBus.js'
)
$probeArchive = [IO.Compression.ZipFile]::OpenRead((Join-Path $probeWorkspace 'artifacts/field-input-audit/field-input-audit-acceptance.zip'))
try {
    foreach ($probeRelative in $probeFiles) {
        $probeTarget = [IO.Path]::GetFullPath((Join-Path $probeRoot $probeRelative))
        if (-not $probeTarget.StartsWith($probeRoot + [IO.Path]::DirectorySeparatorChar)) { throw 'Probe target outside allowed directory' }
        $probeEntry = $probeArchive.GetEntry($probeRelative)
        if ($null -eq $probeEntry) { throw "Missing package dependency: $probeRelative" }
        [IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($probeTarget)) | Out-Null
        [IO.Compression.ZipFileExtensions]::ExtractToFile($probeEntry, $probeTarget, $true)
        if ((Get-FileHash -LiteralPath $probeTarget).Hash -ne (Get-FileHash -LiteralPath (Join-Path $probeWorkspace $probeRelative)).Hash) { throw 'Extracted source differs from verified checkout source' }
    }
} finally { $probeArchive.Dispose() }
Push-Location -LiteralPath $probeRoot
try {
    node --test tamar-front/src/features/settings/__tests__/templateContentReview.test.js
    if ($LASTEXITCODE -ne 0) { throw 'Packaged repository regression failed' }
} finally { Pop-Location }
Write-Output '11 repository tests ran from the nine extracted package files; no API/database request or runtime dependency installation.'
