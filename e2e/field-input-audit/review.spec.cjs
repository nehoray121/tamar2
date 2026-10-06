const { test, expect } = require('@playwright/test');
const fs = require('node:fs');
const path = require('node:path');
const { setup } = require('./fixtures.cjs');
const output = path.resolve('artifacts/field-input-audit/review-followup');
const record = (name, value) => fs.writeFileSync(path.join(output, `${name}.json`), JSON.stringify(value, null, 2));
const names = { keep: 'המשך עריכה', discard: 'ביטול השינויים והמשך', save: 'שמירה והמשך' };
async function failedDraft(page, theme) {
    const state = await setup(page, { theme }); await page.setViewportSize({ width: 420, height: 740 });
    await page.getByRole('button', { name: 'הגדרות כלליות', exact: true }).click(); state.fail = true;
    await page.getByLabel('שם התבנית', { exact: true }).fill('טיוטה עם התראה');
    await expect(page.getByText('השמירה נכשלה', { exact: true })).toBeVisible();
    await page.evaluate(async () => { (await import('/src/store/session.store.js')).useSessionStore.getState().navigate('dashboard'); });
    const dialog = page.getByRole('dialog', { name: 'יש שינויים שלא נשמרו' }); await expect(dialog).toBeVisible();
    const toast = page.locator('[aria-label="התראות מערכת"] [role="alert"]').first(); await expect(toast).toBeVisible();
    return { state, dialog, toast };
}
async function layout(dialog, toast) {
    return {
        dialog: await dialog.boundingBox(), toast: await toast.boundingBox(),
        dialogLayer: await dialog.locator('..').evaluate(node => ({ z: getComputedStyle(node).zIndex, align: getComputedStyle(node).alignItems })),
        toastLayer: await toast.locator('..').evaluate(node => ({ z: getComputedStyle(node).zIndex, top: getComputedStyle(node).top, bottom: getComputedStyle(node).bottom })),
        actions: await dialog.locator('footer button').evaluateAll(nodes => nodes.map(node => {
            const rect = node.getBoundingClientRect(); const x = rect.x + rect.width / 2, y = rect.y + rect.height / 2;
            return { text: node.textContent, rect: rect.toJSON(), centerUnobstructed: node.contains(document.elementFromPoint(x, y)), fontSize: getComputedStyle(node).fontSize };
        }))
    };
}

test('before review correction: active error toast visually covers narrow unsaved-dialog actions', async ({ page }) => {
    test.skip(process.env.TAMAR_TOAST_BEFORE !== '1');
    const { dialog, toast } = await failedDraft(page, 'light');
    const measured = await layout(dialog, toast); record('before-toast-measurement', measured);
    expect(measured.actions.every(action => action.rect.bottom > measured.toast.y && action.rect.top < measured.toast.y + measured.toast.height)).toBe(true);
    await dialog.getByRole('button', { name: names.save, exact: true }).click({ timeout: 800 });
    await expect(dialog.getByRole('alert')).toBeVisible(); await expect(toast).toBeVisible();
    record('before-toast-overlap', { ...measured, normalClickPassedThroughInertRoot: true, visuallyCovered: true, viewport: { width: 420, height: 740 } });
    await page.screenshot({ path: path.join(output, 'before-toast-overlap.png') });
});

for (const theme of ['light', 'dark']) for (const action of ['keep', 'discard', 'save']) test(`active error toast permits ${action} in ${theme} at 420x740`, async ({ page }) => {
    test.skip(process.env.TAMAR_TOAST_BEFORE === '1');
    const { state, dialog, toast } = await failedDraft(page, theme);
    const measured = await layout(dialog, toast); expect(measured.actions.every(item => item.centerUnobstructed)).toBe(true);
    expect(measured.actions.every(action => action.rect.top >= measured.toast.y + measured.toast.height || action.rect.bottom <= measured.toast.y)).toBe(true);
    for (const button of await dialog.locator('footer button').all()) await expect(button).toBeInViewport();
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBe(0);
    if (action === 'save') state.fail = false;
    await expect(toast).toBeVisible();
    await page.screenshot({ path: path.join(output, `active-toast-${theme}-${action}.png`) });
    // A short ordinary click cannot obtain success by waiting for toast expiry.
    await dialog.getByRole('button', { name: names[action], exact: true }).click({ timeout: 800 });
    await expect(dialog).toHaveCount(0); await expect(toast).toBeVisible();
    if (action === 'keep') await expect(page.getByLabel('שם התבנית', { exact: true })).toHaveValue('טיוטה עם התראה');
    else {
        expect(await page.evaluate(async () => (await import('/src/store/session.store.js')).useSessionStore.getState().currentView)).toBe('dashboard');
        expect(state.value.general.incidentDescriptionTemplates[0].title === 'טיוטה עם התראה').toBe(action === 'save');
    }
    record(`active-toast-${theme}-${action}`, { ...measured, ordinaryClickCompleted: true, toastStillVisibleAfterAction: true, viewport: { width: 420, height: 740 } });
});
