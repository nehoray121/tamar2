const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const root = path.resolve(__dirname, '../..');
const run = JSON.parse(fs.readFileSync(path.join(root, 'artifacts/plaintext-personal-number/active-run.json')));
const destination = path.join(run.output, 'private/candidate');
if (fs.existsSync(destination)) throw Error('Candidate already frozen; never overwrite an acceptance candidate');
const roots = ['tamar-front', 'tamar-server/src', 'tamar-server/scripts', 'tamar-server/tests', 'tamar-server/docs', 'scripts', 'e2e', 'tests', 'docs'];
function walk(directory) {
    return fs.readdirSync(path.join(root, directory), { withFileTypes: true }).flatMap(entry => {
        const file = path.join(directory, entry.name);
        if (entry.isDirectory()) return /^(node_modules|dist|.vite|__pycache__|test-results|playwright-report)$/.test(entry.name) ? [] : walk(file);
        return [file];
    });
}
const rootFiles = fs.readdirSync(root).filter(file => fs.statSync(path.join(root, file)).isFile() && /\.(?:json|js|cjs|html|css|md)$/.test(file));
const candidates = [...roots.flatMap(walk), ...rootFiles, 'tamar-server/package.json', 'tamar-server/package-lock.json', 'tamar-server/README.md'];
const files = [...new Set(candidates)].filter(file => fs.existsSync(path.join(root, file)) && !/(^|[/\\])(?:\.env[^/\\]*|active-run\.json|before-run\.json|storageState[^/\\]*|session-state[^/\\]*|[^/\\]+\.(?:pem|key|pyc))$/i.test(file)).sort();
const manifest = files.map(file => {
    const bytes = fs.readFileSync(path.join(root, file));
    const target = path.join(destination, file);
    fs.mkdirSync(path.dirname(target), { recursive: true }); fs.writeFileSync(target, bytes);
    return { path: file.replaceAll('\\', '/'), size: bytes.length, sha256: crypto.createHash('sha256').update(bytes).digest('hex') };
});
// Dependencies stay outside the copy and never enter the acceptance ZIP.
fs.symlinkSync(path.join(root, 'node_modules'), path.join(destination, 'node_modules'), 'junction');
fs.symlinkSync(path.join(root, 'tamar-server/node_modules'), path.join(destination, 'tamar-server/node_modules'), 'junction');
const candidateId = crypto.createHash('sha256').update(JSON.stringify(manifest)).digest('hex');
fs.writeFileSync(path.join(run.output, 'CANDIDATE.json'), JSON.stringify({ runId: run.runId, frozenAt: new Date().toISOString(), candidateId, path: destination, files: manifest }, null, 2));
console.log(JSON.stringify({ candidateId, destination, files: manifest.length }));

fs.symlinkSync(path.join(root, 'tamar-front/node_modules'), path.join(destination, 'tamar-front/node_modules'), 'junction');
