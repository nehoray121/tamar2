const { defineConfig } = require('@playwright/test');
const path = require('node:path');
const original = require('../system-users-acceptance/browser.config.cjs');
module.exports = defineConfig({ ...original, testMatch: [...original.testMatch, /user-audit-remediation\/.*\.spec\.cjs$/],
  workers: 1, retries: 0, globalTimeout: 7200000,
  reporter: [['list'], [path.resolve(__dirname, '../system-e2e-remediation/reporter.cjs')]] });
