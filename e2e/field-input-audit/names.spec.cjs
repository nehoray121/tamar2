const { test, expect } = require('@playwright/test');
const { waitForLocalBrowserSession } = require('../support/local-browser-session.cjs');
const fs = require('node:fs');
const path = require('node:path');
const { setup, editor, choose, save, section, name } = require('./fixtures.cjs');
const output = path.resolve('artifacts/field-input-audit');

test('before: failed autosave replaces entered section name with server value', async ({ page }) => {
    test.skip(process.env.TAMAR_AUDIT_BEFORE_OTHER !== '1');
    const state = await setup(page); state.fail = true;
    await page.getByRole('button', { name: 'הגדרות תצוגה', exact: true }).click();
    const title = page.getByRole('textbox', { name: 'שם קבוצת שדות', exact: true }).first();
    const original = await title.inputValue(); await title.fill('טיוטה שלא נשמרה');
    await expect(page.getByText('השמירה נכשלה', { exact: true }).first()).toBeVisible();
    await expect(title).toHaveValue(original);
    fs.writeFileSync(path.join(output, 'before-autosave-failure.json'), JSON.stringify({ entered: 'טיוטה שלא נשמרה', afterFailure: await title.inputValue() }, null, 2));
});

test('before: reproduce name clearing in current central editor, section titles and template titles', async ({ page }) => {
    test.skip(process.env.TAMAR_AUDIT_BEFORE !== '1');
    const state = await setup(page); const evidence = [];
    for (const label of ['שכונה', 'תיאור תקלה']) {
        await choose(page, label); await name(page).fill(''); await name(page).blur();
        await page.waitForTimeout(600);
        evidence.push({ surface: `central:${label}`, valueAfterClear: await name(page).inputValue() });
        await save(page).click(); await expect(editor(page).getByRole('alert')).toHaveText('יש להזין שם לשדה.');
        expect(state.writes).toHaveLength(0);
        await name(page).fill(label);
    }
    await page.getByRole('button', { name: 'הגדרות תצוגה', exact: true }).click();
    const title = page.getByRole('textbox', { name: 'שם קבוצת שדות', exact: true }).first();
    await title.fill('');
    evidence.push({ surface: 'display:section-title', immediateValueAfterClear: await title.inputValue() });
    await title.blur(); await page.waitForTimeout(650);
    evidence.at(-1).afterBlurAndAutosave = await title.inputValue();
    await page.screenshot({ path: path.join(output, 'before-section-name.png') });
    await page.getByRole('button', { name: 'הגדרות כלליות', exact: true }).click();
    const templateTitle = page.getByLabel('שם התבנית', { exact: true });
    await expect(templateTitle).toBeVisible();
    {
        await templateTitle.fill(''); await templateTitle.blur(); await page.waitForTimeout(650);
        evidence.push({ surface: 'general:template-title', valueAfterClear: await templateTitle.inputValue() });
    }
    fs.writeFileSync(path.join(output, 'before-names.json'), JSON.stringify(evidence, null, 2));
});

test('before: placeholder save and identifier input / controlled reset evidence', async ({ page }) => {
    test.skip(process.env.TAMAR_AUDIT_BEFORE !== '1');
    await setup(page); await choose(page, 'שכונה');
    const placeholder = editor(page).getByLabel('טקסט מנחה', { exact: true });
    await placeholder.fill(''); await save(page).click(); await expect(editor(page).locator('.tfe-feedback')).toHaveText('השינויים נשמרו');
    const evidence = { clearedPlaceholderAfterSave: await placeholder.inputValue() };
    await page.goto('/e2e/field-input-audit/input-audit.html');
    const customer = page.getByPlaceholder('הכנס/י מספר אישי', { exact: true });
    await customer.fill('ד001234'); evidence.hebrewPrefixInput = await customer.inputValue();
    await page.getByRole('button', { name: 'איפוס ערך מבוקר' }).click();
    evidence.externalValue = await page.getByTestId('edited-value').textContent();
    evidence.renderedValue = await page.getByRole('textbox', { name: 'טקסט רגיל', exact: true }).inputValue();
    await page.screenshot({ path: path.join(output, 'before-inputs.png') });
    fs.writeFileSync(path.join(output, 'before-inputs.json'), JSON.stringify(evidence, null, 2));
});

test('central names: empty draft, blur, rerender, accordions, caret, required validation and explicit replacement', async ({ page }) => {
    const state = await setup(page, { legacyFields: true }); await choose(page, 'שכונה');
    const input = name(page); const original = await input.elementHandle();
    for (const key of ['Backspace', 'Delete']) {
        await input.press('Control+a'); await input.press(key); await input.blur();
        await editor(page).locator('.tfd-rule-toggle').first().click();
        await section(page, 'אפשרויות בחירה').click();
        await expect(input).toHaveValue('');
        expect(await input.evaluate((node, old) => node === old, original)).toBe(true);
        await save(page).click(); await expect(editor(page).getByRole('alert')).toHaveText('יש להזין שם לשדה.');
        expect(state.writes).toEqual([]); await expect(input).toHaveValue('');
        await input.fill('שם זמני');
    }
    await input.fill('   '); await save(page).click(); await expect(editor(page).getByRole('alert')).toHaveText('יש להזין שם לשדה.');
    await expect(input).toHaveValue('   '); expect(state.writes).toEqual([]);
    await input.fill('שם חדש'); await input.evaluate(el => el.setSelectionRange(2, 2)); await page.keyboard.insertText('X');
    expect(await input.evaluate(el => el.selectionStart)).toBe(3); await expect(input).toHaveValue('שםX חדש');
    state.fail = true; await save(page).click(); await expect(editor(page).getByRole('alert')).toBeVisible(); await expect(input).toHaveValue('שםX חדש');
    state.fail = false; await save(page).click(); await expect(editor(page).locator('.tfe-feedback')).toHaveText('השינויים נשמרו');
    expect(state.value.fields.find(field => field.id === 'neighborhood').name).toBe('שםX חדש');
    await page.reload(); await page.waitForFunction(async () => (await import('/src/store/session.store.js')).useSessionStore.getState().authStatus === 'authenticated');
    await page.evaluate(async () => (await import('/src/store/session.store.js')).useSessionStore.getState().navigate('settings'));
    await choose(page, 'שםX חדש'); await expect(name(page)).toHaveValue('שםX חדש');
    await choose(page, 'דחיפות'); await expect(editor(page).getByRole('checkbox', { name: 'שדה חובה' })).toBeDisabled();
    await expect(editor(page).getByRole('button', { name: 'מחיקת שדה' })).toBeDisabled();
    await page.getByRole('button', { name: /טקסט קצר לדוגמה/ }).click(); await name(page).fill(''); await name(page).blur();
    await expect(name(page)).toHaveValue(''); await save(page).click(); await expect(editor(page).getByRole('alert')).toHaveText('יש להזין שם לשדה.');
    await page.screenshot({ path: path.join(output, 'after-empty-required-name.png') });
    expect(state.errors).toEqual([]);
});

test('optional settings strings stay empty through autosave and reload; valid option names retain stable identity', async ({ page }) => {
    const state = await setup(page, { legacyFields: true }); await choose(page, 'שכונה');
    for (const label of ['שכונה', 'תיאור תקלה']) {
        await choose(page, label); await editor(page).getByLabel('טקסט מנחה', { exact: true }).fill('');
        await save(page).click(); await expect(editor(page).locator('.tfe-feedback')).toHaveText('השינויים נשמרו');
        await expect(editor(page).getByLabel('טקסט מנחה', { exact: true })).toHaveValue('');
    }
    await choose(page, 'שכונה'); await section(page, 'אפשרויות בחירה').click();
    const tile = editor(page).locator('.tfe-option-label').first(); await tile.focus(); await tile.press('F2');
    const option = editor(page).getByRole('textbox', { name: 'שם האפשרות', exact: true }); await option.fill(''); await option.blur();
    await expect(option).toHaveValue(''); await expect(editor(page).getByText('יש להזין שם לאפשרות.', { exact: true })).toBeVisible();
    await option.fill('אפשרות בדיקה'); await option.press('Enter');
    await save(page).click(); await expect(editor(page).locator('.tfe-feedback')).toHaveText('השינויים נשמרו');
    await page.getByRole('button', { name: 'הגדרות תצוגה', exact: true }).click();
    const title = page.getByRole('textbox', { name: 'שם קבוצת שדות', exact: true }).first();
    await title.fill(''); await title.blur(); await page.waitForTimeout(650); await expect(title).toHaveValue('');
    expect(state.value.inquiryDetailSections[0].title).toBe('');
    await title.fill('א ב'); await title.evaluate(el => el.setSelectionRange(1, 1)); await page.keyboard.insertText('X');
    await expect(title).toHaveValue('אX ב'); expect(await title.evaluate(el => el.selectionStart)).toBe(2);
    await page.waitForTimeout(650); await page.getByRole('button', { name: 'הגדרות כלליות', exact: true }).click();
    const template = page.getByLabel('שם התבנית', { exact: true }); await template.fill(''); await template.blur();
    await page.waitForTimeout(650); await expect(template).toHaveValue('');
    expect(state.value.general.incidentDescriptionTemplates[0].title).toBe('');
    await page.reload(); await waitForLocalBrowserSession(page);
    await page.evaluate(async () => (await import('/src/store/session.store.js')).useSessionStore.getState().navigate('settings'));
    await page.getByRole('button', { name: 'הגדרות כלליות', exact: true }).click(); await expect(page.getByLabel('שם התבנית', { exact: true })).toHaveValue('');
    await page.screenshot({ path: path.join(output, 'after-empty-template-name.png') }); expect(state.errors).toEqual([]);
});

test('failed autosave retains the draft and retries with the original version; conflicts never overwrite server changes', async ({ page }) => {
    const state = await setup(page);
    await page.getByRole('button', { name: 'הגדרות תצוגה', exact: true }).click();
    const title = page.getByRole('textbox', { name: 'שם קבוצת שדות', exact: true }).first();
    state.fail = true; await title.fill('טיוטה שלא נשמרה');
    await expect(page.getByText('השמירה נכשלה', { exact: true }).first()).toBeVisible();
    await expect(title).toHaveValue('טיוטה שלא נשמרה');
    state.fail = false; await title.press('End'); await title.press('Space');
    await expect.poll(() => state.value.inquiryDetailSections?.[0]?.title).toBe('טיוטה שלא נשמרה ');
    const successfulVersion = state.version;
    state.value.inquiryDetailSections[0].title = 'שינוי ממחשב אחר'; state.version++;
    await title.fill('טיוטה מתנגשת');
    await expect(page.getByText('השמירה נכשלה', { exact: true }).first()).toBeVisible();
    await expect(title).toHaveValue('טיוטה מתנגשת');
    await title.fill('טיוטה מתנגשת נוספת');
    await expect.poll(() => state.writes.length).toBe(4);
    await expect(page.getByText('השמירה נכשלה', { exact: true }).first()).toBeVisible();
    expect(state.writes.at(-1).version).toBe(`"${successfulVersion}"`);
    expect(state.value.inquiryDetailSections[0].title).toBe('שינוי ממחשב אחר');
    await expect(title).toHaveValue('טיוטה מתנגשת נוספת');
    await page.screenshot({ path: path.join(output, 'after-autosave-conflict.png') });
});
