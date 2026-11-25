const fs = require('node:fs'), path = require('node:path');
const { test, expect, chromium } = require('@playwright/test');
const H = require('../dashboard-settings-repair/browser-helpers.cjs');
const run = H.runtime();
const stable = async page => { await page.evaluate(async () => { await document.fonts.ready; await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))); }); };
const shot = (page, name) => page.screenshot({ path: path.join(H.output, name + '.png') });
async function themeToggle(page) {
  const dark = await page.locator('html').getAttribute('data-theme') === 'dark';
  let drawer = false;
  const toggle = page.getByRole('button', { name: dark ? 'מעבר למצב בהיר' : 'מעבר למצב כהה', exact: true });
  if (!await toggle.isVisible()) { await page.getByRole('button', { name: 'פתיחת תפריט ניווט', exact: true }).click(); drawer = true; }
  await toggle.click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', dark ? 'light' : 'dark');
  if (drawer) await page.getByRole('button', { name: 'סגירת תפריט', exact: true }).click();
}
test('settings save, draft guard and immediate theme changes preserve values', async ({ browser }) => {
  const { page, context, errors } = await H.open(browser, 'room', 'light');
  const writes = []; page.on('request', req => { if (/\/settings\//.test(req.url()) && req.method() === 'PUT') writes.push(req.postData()); });
  try {
    await page.getByRole('button', { name: 'הגדרות מערכת', exact: true }).click();
    await page.locator('.tamar-settings-active-region [role="button"]').filter({ hasText: 'שדה בדיקה 2' }).first().click();
    const input = page.locator('.tfe-basics input').first();
    const original = await input.inputValue(), changed = original + ' שמור';
    await input.fill(changed);
    await page.getByRole('button', { name: 'הגדרות כלליות', exact: true }).click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await page.getByRole('dialog').getByRole('button', { name: 'המשך עריכה', exact: true }).click();
    await expect(input).toHaveValue(changed);
    await page.locator('.tfe-footer').getByRole('button', { name: 'שמירה', exact: true }).click();
    await expect(page.locator('.tamar-central-field-editor')).toHaveAttribute('aria-busy', 'false');
    await expect(page.locator('.tfe-footer').getByRole('button', { name: 'שמירה', exact: true })).toBeDisabled();
    await page.reload();
    await page.getByRole('button', { name: 'הגדרות מערכת', exact: true }).click();
    await page.locator('.tamar-settings-active-region [role="button"]').filter({ hasText: changed }).first().click();
    await expect(input).toHaveValue(changed);
    await input.fill(original); await page.locator('.tfe-footer').getByRole('button', { name: 'שמירה', exact: true }).click();
    await expect(page.locator('.tamar-central-field-editor')).toHaveAttribute('aria-busy', 'false');
    await expect(page.locator('.tfe-footer').getByRole('button', { name: 'שמירה', exact: true })).toBeDisabled();
    await page.getByRole('button', { name: 'הגדרות כלליות', exact: true }).click();
    const switches = page.locator('.tamar-settings-toggle input');
    const before = await switches.evaluateAll(nodes => nodes.map(n => n.checked));
    const checked = switches.first();
    const sample = () => page.locator('.tamar-settings-toggle .tamar-ui-switch').evaluateAll(nodes => nodes.map(n => ({
      track: getComputedStyle(n).backgroundColor, border: getComputedStyle(n).borderColor,
      knob: getComputedStyle(n.firstChild).backgroundColor, x: n.firstChild.getBoundingClientRect().x - n.getBoundingClientRect().x,
    })));
    await stable(page); const light = await sample(), count = writes.length;
    await themeToggle(page); await stable(page);
    await expect.poll(async () => (await sample())[0].track).not.toBe(light[0].track);
    const dark = await sample();
    expect(await switches.evaluateAll(nodes => nodes.map(n => n.checked))).toEqual(before);
    expect(writes.length).toBe(count);
    await shot(page, 'settings-switches-dark');
    await page.keyboard.press('Tab'); await checked.focus(); await expect(checked).toBeFocused();
    expect(await checked.evaluate(el => getComputedStyle(el.nextElementSibling).outlineStyle)).toBe('solid');
    await page.keyboard.press('Space');
    await expect(checked).toBeChecked({ checked: !before[0] });
    await expect.poll(async () => writes.length).toBeGreaterThan(count);
    await themeToggle(page); await stable(page);
    expect(await checked.isChecked()).toBe(!before[0]);
    await shot(page, 'settings-switches-light');
    await checked.press('Space');
    await expect(checked).toBeChecked({ checked: before[0] });
    fs.writeFileSync(path.join(H.output, 'switch-theme-geometry.json'), JSON.stringify({ before, light, dark, errors }, null, 2));
    expect(errors).toEqual([]);
  } finally { await context.close(); }
});

test('shared Switch on/off/disabled, hover, keyboard and RTL in both themes', async ({ browser }) => {
  const { page, context } = await H.open(browser, 'room', 'light');
  try {
    // Mount the actual shared component in the loaded application module graph.
    await page.evaluate(async () => {
      const { Switch } = await import('/src/components/ui/DesignPrimitives.jsx');
      // React is available from the same Vite-resolved dependency URL as source modules.
      const source = await (await fetch('/src/main.jsx')).text();
      const reactPath = source.match(/from\s+["']([^"']*react\.js[^"']*)["']/)[1];
      const React = (await import(reactPath)).default;
      const clientSource = await (await fetch('/src/main.jsx')).text();
      const clientPath = clientSource.match(/from\s+["']([^"']*react-dom_client[^"']*)["']/)[1];
      const { createRoot } = (await import(clientPath)).default;
      const host = document.createElement('div'); host.id = 'switch-fixture'; host.dir = 'rtl';
      host.style.cssText = 'position:fixed;inset:100px 250px;z-index:2000;background:var(--color-surface);padding:40px;display:flex;gap:32px;align-items:flex-start;';
      document.body.appendChild(host); window.__switchEvents = 0;
      function Fixture() { const [checked, set] = React.useState(false); return React.createElement(React.Fragment, null,
        React.createElement(Switch, { checked, 'aria-label': 'QA toggle', onChange: value => { window.__switchEvents++; set(value); } }),
        React.createElement(Switch, { checked: true, disabled: true, 'aria-label': 'QA disabled on', onChange: () => window.__switchEvents++ }),
        React.createElement(Switch, { disabled: true, 'aria-label': 'QA disabled off', onChange: () => window.__switchEvents++ })); }
      createRoot(host).render(React.createElement(Fixture));
    });
    const toggle = page.getByRole('switch', { name: 'QA toggle', exact: true });
    for (const theme of ['light', 'dark']) {
      if (await page.locator('html').getAttribute('data-theme') !== theme) await themeToggle(page);
      await expect(toggle).toHaveAttribute('aria-checked', 'false');
      const off = await toggle.locator('span').boundingBox();
      await toggle.hover();
      await page.keyboard.press('Tab'); await toggle.focus();
      expect(await toggle.evaluate(el => getComputedStyle(el).outlineStyle)).toBe('solid');
      await toggle.press('Space'); await expect(toggle).toHaveAttribute('aria-checked', 'true');
      await expect.poll(async () => (await toggle.locator('span').boundingBox()).x).toBeLessThan(off.x - 10);
      for (const label of ['QA disabled on','QA disabled off']) {
        const disabled = page.getByRole('switch', { name: label, exact: true }); await expect(disabled).toBeDisabled();
        const border = await disabled.evaluate(el => getComputedStyle(el).borderColor); await disabled.hover();
        expect(await disabled.evaluate(el => getComputedStyle(el).borderColor)).toBe(border);
        const count = await page.evaluate(() => window.__switchEvents); await disabled.dispatchEvent('click');
        expect(await page.evaluate(() => window.__switchEvents)).toBe(count);
      }
      await shot(page, 'shared-switch-states-' + theme);
      await toggle.press('Space'); await expect(toggle).toHaveAttribute('aria-checked', 'false');
    }
  } finally { await context.close(); }
});
