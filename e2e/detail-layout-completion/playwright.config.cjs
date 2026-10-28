const path = require('node:path');
const { defineConfig } = require('@playwright/test');
if (!process.env.TAMAR_REPAIR_OUTPUT) throw Error('TAMAR_REPAIR_OUTPUT is required');
module.exports = defineConfig({
  testDir: __dirname, testMatch: 'acceptance.spec.cjs', workers: 1, retries: 0,
  timeout: 120000, expect: { timeout: 15000 },
  use: { channel: 'chrome', headless: true, actionTimeout:15000, trace: 'retain-on-failure' },
  outputDir: path.join(process.env.TAMAR_REPAIR_OUTPUT, 'detail-test-results'),
  reporter: [['list'], ['json', { outputFile: path.join(process.env.TAMAR_REPAIR_OUTPUT, 'detail-results.json') }]],
});
