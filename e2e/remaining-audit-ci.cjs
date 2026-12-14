'use strict';
// One reproducible local CI entry point; every DB run owns a new loopback replica.
const { spawnSync } = require('node:child_process');
const path = require('node:path'), fs = require('node:fs');
const root = path.resolve(__dirname, '..');
const output = path.join(root, 'artifacts/remaining-audit-ci', new Date().toISOString().replace(/[:.]/g, '-'));
fs.mkdirSync(output, { recursive: true });
const steps = [
    ['frontend', ['tamar-front/scripts/run-tests.cjs']],
    ['backend', ['e2e/itzi/run-isolated.cjs', '--', 'tamar-server/scripts/run-tests.js']],
    ['production-browser', ['e2e/itzi/run-isolated.cjs', '--', 'e2e/remaining-audit.cjs']],
    ['hashrouter', ['e2e/itzi/run-isolated.cjs', '--', 'e2e/hashrouter.cjs']],
    ['mutation', ['e2e/itzi/run-isolated.cjs', '--', 'e2e/remaining-audit.cjs', '--mutation']],
    ['indexes-plan-only', ['tamar-server/scripts/ticket-query-indexes.js']],
    ['repair-script', ['scripts/remaining-audit/test-installer.cjs']]
];
const results = [];
for (const [name, args] of steps) {
    console.log('RUN ' + name);
    const log = fs.openSync(path.join(output, name + '.log'), 'w');
    const result = spawnSync(process.execPath, args, { cwd: root, windowsHide: true,
        env: { ...process.env, TAMAR_ITZI_ARTIFACT_ROOT: path.relative(root, path.join(output, name)).replaceAll('\\', '/') }, stdio: ['ignore', log, log] });
    fs.closeSync(log);
    results.push({ name, status: result.status === 0 ? 'PASS' : 'FAIL', code: result.status, error: result.error?.message });
    console.log(results.at(-1));
}
fs.writeFileSync(path.join(output, 'results.json'), JSON.stringify(results, null, 2));
console.log('Evidence: ' + output);
process.exitCode = results.some(row => row.status !== 'PASS') ? 1 : 0;
