const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const root = process.cwd();
const output = 'artifacts/field-input-audit/acceptance';
const files = new Set(['docs/field-input-audit.md', 'artifacts/field-input-audit/input-inventory.md', 'artifacts/field-input-audit/input-inventory.json', 'artifacts/field-input-audit/field-coverage.md', 'artifacts/field-input-audit/field-coverage.json']);
const previous = JSON.parse(fs.readFileSync('artifacts/field-input-audit/changed-existing-files.json', 'utf8'));
const current = JSON.parse(fs.readFileSync(`${output}/changed-files.json`, 'utf8'));
const followupOutput = 'artifacts/field-input-audit/review-followup';
const followup = JSON.parse(fs.readFileSync(`${followupOutput}/changed-files.json`, 'utf8'));
for (const file of [...previous, ...current.production, ...current.added, ...followup.production, ...followup.addedTests, 'tamar-front/src/utils/personalNumberSearch.js', 'tamar-front/src/components/ui/PersonalNumberSearchInput.jsx']) files.add(file);
for (const file of fs.readdirSync('e2e/field-input-audit')) if (/\.(cjs|jsx|html|ps1)$/.test(file)) files.add(`e2e/field-input-audit/${file}`);
for (const file of [
    'tamar-front/src/features/inquiries/__tests__/personalNumberInput.test.js', 'tamar-front/src/features/inquiries/__tests__/fieldInputAudit.test.js',
    'e2e/field-editor/live-helpers.cjs', 'e2e/field-editor/live-runtime.cjs', 'e2e/field-editor/field-editor.spec.cjs',
    'playwright.field-editor.config.cjs', 'playwright.field-input-audit.config.cjs', 'playwright.field-input-audit-live.config.cjs',
    'tamar-front/src/features/sla/SlaSettingsCard.jsx', 'tamar-front/src/features/sla/__tests__/sla-contracts.v1.test.js',
    'tamar-server/src/shared/validation/strictValidation.js', 'tamar-server/src/modules/tickets/validation/ticketValidation.js',
    'package.json', 'e2e/field-editor/vite.config.js',
    'tamar-front/src/features/settings/constants/settingsDefaults.js', 'tamar-front/src/features/settings/utils/retiredSystemFields.js',
    'tamar-front/src/features/settings/services/fieldEditorDraft.js', 'tamar-front/src/features/settings/api/settingsApi.js',
    'tamar-front/src/features/tickets/boards/api/authenticatedHttpClient.js', 'tamar-front/src/features/tickets/boards/api/boardApiErrors.js',
    'tamar-front/src/features/notifications/notificationBus.js', 'tamar-front/src/features/notifications/GlobalToastViewport.jsx',
    'tamar-server/src/modules/settings/services/SettingsService.js', 'tamar-server/src/api/routes/settings.routes.js',
    'tamar-server/src/modules/settings/models/OrganizationSetting.js'
]) files.add(file);
// Select only the follow-up evidence files in this known directory. Never
// recurse into baseline source snapshots or collect a live runtime manifest.
for (const file of fs.readdirSync(followupOutput)) {
    if (!/\.(json|png|log|patch|md)$/.test(file) || ['live-runtime.log', 'capture-runtime.log', 'template-captures.log'].includes(file)) continue;
    files.add(`${followupOutput}/${file}`);
}
// Only report-linked audit evidence is included, never recursive workspace or
// temporary-runtime collection. Baseline source copies remain local.
const report = fs.readFileSync('docs/field-input-audit.md', 'utf8');
for (const match of report.matchAll(/\]\((\.\.\/artifacts\/field-input-audit\/[^)]+)\)/g)) {
    const file = path.posix.normalize(`docs/${match[1]}`);
    if (!file.endsWith('.zip')) files.add(file);
}
for (const file of [
    'ticket-workflows.json', 'access-request.json', 'room-copy.json', 'board-dashboard.json', 'dashboard-workload.json',
    'before-navigation.log', 'before-room-refresh.log', 'live-room-repeat.log',
    'room-copy-created.png', 'access-request-cancelled.png', 'ticket-transfer.png', 'autosave-pending-light.png',
    'previous-coverage.json', 'previous-report.md', 'initial-hashes.json'
]) files.add(`${output}/${file}`);
const manifest = [];
for (const file of [...files].sort()) {
    const absolute = path.resolve(file);
    if (!absolute.startsWith(root + path.sep) || /(?:^|\/)(?:node_modules|before-source|test-results|live-test-results)(?:\/|$)|(?:^|\/)(?:\.env[^/]*|runtime\.json|owner\.json|session[^/]*|auth-state[^/]*)$/i.test(file)) throw Error(`Excluded path: ${file}`);
    const data = fs.readFileSync(file);
    if (!file.endsWith('.png') && (/-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/.test(data.toString()) || /eyJ[A-Za-z0-9_-]{15,}\.[A-Za-z0-9_-]{15,}\.[A-Za-z0-9_-]{15,}/.test(data.toString()))) throw Error(`Possible credential in ${file}`);
    manifest.push({ path: file, bytes: data.length, sha256: crypto.createHash('sha256').update(data).digest('hex') });
}
fs.writeFileSync(`${output}/package-manifest.json`, JSON.stringify({
    description: 'Local acceptance evidence; initial audit, nine-file acceptance, and two-file independent-review correction have distinct baselines. Final relevant sources are bundled, not a complete runnable checkout. Runtime dependencies are intentionally not bundled.',
    currentProductionPatch: `${followupOutput}/production.patch`,
    verificationKinds: { unit: 'actual modules with transport stubs; no database', browser: 'real app with mocked API', live: 'isolated real API and MongoDB; synthetic transport failures/delays explicitly identified' },
    exclusions: ['secrets', 'session files', 'temporary databases and runtime manifest', 'dependencies', 'unrelated workspace files', 'full baseline source copies'],
    oldBlockedDeletionRetried: false, files: manifest
}, null, 2));
console.log(JSON.stringify({ files: manifest.length, bytes: manifest.reduce((n, file) => n + file.bytes, 0), credentialPatternScan: 'passed' }));
