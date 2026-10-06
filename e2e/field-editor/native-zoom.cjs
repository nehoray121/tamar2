// Headed installed Chrome, native browser zoom controlled through Chrome's UI.
// No CSS zoom, pageScaleFactor, deviceScaleFactor, or viewport emulation.
const { chromium, expect } = require('@playwright/test');
const fs = require('node:fs');
const path = require('node:path');
const h = require('./live-helpers.cjs');
const output = path.resolve('artifacts/field-editor/acceptance');
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
async function main() {
    const browser = await chromium.launch({ channel: 'chrome', headless: false, args: ['--window-size=1600,1000'] });
    const context = await browser.newContext({ viewport: null });
    const page = await context.newPage();
    try {
        await h.login(page); await h.resetFixture(page, true); await h.openSettings(page); await h.choose(page, 'שכונה');
        await page.evaluate(() => { document.title = 'Tamar field editor acceptance'; });
        const cdp = await context.newCDPSession(page);
        const { windowId } = await cdp.send('Browser.getWindowForTarget');
        const baseDpr = await page.evaluate(() => devicePixelRatio);
        const writes = h.track(page);
        console.log(JSON.stringify({ event: 'native-ready', baseDpr, windowId }));
        let previous = '';
        while (true) {
            const commandPath = path.join(output, 'native-command.json');
            if (!fs.existsSync(commandPath)) { await pause(300); continue; }
            const command = JSON.parse(fs.readFileSync(commandPath, 'utf8'));
            if (command.id === previous) { await pause(300); continue; }
            previous = command.id;
            if (command.action === 'stop') break;
            try {
                if (command.action === 'size') {
                    await cdp.send('Browser.setWindowBounds', { windowId, bounds: { windowState: 'normal', width: command.width, height: command.height } });
                    await pause(300);
                }
                if (command.action === 'check') {
                    const dark = await page.locator('html').evaluate(el => el.dataset.theme === 'dark');
                    if (dark !== (command.theme === 'dark')) await page.getByRole('button', { name: dark ? 'מעבר למצב בהיר' : 'מעבר למצב כהה', exact: true }).click();
                    const e = h.editor(page);
                    const dependency = e.locator('[data-editor-section="dependency"] button[aria-expanded]');
                    if (await dependency.getAttribute('aria-expanded') !== 'true') await dependency.click();
                    await expect(e.getByRole('tab', { name: 'עיר 01', exact: true })).toHaveAttribute('aria-selected', 'true');
                    await e.getByRole('checkbox', { name: 'שכונה 02', exact: true }).check();
                    await h.name(page).fill('שכונה בזום');
                    const assertReachable = async locator => {
                        await locator.scrollIntoViewIfNeeded();
                        expect(await locator.evaluate(el => { const b = el.getBoundingClientRect(); const top = document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2); return el === top || el.contains(top); })).toBe(true);
                    };
                    await assertReachable(h.save(page)); await assertReachable(e.getByRole('button', { name: 'מחיקת שדה', exact: true }));
                    await page.screenshot({ path: path.join(output, `native-${command.id}-dependency.png`) });
                    await h.section(page, 'אפשרויות בחירה').click();
                    await e.getByRole('button', { name: /ניהול כל האפשרויות/ }).click();
                    const dialog = page.getByRole('dialog', { name: 'ניהול אפשרויות: שכונה בזום' });
                    await expect(dialog.locator('.tfe-option')).toHaveCount(50);
                    await dialog.getByRole('searchbox', { name: 'חיפוש אפשרויות', exact: true }).fill('50');
                    await assertReachable(dialog.locator('.tfe-option-label'));
                    await assertReachable(dialog.getByRole('button', { name: 'סגירה', exact: true }));
                    await page.screenshot({ path: path.join(output, `native-${command.id}-dialog.png`) });
                    await dialog.getByRole('button', { name: 'סגירה', exact: true }).click();
                    await h.section(page, 'תצוגה מקדימה').click();
                    await e.locator('.tfe-preview').getByRole('combobox', { name: 'עיר', exact: true }).selectOption('עיר 01');
                    await e.locator('.tfe-preview').getByRole('combobox', { name: 'שכונה בזום', exact: true }).selectOption('שכונה 02');
                    await assertReachable(e.locator('.tfe-preview').getByRole('combobox', { name: 'שכונה בזום', exact: true }));
                    await page.screenshot({ path: path.join(output, `native-${command.id}-preview.png`) });
                    await h.choose(page, 'עיר');
                    const unsaved = page.getByRole('dialog', { name: 'יש שינויים שלא נשמרו' });
                    for (const text of ['המשך עריכה', 'שמירה והמשך', 'ביטול השינויים והמשך']) await assertReachable(unsaved.getByRole('button', { name: text, exact: true }));
                    await page.screenshot({ path: path.join(output, `native-${command.id}-unsaved.png`) });
                    await unsaved.getByRole('button', { name: 'המשך עריכה', exact: true }).click();
                    expect(writes).toEqual([]);
                    const geometry = await page.evaluate(() => {
                        const root = document.documentElement, body = document.querySelector('.tfe-body');
                        return { innerWidth, innerHeight, devicePixelRatio, visualScale: visualViewport.scale, documentWidth: root.scrollWidth, clientWidth: root.clientWidth,
                            bodyClientHeight: body.clientHeight, bodyScrollHeight: body.scrollHeight, bodyClientWidth: body.clientWidth, bodyScrollWidth: body.scrollWidth };
                    });
                    expect(geometry.documentWidth).toBeLessThanOrEqual(geometry.clientWidth + 1);
                    expect(geometry.bodyScrollWidth).toBeLessThanOrEqual(geometry.bodyClientWidth + 1);
                    expect(geometry.visualScale).toBe(1);
                    expect(geometry.devicePixelRatio / baseDpr).toBeCloseTo(command.zoom / 100, 2);
                    fs.appendFileSync(path.join(output, 'native-zoom-results.jsonl'), JSON.stringify({ id: command.id, status: 'passed', theme: command.theme, nativeZoom: command.zoom, geometry, writes: writes.length }) + '\n');
                }
                console.log(JSON.stringify({ event: 'native-command-done', id: command.id }));
            } catch (e) {
                console.log(JSON.stringify({ event: 'native-command-failed', id: command.id, error: e.message }));
                fs.appendFileSync(path.join(output, 'native-zoom-results.jsonl'), JSON.stringify({ id: command.id, status: 'failed', error: e.message }) + '\n');
            }
        }
    } finally { await browser.close(); }
}
main().catch(e => { console.error(e.message); process.exitCode = 1; });
