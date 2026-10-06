const { defineConfig } = require('@playwright/test');
const fs = require('node:fs');
const path = require('node:path');
const audit = JSON.parse(fs.readFileSync(process.env.TAMAR_E2E_RUN_POINTER || path.join(__dirname, 'active-run.json')));
module.exports = defineConfig({ testDir: __dirname, testMatch: /\.spec\.cjs$/, workers: 1, retries: 0, timeout: 60000, expect: { timeout: 12000 }, use: { channel: 'chrome', headless: true, viewport: { width: 1600, height: 900 }, actionTimeout: 15000, navigationTimeout: 30000, trace: 'off', video: 'off', screenshot: 'off' }, outputDir: path.join(audit.output, `private/playwright-${Date.now()}`), reporter: [['list']] });
