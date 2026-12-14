'use strict';
const fs = require('node:fs'), path = require('node:path'), os = require('node:os'), crypto = require('node:crypto');
const { gunzipSync } = require('node:zlib'), { spawnSync } = require('node:child_process'), assert = require('node:assert/strict');
const root = path.resolve(__dirname, '../..'), script = path.join(root, 'Repair-Tamar-Remaining-Audit-Findings.ps1');
const source = fs.readFileSync(script, 'utf8');
const payload = JSON.parse(gunzipSync(Buffer.from(source.match(/FromBase64String\('([A-Za-z0-9+/=]+)'\)/)[1], 'base64')));
const output = fs.mkdtempSync(path.join(os.tmpdir(), 'tamar-repair-test-'));
const hash = data => crypto.createHash('sha256').update(data).digest('hex');
const results = [];
const targetPath = (directory, relative) => {
    const p = path.resolve(directory, relative);
    assert.ok(p.startsWith(directory + path.sep), 'test target stays inside owned temporary fixture'); return p;
};
function fixture(name) {
    const directory = path.join(output, name); fs.mkdirSync(directory, { recursive: true });
    for (const file of payload.files.filter(row => row.beforeBytes !== null)) {
        const target = targetPath(directory, file.path); fs.mkdirSync(path.dirname(target), { recursive: true }); fs.writeFileSync(target, Buffer.from(file.beforeBytes, 'base64'));
    }
    for (const app of ['tamar-front','tamar-server']) { fs.mkdirSync(path.join(directory, app), { recursive: true }); fs.writeFileSync(path.join(directory, app, 'package.json'), '{}'); }
    return directory;
}
function run(directory, ...args) {
    const result = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', (directory.endsWith('rollback') ? path.join(output, 'fault.ps1') : script), '-Root', directory, ...args], { windowsHide: true, encoding: 'utf8', maxBuffer: 4e6 });
    fs.writeFileSync(path.join(output, path.basename(directory) + '-' + results.length + '.log'), result.stdout + result.stderr);
    return result;
}
function sameFiles(directory, expected) {
    for (const file of payload.files) {
        const p = targetPath(directory, file.path), value = expected(file);
        if (value === null) assert.equal(fs.existsSync(p), false, file.path);
        else assert.equal(hash(fs.readFileSync(p)), hash(value), file.path);
    }
}
function pass(name) { results.push({ name, status:'PASS' }); console.log('PASS ' + name); }
const pristine = fixture('pristine');
let r = run(pristine, '-CheckOnly'); assert.equal(r.status, 0, r.stderr);
sameFiles(pristine, f => f.beforeBytes === null ? null : Buffer.from(f.beforeBytes, 'base64'));
assert.equal(fs.existsSync(path.join(pristine, '.tamar-remaining-audit-backups')), false); pass('preflight writes no source or backups');
r = run(pristine); assert.equal(r.status, 0, r.stderr); sameFiles(pristine, f => Buffer.from(f.afterBytes,'base64'));
const backups = fs.readdirSync(path.join(pristine, '.tamar-remaining-audit-backups')); assert.equal(backups.length,1);
const backupRoot = path.join(pristine,'.tamar-remaining-audit-backups',backups[0]);
for (const file of payload.files.filter(f => f.beforeBytes !== null)) assert.equal(hash(fs.readFileSync(path.join(backupRoot,file.path))),file.beforeHash);
pass('complete apply and exact targeted backups');
r = run(pristine); assert.equal(r.status,0,r.stderr); assert.equal(fs.readdirSync(path.join(pristine,'.tamar-remaining-audit-backups')).length,1); pass('repeat is idempotent');
const edited = payload.files.find(f => f.path === 'tamar-front/src/app/AppRoutes.jsx');
const unrelated = fixture('unrelated'); const suffix = '\n// Unrelated local customization retained by the repair\n';
fs.appendFileSync(path.join(unrelated, edited.path),suffix);
r = run(unrelated); assert.equal(r.status,0,r.stderr);
assert.equal(fs.readFileSync(path.join(unrelated,edited.path),'utf8').replaceAll('\r\n','\n'), Buffer.from(edited.afterBytes,'base64').toString('utf8').replaceAll('\r\n','\n') + suffix);
r = run(unrelated); assert.equal(r.status,0,r.stderr); pass('same-file unrelated edit survives apply and repeat');
const conflict = fixture('conflict'); const conflictPath = path.join(conflict, edited.path);
const old = fs.readFileSync(conflictPath,'utf8'); const block = edited.hunks[0].before.join('\n');
assert.ok(old.replaceAll('\r\n','\n').includes(block));
const conflicting = old.replaceAll('\r\n','\n').replace(block, '// CONFLICTING LOCAL IMPLEMENTATION\n'); fs.writeFileSync(conflictPath,conflicting);
r = run(conflict); assert.equal(r.status,1); sameFiles(conflict,f => f.path === edited.path ? Buffer.from(conflicting) : f.beforeBytes === null ? null : Buffer.from(f.beforeBytes,'base64')); pass('conflict aborts entire batch before source changes');
const newConflict = fixture('new-file-conflict'); const added = payload.files.find(f => f.beforeBytes === null);
fs.mkdirSync(path.dirname(path.join(newConflict,added.path)),{recursive:true}); fs.writeFileSync(path.join(newConflict,added.path),'unrelated new local file');
r=run(newConflict); assert.equal(r.status,1); sameFiles(newConflict,f => f.path===added.path ? Buffer.from('unrelated new local file') : f.beforeBytes===null ? null : Buffer.from(f.beforeBytes,'base64')); pass('new-file conflict is never overwritten');
const rollback = fixture('rollback');
fs.writeFileSync(path.join(output, 'fault.ps1'), source.replace('$applied.Add($item)', "$applied.Add($item)\n        if ($applied.Count -eq 2) { throw 'Injected test write failure' }"));
r=run(rollback); assert.equal(r.status,1); sameFiles(rollback,f => f.beforeBytes===null ? null : Buffer.from(f.beforeBytes,'base64')); pass('mid-apply failure rolls back already-written files');
const reparse = fixture('reparse');
const originalDirectory = path.join(reparse,'tamar-front','src'); const linkedDirectory = path.join(output,'owned-junction-target');
fs.renameSync(originalDirectory,linkedDirectory); fs.symlinkSync(linkedDirectory,originalDirectory,'junction');
const linkedSnapshot = fs.readFileSync(path.join(linkedDirectory,'app','AppRoutes.jsx'));
r=run(reparse); assert.equal(r.status,1); assert.deepEqual(fs.readFileSync(path.join(linkedDirectory,'app','AppRoutes.jsx')),linkedSnapshot); pass('junction/reparse path is refused before source writes');
const resultFile = path.join(root,'artifacts/remaining-audit/installer-results.json');
fs.mkdirSync(path.dirname(resultFile),{recursive:true}); fs.writeFileSync(resultFile,JSON.stringify({ powershell:'Windows PowerShell 5.1', fixture:output, cases:results },null,2));
console.log('Evidence: '+resultFile);
