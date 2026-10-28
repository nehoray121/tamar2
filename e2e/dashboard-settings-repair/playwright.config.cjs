const path = require('node:path');
const { defineConfig } = require('@playwright/test');
const output = require('./output.cjs');
// Playwright cleans its outputDir before each run; keep each run's evidence separately.
const runOutput = path.join(output, 'browser-' + new Date().toISOString().replace(/[:.]/g, '-'));
module.exports = defineConfig({ testDir: __dirname, testMatch: 'repair.spec.cjs', workers: 1, fullyParallel: false, retries: 0, timeout: 60000, expect: { timeout: 15000 }, reporter: [['list'], ['json', { outputFile: path.join(runOutput, 'results.json') }]], outputDir: path.join(runOutput, 'failures'), use: { channel: 'chrome', headless: true, trace: 'retain-on-failure', screenshot: 'only-on-failure' } });
