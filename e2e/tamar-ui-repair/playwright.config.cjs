const path = require('node:path');
const { defineConfig } = require('@playwright/test');
const output = path.resolve(__dirname, '../../artifacts/tamar-ui-repair-20261101');
process.env.TAMAR_REPAIR_OUTPUT = output;
module.exports = defineConfig({ testDir: __dirname, testMatch: '*.spec.cjs', workers: 1,
  timeout: 90000, expect: { timeout: 15000 }, retries: 0,
  reporter: [['list'], ['json', { outputFile: path.join(output, 'browser-results.json') }]],
  outputDir: path.join(output, 'failures'),
  use: { channel: 'chrome', headless: true, locale: 'he-IL', screenshot: 'only-on-failure', trace: 'retain-on-failure' },
});
