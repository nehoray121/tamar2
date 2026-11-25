'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const root = path.resolve(__dirname, '..');
function packageRelease(output) {
if (fs.existsSync(output)) throw new Error('Release output must be a new directory');
const frontend = path.join(output, 'frontend');
const backend = path.join(output, 'backend');
fs.mkdirSync(frontend, { recursive: true });
fs.mkdirSync(backend);
const copy = (source, destination) => {
    fs.mkdirSync(path.dirname(destination), { recursive: true });
    fs.cpSync(source, destination, { recursive: true, filter: file => !file.split(path.sep).includes('__tests__') });
};
for (const item of ['src', 'index.html', 'package.json', 'package-lock.json', 'vite.config.js', 'postcss.config.js', 'tailwind.config.js',
    'scripts/build-production.mjs', 'scripts/build-provenance.mjs']) {
    copy(path.join(root, 'tamar-front', item), path.join(frontend, item));
}
copy(path.join(root, 'deploy/frontend'), path.join(frontend, 'deploy/frontend'));
if (fs.existsSync(path.join(root, 'tamar-front/public'))) copy(path.join(root, 'tamar-front/public'), path.join(frontend, 'public'));
// Runtime source imports these two pure helper modules, including identity
// revocation paths. Do not bundle the local issuer, seed or reset entrypoints.
for (const item of ['src', 'package.json', 'package-lock.json', '.npmrc',
    'scripts/sla-worker.js', 'scripts/check-deployment.js', 'scripts/local-auth/identity.js', 'scripts/local-auth/persistentSessions.js',
    'scripts/migrate-itzi-v2.js', 'scripts/migrate-environment-ou.js', 'scripts/upgrade-itzi-field-visibility.js',
    'scripts/itzi-client-admin.js', 'scripts/fake-itzi-client.js']) {
    copy(path.join(root, 'tamar-server', item), path.join(backend, item));
}
const manifest = JSON.parse(fs.readFileSync(path.join(backend, 'package.json'), 'utf8'));
manifest.scripts = Object.fromEntries(Object.entries(manifest.scripts).filter(([name]) => ['start', 'start:sla', 'check:deployment'].includes(name)));
fs.writeFileSync(path.join(backend, 'package.json'), JSON.stringify(manifest, null, 2) + '\n');
copy(path.join(root, 'deploy/backend'), path.join(backend, 'deploy/backend'));
// Explicit, opt-in operator commands travel with the exact source they upgrade.
// Copying these files does not run a migration or grant an integration scope.
for (const name of ['itzi-configuration.md', 'itzi-openapi.json', 'itzi-example-request.json', 'itzi-client-handoff.md', 'itzi-operations-client-handoff.md']) {
    copy(path.join(root, 'docs', name), path.join(backend, 'docs', name));
}
for (const target of [frontend, backend]) {
    copy(path.join(root, 'docs/production-deployment.md'), path.join(target, 'DEPLOYMENT.md'));
    copy(path.join(root, 'ENV-GUIDE.md'), path.join(target, 'ENV-GUIDE.md'));
    for (const document of ['sharepoint-sso-frontend.md', 'sharepoint-sso-backend.md']) {
        copy(path.join(root, 'docs', document), path.join(target, document));
    }
    fs.writeFileSync(path.join(target, 'RELEASE-STATUS.txt'), 'REVIEW PACKAGE - NOT APPROVED FOR PRODUCTION. Final URLs, approved isolated MongoDB integration and real SharePoint/proxy/TLS acceptance remain outstanding. SharePoint personal-number mode accepts a client assertion: it does not prove caller identity or prevent selecting another account. Logout does not revoke future personal-number requests. Node.js 20 is EOL. Dependency audit status must be obtained from a fresh installation of these exact lockfiles and the matching release evidence; packaging does not run or certify an audit. No runtime or secrets are bundled.\n');
}
fs.writeFileSync(path.join(frontend, 'BUILD-REQUIRED.txt'), 'Production URLs are not supplied. Configure .env and run npm run build on the modern frontend host. This source package contains no deployment-ready dist.\n');
const files = [];
const walk = directory => {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
        const file = path.join(directory, entry.name);
        if (entry.isDirectory()) walk(file);
        else files.push({ path: path.relative(output, file).replaceAll('\\', '/'),
            sha256: crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex') });
    }
};
walk(output);
fs.writeFileSync(path.join(output, 'manifest.json'), JSON.stringify({ backendRuntime: '20.11.1',
    frontendRuntime: 'existing modern host', productionUrlsConfigured: false,
    bundledRuntime: false, nodeModulesBundled: false, files }, null, 2));
return output;
}
module.exports = { packageRelease };
if (require.main === module) {
    const stamp = new Date().toISOString().replace(/[-:.]/g, '');
    const output = process.argv[2] ? path.resolve(process.argv[2])
        : path.join(root, 'artifacts', 'node20-deployment', 'releases', stamp);
    console.log(packageRelease(output));
}
