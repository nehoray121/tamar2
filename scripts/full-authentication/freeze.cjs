'use strict';
const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto');
const root = path.resolve(__dirname, '../..');
const snapshotName = process.env.TAMAR_AUTH_SNAPSHOT_NAME || 'frozen-candidate';
if (!/^[a-z][a-z0-9-]+$/.test(snapshotName)) throw Error('Invalid snapshot name');
const destination = path.join(root, 'artifacts/full-authentication-20261124', snapshotName);
const directories = ['tamar-front/src', 'tamar-front/tests', 'tamar-front/scripts', 'tamar-front/public',
    'tamar-server/src', 'tamar-server/tests', 'tamar-server/scripts', 'tamar-server/docs', 'scripts',
    'e2e/itzi', 'e2e/customer-email-notifications', 'e2e/system-e2e-remediation', 'e2e/responsive-viewport/font-assets', 'tests'];
const individual = ['package.json','package-lock.json','README.md','tamar-front/package.json','tamar-front/package-lock.json',
    'tamar-front/index.html','tamar-front/vite.config.js','tamar-front/tailwind.config.cjs','tamar-front/postcss.config.cjs',
    'tamar-front/tailwind.config.js','tamar-front/postcss.config.js',
    'tamar-server/package.json','tamar-server/package-lock.json'];
for (const file of fs.readdirSync(path.join(root, 'docs'))) if (/\.(json|md|txt|yaml|yml)$/.test(file)) individual.push('docs/'+file);
const sha = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
function files(directory) {
    if (!fs.existsSync(path.join(root, directory))) return [];
    return fs.readdirSync(path.join(root, directory), { withFileTypes: true }).flatMap(entry => {
        const file = directory + '/' + entry.name;
        if (entry.isSymbolicLink()) throw Error('Unexpected source reparse point: ' + file);
        if (entry.isDirectory()) return entry.name === 'node_modules' || entry.name === '__pycache__' ? [] : files(file);
        return [file];
    });
}
async function main() {
    fs.mkdirSync(destination, { recursive: true });
    for (let attempt = 1; attempt <= 5; attempt++) {
        const sources = [...new Set([...directories.flatMap(files), ...individual.filter(file => fs.existsSync(path.join(root,file)))])].sort();
        const records = [];
        for (const file of sources) {
            const bytes = fs.readFileSync(path.join(root,file));
            const target = path.join(destination,file);
            fs.mkdirSync(path.dirname(target), { recursive: true }); fs.writeFileSync(target, bytes);
            records.push({ path: file, sha256: sha(bytes), bytes: bytes.length });
        }
        const changed = records.filter(row => sha(fs.readFileSync(path.join(root,row.path))) !== row.sha256);
        if (changed.length) { if (attempt === 5) throw Error('Concurrent edits prevented a consistent snapshot'); continue; }
        for (const directory of ['node_modules','tamar-front/node_modules','tamar-server/node_modules']) {
            const target = path.join(destination,directory);
            if (!fs.existsSync(target)) fs.symlinkSync(path.join(root,directory),target,'junction');
        }
        const receipt = { at: new Date().toISOString(), sourceRoot: root, frozenRoot: destination, attempt,
            immutableSourceDigest: sha(Buffer.from(JSON.stringify(records))), files: records,
            dependencies: 'Existing installed modules are reused by junction; no dependency changes or downloads.' };
        fs.writeFileSync(path.join(root,'artifacts/full-authentication-20261124',snapshotName+'.json'), JSON.stringify(receipt,null,2));
        console.log(JSON.stringify({ destination, files: records.length, digest: receipt.immutableSourceDigest }));
        return;
    }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
