const { test, expect } = require('@playwright/test');
const path = require('node:path');
const fs = require('node:fs');
const output = path.resolve('artifacts/field-input-audit');
test.beforeEach(async ({ page }) => { await page.goto('/e2e/field-input-audit/input-audit.html'); });
const target = page => page.getByRole('textbox', { name: 'מספר אישי של הלקוח', exact: true });

test('customer search input normalizes; non-search fields and authentication remain unchanged', async ({ page }) => {
    for (const input of [target(page)]) {
        for (const [raw, result] of [['ד001234', 'S001234'], ['S001234', 'S001234'], ['001234', '001234'], ['ד!01', 'S!01'], ['', '']]) {
            await input.fill(raw); await expect(input).toHaveValue(result); await expect(input).toHaveAttribute('dir', 'ltr');
        }
    }
    for (const input of [page.getByRole('textbox', { name: 'מזהה דינמי', exact: true }), page.getByRole('textbox', { name: 'מזהה בעריכה', exact: true })]) {
        await input.fill('S001234'); await expect(input).toHaveValue('S001234');
    }
    for (const [label, value] of [['שם הלקוח', 'דניאל S001234'], ['טלפון ליצירת קשר', 'A123456789'], ['טקסט רגיל', 'דניאל S001234']]) {
        const input = page.getByRole('textbox', { name: label, exact: true });
        await input.fill(value); await expect(input).toHaveValue(value);
    }
    const local = page.locator('[name="local-development-personal-number"]'); await local.fill('   ');
    await page.getByRole('button', { name: 'כניסה', exact: true }).click();
    await expect(page.getByRole('alert')).toHaveText('יש להזין מזהה משתמש שאינו ריק.');
    await expect(page.getByTestId('login-value')).toHaveText(''); await expect(local).toHaveValue('   ');
    await local.fill('ד001234'); await page.getByRole('button', { name: 'כניסה', exact: true }).click();
    await expect(page.getByTestId('login-value')).toHaveText('ד001234');
    await local.fill('0012345'); await page.getByRole('button', { name: 'כניסה', exact: true }).click();
    await expect(page.getByTestId('login-value')).toHaveText('0012345');
});

test('typing, paste, middle editing, selection, clearing, undo/redo and rerender preserve the caret', async ({ page, context }) => {
    const input = target(page); await input.fill('001234');
    await input.evaluate(el => { el.focus(); el.setSelectionRange(0, 0); }); await page.keyboard.insertText('ד');
    await expect(input).toHaveValue('S001234'); expect(await input.evaluate(el => el.selectionStart)).toBe(1);
    await input.evaluate(el => el.setSelectionRange(0, 1)); await page.keyboard.insertText('S');
    await expect(input).toHaveValue('S001234'); expect(await input.evaluate(el => el.selectionStart)).toBe(1);
    await input.evaluate(el => el.setSelectionRange(3, 5)); await page.keyboard.insertText('A9');
    await expect(input).toHaveValue('S00A934'); expect(await input.evaluate(el => el.selectionStart)).toBe(5);
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await page.evaluate(() => navigator.clipboard.writeText('ד001234'));
    await input.press('Control+a'); await input.press('Control+v'); await expect(input).toHaveValue('S001234');
    await input.press('Control+z'); await expect(input).toHaveValue('S00A934');
    await input.press('Control+y'); await expect(input).toHaveValue('S001234');
    await input.evaluate(el => el.setSelectionRange(2, 5, 'backward'));
    await page.getByRole('button', { name: /רינדור נוסף/ }).evaluate(el => el.click());
    expect(await input.evaluate(el => [el.selectionStart, el.selectionEnd, el.selectionDirection])).toEqual([2, 5, 'backward']);
    await input.press('Control+a'); await input.press('Backspace'); await expect(input).toHaveValue('');
});

test('composition is left intact until committed, and autofill input events normalize', async ({ page }) => {
    const input = target(page); await input.focus();
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Input.imeSetComposition', { text: 'ד001234', selectionStart: 7, selectionEnd: 7 });
    await expect(input).toHaveValue('ד001234');
    await cdp.send('Input.insertText', { text: 'ד001234' });
    await expect(input).toHaveValue('S001234'); expect(await input.evaluate(el => el.selectionStart)).toBe(7);
    await input.evaluate(el => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, 'S0099');
        el.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertReplacementText', data: 'S0099' }));
    });
    await expect(input).toHaveValue('S0099');
});

test('controlled reset and light/dark narrower layouts', async ({ page }) => {
    await page.getByRole('button', { name: 'איפוס ערך מבוקר' }).click();
    await expect(page.getByRole('textbox', { name: 'טקסט רגיל', exact: true })).toHaveValue('');
    await target(page).fill('ד001234');
    for (const viewport of [{ width: 1600, height: 900 }, { width: 420, height: 740 }]) {
        await page.setViewportSize(viewport);
        for (const theme of ['light', 'dark']) {
            await page.evaluate(theme => { document.documentElement.dataset.theme = theme; document.documentElement.classList.toggle('dark', theme === 'dark'); document.documentElement.style.colorScheme = theme; }, theme);
            await target(page).scrollIntoViewIfNeeded(); await expect(target(page)).toHaveValue('S001234');
            expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
            await page.screenshot({ path: path.join(output, `after-input-${viewport.width}-${theme}.png`) });
        }
    }
    fs.writeFileSync(path.join(output, 'after-inputs.json'), JSON.stringify({ normalizedValue: await target(page).inputValue(), resetValue: await page.getByRole('textbox', { name: 'טקסט רגיל', exact: true }).inputValue() }, null, 2));
});
