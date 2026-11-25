const fs = require('node:fs'), path = require('node:path');
const { test, expect } = require('@playwright/test');
const H = require('../dashboard-settings-repair/browser-helpers.cjs');
const run = H.runtime(), output = H.output;
const settingsUrl = '/settings/rooms/' + run.rooms[0].id;
async function api(url, method = 'GET', body, version) {
  const res = await fetch(run.api + '/api' + url, { method, headers: {
    Authorization: 'Bearer ' + run.actors.room.token, 'Content-Type': 'application/json',
    ...(version === undefined ? {} : { 'If-Match': String(version) }),
  }, ...(body ? { body: JSON.stringify(body) } : {}) });
  const json = await res.json(); if (!res.ok) throw Error(JSON.stringify(json)); return json.data;
}
async function stable(page) {
  await page.evaluate(async () => {
    await document.fonts.ready;
    await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
    await Promise.all(document.getAnimations().filter(a => a.effect?.getTiming().iterations !== Infinity).map(a => a.finished.catch(() => {})));
  });
}
async function shot(page, name) { await stable(page); await page.screenshot({ path: path.join(output, name + '.png') }); }
async function noOverflow(page) {
  const bad = await page.evaluate(() => [...document.querySelectorAll('.tamar-settings-page,.tamar-settings-content,.tamar-settings-fields-grid-v4ao,.tfe-body,.tamar-central-field-editor,.dashboard-page-v4b')]
    .filter(e => e.clientWidth && e.scrollWidth > e.clientWidth + 2).map(e => ({ selector: e.className, client: e.clientWidth, scroll: e.scrollWidth })));
  expect(bad).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
}
async function emptyCentered(page) {
  await stable(page);
  const geometry = await page.locator('.dashboard-pie-empty').evaluate(el => {
    const card = el.closest('.tamar-claude-card'), header = card.querySelector('.tamar-claude-card-header');
    const box = card.getBoundingClientRect(), h = header.getBoundingClientRect(), css = getComputedStyle(card);
    const range = document.createRange(); range.selectNodeContents(el); const text = range.getBoundingClientRect();
    const content = { left: box.left + parseFloat(css.borderLeftWidth) + parseFloat(css.paddingLeft),
      right: box.right - parseFloat(css.borderRightWidth) - parseFloat(css.paddingRight),
      top: h.bottom, bottom: box.bottom - parseFloat(css.borderBottomWidth) - parseFloat(css.paddingBottom) };
    return { text: { x: text.x, y: text.y, width: text.width, height: text.height }, content,
      dx: text.x + text.width / 2 - (content.left + content.right) / 2,
      dy: text.y + text.height / 2 - (content.top + content.bottom) / 2 };
  });
  expect(Math.abs(geometry.dx)).toBeLessThanOrEqual(2);
  expect(Math.abs(geometry.dy)).toBeLessThanOrEqual(4);
  return geometry;
}
test.beforeAll(async () => {
  const current = await api(settingsUrl);
  const fields = Array.from({ length: 45 }, (_, i) => ({
    id: 'ui-repair-' + i, name: 'שדה בדיקה ' + (i + 1), type: i ? 'text' : 'select',
    options: i ? [] : Array.from({ length: 60 }, (_, n) => 'אפשרות ארוכה לבדיקה ' + (n + 1)),
    active: true, visible: true, showInNewInquiry: true, showInDetails: true, width: 'חצי רוחב', group: 'room', required: false,
  }));
  await api(settingsUrl, 'PUT', { value: { ...current.value, fields, sections: [], tableFields: [] } }, current.version);
});

for (const [width, height] of [[1366,768], [1920,1080], [2560,1440]]) for (const theme of ['light','dark']) {
  const id = `${theme}-${width}x${height}`;
  test('settings and dashboard ' + id, async ({ browser }) => {
    const { page, context, errors } = await H.open(browser, 'room', theme);
    try {
      await page.setViewportSize({ width, height });
      await page.getByRole('button', { name: 'הגדרות מערכת', exact: true }).click();
      await expect(page.locator('.tamar-settings-editor-empty-v1')).toBeVisible();
      await noOverflow(page); await shot(page, 'settings-empty-' + id);
      const grid = page.locator('.tamar-settings-fields-grid-v4ao');
      const geometry = await grid.evaluate(el => ({ width: el.clientWidth, available: el.parentElement.clientWidth,
        panelHeights: [...el.children].map(n => n.getBoundingClientRect().height),
        pageScroll: el.parentElement.scrollHeight - el.parentElement.clientHeight }));
      expect(geometry.width).toBe(geometry.available);
      expect(geometry.pageScroll).toBeLessThanOrEqual(2);
      const regions = await page.locator('.tamar-settings-fields-grid-v4ao > div').evaluateAll(nodes => nodes.map(n => n.getBoundingClientRect().x));
      expect(regions[0]).toBeLessThan(regions[1]); expect(regions[1]).toBeLessThan(regions[2]);
      await page.locator('.tamar-settings-active-region [role="button"]').filter({ hasText: 'שדה בדיקה 1' }).first().click();
      await expect(page.locator('.tamar-central-field-editor')).toBeVisible();
      await page.locator('.tfe-section-toggle').filter({ hasText: 'אפשרויות בחירה' }).click();
      await noOverflow(page); await shot(page, 'settings-selected-long-' + id);
      const footer = page.locator('.tfe-footer'); await expect(footer).toBeInViewport();
      const last = page.locator('.tamar-settings-active-region [role="button"]').filter({ hasText: 'שדה בדיקה 45' }).first();
      await last.scrollIntoViewIfNeeded(); await expect(last).toBeInViewport();
      await page.getByRole('button', { name: 'הגדרות תצוגה', exact: true }).click();
      await noOverflow(page); await shot(page, 'settings-display-' + id);
      await page.getByRole('button', { name: 'הגדרות כלליות', exact: true }).click();
      await expect(page.locator('.tamar-settings-toggle').first()).toBeVisible();
      await expect(page.getByTestId('sla-policy-version')).toBeVisible();
      await noOverflow(page); await shot(page, 'settings-general-' + id);
      await H.navigate(page, 'dashboard');
      await expect(page.locator('.tamar-claude-donut__segment').first()).toBeVisible();
      await noOverflow(page); await shot(page, 'dashboard-data-' + id);
      const card = page.locator('.tamar-claude-dashboard-card').filter({ has: page.getByRole('heading', { name: 'התפלגות פניות', exact: true }) });
      await card.getByRole('button', { name: 'הרחב', exact: true }).click();
      await expect(page.locator('.tamar-claude-urgency-expanded')).toBeVisible();
      await shot(page, 'dashboard-data-expanded-' + id);
      await page.locator('input[aria-label="מתאריך"]').fill('2099-01-01');
      await expect(page.locator('.dashboard-pie-empty')).toBeVisible();
      const filtered = await emptyCentered(page);
      await shot(page, 'dashboard-filtered-expanded-' + id);
      await page.getByRole('button', { name: 'מזער', exact: true }).click();
      await H.navigate(page, 'dashboard', 1);
      await expect(page.locator('.dashboard-pie-empty')).toBeVisible();
      const empty = await emptyCentered(page);
      await expect(page.locator('.dashboard-chart-v4a__plot')).toBeVisible();
      await shot(page, 'dashboard-empty-' + id);
      await card.getByRole('button', { name: 'הרחב', exact: true }).click();
      await page.locator('input[aria-label="מתאריך"]').fill('');
      await expect(page.locator('.dashboard-pie-empty')).toBeVisible();
      const expanded = await emptyCentered(page);
      await shot(page, 'dashboard-empty-expanded-' + id);
      await page.getByRole('button', { name: 'מזער', exact: true }).click();
      await emptyCentered(page); await shot(page, 'dashboard-empty-' + id);
      fs.writeFileSync(path.join(output, 'geometry-' + id + '.json'), JSON.stringify({ geometry, filtered, empty, expanded, errors }, null, 2));
      expect(errors).toEqual([]);
    } finally { await context.close(); }
  });
}

module.exports = { api, stable, shot, noOverflow, emptyCentered };
