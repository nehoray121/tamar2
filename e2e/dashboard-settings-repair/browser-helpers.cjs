const fs = require('node:fs'), path = require('node:path');
const { chromium, expect } = require('@playwright/test');
const output = require('./output.cjs');
const runtime = () => JSON.parse(fs.readFileSync(path.join(output, 'runtime.json')));
async function open(browser, actor = 'room', theme = 'dark') {
    const run = runtime();
    const context = await browser.newContext({ viewport: { width: 1560, height: 1000 }, locale: 'he-IL' });
    await context.addInitScript(({ token, theme }) => { window.__TAMAR_AUTH__ = { getAccessToken: async () => token }; localStorage.setItem('tamar-theme-preference', theme); }, { token: run.actors[actor].token, theme });
    const fonts = path.resolve(__dirname, '../responsive-viewport/font-assets');
    await context.route('https://fonts.googleapis.com/**', route => route.fulfill({ contentType: 'text/css', body: fs.readFileSync(path.join(fonts, 'fonts.css'), 'utf8').replaceAll('/__responsive-fonts/', run.origin + '/__responsive-fonts/') }));
    await context.route('**/__responsive-fonts/*.woff2', route => route.fulfill({ contentType: 'font/woff2', path: path.join(fonts, path.basename(new URL(route.request().url()).pathname)) }));
    const page = await context.newPage(); const errors = []; page.on('pageerror', e => errors.push(e.message));
    await page.goto(run.origin + '/?roomId=' + run.rooms[0].id);
    await expect(page.locator('.dashboard-page-v4b')).toBeVisible({ timeout: 30000 });
    return { context, page, errors };
}
async function navigate(page, view, roomIndex) {
    await page.evaluate(async ({ view, id }) => { const { useSessionStore } = await import('/src/store/session.store.js'); if (id) useSessionStore.getState().selectRoom(useSessionStore.getState().organizationHierarchy.rooms.find(r => r.id === id)); useSessionStore.getState().navigate(view); }, { view, id: roomIndex === undefined ? null : runtime().rooms[roomIndex].id });
}
async function capture(page, name) { await page.screenshot({ path: path.join(output, name + '.png'), fullPage: true }); }
module.exports = { chromium, expect, output, runtime, open, navigate, capture };
