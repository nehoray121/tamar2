'use strict';
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
if (process.versions.node !== '20.11.1') {
    console.error(`Compatibility verification requires genuine Node.js 20.11.1; found ${process.version}`);
    process.exit(1);
}
const root = path.resolve(__dirname, '..');
// Unit suites plus loopback-only transport fixtures; no database integration suites.
const files = fs.readdirSync(path.join(root, 'tests')).filter(name =>
    /\.unit\.test\.(?:js|cjs)$/.test(name) || [
        'sla-core.v1.test.cjs', 'phase2a-role-policy.test.js',
        'customer-notification-delivery.smtp.test.js', 'customer-email-design.smtp.test.js',
        'customer-email-preview.http.test.js', 'node20-runtime.test.cjs', 'phase5r-commonjs-routes.test.js'
    ].includes(name)).sort().map(name => `tests/${name}`);
const env = { ...process.env, NODE_ENV: 'test', CUSTOMER_EMAIL_MODE: 'disabled' };
for (const name of ['MONGODB_URI', 'TEST_MONGODB_URI', 'TAMAR_TEST_OWNERSHIP', 'NODE_OPTIONS']) delete env[name];
console.log(JSON.stringify({ node: process.version, executable: process.execPath, database: 'forbidden', files }));
const result = spawnSync(process.execPath, [
    '--require', './tests/helpers/no-database.cjs', '--test', '--test-concurrency=1', ...files
], { cwd: root, env, stdio: 'inherit', timeout: 180000 });
if (result.error) console.error(result.error.message);
process.exitCode = result.status ?? 1;
