const fs = require('node:fs');
const crypto = require('node:crypto');
const path = require('node:path');
const initial = JSON.parse(fs.readFileSync('artifacts/field-input-audit/initial-hashes.json', 'utf8'));
const changed = [];
for (const [file, before] of Object.entries(initial)) {
    const after = fs.existsSync(file) ? crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex') : null;
    if (before !== after) changed.push(file);
}
fs.writeFileSync('artifacts/field-input-audit/changed-existing-files.json', JSON.stringify(changed, null, 2));
console.log(JSON.stringify(changed, null, 2));
const production = changed.filter(file => file.startsWith('tamar-front/src/'));
let diff = '';
const { execFileSync } = require('node:child_process');
for (const file of production) {
    const backup = path.join('artifacts/field-input-audit/before-source', file);
    if (!fs.existsSync(backup)) throw Error(`Missing task-start copy: ${file}`);
    try { diff += execFileSync('git', ['diff', '--no-index', '--no-ext-diff', '--', backup, file], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }); }
    catch (error) { if (error.status !== 1) throw error; diff += error.stdout; }
}
for (const file of ['tamar-front/src/utils/personalNumberSearch.js', 'tamar-front/src/components/ui/PersonalNumberSearchInput.jsx']) {
    if (Object.hasOwn(initial, file)) throw Error(`Expected a newly added file: ${file}`);
    const lines = fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n').replace(/\n$/, '').split('\n');
    diff += `diff --git a/${file} b/${file}\nnew file mode 100644\n--- /dev/null\n+++ b/${file}\n@@ -0,0 +1,${lines.length} @@\n${lines.map(line => `+${line}`).join('\n')}\n`;
}
fs.writeFileSync('artifacts/field-input-audit/production.patch', diff);
