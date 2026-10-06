const fs = require('node:fs');
const path = require('node:path');
const pointer = JSON.parse(fs.readFileSync(process.env.TAMAR_E2E_RUN_POINTER || path.join(__dirname, 'active-run.json')));
const runtime = JSON.parse(fs.readFileSync(path.join(pointer.output, 'private/runtime.json')));
const owner = JSON.parse(fs.readFileSync(path.join(runtime.temporary, 'owner.json')));
if (owner.runId !== pointer.runId || runtime.runId !== pointer.runId || owner.pid !== runtime.pid) throw Error('Owned runtime mismatch');
const sanitize = value => String(value).replace(/Bearer\s+\S+/gi, 'Bearer [REDACTED]').replace(/eyJ[\w-]+\.[\w-]+\.[\w-]+/g, '[REDACTED_TOKEN]').replace(/\b[a-f0-9]{64}\b/gi, '[REDACTED_POTENTIAL_IDENTITY_HASH]').replace(/\b\d{7,10}\b/g, '[SYNTHETIC_IDENTIFIER]');
fs.mkdirSync(path.join(pointer.output, 'logs'), { recursive: true });
for (const name of ['backend', 'auth', 'seed', 'frontend', 'sla-worker']) {
  const source = path.join(runtime.temporary, `${name}.log`);
  if (fs.existsSync(source)) fs.writeFileSync(path.join(pointer.output, 'logs', `${name}-${Date.now()}.log`), sanitize(fs.readFileSync(source, 'utf8')));
}
console.log(JSON.stringify({ runId: runtime.runId, sanitizedLogsCollected: true, excluded: ['Mongo raw logs', 'database files', 'session state', 'runtime environment secrets'] }));
