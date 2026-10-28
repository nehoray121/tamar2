const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { execFileSync } = require('node:child_process');
const root = path.resolve(__dirname, '../..');
const sha = file => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const command = (exe, args) => execFileSync(exe, args, { cwd: root, encoding: 'utf8' }).trim();
const pointer = path.join(__dirname, 'active-run.json');
function sources() {
    return command('rg', ['--files', '--hidden', 'tamar-front/src', 'tamar-server/src', 'tamar-server/scripts', 'scripts', 'e2e', 'docs', 'tests', 'tamar-server/tests', 'tamar-server/docs', '-g', '!system-e2e/**', '-g', '!e2e/system-e2e/**']).split(/\r?\n/)
        .map(file => file.replaceAll('\\', '/')).filter(file => !file.startsWith('e2e/system-e2e/'))
        .concat(['package.json', 'package-lock.json', 'tamar-server/package.json', 'tamar-server/package-lock.json', 'tamar-front/vite.config.js', 'tamar-front/tailwind.config.js', 'tamar-front/postcss.config.js'].filter(file => fs.existsSync(file))).sort();
}
if (process.argv[2] === 'init') {
    if (fs.existsSync(pointer)) throw Error('Audit run already exists; resume it instead of replacing evidence.');
    const runId = new Date().toISOString().replace(/[-:.]/g, '') + '-' + crypto.randomUUID().slice(0, 8);
    const output = path.join(root, 'artifacts/system-e2e', runId);
    for (const folder of ['', 'PAGES', 'logs', 'screenshots', 'assertions', 'private', 'attempts']) fs.mkdirSync(path.join(output, folder), { recursive: true });
    const baseline = {
        runId, recordedAt: new Date().toISOString(), root,
        head: command('git', ['rev-parse', 'HEAD']), branch: command('git', ['branch', '--show-current']),
        dirtyInventory: command('git', ['status', '--porcelain=v1', '--untracked-files=all']).split(/\r?\n/),
        sourceHashes: Object.fromEntries(sources().map(file => [file, sha(file)])),
        node: process.version, platform: process.platform, architecture: process.arch,
        versions: Object.fromEntries(['vite', '@playwright/test', 'react', 'mongoose'].map(name => [name, require(path.join(root, name === 'mongoose' ? 'tamar-server/node_modules' : 'node_modules', name, 'package.json')).version])),
        productionReadOnly: true, existingTestsReadOnly: true,
        historicalEvidence: ['docs/field-input-audit.md', 'docs/central-field-editor-tabs-and-height.md', 'docs/central-field-editor-implementation.md'],
        baselineDefinition: 'Current disk contents including uncommitted/untracked application source; not HEAD.'
    };
    fs.writeFileSync(path.join(output, 'BASELINE.json'), JSON.stringify(baseline, null, 2));
    fs.writeFileSync(pointer, JSON.stringify({ runId, output }, null, 2));
    fs.writeFileSync(path.join(output, 'PROGRESS.md'), '# ביקורת מערכת Tamar — עבודה מתמשכת\n\nBaseline נקבע. המיפוי וההרצות נמשכים; אין קבלת מערכת. קוד ייצור ובדיקות קיימות לקריאה בלבד.\n');
    console.log(JSON.stringify({ runId, output, head: baseline.head, sourceFiles: Object.keys(baseline.sourceHashes).length, dirtyEntries: baseline.dirtyInventory.length }));
} else if (process.argv[2] === 'check') {
    const { output } = JSON.parse(fs.readFileSync(pointer));
    const baseline = JSON.parse(fs.readFileSync(path.join(output, 'BASELINE.json')));
    const changed = Object.entries(baseline.sourceHashes).filter(([file, hash]) => !fs.existsSync(file) || sha(file) !== hash).map(([file]) => file);
    const added = sources().filter(file => !Object.hasOwn(baseline.sourceHashes, file));
    const result = { checkedAt: new Date().toISOString(), head: command('git', ['rev-parse', 'HEAD']), changed, added, consistent: !changed.length && !added.length };
    fs.writeFileSync(path.join(output, 'CANDIDATE-CHECK.json'), JSON.stringify(result, null, 2));
    console.log(JSON.stringify(result)); if (!result.consistent) process.exitCode = 1;
} else throw Error('Use init or check');
