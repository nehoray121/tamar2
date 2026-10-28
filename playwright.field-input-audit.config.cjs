const { defineConfig } = require('@playwright/test');
module.exports = defineConfig({
    testDir: './e2e/field-input-audit', testMatch: /(?:^|[\\/])(?:names|inputs|surfaces|search|acceptance|review)\.spec\.cjs$/, timeout: 45000, workers: 1,
    outputDir: './artifacts/field-input-audit/test-results',
    reporter: [['list'], ['json', { outputFile: './artifacts/field-input-audit/browser-results.json' }]],
    use: { baseURL: 'http://127.0.0.1:35225', channel: 'chrome', headless: true, viewport: { width: 1600, height: 900 }, screenshot: 'only-on-failure', trace: 'retain-on-failure' },
    webServer: { command: 'node tamar-front/node_modules/vite/bin/vite.js tamar-front --config e2e/field-editor/vite.config.js --port 35225 --strictPort', url: 'http://127.0.0.1:35225', reuseExistingServer: false, timeout: 30000 }
});
