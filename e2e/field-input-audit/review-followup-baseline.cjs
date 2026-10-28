const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { execFileSync } = require('node:child_process');
const output = 'artifacts/field-input-audit/review-followup';
fs.mkdirSync(output, { recursive: true });
if (fs.existsSync(`${output}/initial-hashes.json`)) throw Error('Baseline already exists');
const hashes = {};
for (const file of execFileSync('rg', ['--files', 'tamar-front/src', 'tamar-server/src'], { encoding: 'utf8' }).trim().split(/\r?\n/).map(file => file.replace(/\\/g, '/'))) {
    const data = fs.readFileSync(file); hashes[file] = crypto.createHash('sha256').update(data).digest('hex');
    const dest = path.join(output, 'before-source', file); fs.mkdirSync(path.dirname(dest), { recursive: true }); fs.writeFileSync(dest, data);
}
fs.writeFileSync(`${output}/initial-hashes.json`, JSON.stringify(hashes, null, 2));
for (const [source, name] of [
    ['docs/field-input-audit.md', 'previous-report.md'],
    ['artifacts/field-input-audit/acceptance/dashboard-filter-integration.png', 'previous-dashboard-loading.png'],
    ['artifacts/field-input-audit/acceptance/changed-files.json', 'previous-acceptance-changes.json'],
    ['artifacts/field-input-audit/acceptance/package-manifest.json', 'previous-package-manifest.json']
]) fs.copyFileSync(source, `${output}/${name}`);
fs.writeFileSync(`${output}/review-provenance.json`, JSON.stringify({
    precedingZipSha256: crypto.createHash('sha256').update(fs.readFileSync('artifacts/field-input-audit/field-input-audit-acceptance.zip')).digest('hex'),
    repositoryUnchangedSinceNineFileAcceptance: hashes['tamar-front/src/features/settings/services/settingsRepository.js'] === JSON.parse(fs.readFileSync('artifacts/field-input-audit/acceptance/initial-hashes.json'))['tamar-front/src/features/settings/services/settingsRepository.js']
}, null, 2));
console.log(`Captured follow-up baseline: ${Object.keys(hashes).length} source files.`);
