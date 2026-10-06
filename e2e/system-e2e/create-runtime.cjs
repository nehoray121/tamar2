// Derive a new, inspectable test-only orchestrator. The existing harness stays read-only.
const fs = require('node:fs');
const path = require('node:path');
let source = fs.readFileSync(path.join(__dirname, '../field-editor/live-runtime.cjs'), 'utf8');
function replace(before, after) {
    if (source.split(before).length !== 2) throw Error(`Runtime source drift at ${before}`);
    source = source.replace(before, after);
}
replace("const output = path.join(root, 'artifacts/field-editor/acceptance');", "const audit = JSON.parse(fs.readFileSync(path.join(__dirname, 'active-run.json')));\nconst output = path.join(audit.output, 'private');");
replace('const ports = { mongo: 37223, auth: 37224, backend: 37225, frontend: 37226 };', 'const ports = { mongo: 38223, auth: 38224, backend: 38225, frontend: 38226, preview: 38227 };');
replace('const runId = randomUUID();', 'const runId = audit.runId;');
replace("'tamar-field-editor-acceptance-'", "'tamar-system-e2e-'");
replace('`editor_${runId.replaceAll(\'-\', \'\')}`', '`audit_${runId.replaceAll(\'-\', \'\')}`');
replace("CLIENT_ORIGINS: origin,", "CLIENT_ORIGINS: `${origin},http://127.0.0.1:${ports.preview}`,");
replace("LOCAL_AUTH_CLIENT_ORIGIN: origin,", "LOCAL_AUTH_CLIENT_ORIGIN: origin,");
replace("await waitHttp(`http://127.0.0.1:${ports.backend}/api/health`);", "await waitHttp(`http://127.0.0.1:${ports.backend}/api/health`);\n    start('sla-worker', process.execPath, ['tamar-server/scripts/sla-worker.js'], { ...env, LOG_LEVEL: 'info' });");
replace("const manifest = { runId, pid: process.pid, temporary, ports, uri, roomId: String(room._id), origin };", "const manifest = { runId, pid: process.pid, temporary, ports, uri, roomId: String(room._id), origin };\n    fs.writeFileSync(path.join(audit.output, 'ENVIRONMENT.json'), JSON.stringify({ runId, temporary, ports, pid: process.pid, origin, mongoUri: uri, database: 'tamar_dev', isolation: 'new empty owned mongod replica set; not regular development DB', localSeed: 'existing supported seed, without --reset', backgroundWorker: 'actual standalone worker; unchanged 300000ms cadence', externalIdentityProvider: false }, null, 2));");
replace('    // Data/session files are excluded from evidence; remove separately after ownership verification.', '    // Retain owned temporary storage. Never retry any previously blocked deletion.');
fs.writeFileSync(path.join(__dirname, 'runtime.cjs'), source);
console.log('New isolated orchestrator written; existing harness and production source unchanged.');
