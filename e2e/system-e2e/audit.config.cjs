const { defineConfig } = require('@playwright/test');
const fs = require('node:fs');
const path = require('node:path');
const audit = JSON.parse(fs.readFileSync(path.join(__dirname, 'active-run.json')));
module.exports = defineConfig({
    testDir: __dirname, testMatch: /\.spec\.cjs$/, workers: 1, retries: 0, timeout: 90000,
    expect: { timeout: 12000 },
    use: { baseURL: 'http://127.0.0.1:38226', channel: 'chrome', headless: true, viewport: { width: 1600, height: 900 },
        trace: 'off', video: 'off', screenshot: 'off' },
    outputDir: path.join(audit.output, 'private/playwright'),
    reporter: [['list'], [path.join(__dirname, 'reporter.cjs')]]
});
