const path = require('node:path');
const { defineConfig } = require('@playwright/test');
const evidence = path.resolve(process.env.TAMAR_EXCEL_OUTPUT || 'artifacts/dashboard-excel-integration-20261014');
process.env.TAMAR_RESPONSIVE_OUTPUT = evidence;
process.env.TAMAR_EXCEL_OUTPUT = evidence;
const port = Number(process.env.TAMAR_EXCEL_PORT || 5197);
if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error('Invalid XLSX fixture port');
process.env.TAMAR_FIXTURE_ORIGIN = `http://127.0.0.1:${port}`;
module.exports = defineConfig({
    testDir: './e2e/dashboard-excel-export', timeout: 90000, expect: { timeout: 20000 },
    workers: 1, retries: 0, forbidOnly: true,
    reporter: [['list'], ['json', { outputFile: path.join(evidence, 'browser-results.json') }]],
    outputDir: path.join(evidence, 'browser-test-results'),
    use: { channel: 'chrome', headless: true, locale: 'he-IL', viewport: { width: 1440, height: 1000 }, serviceWorkers: 'block', trace: 'retain-on-failure' },
    webServer: { command: 'node e2e/dashboard-excel-export/server.cjs', url: process.env.TAMAR_FIXTURE_ORIGIN, reuseExistingServer: false, timeout: 60000,
        env: { TAMAR_EXCEL_OUTPUT: evidence, TAMAR_EXCEL_PORT: String(port) } }
});
