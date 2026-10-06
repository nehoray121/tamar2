const fs = require('node:fs');
const path = require('node:path');
const pointer = JSON.parse(fs.readFileSync(process.env.TAMAR_E2E_RUN_POINTER || path.join(__dirname, 'active-run.json')));
const runtime = JSON.parse(fs.readFileSync(path.join(pointer.output, 'private/runtime.json')));
const owner = JSON.parse(fs.readFileSync(path.join(runtime.temporary, 'owner.json')));
if (owner.runId !== pointer.runId || runtime.runId !== pointer.runId || owner.pid !== runtime.pid || runtime.ports.mongo !== 38623 || !path.basename(runtime.temporary).startsWith('tamar-userops-')) throw Error('Owned runtime mismatch; stop refused');
fs.writeFileSync(path.join(runtime.temporary, 'stop'), JSON.stringify({ runId: runtime.runId, requestedAt: new Date().toISOString() }));
console.log(JSON.stringify({ runId: runtime.runId, stopRequested: true, ownerPid: runtime.pid, note: 'The owning supervisor stops only its ChildProcess handles. No database/file deletion or process-name/port targeting.' }));
