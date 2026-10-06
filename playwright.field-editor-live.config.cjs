const { defineConfig } = require('@playwright/test');
module.exports = defineConfig({
    testDir: './e2e/field-editor', testMatch: 'live-acceptance.spec.cjs', workers: 1,
    timeout: 60000, fullyParallel: false, retries: 0,
    use: { baseURL: 'http://127.0.0.1:37226', channel: 'chrome', headless: true,
        viewport: { width: 1600, height: 900 }, trace: 'off', screenshot: 'only-on-failure' },
    outputDir: 'artifacts/field-editor/acceptance/test-results',
    reporter: [['list'], ['json', { outputFile: 'artifacts/field-editor/acceptance/live-results.json' }]]
});
