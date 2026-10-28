'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { chromium, expect } = require('@playwright/test');
const { build } = require('../../scripts/frontend-dependencies.cjs')('esbuild');
const express = require('../../tamar-server/node_modules/express');
const { createFixture } = require('./api-fixture.cjs');
const { createDefaultRoomSettings } = require('../../tamar-server/src/modules/settings/services/defaultRoomSettings.js');
const { createCustomerEmailPreview, PREVIEW_SNAPSHOT } = require('../../tamar-server/src/modules/customerNotifications/customerEmailPreview.js');
const { renderCustomerEmail } = require('../../tamar-server/src/modules/customerNotifications/customerEmailTemplates.js');

async function run(output) {
    fs.mkdirSync(output, { recursive: true });
    const evidence = { browser: 'Chromium (installed Chrome)', syntheticRepositoryFixture: true, realSettingsPage: true,
        realHttpJwtAndRenderer: true, realMongo: false, screenshots: [], checks: [], requests: [] };
    let browser, fixture, server;
    try {
        browser = await chromium.launch({ channel: 'chrome', headless: true });
        const context = await browser.newContext();
        await context.route('**/*', route => {
            const url = new URL(route.request().url());
            return ['file:', 'about:', 'data:'].includes(url.protocol) || url.hostname === '127.0.0.1' ? route.continue() : route.abort();
        });
        const page = await context.newPage();
        for (const type of ['OPENED', 'CLOSED']) {
            const result = createCustomerEmailPreview(type);
            const stem = `preview-${type.toLowerCase()}`;
            const file = path.join(output, `${stem}.html`);
            fs.writeFileSync(file, result.html, 'utf8');
            fs.writeFileSync(path.join(output, `${stem}.txt`), result.text, 'utf8');
            for (const [mode, width] of [['desktop', 760], ['mobile', 375], ['narrow', 320]]) {
                await page.setViewportSize({ width, height: 840 });
                await page.goto(pathToFileURL(file).href);
                await expect(page.locator('h1')).toHaveText(type === 'OPENED' ? 'הפנייה שלך התקבלה בהצלחה' : 'הפנייה שלך נסגרה');
                assert.equal(await page.locator('html').getAttribute('dir'), 'rtl');
                assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${type} overflow at ${width}`);
                assert.equal(await page.locator('script,img,a,link').count(), 0);
                assert.equal(await page.locator('.email-number').evaluate(el => getComputedStyle(el).direction), 'ltr');
                if (mode !== 'narrow') {
                    const name = `${stem}-${mode}.png`;
                    await page.screenshot({ path: path.join(output, name), fullPage: true }); evidence.screenshots.push(name);
                }
                evidence.checks.push(`${type} ${width}px RTL, containment, LTR number, no active/external content`);
            }
        }
        const long = renderCustomerEmail({ eventType: 'OPENED', snapshot: { ...PREVIEW_SNAPSHOT,
            customerName: 'לקוחארוך'.repeat(40), ticketNumber: 'TAMARLONG'.repeat(40) } });
        await page.setContent(long.html);
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
        await page.screenshot({ path: path.join(output, 'preview-long-mobile.png'), fullPage: true });
        evidence.checks.push('Long unbroken customer name and inquiry number contained at 320px');
        // Validate that essential inline presentation works without media-query CSS.
        await page.locator('style').evaluateAll(elements => elements.forEach(el => el.remove()));
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));

        fixture = await createFixture();
        fixture.services.settingsService.get = async (user, roomId) => {
            await fixture.services.settingsService.authorize(user, roomId);
            fixture.counts.settingsReads++;
            return { value: createDefaultRoomSettings(roomId), version: 0, updatedAt: null };
        };
        const compiled = await build({ nodePaths: [path.resolve(__dirname, '../../tamar-front/node_modules')], entryPoints: [path.join(__dirname, 'review-entry.jsx')], bundle: true, write: false,
            platform: 'browser', format: 'iife', loader: { '.css': 'empty' }, logLevel: 'silent' });
        const css = fs.readdirSync('dist/assets').find(file => file.endsWith('.css'));
        assert.ok(css, 'Run production build first');
        const app = express();
        app.use('/assets', express.static(path.resolve('dist/assets')));
        app.get('/review.js', (_req, res) => res.type('js').send(compiled.outputFiles[0].text));
        app.use('/api', async (req, res) => {
            evidence.requests.push({ method: req.method, path: req.originalUrl });
            const response = await fetch(fixture.baseUrl + req.originalUrl, { method: req.method,
                headers: req.headers.authorization ? { Authorization: req.headers.authorization } : {} });
            res.status(response.status).type('json').send(await response.text());
        });
        app.get('/', (_req, res) => res.type('html').send(`<!doctype html><html lang="he" dir="rtl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/assets/${css}"></head><body><div id="root"></div><script>window.__EMAIL_REVIEW__=${JSON.stringify({ token: fixture.tokens.manager, roomId: fixture.roomId })}</script><script src="/review.js"></script></body></html>`));
        server = app.listen(0, '127.0.0.1'); await new Promise(resolve => server.once('listening', resolve));
        const url = `http://127.0.0.1:${server.address().port}`;
        const errors = []; page.on('pageerror', error => errors.push(error.message));
        await page.setViewportSize({ width: 1440, height: 1100 });
        await page.goto(url);
        await page.getByRole('button', { name: 'הגדרות כלליות', exact: true }).click();
        await expect(page.getByRole('heading', { name: 'התנהגות פניות', exact: true })).toBeVisible();
        await page.screenshot({ path: path.join(output, 'tamar-settings-reference-light.png') });
        await page.getByRole('button', { name: 'תצוגה מקדימה לדוא״ל', exact: true }).click();
        await expect(page.getByTestId('email-preview-subject')).toHaveText(createCustomerEmailPreview('OPENED').subject);
        const iframe = page.locator('iframe[title="גוף אימייל לדוגמה"]');
        await expect(iframe).toHaveAttribute('sandbox', '');
        await expect(iframe).toHaveAttribute('referrerpolicy', 'no-referrer');
        assert.equal(await iframe.getAttribute('srcdoc'), createCustomerEmailPreview('OPENED').html);
        const frame = page.frameLocator('iframe');
        await expect(frame.getByRole('heading')).toHaveText('הפנייה שלך התקבלה בהצלחה');
        assert.ok((await iframe.boundingBox()).width >= 740);
        await page.screenshot({ path: path.join(output, 'settings-preview-opened-desktop.png'), fullPage: true });
        await page.getByRole('button', { name: 'נייד', exact: true }).click();
        assert.ok((await iframe.boundingBox()).width <= 375);
        await page.getByLabel('סוג הודעה').selectOption('CLOSED');
        await expect(page.getByTestId('email-preview-subject')).toHaveText(createCustomerEmailPreview('CLOSED').subject);
        await expect(frame.getByRole('heading')).toHaveText('הפנייה שלך נסגרה');
        assert.equal(await iframe.getAttribute('srcdoc'), createCustomerEmailPreview('CLOSED').html);
        await page.getByText('הצגת גרסת טקסט רגיל', { exact: true }).click();
        await expect(page.locator('.customer-email-preview-text pre')).toHaveText(createCustomerEmailPreview('CLOSED').text);
        await page.getByRole('button', { name: 'רענון תצוגה', exact: true }).click();
        await expect(frame.getByRole('heading')).toHaveText('הפנייה שלך נסגרה');
        await page.evaluate(() => document.documentElement.dataset.theme = 'dark');
        await page.evaluate(() => Promise.all(document.getAnimations().map(animation => animation.finished.catch(() => {}))));
        await page.screenshot({ path: path.join(output, 'settings-preview-closed-dark.png'), fullPage: true });
        await page.setViewportSize({ width: 390, height: 1000 });
        await page.evaluate(() => document.documentElement.dataset.theme = 'light');
        await page.evaluate(() => Promise.all(document.getAnimations().map(animation => animation.finished.catch(() => {}))));
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
        await page.screenshot({ path: path.join(output, 'settings-preview-mobile.png'), fullPage: true });
        // A malicious test document must not execute, navigate the top frame or load external content.
        const originalUrl = page.url();
        await iframe.evaluate(el => el.srcdoc = `<script>parent.location='https://example.invalid/';parent.__previewExecuted=true</script><a href="https://example.invalid" target="_top">escape</a>`);
        await expect(frame.locator('a')).toBeVisible();
        await frame.locator('a').click();
        assert.equal(page.url(), originalUrl);
        assert.equal(await page.evaluate(() => window.__previewExecuted), undefined);
        await page.evaluate(token => { window.__EMAIL_REVIEW__.token = token; }, fixture.tokens.reader);
        await page.getByRole('button', { name: 'רענון תצוגה', exact: true }).click();
        await expect(page.getByRole('alert')).toHaveText('התצוגה זמינה למנהלי חדר מורשים בלבד.');
        await expect(iframe).toHaveCount(0);
        assert.deepEqual(errors, []);
        assert.ok(evidence.requests.every(request => request.method === 'GET'));
        assert.deepEqual(fixture.counts, { writes: 0, ticketReads: 0, jobs: 0, smtp: 0, settingsReads: 1 });
        evidence.checks.push('Settings navigation, OPENED/CLOSED switching, exact HTML, desktop/mobile widths, plain text, refresh, light/dark, 390px containment, sandbox script/top-navigation blocked, authorization loss removes preview');
        evidence.sideEffects = fixture.counts;
        evidence.passed = true;
    } catch (error) { evidence.passed = false; evidence.error = error.stack; throw error; }
    finally {
        fs.writeFileSync(path.join(output, 'browser-results.json'), JSON.stringify(evidence, null, 2));
        await browser?.close();
        if (server) await new Promise(resolve => server.close(resolve));
        await fixture?.close();
    }
    console.log(JSON.stringify({ passed: true, output, checks: evidence.checks.length, screenshots: evidence.screenshots }));
}
if (require.main === module) run(path.resolve(process.argv[2] || 'artifacts/customer-email-design/local-review')).catch(error => { console.error(error); process.exitCode = 1; });
module.exports = { run };
