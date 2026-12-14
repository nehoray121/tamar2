const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict'), crypto = require('node:crypto'), { spawnSync } = require('node:child_process');
const root = path.resolve(__dirname, '..'), evidence = path.join(root, 'artifacts/historical-required-fields');
const payload = JSON.parse(fs.readFileSync(path.join(evidence, 'installer-payload.json')));
const baseline = JSON.parse(fs.readFileSync(path.join(evidence, 'baseline-results.json'))).target;
const fixture = fs.mkdtempSync(path.join(evidence, 'installer-fixture-'));
for (const directory of ['tamar-front', 'tamar-server']) {
    fs.cpSync(path.join(baseline, directory), path.join(fixture, directory), { recursive: true, filter: file => !file.includes('node_modules') });
    fs.symlinkSync(path.join(root, directory, 'node_modules'), path.join(fixture, directory, 'node_modules'), 'junction');
}
for (const file of JSON.parse(fs.readFileSync(path.join(evidence, 'original-files.json')))) fs.copyFileSync(path.join(evidence, 'before', file), path.join(fixture, file));
// Remove only feature-owned additions from this fresh fixture (never source/data).
for (const [file, { kind }] of Object.entries(payload.files)) if (kind === 'owned' && fs.existsSync(path.join(fixture, file))) fs.unlinkSync(path.join(fixture, file));
const service = path.join(fixture, 'tamar-server/src/modules/tickets/services/TicketService.js');
fs.appendFileSync(service, '\n// unrelated local customization must survive\n');
// Demonstrate replacement of a structurally recognizable but divergent old block.
const typed = path.join(fixture, 'tamar-server/src/modules/tickets/domain/typedFieldValidation.js');
fs.writeFileSync(typed, fs.readFileSync(typed, 'utf8').replace('function validateTypedValues(fields, incoming = {}, previous, context) {', 'function validateTypedValues(fields, incoming = {}, previous, context) {\n    // Site-specific old validation block.\n'));
const formFile = path.join(fixture, 'tamar-front/src/features/inquiries/layout/InquiryFormField.jsx');
fs.writeFileSync(formFile, fs.readFileSync(formFile, 'utf8').replace("field.id === 'customerEmail'", 'field.id=== "customerEmail"').replace("field.type === 'checkboxes'", 'field.type=== "checkboxes"'));
const sha = file => fs.existsSync(file) ? crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex') : null;
const snapshot = () => Object.fromEntries(Object.keys(payload.files).map(file => [file, sha(path.join(fixture, file))]));
const original = snapshot(), reports = [];
const run = (label, args = [], success = true) => {
    const result = spawnSync('pwsh', ['-NoProfile', '-File', path.join(root, 'Repair-Tamar-Historical-Required-Fields.ps1'), '-ProjectPath', fixture, ...args], { windowsHide: true, encoding: 'utf8', maxBuffer: 10 * 1024 * 1024 });
    fs.writeFileSync(path.join(evidence, 'installer-' + label + '.log'), (result.stdout || '') + (result.stderr || ''));
    assert.equal(result.status === 0, success, label + ': ' + result.stdout + result.stderr);
    reports.push({ label, status: result.status, expectedSuccess: success });
    return result;
};
run('apply');
assert.match(fs.readFileSync(service, 'utf8'), /unrelated local customization must survive/);
assert.doesNotMatch(fs.readFileSync(typed, 'utf8'), /Site-specific old validation block/);
const first = snapshot();
const backupRoot = path.join(fixture, '.tamar-historical-required-backups');
const backup = fs.readdirSync(backupRoot, { withFileTypes: true }).filter(e => e.isDirectory()).map(e => path.join(backupRoot, e.name))[0];
run('idempotent'); assert.deepEqual(snapshot(), first);
run('restore', ['-RestoreFrom', backup]); assert.deepEqual(snapshot(), original);
// Unknown method: preflight stops before any other file is changed.
fs.writeFileSync(service, fs.readFileSync(service, 'utf8').replace('async update(userId, ticketId, expectedVersion, updates)', 'async renamedUpdate(userId, ticketId, expectedVersion, updates)'));
const unknown = snapshot(); run('unknown-structure', [], false); assert.deepEqual(snapshot(), unknown);
fs.writeFileSync(service, fs.readFileSync(service, 'utf8').replace('async renamedUpdate(userId, ticketId, expectedVersion, updates)', 'async update(userId, ticketId, expectedVersion, updates)'));
assert.deepEqual(snapshot(), original);
// A missing non-patched runtime dependency makes post-install tests fail.
// Every applied file, including newly created files, must then be rolled back.
const dependency = path.join(fixture, 'tamar-server/src/modules/tickets/domain/dependentFieldValidation.js');
const dependencyBytes = fs.readFileSync(dependency);
fs.unlinkSync(dependency);
run('automatic-rollback', [], false); assert.deepEqual(snapshot(), original);
fs.writeFileSync(dependency, dependencyBytes);
// Layout discovery works with renamed front/backend directories.
fs.renameSync(path.join(fixture, 'tamar-front'), path.join(fixture, 'client'));
fs.renameSync(path.join(fixture, 'tamar-server'), path.join(fixture, 'api'));
run('renamed-layout');
fs.writeFileSync(path.join(evidence, 'installer-tests.json'), JSON.stringify({ fixture, passed: reports.length, reports }, null, 2));
console.log(JSON.stringify({ passed: reports.length, fixture }));
