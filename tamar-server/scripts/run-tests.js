const { spawn } = require('node:child_process');

const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
// The deployment runtime probe deliberately asserts exactly Node 20.11.1.
// Keep it in test:node20, so ordinary tests also run on other supported Node versions.
const dedicatedRuntimeTests = new Set(['node20-runtime.test.cjs']);
// These protocol-era suites are retained as historical acceptance evidence.
// Current delivery tests inject the external integration and open no mail socket.
const retiredMailTests = new Set([
    'customer-email-design.smtp.test.js',
    'customer-notification-delivery.smtp.test.js',
    'customer-notification-delivery.unit.test.js',
    'customer-notification-integration.test.js',
    'customer-notification-storage-review.test.js',
    'customer-notification-unknown-review.test.js'
]);
// Discover current general test entry points, including .cjs suites.
const discover = directory => fs.readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
    const file = path.join(directory, entry.name);
    if (entry.isDirectory()) return entry.name === 'helpers' ? [] : discover(file);
    return /\.test\.(?:js|cjs)$/.test(entry.name) && !dedicatedRuntimeTests.has(entry.name) && !retiredMailTests.has(entry.name) ? [file] : [];
});
const testFiles = discover(path.join(root, 'tests')).sort();
if (process.argv.includes('--list')) {
    console.log(JSON.stringify(testFiles.map(file => path.relative(root, file).replaceAll('\\', '/')), null, 2));
    process.exit(0);
}

console.log('Exact Node 20.11.1 runtime coverage runs separately with npm run test:node20.');

const child = spawn(process.execPath, [
    '--test',
    '--test-concurrency=1',
    ...testFiles
], {
    cwd: root,
    env: { ...process.env, NODE_ENV: 'test' },
    stdio: 'inherit'
});

child.once('error', (error) => {
    console.error(`Unable to start test runner: ${error.message}`);
    process.exitCode = 1;
});

child.once('exit', (code, signal) => {
    if (signal) {
        console.error(`Test runner terminated by signal ${signal}`);
        process.exitCode = 1;
        return;
    }
    process.exitCode = code ?? 1;
});
