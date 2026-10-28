'use strict';
// Snapshot the complete current source, including untracked work and document
// inputs used by architecture tests. Never reset or mutate the starting image.
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');
const root = path.resolve(__dirname, '../..');
const pointer = path.join(__dirname, 'active-run.json');
const run = JSON.parse(fs.readFileSync(pointer));
const hash = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
function walk(rel) {
  if (!fs.existsSync(path.join(root, rel))) return [];
  return fs.readdirSync(path.join(root, rel), { withFileTypes: true }).flatMap(entry =>
    /^(node_modules|dist|.vite|__pycache__|test-results|playwright-report|\.cache)$/.test(entry.name) ? []
      : entry.isDirectory() ? walk(path.join(rel, entry.name)) : [path.join(rel, entry.name)]);
}
const files = [...new Set([
  ...['tamar-front', 'tamar-server/src', 'tamar-server/scripts', 'tamar-server/tests', 'tamar-server/migrations',
    'tamar-server/docs', 'scripts', 'e2e', 'tests', 'docs'].flatMap(walk),
  ...['.', 'tamar-server'].flatMap(dir => fs.readdirSync(path.join(root, dir))
    .filter(file => fs.statSync(path.join(root, dir, file)).isFile() && /\.(json|js|cjs|html|css|md|yaml)$/.test(file))
    .map(file => path.join(dir, file)))
])].filter(file => !/(^|[\\/])(\.env[^\\/]*|active-run\.json|before-run\.json|[^\\/]+\.(pem|key|pyc))$/i.test(file)).sort();
const label = process.argv[2] || 'integrated';
if (!/^[a-z0-9-]+$/.test(label)) throw Error('Invalid stage label');
const output = path.join(run.output, 'attempts', label);
if (fs.existsSync(output)) throw Error('Preserve previous candidate evidence; use an explicit new label');
const candidate = fs.mkdtempSync(path.join(os.tmpdir(), 'tamar-remediation-candidate-'));
for (const dir of ['logs', 'results', 'screenshots', 'assertions', 'database', 'network', 'diffs', 'manifests', 'attempts', 'private', 'evidence', 'emails', 'agents'])
  fs.mkdirSync(path.join(output, dir), { recursive: true });
const manifest = files.map(file => {
  const bytes = fs.readFileSync(path.join(root, file));
  const destination = path.join(candidate, file);
  fs.mkdirSync(path.dirname(destination), { recursive: true }); fs.writeFileSync(destination, bytes);
  return { path: file.replaceAll('\\', '/'), size: bytes.length, sha256: hash(bytes) };
});
for (const rel of ['node_modules', 'tamar-front/node_modules', 'tamar-server/node_modules'])
  fs.symlinkSync(path.join(root, rel), path.join(candidate, rel), 'junction');
const frozen = { ...run, output, parentOutput: run.output, candidate, aggregate: hash(JSON.stringify(manifest)), phase: label, frozenAt: new Date().toISOString() };
fs.writeFileSync(path.join(output, 'manifests/candidate.json'), JSON.stringify({ ...frozen, files: manifest }, null, 2));
// A replica lease is coordinated by the lead; copying its ownership record does
// not start or grant a second database runner.
fs.copyFileSync(path.join(run.output, 'private/runtime-regression.json'), path.join(output, 'private/runtime-regression.json'));
for (const file of [path.join(output, 'private/run.json'), path.join(__dirname, label + '.json')])
  fs.writeFileSync(file, JSON.stringify(frozen, null, 2));
console.log(JSON.stringify(frozen));
