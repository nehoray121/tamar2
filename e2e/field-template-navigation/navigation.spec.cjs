const { test, expect } = require('@playwright/test');
const fs = require('node:fs');
const path = require('node:path');
const { setup, editor, choose, save, section, name, output } = require('./support.cjs');
const templates = { text: 'טקסט קצר', longtext: 'טקסט חופשי', select: 'בחירת אפשרות', checkboxes: 'קבוצת תיבות סימון', date: 'תאריך', time: 'שעה' };
const template = (page, type) => page.locator('.tamar-settings-fields-grid-v4ao > div').last().getByRole('button', { name: new RegExp(`^${templates[type]} `) });
const resolve = (page, choice) => page.getByRole('dialog').getByRole('button', { name: { keep: 'המשך עריכה', discard: 'ביטול השינויים והמשך', save: 'שמירה והמשך' }[choice], exact: true }).click();
async function expectCreate(page, type) {
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(editor(page)).toHaveAttribute('data-editor-mode', 'create');
    await expect(editor(page)).toHaveAttribute('data-field-type', type);
    await expect(editor(page).locator('h2')).toHaveText('יצירת שדה חדש');
    await expect(editor(page).locator('.tfe-header .tfe-help')).toHaveText(templates[type]);
    await expect(template(page, type)).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('[data-template-type][aria-pressed="true"]')).toHaveCount(1);
}

for (const type of Object.keys(templates)) test(`TEMPLATE-NAV-01/11/12 clean existing -> ${type}`, async ({ page }) => {
    const state = await setup(page); await choose(page, 'עיר');
    await expect(editor(page).locator('h2')).toHaveText('עריכת שדה: עיר');
    await expect(editor(page)).toHaveAttribute('data-field-id', 'city');
    await expect(save(page)).toBeDisabled();
    await template(page, type).click(); await expectCreate(page, type);
    await expect(editor(page).getByRole('radiogroup')).toHaveCount(type === 'select' ? 1 : 0);
    if (['select', 'checkboxes'].includes(type)) {
        await section(page, 'אפשרויות בחירה').click();
        await expect(editor(page).locator('.tfe-option-label')).toHaveText(['אפשרות 1', 'אפשרות 2']);
    } else await expect(editor(page).locator('[data-editor-section="options"]')).toHaveCount(0);
    expect(state.writes).toHaveLength(0);
    expect(await page.evaluate(() => location.hash)).toBe('');
    expect(state.errors).toEqual([]);
});

for (const choice of ['keep', 'discard', 'save']) test(`TEMPLATE-NAV-0${{keep:2,discard:3,save:4}[choice]} dirty existing -> template -> ${choice}`, async ({ page }) => {
    const state = await setup(page); await choose(page, 'עיר'); await name(page).fill('עיר מעודכנת');
    await template(page, 'date').click(); await expect(page.getByRole('dialog')).toHaveCount(1);
    await resolve(page, choice);
    if (choice === 'keep') {
        await expect(name(page)).toHaveValue('עיר מעודכנת');
        await expect(editor(page)).toHaveAttribute('data-field-id', 'city');
        await expect(save(page)).toBeEnabled();
        await expect(page.getByRole('dialog')).toHaveCount(0);
    } else await expectCreate(page, 'date');
    expect(state.writes).toHaveLength(choice === 'save' ? 1 : 0);
    expect(state.value.fields.find(f => f.id === 'city').name).toBe(choice === 'save' ? 'עיר מעודכנת' : 'עיר');
});

test('TEMPLATE-NAV-05 failed Save-and-continue preserves draft and destination on retry', async ({ page }) => {
    const state = await setup(page); await choose(page, 'עיר'); await name(page).fill('שם שנשמר בניסיון שני');
    state.fail = true; await template(page, 'checkboxes').click(); await resolve(page, 'save');
    await expect(page.getByRole('dialog').getByRole('alert')).toContainText('אינו זמין');
    await expect(editor(page).locator('.tfe-basics input').first()).toHaveValue('שם שנשמר בניסיון שני');
    await expect(editor(page)).toHaveAttribute('data-field-id', 'city');
    state.fail = false; await resolve(page, 'save'); await expectCreate(page, 'checkboxes');
    expect(state.writes).toHaveLength(2);
});

test('TEMPLATE-NAV-06/08 rapid clean template switches preserve the latest type', async ({ page }) => {
    const state = await setup(page); const count = state.value.fields.length;
    for (const type of ['text', 'date', 'select', 'longtext', 'time', 'checkboxes']) {
        await template(page, type).click(); await expectCreate(page, type);
        await expect(editor(page).locator('.tfe-feedback')).toBeEmpty();
    }
    expect(state.value.fields).toHaveLength(count); expect(state.writes).toHaveLength(0);
});

for (const choice of ['keep', 'discard', 'save']) test(`TEMPLATE-NAV-07 dirty new -> template -> ${choice}`, async ({ page }) => {
    const state = await setup(page); await template(page, 'text').click(); await name(page).fill('טיוטה חדשה');
    await template(page, 'select').click(); await expect(page.getByRole('dialog')).toHaveCount(1);
    await resolve(page, choice);
    await expectCreate(page, choice === 'keep' ? 'text' : 'select');
    if (choice === 'keep') await expect(name(page)).toHaveValue('טיוטה חדשה');
    expect(state.writes).toHaveLength(choice === 'save' ? 1 : 0);
    expect(state.value.fields.filter(f => f.name === 'טיוטה חדשה')).toHaveLength(choice === 'save' ? 1 : 0);
    if (choice === 'save') expect(state.value.fields.find(f => f.name === 'טיוטה חדשה').type).toBe('text');
});

test('TEMPLATE-NAV-03/06 the original destination survives before any creation timer can expire', async ({ page }) => {
    const state = await setup(page); await page.clock.install(); await page.clock.pauseAt(new Date());
    await template(page, 'text').click(); await template(page, 'date').click(); await expectCreate(page, 'date');
    await name(page).fill('טיוטה מהירה'); await template(page, 'select').click(); await resolve(page, 'discard');
    await expectCreate(page, 'select'); expect(state.writes).toHaveLength(0);
});

test('TEMPLATE-NAV-09/10 explicit create, double click and later Save use one canonical field', async ({ page }) => {
    const state = await setup(page); await template(page, 'select').dblclick(); await expectCreate(page, 'select');
    const temporaryId = await editor(page).getAttribute('data-field-id'); expect(temporaryId).toMatch(/^draft-/);
    await name(page).fill('שדה יחיד'); await template(page, 'select').dblclick();
    await expect(page.getByRole('dialog')).toHaveCount(0); await expect(name(page)).toHaveValue('שדה יחיד');
    state.delay = 500; await save(page).dblclick();
    await expect(editor(page)).toHaveAttribute('data-editor-mode', 'edit');
    await expect(editor(page).locator('h2')).toHaveText('עריכת שדה: שדה יחיד');
    const created = state.value.fields.filter(f => f.name === 'שדה יחיד'); expect(created).toHaveLength(1);
    expect(created[0].id).toMatch(/^field-select-/); expect(created[0].id).not.toBe(temporaryId);
    await expect(editor(page)).toHaveAttribute('data-field-id', created[0].id);
    expect(state.writes).toHaveLength(1); await expect(save(page)).toBeDisabled();
    await expect(page.locator('.tamar-settings-fields-grid-v4ao > div').first().locator('span[title="שדה יחיד"]')).toHaveCount(1);
    await expect(page.locator('[data-template-type][aria-pressed="true"]')).toHaveCount(0);
    await name(page).fill('שדה יחיד מעודכן'); await save(page).click(); await expect(save(page)).toBeDisabled();
    expect(state.value.fields.filter(f => f.id === created[0].id)).toHaveLength(1);
    expect(state.writes).toHaveLength(2);
});

test('create validates name and dependency, failed save retries one creation, cancel only discards', async ({ page }) => {
    const state = await setup(page); await template(page, 'select').click();
    await name(page).fill(' '); await save(page).click(); await expect(editor(page).getByRole('alert')).toContainText('שם לשדה');
    await name(page).fill('שדה לאחר כישלון');
    await editor(page).getByRole('radio', { name: 'תלוי בשדה אחר', exact: true }).check();
    await save(page).click(); await expect(editor(page).getByRole('alert')).toContainText('שדה אב');
    expect(state.writes).toHaveLength(0);
    await editor(page).getByRole('radio', { name: 'ללא תלות', exact: true }).check();
    state.fail = true; await save(page).click(); await expect(editor(page).getByRole('alert')).toContainText('אינו זמין');
    state.fail = false; await save(page).click(); await expect(editor(page)).toHaveAttribute('data-editor-mode', 'edit');
    expect(state.writes[0].value.fields.at(-1).id).toBe(state.writes[1].value.fields.at(-1).id);
    expect(state.value.fields.filter(f => f.name === 'שדה לאחר כישלון')).toHaveLength(1);
    await template(page, 'text').click();
    await expect(editor(page).getByRole('button', { name: 'מחיקת שדה', exact: true })).toHaveCount(0);
    await editor(page).getByRole('button', { name: 'ביטול יצירת שדה', exact: true }).click();
    await expect(editor(page)).toHaveCount(0); expect(state.writes).toHaveLength(2);
});

test('TEMPLATE-NAV-13 options, dependency configuration and preview are isolated across templates', async ({ page }) => {
    const state = await setup(page); await choose(page, 'שכונה'); await section(page, 'תצוגה מקדימה').click();
    await editor(page).locator('.tfe-preview').getByRole('combobox', { name: 'עיר', exact: true }).selectOption('תל אביב');
    await expect(save(page)).toBeDisabled();
    await template(page, 'select').click(); await expectCreate(page, 'select');
    await editor(page).getByRole('radio', { name: 'תלוי בשדה אחר', exact: true }).check();
    await editor(page).locator('.tfe-parent-field select').selectOption('city');
    await editor(page).getByRole('checkbox', { name: 'אפשרות 1', exact: true }).check();
    await template(page, 'text').click(); await resolve(page, 'discard'); await expectCreate(page, 'text');
    await expect(editor(page).locator('.tfe-option, .tfe-parent-field, .tfe-preview, [role="tablist"]')).toHaveCount(0);
    await template(page, 'select').click(); await expectCreate(page, 'select');
    await expect(editor(page).getByRole('radio', { name: 'ללא תלות', exact: true })).toBeChecked();
    await expect(editor(page).locator('.tfe-feedback')).toBeEmpty();
    await save(page).click(); await expect(editor(page)).toHaveAttribute('data-editor-mode', 'edit');
    const field = state.value.fields.at(-1);
    expect(field.options).toEqual(['אפשרות 1', 'אפשרות 2']); expect(field.parentId).toBeFalsy(); expect(field.dependencyMap).toEqual({});
    for (const key of ['answers', 'preview', 'selectedParent', 'defaultValue']) expect(field).not.toHaveProperty(key);
    await choose(page, 'שכונה'); await section(page, 'תצוגה מקדימה').click();
    await expect(editor(page).locator('.tfe-preview').getByRole('combobox', { name: 'עיר', exact: true })).toHaveValue('');
});

test('TEMPLATE-NAV-14 application navigation and browser Back guard the dirty draft', async ({ page }) => {
    await page.goto('/?before-editor');
    const state = await setup(page); await choose(page, 'עיר'); await name(page).fill('לא לאבד');
    await page.getByRole('button', { name: 'הגדרות תצוגה', exact: true }).click(); await resolve(page, 'keep');
    await expect(name(page)).toHaveValue('לא לאבד');
    await page.getByRole('button', { name: 'דשבורד', exact: true }).click(); await resolve(page, 'keep');
    await expect(name(page)).toHaveValue('לא לאבד');
    const nativeDialog = page.waitForEvent('dialog');
    // Dismissing beforeunload deliberately cancels the navigation. Playwright's
    // navigation promise may wait for a commit that will never occur.
    const back = page.goBack({ waitUntil: 'commit', timeout: 2000 }).catch(() => null);
    const dialog = await nativeDialog; expect(dialog.type()).toBe('beforeunload'); await dialog.dismiss(); await back;
    await expect(name(page)).toHaveValue('לא לאבד'); expect(state.writes).toHaveLength(0);
    await template(page, 'date').click(); await resolve(page, 'discard'); await expectCreate(page, 'date');
    await page.goBack(); await expect(page).toHaveURL(/before-editor/);
    await page.goForward(); await expect(page).not.toHaveURL(/before-editor/);
});

for (const theme of ['light', 'dark']) for (const width of [1600, 1000]) test(`browser evidence ${theme} ${width}`, async ({ page }) => {
    const state = await setup(page, { theme }); await page.setViewportSize({ width, height: 900 });
    const directory = path.join(output, 'screenshots', `${theme}-${width}`); fs.mkdirSync(directory, { recursive: true });
    const shot = async filename => {
        await page.waitForLoadState('load');
        await page.evaluate(() => document.fonts.ready);
        await editor(page).scrollIntoViewIfNeeded(); await page.mouse.move(0, 0);
        await page.screenshot({ path: path.join(directory, filename) });
    };
    await choose(page, 'עיר'); await shot('01-existing.png');
    await template(page, 'text').click(); await expectCreate(page, 'text'); await shot('02-new-short-text.png');
    await template(page, 'select').click(); await expectCreate(page, 'select'); await section(page, 'אפשרויות בחירה').click(); await shot('03-new-select-options.png');
    await choose(page, 'עיר'); await name(page).fill('שם לבדיקת מעבר'); await template(page, 'date').click();
    await page.screenshot({ path: path.join(directory, '04-unsaved-dialog.png') });
    await resolve(page, 'discard'); await expectCreate(page, 'date'); await shot('05-discard-destination.png');
    await choose(page, 'עיר'); await name(page).fill('שם שנשמר'); await template(page, 'select').click(); await resolve(page, 'save');
    await expectCreate(page, 'select'); await section(page, 'אפשרויות בחירה').click(); await shot('06-save-destination.png');
    expect(state.writes).toHaveLength(1); expect(state.errors).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});
