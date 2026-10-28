const { defineConfig } = require('@playwright/test');
module.exports = defineConfig({
    testDir: './e2e/field-editor', testMatch: 'field-editor.spec.cjs', timeout: 30000, workers: 1,
    outputDir: './artifacts/field-editor/test-results',
    reporter: [['list'], ['json', { outputFile: './artifacts/field-editor/results.json' }]],
    use: { baseURL: 'http://127.0.0.1:35223', channel: 'chrome', headless: true, viewport: { width: 1600, height: 900 }, screenshot: 'only-on-failure', trace: 'retain-on-failure' },
    webServer: { command: 'node tamar-front/node_modules/vite/bin/vite.js tamar-front --config e2e/field-editor/vite.config.js --port 35223 --strictPort', url: 'http://127.0.0.1:35223', reuseExistingServer: false, timeout: 30000 }
});
