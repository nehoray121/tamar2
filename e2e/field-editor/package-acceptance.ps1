$ErrorActionPreference = 'Stop'
$taskRoot = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '../..'))
if ((Get-Location).Path -ne $taskRoot) { throw 'Run from the Tamar repository root' }
$evidence = Join-Path $taskRoot 'artifacts/field-editor/acceptance'
$stage = Join-Path $evidence ('package-' + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $stage | Out-Null
$utf8 = [Text.UTF8Encoding]::new($false)

# These comparisons use pre-continuation copies, never all dirty changes against HEAD.
$pairs = @(
    @('CentralFieldEditor.before.jsx', 'tamar-front/src/features/settings/components/CentralFieldEditor.jsx'),
    @('centralFieldEditor.before.css', 'tamar-front/src/features/settings/styles/centralFieldEditor.css'),
    @('fieldEditorDraft.before.js', 'tamar-front/src/features/settings/services/fieldEditorDraft.js'),
    @('field-editor.spec.before.cjs', 'e2e/field-editor/field-editor.spec.cjs'),
    @('settingsContentFit.before.cjs', 'tamar-front/src/features/settings/__tests__/settingsContentFit.v4ap.test.cjs')
)
$diff = [Collections.Generic.List[string]]::new()
foreach ($pair in $pairs) {
    $lines = & git -c core.autocrlf=false diff --no-index --no-ext-diff -- (Join-Path $evidence $pair[0]) $pair[1]
    if ($LASTEXITCODE -gt 1) { throw 'Scoped diff failed' }
    foreach ($line in $lines) {
        if ($line.StartsWith('diff --git ')) { $diff.Add("diff --git a/$($pair[1]) b/$($pair[1])") }
        elseif ($line.StartsWith('--- ')) { $diff.Add("--- a/$($pair[1])") }
        elseif ($line.StartsWith('+++ ')) { $diff.Add("+++ b/$($pair[1])") }
        else { $diff.Add($line) }
    }
}
[IO.File]::WriteAllLines((Join-Path $evidence 'continuation.patch'), $diff, $utf8)

# Source and evidence are explicitly allowlisted: no env, profile, DB, trace or raw service logs.
$files = @(
    'docs/central-field-editor-implementation.md',
    'playwright.field-editor-live.config.cjs', 'playwright.field-editor.config.cjs',
    'e2e/field-editor/live-runtime.cjs', 'e2e/field-editor/live-helpers.cjs',
    'e2e/field-editor/live-acceptance.spec.cjs', 'e2e/field-editor/native-zoom.cjs',
    'e2e/field-editor/package-acceptance.ps1', 'e2e/field-editor/field-editor.spec.cjs', 'e2e/field-editor/vite.config.js',
    'tamar-front/src/features/settings/components/CentralFieldEditor.jsx', 'tamar-front/src/features/settings/components/FieldOptionTiles.jsx',
    'tamar-front/src/features/settings/components/FieldEditorDialog.jsx', 'tamar-front/src/features/settings/styles/centralFieldEditor.css',
    'tamar-front/src/features/settings/hooks/useFieldEditorDraft.js', 'tamar-front/src/features/settings/services/fieldEditorDraft.js',
    'tamar-front/src/features/settings/services/settingsNavigationGuard.js', 'tamar-front/src/features/inquiries/domain/fieldDependencies.js',
    'tamar-front/src/features/settings/__tests__/fieldEditorDraft.test.js', 'tamar-front/src/features/settings/__tests__/settingsContentFit.v4ap.test.cjs',
    'artifacts/field-editor/results.json'
)
$evidenceNames = @(
    'continuation.patch', 'initial-status.txt', 'initial-diff-stat.txt', 'preservation-check.json', 'cleanup.txt',
    'runtime.json', 'live-results.json', 'live-final.log', 'mocked-final.log', 'focused-tests.log', 'existing-tests.log', 'build.log',
    'concurrent-child-before-fix.json', 'corrected-layout-measurements.json',
    'corrected-reference-default-dark.png', 'corrected-dependency-2008-dark.png', 'corrected-dependency-2008-light.png',
    'corrected-dependency-1600-dark.png', 'corrected-dependency-1600-light.png', 'corrected-small-1000.png', 'corrected-small-420.png',
    'live-persisted-options.png', 'live-draft-preview.png', 'live-mapping-conflict.png'
)
$files += $evidenceNames | ForEach-Object { 'artifacts/field-editor/acceptance/' + $_ }
$files += @('dependency-dark.png', 'dependency-light.png', 'options-default-dark.png', 'preview-dark.png', 'options-manager.png', 'large-mapping.png', 'preview-mobile.png', 'preview-small.png') | ForEach-Object { 'artifacts/field-editor/' + $_ }
$manifest = @()
foreach ($relative in $files) {
    $source = Join-Path $taskRoot $relative
    if (-not (Test-Path -LiteralPath $source -PathType Leaf)) { throw "Missing allowlisted file: $relative" }
    $target = Join-Path $stage $relative
    New-Item -ItemType Directory -Path (Split-Path $target) -Force | Out-Null
    Copy-Item -LiteralPath $source -Destination $target
    $manifest += [ordered]@{ path = $relative; bytes = (Get-Item -LiteralPath $target).Length; sha256 = (Get-FileHash -LiteralPath $target -Algorithm SHA256).Hash }
}
[IO.File]::WriteAllText((Join-Path $stage 'manifest.json'), ($manifest | ConvertTo-Json -Depth 4), $utf8)
$zip = Join-Path $taskRoot 'artifacts/field-editor/central-field-editor-acceptance.zip'
Compress-Archive -Path (Join-Path $stage '*') -DestinationPath $zip -Force
$archive = [IO.Compression.ZipFile]::OpenRead($zip)
try {
    if (@($archive.Entries | Where-Object { $_.Name }).Count -ne $files.Count + 1) { throw 'Unexpected ZIP entry count' }
    if ($archive.Entries.FullName -match '(?i)(\.env|node_modules|\.wt$|\.zip$|session|profile|trace)') {
        # settingsNavigationGuard/useFieldEditorDraft do not contain session files.
        throw 'Unexpected sensitive/archive entry name'
    }
} finally { $archive.Dispose() }
Write-Output ("ZIP verified: {0} files; {1} bytes" -f ($files.Count + 1), (Get-Item -LiteralPath $zip).Length)
Write-Output $zip
