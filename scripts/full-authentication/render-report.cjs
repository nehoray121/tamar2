'use strict';
const { chromium } = require('@playwright/test');
const path = require('node:path');
const fs = require('node:fs');
const { pathToFileURL } = require('node:url');
const root = path.resolve(__dirname, '../..');
const base = path.join(root, 'artifacts/full-authentication-20261124');
(async () => {
    const browser = await chromium.launch({ executablePath: 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', headless: true });
    try {
        const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
        await page.goto(pathToFileURL(path.join(base,'delivery/Tamar-Full-Login-Audit.html')).href);
        const broken = await page.locator('img').evaluateAll(images => images.filter(image => !image.complete || !image.naturalWidth).map(image => image.src));
        if (broken.length) throw Error('Broken evidence images: ' + broken.join(', '));
        const sections = await page.locator('h2').allTextContents();
        await page.screenshot({ path:path.join(base,'report-first-page.png') });
        await page.getByRole('heading',{ name:'סקריפט התקנה, גיבוי ושחזור',exact:true }).scrollIntoViewIfNeeded();
        await page.screenshot({ path:path.join(base,'report-installer-section.png') });
        fs.writeFileSync(path.join(base,'report-render-verification.json'),JSON.stringify({ sections,brokenImages:broken,imageCount:await page.locator('img').count(),browserVersion:browser.version() },null,2));
        console.log(JSON.stringify({ sections:sections.length,brokenImages:broken }));
    } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode=1; });
