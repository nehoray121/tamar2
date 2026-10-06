const { defineConfig } = require('@playwright/test');
const fs = require('node:fs');
const path = require('node:path');
const run = JSON.parse(fs.readFileSync(process.env.TAMAR_E2E_RUN_POINTER || path.resolve('artifacts/final-plaintext-identity/active-run.json')));
module.exports = defineConfig({
    testDir: __dirname, testMatch: 'acceptance.spec.cjs', workers: 1, retries: 0,
    timeout: 90000, expect: { timeout: 15000 },
    outputDir: path.join(run.output, 'private/playwright-results'),
    reporter: [['line']],
    use: { channel: 'msedge', headless: true, actionTimeout: 12000, viewport: { width: 1440, height: 1050 },
        trace: 'off', video: 'off', screenshot: 'off' }
});
