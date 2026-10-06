const { test } = require('@playwright/test');
const fs = require('node:fs');
const path = require('node:path');
const { setup, editor, choose, name, output } = require('./support.cjs');
const templates = ['טקסט קצר', 'טקסט חופשי', 'בחירת אפשרות', 'קבוצת תיבות סימון', 'תאריך', 'שעה'];
const template = (page, label) => page.locator('.tamar-settings-fields-grid-v4ao > div').last().getByRole('button', { name: new RegExp(`^${label} `) });
const snapshot = async page => ({ title: await editor(page).locator('h2').allTextContents(), type: await editor(page).locator('.tfe-header .tfe-help').allTextContents(), dialog: await page.getByRole('dialog').count(), hash: await page.evaluate(() => location.hash) });
const record = observation => {
    console.log(JSON.stringify(observation));
    fs.appendFileSync(path.join(output, 'before-observations.jsonl'), JSON.stringify(observation) + '\n');
};
test.setTimeout(60000);
for (const label of templates) test(`before: clean existing -> ${label}`, async ({ page }) => {
    await setup(page); await choose(page, 'עיר'); await template(page, label).click();
    record({ flow: 'clean existing -> template', label, ...await snapshot(page) });
    await page.screenshot({ path: path.join(output, `before-template-${templates.indexOf(label)}.png`) });
});
for (const [choice, button] of [['keep', 'המשך עריכה'], ['discard', 'ביטול השינויים והמשך'], ['save', 'שמירה והמשך'], ['failure', 'שמירה והמשך']]) test(`before: dirty existing -> select -> ${choice}`, async ({ page }) => {
    const state = await setup(page); await choose(page, 'עיר'); await name(page).fill('שם לפני התיקון');
    state.fail = choice === 'failure'; await template(page, 'בחירת אפשרות').click();
    await page.getByRole('dialog').getByRole('button', { name: button, exact: true }).click();
    if (choice === 'save') await page.getByRole('dialog').waitFor({ state: 'hidden' });
    if (choice === 'failure') await page.getByRole('dialog').getByRole('alert').waitFor();
    record({ flow: 'dirty existing -> select', choice, writes: state.writes.length, ...await snapshot(page) });
});
test('before: untouched text -> date -> discard', async ({ page }) => {
    await setup(page); await template(page, 'טקסט קצר').click(); await template(page, 'תאריך').click();
    record({ flow: 'untouched text -> date', ...await snapshot(page) });
    await page.screenshot({ path: path.join(output, 'before-unnecessary-dialog.png') });
    await page.getByRole('dialog').getByRole('button', { name: 'ביטול השינויים והמשך', exact: true }).click();
    record({ flow: 'untouched text -> date -> discard', ...await snapshot(page) });
});
test('before: rapid untouched text -> date -> discard', async ({ page }) => {
    await setup(page); await template(page, 'טקסט קצר').click(); await template(page, 'תאריך').click();
    await page.getByRole('dialog').getByRole('button', { name: 'ביטול השינויים והמשך', exact: true }).click();
    record({ flow: 'rapid untouched text -> date -> discard', ...await snapshot(page) });
});
test('before: destination inside the 350ms creation timer window', async ({ page }) => {
    await setup(page); await page.clock.install(); await page.clock.pauseAt(new Date());
    await template(page, 'טקסט קצר').click(); await template(page, 'תאריך').click();
    await page.getByRole('dialog').getByRole('button', { name: 'ביטול השינויים והמשך', exact: true }).click();
    record({ flow: 'text -> date -> discard before timer expires (controlled clock)', ...await snapshot(page) });
    await page.screenshot({ path: path.join(output, 'before-lost-destination.png') });
});
