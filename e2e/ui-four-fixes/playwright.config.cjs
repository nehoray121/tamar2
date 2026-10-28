const path = require('node:path');
const { defineConfig } = require('@playwright/test');
if (!process.env.TAMAR_REPAIR_OUTPUT) throw Error('TAMAR_REPAIR_OUTPUT is required');
const output = process.env.TAMAR_REPAIR_OUTPUT;
module.exports = defineConfig({
  testDir: __dirname, testMatch: 'acceptance.spec.cjs', workers: 1, retries: 0,
  timeout: 90000, expect: { timeout: 15000 },
  use: { channel: 'chrome', headless: true, trace: 'retain-on-failure' },
  outputDir: path.join(output, 'test-results'),
  reporter: [['list'], ['json', { outputFile: path.join(output, 'results.json') }]],
});
