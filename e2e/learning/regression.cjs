const fs = require('node:fs'), path = require('node:path');
const { spawn } = require('node:child_process');
const output = path.resolve(process.env.TAMAR_LEARNING_OUTPUT || 'artifacts/guided-tour-20261031');
const files = [
    'phase2b-authentication.unit.test.js', 'phase3a-authorization.integration.test.js',
    'organization-hierarchy-http.integration.test.js', 'p1-settings-bootstrap.integration.test.js',
    'multi-db-independent-factory.integration.test.js', 'global-admin-authorization.unit.test.cjs',
    'phase7av-ticket-messages-contract.test.js', 'learning-catalog.unit.test.cjs', 'five-folder-architecture.unit.test.cjs',
    'multi-db-identity.integration.test.cjs', 'customer-email-version-storage.unit.test.js',
    'customer-notification-delivery.unit.test.js', 'environment-admin-access-request.unit.test.js'
];
(async () => {
    const runtime = await require('./runtime.cjs')(output);
    try {
        const log = fs.createWriteStream(path.join(output, 'server-regressions.log'));
        const child = spawn(process.execPath, ['--test', '--test-concurrency=1', ...files.map(file => 'tamar-server/tests/' + file)], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env } });
        child.stdout.pipe(log); child.stderr.pipe(log);
        const code = await new Promise((resolve, reject) => { child.once('error', reject); child.once('exit', resolve); });
        log.end(); console.log('Server regressions exit: ' + code); process.exitCode = code;
    } finally { await runtime.close(); }
})().catch(error => { console.error(error.stack); process.exitCode = 1; });
