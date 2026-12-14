const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto'), zlib = require('node:zlib');
const root = path.resolve(__dirname, '..'), baseline = path.join(root, 'artifacts/itzi-p0-contract/baseline');
const hash = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
const runtime = [
    'tamar-server/src/app.js', 'tamar-server/src/modules/itzi/validation.js', 'tamar-server/src/modules/itzi/credentialExpiry.js',
    'tamar-server/src/modules/itzi/models.js', 'tamar-server/src/modules/itzi/ItziService.js', 'tamar-server/src/modules/itzi/managedFields.js',
    'tamar-server/src/modules/itzi/http/itzi.routes.js', 'tamar-server/src/modules/itzi/http/externalErrorHandler.js',
    'tamar-server/src/modules/itzi/operations/OperationsAccessService.js', 'tamar-server/scripts/write-itzi-openapi.js',
    'tamar-server/scripts/itzi-p0-openapi.js', 'docs/itzi-openapi.json', 'tamar-front/src/features/itzi/api/itziApi.js',
    'tamar-front/src/features/superAdmin/components/ItziEnvironmentSettings.jsx'
];
const tests = [
    'e2e/itzi/fixture.cjs', 'e2e/itzi/run-p0-browser.cjs',
    ...['itzi-p0-contract.unit.test.cjs', 'itzi-p0-contract.integration.test.cjs', 'itzi-acceptance.integration.test.cjs',
        'itzi-ou.integration.test.cjs', 'itzi-on-behalf.integration.test.cjs', 'itzi-requester-close.integration.test.cjs',
        'operations-report-replacement-lifecycle.integration.test.cjs', 'itzi-on-behalf-response-contract.unit.test.cjs',
        'itzi-operations-clients.unit.test.cjs', 'itzi-process-recovery.integration.test.cjs'].map(file => 'tamar-server/tests/' + file)
];
const documentation = ['Tamar-ITZI-P0-Verification.he.txt'];
const entries = Object.entries({ runtime, tests, documentation }).flatMap(([Group, files]) => files.map(Path => {
    const bytes = fs.readFileSync(path.join(root, Path)), before = path.join(baseline, Path);
    return { Path, Group, Before: fs.existsSync(before) ? hash(fs.readFileSync(before)) : 'absent', After: hash(bytes), Content: bytes.toString('base64') };
}));
const bytes = Buffer.from(JSON.stringify(entries)), payload = zlib.gzipSync(bytes, { level: 9 }).toString('base64');
const template = fs.readFileSync(path.join(__dirname, 'itzi-p0-installer.template.ps1'), 'utf8');
const script = '\ufeff' + template.replace('__PAYLOAD__', payload).replace('__PAYLOAD_HASH__', hash(bytes)).replace(/\r?\n/g, '\r\n');
fs.writeFileSync(path.join(root, 'Repair-Tamar-ITZI-P0-Contract.ps1'), script);
fs.writeFileSync(path.join(root, 'Repair-Tamar-ITZI-P0-Contract.source.txt'), script);
fs.writeFileSync(path.join(root, 'artifacts/itzi-p0-contract/installation-manifest.json'), JSON.stringify(entries.map(({ Content, ...entry }) => entry), null, 2));
console.log(JSON.stringify({ files: entries.length, bytes: Buffer.byteLength(script), sha256: hash(Buffer.from(script)) }));
