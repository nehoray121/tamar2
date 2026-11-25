const fs = require('node:fs'), path = require('node:path');
const { test, expect } = require('@playwright/test');
const H = require('../dashboard-settings-repair/browser-helpers.cjs');
test('empty card resizing, other empty panels, and dashboard mode theme updates', async ({ browser }) => {
  const { page, context, errors } = await H.open(browser, 'room', 'light');
  try {
    const mode = page.locator('.tamar-data-mode-placement .tamar-dashboard-mode-switch');
    const light = await mode.evaluate(el => getComputedStyle(el).backgroundColor);
    const pressed = await mode.locator('[aria-pressed="true"]').innerText();
    await page.getByRole('button', { name: 'מעבר למצב כהה', exact: true }).click();
    await expect.poll(() => mode.evaluate(el => getComputedStyle(el).backgroundColor)).not.toBe(light);
    expect(await mode.locator('[aria-pressed="true"]').innerText()).toBe(pressed);
    const button = mode.getByRole('button', { name: 'תצוגה רצה', exact: true });
    await button.hover(); await page.keyboard.press('Tab'); await button.focus();
    expect(await button.evaluate(el => getComputedStyle(el).outlineStyle)).toBe('solid');
    await H.navigate(page, 'dashboard', 1);
    await expect(page.locator('.dashboard-pie-empty')).toBeVisible();
    const measures = [];
    for (const size of [{ width:2560,height:1440 },{ width:1366,height:768 },{ width:1920,height:1080 }]) {
      await page.setViewportSize(size);
      await expect.poll(async () => page.locator('.dashboard-pie-empty').evaluate(el => {
        const range = document.createRange(); range.selectNodeContents(el); const text = range.getBoundingClientRect(), body = el.parentElement.getBoundingClientRect();
        return Math.max(Math.abs(text.x+text.width/2-body.x-body.width/2), Math.abs(text.y+text.height/2-body.y-body.height/2));
      })).toBeLessThanOrEqual(2);
      measures.push(size);
    }
    const attention = page.locator('[data-dashboard-panel="attention"]');
    for (const expanded of [false,true]) {
      if (expanded) await attention.getByRole('button', { name:'הרחב',exact:true }).click();
      const centerError = await attention.locator('.tamar-claude-empty').evaluate(el => {
        const range=document.createRange(); range.selectNodeContents(el); const t=range.getBoundingClientRect(), b=el.parentElement.getBoundingClientRect();
        return { dx:Math.abs(t.x+t.width/2-b.x-b.width/2),dy:Math.abs(t.y+t.height/2-b.y-b.height/2) };
      });
      expect(centerError.dx).toBeLessThanOrEqual(2); expect(centerError.dy).toBeLessThanOrEqual(4);
      await page.screenshot({ path:path.join(H.output, `attention-empty-${expanded?'expanded':'normal'}.png`) });
    }
    await H.navigate(page,'settings',1);
    await expect(page.locator('.tamar-settings-editor-empty-v1')).toBeVisible();
    await expect(page.locator('.tamar-settings-active-region')).toContainText('לא נמצאו שדות');
    await page.screenshot({ path:path.join(H.output,'settings-no-fields-dark.png') });
    fs.writeFileSync(path.join(H.output,'resize-mode-check.json'),JSON.stringify({ light,pressed,measures,errors },null,2));
    expect(errors).toEqual([]);
  } finally { await context.close(); }
});

test('workload with no assigned representatives in both themes and expansion states', async ({ browser }) => {
  const { page, context, errors } = await H.open(browser, 'room', 'light');
  try {
    // Explicit response fixture for the otherwise inaccessible zero-members case.
    // All geometry and rendering still use the application card and styles.
    await page.route('**/api/dashboard?*', async route => {
      const response = await route.fetch(), json = await response.json();
      json.data.workload = [];
      await route.fulfill({ response, json });
    });
    await page.reload();
    const card = page.locator('[data-dashboard-panel="workload"]');
    await expect(card).toHaveAttribute('data-panel-empty','true');
    for (const theme of ['light','dark']) {
      if (theme === 'dark') await page.getByRole('button',{name:'מעבר למצב כהה',exact:true}).click();
      for (const expanded of [false,true]) {
        if (expanded) await card.getByRole('button',{name:'הרחב',exact:true}).click();
        await expect(card.getByText('אין נציגים משויכים לחדר',{exact:true})).toBeVisible();
        const errors = await card.locator('.tamar-claude-empty').evaluate(el => {
          const r=document.createRange();r.selectNodeContents(el);const t=r.getBoundingClientRect(),b=el.parentElement.getBoundingClientRect();
          return [Math.abs(t.x+t.width/2-b.x-b.width/2),Math.abs(t.y+t.height/2-b.y-b.height/2)];
        });
        expect(Math.max(...errors)).toBeLessThanOrEqual(4);
        await page.screenshot({path:path.join(H.output,`workload-empty-fixture-${theme}-${expanded?'expanded':'normal'}.png`)});
      }
      await card.getByRole('button',{name:'מזער',exact:true}).click();
    }
    expect(errors).toEqual([]);
  } finally { await context.close(); }
});
