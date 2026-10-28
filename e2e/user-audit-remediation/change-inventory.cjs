'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawnSync } = require('node:child_process');
const run = require('./active-run.json');
const frozen = JSON.parse(fs.readFileSync(process.argv[2]));
const before = JSON.parse(fs.readFileSync(path.join(run.output, 'manifests/baseline.json')));
const after = JSON.parse(fs.readFileSync(path.join(frozen.output, 'manifests/candidate.json')));
const hash = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
const beforeByPath = new Map(before.files.map(row => [row.path, row]));
const afterByPath = new Map(after.files.map(row => [row.path, row]));
const changes = [];
const drift = [];
const empty = path.join(run.output, 'private/empty-diff-input');
fs.writeFileSync(empty, '');
let patch = '';
for (const file of [...new Set([...beforeByPath.keys(), ...afterByPath.keys()])].sort()) {
  const old = beforeByPath.get(file), current = afterByPath.get(file);
  if (current) {
    for (const [label, base] of [['candidate', frozen.candidate], ['working', run.root]]) {
      const full = path.join(base, file);
      if (!fs.existsSync(full) || hash(fs.readFileSync(full)) !== current.sha256) drift.push({ file, label });
    }
  }
  if (old?.sha256 === current?.sha256) continue;
  const production = /^(tamar-front\/src|tamar-server\/src)\//.test(file) && !file.includes('/__tests__/');
  const row = { file, kind: old ? current ? 'modified' : 'deleted' : 'added', production,
    startingSha256: old?.sha256 || null, finalSha256: current?.sha256 || null };
  changes.push(row);
  const left = old ? path.join(run.baseline, file) : empty;
  const right = current ? path.join(frozen.candidate, file) : empty;
  if (old && hash(fs.readFileSync(left)) !== old.sha256) throw Error('Starting source changed: ' + file);
  const diff = spawnSync('git', ['-c', 'core.autocrlf=false', 'diff', '--no-index', '--text', '--', left, right], { encoding: 'utf8', windowsHide: true });
  if (![0, 1].includes(diff.status)) throw Error('Cannot create scoped diff for ' + file + ': ' + diff.stderr);
  patch += '\n# ' + row.kind + ': ' + file + '\n' + diff.stdout;
}
const result = { at: new Date().toISOString(), startingAggregate: before.aggregate, finalAggregate: frozen.aggregate,
  startingFiles: before.files.length, finalFiles: after.files.length, changes, drift,
  comparison: 'Actual starting working tree (including untracked files), not historical Git HEAD. Supplemental baseline reproduction test is excluded from starting manifest.',
  sourceDocumentsPackaged: ['tamar-server/README.md', 'tamar-server/docs/openapi/tickets-phase4.yaml'].every(file => afterByPath.has(file)),
  staleRouteExpectation: 'Already corrected in the starting working tree; preserved and executed unchanged.', status: drift.length ? 'FAIL' : 'PASS' };
fs.writeFileSync(path.join(run.output, 'diffs/scoped-changes.patch'), patch);
fs.writeFileSync(path.join(run.output, 'diffs/change-inventory.json'), JSON.stringify(result, null, 2));
console.log(JSON.stringify({ status: result.status, productionFiles: changes.filter(r => r.production).map(r => r.file), testAndHarnessFiles: changes.filter(r => !r.production).length, drift }));
process.exitCode = drift.length ? 1 : 0;
