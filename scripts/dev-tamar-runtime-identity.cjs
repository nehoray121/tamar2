// Development supervisor attestation only. Record the bytes actually passed to
// Node's CommonJS compiler; never evaluate application exports or read secrets.
const Module = require('node:module');
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');

if (typeof process.send === 'function') {
    const root = process.cwd();
    const compiled = new Map();
    const packages = new Map();
    const digest = (value) => createHash('sha256').update(value).digest('hex');
    const originalCompile = Module.prototype._compile;
    Module.prototype._compile = function (content, filename) {
        const hash = digest(content);
        const result = originalCompile.apply(this, arguments);
        const relative = path.relative(root, filename);
        if (!relative.startsWith('..') && !path.isAbsolute(relative)) {
            const marker = `${path.sep}node_modules${path.sep}`;
            const offset = filename.lastIndexOf(marker);
            if (offset < 0) compiled.set(relative.replaceAll('\\', '/'), hash);
            else {
                const suffix = filename.slice(offset + marker.length).split(path.sep);
                const count = suffix[0].startsWith('@') ? 2 : 1;
                const packageRoot = filename.slice(0, offset + marker.length) + suffix.slice(0, count).join(path.sep);
                if (!packages.has(packageRoot)) {
                    try {
                        const source = fs.readFileSync(path.join(packageRoot, 'package.json'), 'utf8');
                        const manifest = JSON.parse(source);
                        packages.set(packageRoot, { name: manifest.name, version: manifest.version, root: packageRoot, manifestSha256: digest(source), compiledEntry: filename, compiledEntrySha256: hash });
                    } catch { /* Optional identity metadata cannot change module semantics. */ }
                }
            }
        }
        return result;
    };
    let previous = '';
    const attest = () => {
        const sourceModules = [...compiled].sort(([a], [b]) => a.localeCompare(b)).map(([file, sha256]) => ({ file, sha256 }));
        const dependencies = [...packages.values()].sort((a, b) => a.root.localeCompare(b.root));
        const fingerprint = digest(JSON.stringify({ sourceModules, dependencies }));
        if (fingerprint === previous || !process.connected) return;
        previous = fingerprint;
        process.send({ type: 'system:runtime-identity', identity: { nodeVersion: process.version, executable: process.execPath, processId: process.pid, root, fingerprint, sourceModules, dependencies, scope: 'Successfully compiled CommonJS modules; ESM modules are not captured' } }, () => {});
    };
    // Outbound only: the application's one-shot shutdown-message listener must
    // not be consumed by a diagnostic request. Later imports produce new proofs.
    setImmediate(attest);
    setInterval(attest, 30_000).unref();
}
