const fs = require('node:fs');
const path = require('node:path');
module.exports = function verifyOwnership(audit, runtime) {
  const owner = JSON.parse(fs.readFileSync(path.join(runtime.temporary, 'owner.json')));
  const expected = { mongo: 38323, auth: 38324, backend: 38325, frontend: 38326, preview: 38327 };
  if (owner.runId !== audit.runId || owner.pid !== runtime.pid || runtime.runId !== audit.runId
      || runtime.origin !== 'http://127.0.0.1:38326'
      || runtime.uri !== `mongodb://127.0.0.1:38323/?replicaSet=remediation_${audit.runId.replaceAll('-', '')}&directConnection=true`
      || Object.entries(expected).some(([key, value]) => owner.ports[key] !== value || runtime.ports[key] !== value)
      || !path.basename(runtime.temporary).startsWith('tamar-full-acceptance-')) throw Error('Full acceptance runtime ownership mismatch');
  return owner;
};
