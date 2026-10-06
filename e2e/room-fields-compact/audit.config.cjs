const { defineConfig } = require('@playwright/test');
module.exports = defineConfig({ testDir: __dirname, testMatch: /compact\.spec\.cjs$/, workers: 1, retries: 0, timeout: 120000,
  expect: { timeout: 12000 }, use: { channel: 'chrome', headless: true, viewport: { width: 2048, height: 1088 } }, reporter: [['list']] });
