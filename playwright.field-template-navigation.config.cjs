const { defineConfig } = require('@playwright/test');
const output = process.env.TEMPLATE_NAV_OUTPUT || 'artifacts/field-template-navigation-fix/20261004-template-nav';
module.exports = defineConfig({
    testDir: './e2e/field-template-navigation', testMatch: process.env.TEMPLATE_NAV_BASELINE ? 'baseline.spec.cjs' : 'navigation.spec.cjs',
    timeout: 45000, workers: 1, retries: 0,
    outputDir: `${output}/test-results`,
    reporter: [['list'], ['json', { outputFile: `${output}/${process.env.TEMPLATE_NAV_BASELINE ? 'before' : 'after'}-results.json` }]],
    use: { baseURL: 'http://127.0.0.1:35224', channel: 'chrome', headless: true, viewport: { width: 1600, height: 900 }, screenshot: 'only-on-failure', trace: 'retain-on-failure' },
    webServer: { command: 'node tamar-front/node_modules/vite/bin/vite.js tamar-front --config e2e/field-template-navigation/vite.config.js --port 35224 --strictPort', url: 'http://127.0.0.1:35224', reuseExistingServer: false, timeout: 30000 }
});
