'use strict';
// Read-only content snapshot for the exact application/test sources of a run.
const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto');
const { execFileSync } = require('node:child_process');
const root = path.resolve(__dirname, '../..');
const sha = value => crypto.createHash('sha256').update(value).digest('hex');
function sourceSnapshot() {
    const files = [];
    function visit(relative) {
        const file = path.join(root, relative); if (!fs.existsSync(file)) return;
        const stat = fs.lstatSync(file); if (stat.isSymbolicLink()) throw Error('Unexpected source symlink: ' + relative);
        if (stat.isDirectory()) for (const name of fs.readdirSync(file).sort()) visit(relative + '/' + name);
        else if (stat.isFile()) files.push({ path: relative, bytes: stat.size, sha256: sha(fs.readFileSync(file)) });
    }
    for (const entry of ['tamar-front/src', 'tamar-front/tests', 'tamar-server/src', 'tamar-server/tests', 'e2e/itzi',
        'e2e/customer-email-notifications', 'e2e/system-e2e-remediation/mongo-ownership.cjs',
        'scripts/verify-real-data-integration.cjs', 'scripts/frontend-dependencies.cjs',
        'docs/itzi-openapi.json', 'docs/itzi-example-request.json']) visit(entry);
    for (const directory of ['', 'tamar-front/', 'tamar-server/']) for (const filename of ['package.json', 'package-lock.json', 'vite.config.js']) visit(directory + filename);
    for (const filename of fs.readdirSync(path.join(root, 'tamar-server/scripts')).filter(name => name.includes('itzi'))) visit('tamar-server/scripts/' + filename);
    files.sort((a, b) => a.path.localeCompare(b.path, 'en'));
    return { capturedAt: new Date().toISOString(), gitHead: execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim(),
        sourceDigest: sha(JSON.stringify(files)), runtime: { node: process.version, platform: process.platform }, files };
}
module.exports = { sourceSnapshot };
