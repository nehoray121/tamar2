'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { chromium } = require('@playwright/test');
const { startAcceptanceBrowser, expect, navigate, id } = require('../itzi/acceptance-browser-runtime.cjs');
const { inspect } = require('../responsive-viewport/surface-audit.cjs');

const output = process.env.TAMAR_ITZI_TEST_OUTPUT;
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'tamar-audit-native-zoom-'));
const report = { method: 'Chrome Appearance page zoom in an isolated profile', cases: [], errors: [] };
const save = () => fs.writeFileSync(path.join(output, 'native-zoom.json'), JSON.stringify(report, null, 2));
const metrics = page => page.evaluate(() => ({
    cssWidth: innerWidth, cssHeight: innerHeight, windowWidth: outerWidth, windowHeight: outerHeight,
    dpr: devicePixelRatio, visualScale: visualViewport.scale, documentWidth: document.documentElement.scrollWidth,
    dir: getComputedStyle(document.documentElement).direction, theme: document.documentElement.dataset.theme
}));

async function run() {
    const env = await startAcceptanceBrowser({ loginMode: 'LOCAL', configure: true,
        fixtureOptions: { roomFields: 'legacy', legacyActorTokens: false } });
    let context;
    try {
        context = await chromium.launchPersistentContext(profile, { channel: 'chrome', headless: true, viewport: null,
            locale: 'he-IL', serviceWorkers: 'block', args: ['--window-size=1500,1000'] });
        const settings = await context.newPage();
        await settings.goto('chrome://settings/appearance');
        const zoomChoice = settings.locator('#zoomLevel');
        report.browser = context.browser()?.version() || await settings.evaluate(() => navigator.userAgent);
        const themes = process.env.TAMAR_VISUAL_THEME ? [process.env.TAMAR_VISUAL_THEME] : ['light','dark'];
        for (const theme of themes) {
            await zoomChoice.selectOption('1');
            const page = await context.newPage();
            page.setDefaultTimeout(12000);
            page.on('pageerror', error => report.errors.push(error.message));
            await page.route(url => url.origin !== env.origin && /^https?:/.test(url.protocol), route => route.abort());
            await page.addInitScript(value => localStorage.setItem('tamar-theme-preference', value), theme);
            await page.goto(env.origin + '/#/dashboard?roomId=' + id(env.fixture.rooms[0]), { waitUntil: 'domcontentloaded', timeout: 60000 });
            const input = page.locator('[name="local-development-personal-number"]');
            const surfaces = [
                ['login', () => input.waitFor(), page.locator('#root')],
                ['dashboard', async () => {
                    await input.fill(env.fixture.users.super.personalNumber);
                    await page.getByRole('button', { name: 'כניסה', exact: true }).click();
                    const decline = page.getByRole('button', { name: 'לא, תודה', exact: true });
                    if (await decline.waitFor({ timeout: 2500 }).then(() => true, () => false)) await decline.click();
                }, page.locator('.dashboard-page-v4b')],
                ['new', () => navigate(page, 'new'), page.getByRole('button', { name: 'פרסם פנייה', exact: true }).locator('xpath=ancestor::main[1]')],
                ['open', () => navigate(page, 'open'), page.locator('.tamar-ticket-rows')],
                ['history', () => navigate(page, 'history'), page.locator('.tamar-ticket-rows')],
                ['external', () => navigate(page, 'external'), page.locator('.tamar-ticket-rows')],
                ['tasks', () => navigate(page, 'my_tasks'), page.getByPlaceholder('חיפוש לפי מספר פנייה, נושא או תיאור...').locator('xpath=ancestor::main[1]')],
                ['settings', () => navigate(page, 'settings'), page.locator('.tamar-settings-page')],
                ['field-editor', async () => {
                    const welcome = page.getByTestId('learning-welcome');
                    if (await welcome.isVisible()) await welcome.getByRole('button', { name: 'לא, תודה', exact: true }).click();
                    await page.locator('[data-template-type="text"]').click();
                }, page.locator('.tamar-central-field-editor')],
                ['users', () => navigate(page, 'user_management'), page.getByRole('button', { name: 'צור משתמש חדש', exact: true }).locator('xpath=ancestor::main[1]')],
                ['access', () => navigate(page, 'access_requests'), page.getByRole('heading', { name: 'ניהול בקשות גישה' }).locator('xpath=ancestor::main[1]')],
                ['control', () => navigate(page, 'super_admin'), page.locator('.tamar-control-center-page')],
                ['intake', () => navigate(page, 'intake'), page.locator('.tamar-ticket-rows')]
            ];
            for (const [name, open, root] of surfaces) {
                await zoomChoice.selectOption('1');
                await page.bringToFront();
                try {
                    await open();
                    await root.first().waitFor({ timeout: 7000 });
                    const base = await metrics(page);
                    for (const zoom of [1.25, 1.5, 2]) {
                        await zoomChoice.selectOption(String(zoom));
                        await page.bringToFront();
                        await expect.poll(async () => (await metrics(page)).dpr / base.dpr).toBeCloseTo(zoom, 2);
                        await page.evaluate(() => document.fonts.ready.then(() => true));
                        const data = await metrics(page);
                        assert.equal(data.windowWidth, base.windowWidth);
                        assert.equal(data.visualScale, 1);
                        assert.equal(data.dir, 'rtl');
                        assert.equal(data.theme, theme);
                        assert.ok(data.cssWidth < base.cssWidth);
                        const evidence = await inspect(root.first());
                        const image = `zoom-${theme}-${name}-${Math.round(zoom * 100)}.png`;
                        await page.screenshot({ path: path.join(output, image), animations: 'disabled' });
                        report.cases.push({ theme, name, zoom, base, ...data, image, findings: evidence.failures });
                        save();
                    }
                } catch (error) { report.errors.push({ theme, name, message: error.message.slice(0, 1400) }); save(); }
                console.log(theme, name, report.cases.filter(item => item.name === name && item.theme === theme).length);
            }
            await page.evaluate(() => { localStorage.clear(); sessionStorage.clear(); });
            await context.clearCookies();
            await page.close();
        }
        if (report.errors.length) process.exitCode = 1;
    } finally {
        if (context) await context.close();
        await env.close();
        save();
    }
}

run().catch(error => { console.error(error); process.exitCode = 1; });
