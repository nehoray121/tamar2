const { defineConfig } = require('@playwright/test');
module.exports = defineConfig({
    testDir: './e2e/field-input-audit', testMatch: /(?:live|live-acceptance)\.spec\.cjs/, workers: 1, timeout: 60000,
    use: { baseURL: 'http://127.0.0.1:37226', channel: 'chrome', headless: true, viewport: { width: 1600, height: 900 }, trace: 'off', screenshot: 'only-on-failure' },
    outputDir: 'artifacts/field-input-audit/live-test-results',
    reporter: [['list'], ['json', { outputFile: 'artifacts/field-input-audit/live-results.json' }]]
});
