'use strict';
const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto'), zlib = require('node:zlib');
const root = path.resolve(__dirname, '../..');
const frozen = path.join(root, 'artifacts/full-authentication-20261124/integrated-candidate');
const sourceRoot = fs.existsSync(path.join(frozen, 'tamar-front/src/store/session.store.js')) ? frozen : root;
const output = path.join(root, 'artifacts/full-authentication-20261124/delivery');
fs.mkdirSync(output, { recursive: true });
const sha = data => crypto.createHash('sha256').update(data).digest('hex');
const hashes = bytes => [...new Set([bytes, Buffer.from(bytes.toString('utf8').replace(/\r\n/g, '\n')), Buffer.from(bytes.toString('utf8').replace(/\r?\n/g, '\r\n'))].map(sha))];
const files = [
    'tamar-front/src/features/auth/startupRetry.js',
    'tamar-front/src/features/auth/sharepoint/sharePointCurrentUser.js',
    'tamar-front/src/features/tickets/boards/api/boardApiErrors.js',
    'tamar-front/src/store/session.store.js',
    'tamar-front/tests/startupRetry.test.js',
    'tamar-front/src/features/auth/__tests__/organizationalSessionInvalidation.test.js',
    'tamar-front/src/features/rooms/__tests__/environmentRoomNavigation.test.js'
];
const dependencies = [
    'tamar-front/package.json', 'tamar-server/package.json',
    'tamar-front/src/features/auth/organizationalAuthentication.js',
    'tamar-front/src/features/auth/runtimeAuthentication.js',
    'tamar-front/src/features/tickets/boards/realtime/boardSocket.js',
    'tamar-front/src/features/tickets/boards/realtime/localTransferResolution.js',
    'tamar-front/src/features/settings/services/settingsNavigationGuard.js',
    'tamar-front/src/features/rooms/services/runtimeOrganizationApi.js',
    'tamar-front/src/features/rooms/services/hierarchyAutoEntry.js',
    'tamar-front/src/features/auth/applicationAccess.js',
    'tamar-front/src/app/routing/tamarNavigation.js',
    'tamar-front/src/utils/userIdentifier.js',
    'tamar-front/src/features/tickets/boards/api/authenticatedHttpClient.js',
    'tamar-server/src/shared/auth/PersonalNumberIdentityService.js'
];
const payload = { files: files.map(file => {
    const bytes = fs.readFileSync(path.join(sourceRoot, file));
    const original = fs.readFileSync(path.join(root, 'artifacts/full-authentication-20261124/baseline', file));
    const destination = path.join(output, 'files', file);
    fs.mkdirSync(path.dirname(destination), { recursive: true }); fs.writeFileSync(destination, bytes);
    return { path: file, kind: /__tests__|\/tests\//.test(file) ? 'unit-test' : 'application', sha256: sha(bytes), content: bytes.toString('base64'), allowedHashes: hashes(original) };
}), dependencies: dependencies.map(file => ({ path: file, hashes: hashes(fs.readFileSync(path.join(sourceRoot, file))) })) };
const compressed = zlib.gzipSync(Buffer.from(JSON.stringify(payload)), { level: 9, mtime: 0 });
const script = fs.readFileSync(path.join(__dirname, 'installer.template.ps1'), 'utf8')
    .replace('__PAYLOAD__', compressed.toString('base64').match(/.{1,100}/g).join('\n')).replace('__PAYLOAD_HASH__', sha(compressed)).replace(/\r?\n/g, '\r\n');
if (/[^\x00-\x7f]/.test(script)) throw Error('Installer must be ASCII');
for (const name of ['Repair-Tamar-Full-Login-OVERWRITE.ps1', 'Repair-Tamar-Full-Authentication-OVERWRITE.ps1']) {
    fs.writeFileSync(path.join(root, name), script); fs.writeFileSync(path.join(output, name), script);
}
fs.writeFileSync(path.join(output, 'manifest.json'), JSON.stringify({ generatedAt: new Date().toISOString(), files: payload.files.map(({ content, ...file }) => file), dependencies: payload.dependencies, scriptSha256: sha(Buffer.from(script)) }, null, 2));
console.log(JSON.stringify({ output, scriptBytes: Buffer.byteLength(script), files: files.length }));
