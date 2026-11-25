const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
process.env.TAMAR_REPAIR_OUTPUT = path.resolve(__dirname, '../../artifacts/tamar-ui-repair-20261101');
const { chromium, expect } = require('@playwright/test');
const H = require('../dashboard-settings-repair/browser-helpers.cjs');
const results = [];
const stable = page => page.evaluate(async () => { await document.fonts.ready; await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))); });
async function check(page, id) {
  await stable(page);
  const geometry = await page.evaluate(() => ({ width: innerWidth, height: innerHeight, dpr: devicePixelRatio, visualScale: visualViewport.scale,
    overflow: [...document.querySelectorAll('.tamar-settings-page,.tamar-settings-content,.tfe-body,.dashboard-page-v4b')].filter(e => e.clientWidth && e.scrollWidth > e.clientWidth + 2).map(e => e.className) }));
  expect(geometry.overflow).toEqual([]); expect(geometry.visualScale).toBe(1);
  await page.screenshot({ path: path.join(H.output, id + '.png') });
  results.push({ id, geometry });
}
(async () => {
  for (const theme of ['light','dark']) {
    const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'tamar-ui-zoom-'));
    const context = await chromium.launchPersistentContext(profile, { channel: 'chrome', headless: true, viewport: null, locale: 'he-IL', args: ['--window-size=1366,768'] });
    try {
      const preferences = await context.newPage();
      await preferences.goto('chrome://settings/appearance'); await preferences.locator('#zoomLevel').selectOption('1');
      const { page, errors } = await H.open({ newContext: async () => context }, 'room', theme);
      const cdp = await context.newCDPSession(page), { windowId } = await cdp.send('Browser.getWindowForTarget');
      for (const [width,height] of [[1366,768],[1920,1080],[2560,1440]]) {
        await preferences.locator('#zoomLevel').selectOption('1');
        await cdp.send('Browser.setWindowBounds', { windowId, bounds: { width, height, windowState: 'normal' } });
        const base = await page.evaluate(() => ({ width: innerWidth, height: innerHeight, dpr: devicePixelRatio, outerWidth, outerHeight }));
        await cdp.send('Browser.setWindowBounds', { windowId, bounds: { width: width + base.outerWidth - base.width, height: height + base.outerHeight - base.height } });
        await expect.poll(() => page.evaluate(() => innerWidth)).toBe(width);
        await expect.poll(() => page.evaluate(() => innerHeight)).toBe(height);
        const baseline = await page.evaluate(() => ({ width: innerWidth, height: innerHeight, dpr: devicePixelRatio }));
        await preferences.locator('#zoomLevel').selectOption('1.25');
        await expect.poll(() => page.evaluate(() => devicePixelRatio)).toBeCloseTo(baseline.dpr * 1.25, 2);
        const id = `${theme}-${width}x${height}-native125`;
        results.push({ id, baseline, method: 'Chrome appearance Page zoom=125%, own profile, viewport:null; no CSS or device metrics scaling' });
        await H.navigate(page, 'settings', 0);
        await expect(page.locator('.tamar-settings-editor-empty-v1')).toBeVisible();
        await check(page, 'settings-empty-' + id);
        await page.locator('.tamar-settings-active-region [role="button"]').filter({ hasText: 'שדה בדיקה 1' }).first().click();
        await page.locator('.tfe-section-toggle').filter({ hasText: 'אפשרויות בחירה' }).click();
        await page.locator('.tfe-footer').scrollIntoViewIfNeeded(); await expect(page.locator('.tfe-footer')).toBeInViewport();
        await check(page, 'settings-actions-long-' + id);
        await page.locator('.tfe-header').scrollIntoViewIfNeeded();
        await check(page, 'settings-selected-long-' + id);
        await page.getByRole('button', { name: 'הגדרות תצוגה', exact: true }).click(); await check(page, 'settings-display-' + id);
        await page.getByRole('button', { name: 'הגדרות כלליות', exact: true }).click();
        await expect(page.getByTestId('sla-policy-version')).toBeVisible(); await check(page, 'settings-general-' + id);
        await H.navigate(page, 'dashboard', 0);
        await expect(page.locator('.tamar-claude-donut__segment').first()).toBeVisible(); await check(page, 'dashboard-data-' + id);
        const card = page.locator('.tamar-claude-dashboard-card').filter({ has: page.getByRole('heading', { name: 'התפלגות פניות', exact: true }) });
        await card.getByRole('button', { name: 'הרחב', exact: true }).click(); await check(page, 'dashboard-data-expanded-' + id);
        await page.getByRole('button', { name: 'מזער', exact: true }).click();
        await H.navigate(page, 'dashboard', 1); await expect(page.locator('.dashboard-pie-empty')).toBeVisible();
        await check(page, 'dashboard-empty-' + id);
        await card.getByRole('button', { name: 'הרחב', exact: true }).click(); await check(page, 'dashboard-empty-expanded-' + id);
        await page.getByRole('button', { name: 'מזער', exact: true }).click();
        expect(errors).toEqual([]); console.log('PASS ' + id);
      }
    } finally { await context.close(); }
  }
})().catch(error => { results.push({ error: error.stack }); console.error(error); process.exitCode = 1; })
  .finally(() => fs.writeFileSync(path.join(H.output, 'native-zoom-results.json'), JSON.stringify(results, null, 2)));
