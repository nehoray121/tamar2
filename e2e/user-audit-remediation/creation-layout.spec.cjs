'use strict';
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { chromium } = require('@playwright/test');
const h = require('../system-users-acceptance/user-lifecycle/helpers.cjs');
const { test, expect, login, openUsers, openCreate, fillCreate, record, freshNumber } = h;
async function theme(page, value) {
  if (await page.locator('html').getAttribute('data-theme') !== value)
    await page.getByRole('button', { name: value === 'dark' ? 'מעבר למצב כהה' : 'מעבר למצב בהיר', exact: true }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', value);
}
async function reachable(locator) {
  await locator.scrollIntoViewIfNeeded();
  const result = await locator.evaluate(node => {
    const r = node.getBoundingClientRect(), hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
    return { text: node.textContent?.trim().slice(0, 80), x: r.x, y: r.y, bottom: r.bottom, right: r.right,
      viewport: { width: innerWidth, height: innerHeight }, hit: !!hit && node.contains(hit), fontSize: getComputedStyle(node).fontSize };
  });
  expect(result.x).toBeGreaterThanOrEqual(-1); expect(result.y).toBeGreaterThanOrEqual(-1);
  expect(result.right).toBeLessThanOrEqual(result.viewport.width + 1); expect(result.bottom).toBeLessThanOrEqual(result.viewport.height + 1);
  expect(result.hit).toBe(true); return result;
}
async function states(page, label, capture) {
  const form = await openCreate(page), observations = [];
  const create = form.getByRole('button', { name: 'צור משתמש', exact: true });
  const cancel = form.getByRole('button', { name: 'ביטול', exact: true });
  const inspect = async state => {
    const controls = [];
    for (const control of await form.locator('input, select').all()) {
      if (await control.isVisible()) controls.push(await reachable(control));
    }
    const alerts = [];
    for (const alert of await form.getByRole('alert').all()) { await alert.scrollIntoViewIfNeeded(); alerts.push(await alert.textContent()); }
    controls.push(await reachable(create), await reachable(cancel));
    const geometry = await form.locator('..').evaluate(node => {
      const r = node.getBoundingClientRect(); return { top: r.top, bottom: r.bottom, viewportHeight: innerHeight,
        horizontalOverflow: document.documentElement.scrollWidth > innerWidth + 1 };
    });
    expect(geometry.top).toBeGreaterThanOrEqual(-1); expect(geometry.bottom).toBeLessThanOrEqual(geometry.viewportHeight + 1);
    expect(geometry.horizontalOverflow).toBe(false);
    observations.push({ state, controls, alerts, geometry }); await capture(label + '-' + state);
  };
  await inspect('empty'); await create.click(); await expect(form.getByRole('alert').first()).toBeVisible(); await inspect('errors');
  await fillCreate(form, { personalNumber: freshNumber(), displayName: 'שם עברי ארוך '.repeat(14), email: 'layout@example.invalid', role: 'ROOM_USER' });
  await inspect('filled-long-name');
  for (const control of await form.getByRole('combobox').all()) {
    if (!await control.isEnabled()) continue;
    const geometry = await reachable(control), value = await control.inputValue();
    await control.click();
    // An open Windows native select can block CDP surface capture. Exercise its
    // real menu and Escape first; capture the page after dismissal, with no
    // changed geometry, forced clicks, or capture timeout retries.
    await page.keyboard.press('Escape'); await expect(control).toBeFocused(); await expect(control).toHaveValue(value);
    await capture(label + '-selector-dismissed-' + observations.length);
    observations.push({ state: 'native-selector-opened-and-dismissed', geometry, valuePreserved: true, focusPreserved: true, capture: 'after native menu dismissal' });
  }
  await reachable(cancel); await cancel.click(); await expect(form).toHaveCount(0);
  record('REM-LAYOUT-' + label, { label, observations, noCreationSubmitted: true });
}
test('[REM-LAYOUT-01] create controls stay reachable across desktop and 420x740 states in both themes', async ({ page }) => {
  test.setTimeout(180000); await login(page, '990000005'); await openUsers(page);
  for (const size of [{ width: 1600, height: 900 }, { width: 420, height: 740 }]) {
    await page.setViewportSize(size);
    for (const value of ['light', 'dark']) { await theme(page, value); await states(page, `${size.width}-${value}`, name => h.shot(page, name)); }
  }
});
test('[REM-LAYOUT-02] real native Chrome 125 and 150 percent zoom keeps all create states usable in light and dark', async ({ eventCollector }) => {
  test.setTimeout(240000);
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'tamar-remediation-native-zoom-'));
  const context = await chromium.launchPersistentContext(profile, { channel: 'chrome', headless: false, chromiumSandbox: true, viewport: null, args: ['--window-size=1800,1100'] });
  await eventCollector.observeBrowser(context.browser());
  try {
    const preferences = await context.newPage(); await preferences.goto('chrome://settings/appearance');
    await preferences.locator('#zoomLevel').selectOption('1');
    const page = await context.newPage(); await login(page, '990000005'); await openUsers(page);
    const metrics = () => page.evaluate(() => ({ dpr: devicePixelRatio, width: innerWidth, height: innerHeight, outerWidth, scale: visualViewport.scale }));
    const baseline = await metrics(); const observed = [];
    for (const zoom of [1.25, 1.5]) {
      await preferences.bringToFront(); await preferences.locator('#zoomLevel').selectOption(String(zoom)); await page.bringToFront();
      await expect.poll(async () => (await metrics()).dpr / baseline.dpr).toBeCloseTo(zoom, 2);
      for (const value of ['light', 'dark']) {
        await theme(page, value); const current = await metrics();
        expect(current.outerWidth).toBe(baseline.outerWidth); expect(current.scale).toBe(1); expect(current.width).toBeLessThan(baseline.width);
        await states(page, `native-${zoom}-${value}`, async name => {
          const file = path.join(h.audit.output, 'screenshots', `${name}-${Date.now()}.png`);
          const bytes = await page.screenshot({ path: file, tamarNativeViewport: true });
          const measured = await metrics();
          expect(Math.abs(bytes.readUInt32BE(16) - measured.width * measured.dpr)).toBeLessThanOrEqual(4);
          expect(Math.abs(bytes.readUInt32BE(20) - measured.height * measured.dpr)).toBeLessThanOrEqual(4);
        }); observed.push({ zoom, theme: value, ...current });
      }
    }
    record('REM-NATIVE-ZOOM', { baseline, observed, method: 'Chrome settings Page zoom; viewport:null; no CSS or viewport scaling', profile });
  } finally { await context.close(); }
});
