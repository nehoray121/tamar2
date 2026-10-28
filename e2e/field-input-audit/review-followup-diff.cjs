const fs = require('node:fs');
const crypto = require('node:crypto');
const { execFileSync } = require('node:child_process');
const output = 'artifacts/field-input-audit/review-followup';
const hashes = JSON.parse(fs.readFileSync(`${output}/initial-hashes.json`, 'utf8'));
const sha = file => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const changed = Object.keys(hashes).filter(file => sha(file) !== hashes[file]);
const added = execFileSync('rg', ['--files', 'tamar-front/src', 'tamar-server/src'], { encoding: 'utf8' }).trim().split(/\r?\n/).map(file => file.replace(/\\/g, '/')).filter(file => !Object.hasOwn(hashes, file));
const production = changed.filter(file => !file.includes('/__tests__/')).sort();
const expected = ['tamar-front/src/features/settings/services/settingsRepository.js', 'tamar-front/src/features/settings/styles/centralFieldEditor.css'];
if (JSON.stringify(production) !== JSON.stringify(expected) || added.some(file => !file.includes('/__tests__/'))) throw Error(`Unexpected production scope: ${production}; added: ${added}`);
let diff = '';
for (const file of production) {
    let part;
    try { part = execFileSync('git', ['diff', '--no-index', '--no-ext-diff', '--', `${output}/before-source/${file}`, file], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }); }
    catch (error) { if (error.status !== 1) throw error; part = error.stdout; }
    diff += part.replaceAll(`a/${output}/before-source/`, 'a/');
}
fs.writeFileSync(`${output}/production.patch`, diff);
fs.writeFileSync(`${output}/changed-files.json`, JSON.stringify({
    baseline: 'start of independent-review follow-up; preceding nine-file acceptance preserved', production, addedTests: added,
    productionHashes: Object.fromEntries(production.map(file => [file, sha(file)])),
    unchangedServerFiles: Object.keys(hashes).filter(file => file.startsWith('tamar-server/src/')).length,
    nineAcceptanceFilesUnchanged: JSON.parse(fs.readFileSync(`${output}/previous-acceptance-changes.json`)).production.every(file => sha(file) === hashes[file]),
    onlyStyleChange: production[1]
}, null, 2));
console.log(JSON.stringify({ production, addedTests: added, serverUnchanged: true }));
