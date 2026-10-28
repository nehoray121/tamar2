const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { execFileSync } = require('node:child_process');
const output = 'artifacts/field-input-audit/acceptance';
fs.mkdirSync(output, { recursive: true });
if (fs.existsSync(`${output}/initial-hashes.json`)) throw Error('Baseline already exists');
const files = execFileSync('rg', ['--files', 'tamar-front/src', 'tamar-server/src'], { encoding: 'utf8' }).trim().split(/\r?\n/);
const hashes = {};
for (const file of files) {
    const data = fs.readFileSync(file); hashes[file.replace(/\\/g, '/')] = crypto.createHash('sha256').update(data).digest('hex');
    const dest = path.join(output, 'before-source', file); fs.mkdirSync(path.dirname(dest), { recursive: true }); fs.writeFileSync(dest, data);
}
fs.writeFileSync(`${output}/initial-hashes.json`, JSON.stringify(hashes, null, 2));
fs.writeFileSync(`${output}/initial-status.txt`, execFileSync('git', ['status', '--short']));
fs.copyFileSync('docs/field-input-audit.md', `${output}/previous-report.md`);
fs.copyFileSync('artifacts/field-input-audit/field-coverage.json', `${output}/previous-coverage.json`);
console.log(`Saved acceptance baseline for ${files.length} source files.`);
