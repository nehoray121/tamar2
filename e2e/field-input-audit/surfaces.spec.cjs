const { prepareLocalBrowserSession } = require('../support/local-browser-session.cjs');
const { pickTime } = require('../time-picker.cjs');
const { test, expect } = require('@playwright/test');
const fs = require('node:fs');
const { setup } = require('./fixtures.cjs');

test('dependent values clear for an empty mapping and cascade through grandchildren', async ({ page }) => {
    const state = await setup(page);
    state.value.fields = [
        { id: 'parent', name: 'אב בדיקה', type: 'select', options: ['A', 'B', 'C'], required: false },
        { id: 'child', name: 'ילד בדיקה', type: 'select', options: ['X', 'Y'], parentId: 'parent', dependencyMap: { A: ['X'], B: [], C: ['Y'] } },
        { id: 'grandchild', name: 'נכד בדיקה', type: 'select', options: ['G'], parentId: 'child', dependencyMap: { X: ['G'] } }
    ];
    await page.goto('/e2e/field-input-audit/dependency-audit.html');
    await page.getByLabel('אב בדיקה').selectOption('A');
    await page.getByLabel('ילד בדיקה').selectOption('X');
    await page.getByLabel('נכד בדיקה').selectOption('G');
    await page.getByLabel('אב בדיקה').selectOption('B');
    const values = JSON.parse(await page.getByTestId('dependency-values').textContent());
    if (process.env.TAMAR_AUDIT_BEFORE_OTHER === '1') {
        expect(values.child).toBe('X'); expect(values.grandchild).toBe('G');
        fs.writeFileSync('artifacts/field-input-audit/before-dependency.json', JSON.stringify(values, null, 2));
    } else {
        expect(values.child).toBe(''); expect(values.grandchild).toBe('');
        await expect(page.getByLabel('ילד בדיקה')).toBeDisabled();
        await expect(page.getByLabel('נכד בדיקה')).toBeDisabled();
        await page.getByLabel('אב בדיקה').selectOption('C');
        await page.getByLabel('ילד בדיקה').selectOption('Y');
        await page.getByLabel('אב בדיקה').selectOption('');
        expect(JSON.parse(await page.getByTestId('dependency-values').textContent()).child).toBe('');
    }
    expect(state.errors).toEqual([]);
});

test('shared field types: time/date, ordered checkboxes, multiselect, multiline, read-only and date filters', async ({ page }) => {
    await page.goto('/e2e/field-input-audit/input-audit.html');
    await pickTime(page, 'סוג time', '00:00');
    await page.getByLabel('סוג date', { exact: true }).fill('2026-09-24');
    await page.getByLabel('סוג select', { exact: true }).selectOption('B');
    const boxes = page.getByRole('group', { name: 'סוג checkboxes' });
    await boxes.getByLabel('B', { exact: true }).check(); await boxes.getByLabel('A', { exact: true }).check();
    const multi = page.getByRole('region', { name: 'field-types' });
    await multi.getByRole('button', { name: 'B', exact: true }).click();
    await page.getByLabel('סוג longtext', { exact: true }).fill('שורה בעברית\nSecond line');
    const values = JSON.parse(await page.getByTestId('typed-values').textContent());
    expect(values).toEqual({ checkboxes: ['A', 'B', 'historical'], time: '00:00', date: '2026-09-24', multiselect: ['B'], select: 'B', longtext: 'שורה בעברית\nSecond line' });
    await page.getByRole('button', { name: 'סוג time · 00:00', exact: true }).click();
    await page.getByRole('dialog', { name: 'בחירת שעה עבור סוג time' }).getByRole('button', { name: 'ניקוי', exact: true }).click();
    await expect(page.getByRole('button', { name: 'סוג time · בחרו שעה', exact: true })).toBeVisible();
    expect(JSON.parse(await page.getByTestId('typed-values').textContent()).time).toBe('');
    await expect(page.getByLabel('תצוגה בלבד')).toHaveAttribute('readonly', ''); await expect(page.getByLabel('תצוגה בלבד')).toHaveValue('S001234');
    await page.getByLabel('מתאריך', { exact: true }).fill('2026-01-01');
    await page.getByLabel('עד', { exact: true }).fill('2026-09-24');
    await page.getByLabel('מיון', { exact: true }).selectOption('desc');
    await page.getByRole('button', { name: 'שבועי', exact: true }).click();
    expect(JSON.parse(await page.getByTestId('filters-value').textContent())).toMatchObject({ dateFrom: '2026-01-01', dateTo: '2026-09-24', grouping: 'weekly', sortOrder: 'desc' });
    await page.getByLabel('מתאריך', { exact: true }).fill(''); await expect(page.getByLabel('מתאריך', { exact: true })).toHaveValue('');
});

test('hierarchy creation: blank required name, Hebrew draft retained after failure and trimmed only on submission', async ({ page }) => {
    await page.goto('/e2e/field-input-audit/input-audit.html'); await page.getByRole('button', { name: 'פתח hierarchy' }).click();
    const name = page.getByTestId('organization-create-name');
    await name.fill('   '); await page.getByRole('button', { name: 'יצירת סביבה', exact: true }).click();
    await expect(page.getByRole('alert')).toHaveText('יש להזין שם סביבה.'); await expect(name).toHaveValue('   ');
    await name.fill(' שם סינתטי '); await page.getByTestId('organization-create-description').fill(' תיאור בדיקה ');
    await page.getByTestId('organization-create-ou').fill('00123');
    await page.getByRole('button', { name: 'יצירת סביבה', exact: true }).click();
    await expect(page.getByRole('alert')).toHaveText('כשל בדיקה זמני'); await expect(name).toHaveValue(' שם סינתטי ');
    await page.getByRole('button', { name: 'יצירת סביבה', exact: true }).click();
    expect(JSON.parse(await page.getByTestId('submitted-value').textContent())).toEqual({ name: 'שם סינתטי', description: 'תיאור בדיקה', ou: '00123' });
});

test('category modal: names remain empty, maximum length, failure retention and cancel', async ({ page }) => {
    await page.goto('/e2e/field-input-audit/input-audit.html'); await page.getByRole('button', { name: 'פתח category' }).click();
    const name = page.getByTestId('board-category-name'); const submit = page.getByTestId('board-category-submit');
    await name.fill('דוגמה'); await name.press('Control+a'); await name.press('Backspace'); await name.blur();
    await expect(name).toHaveValue(''); await expect(submit).toBeDisabled();
    await name.fill('x'.repeat(101)); expect((await name.inputValue()).length).toBe(100);
    await name.fill('שם עברי'); await submit.click(); await expect(page.getByText('כשל בדיקה זמני')).toBeVisible(); await expect(name).toHaveValue('שם עברי');
    await page.getByRole('button', { name: 'ביטול', exact: true }).click(); await expect(page.getByRole('dialog')).toHaveCount(0);
});

test('closure summary: required whitespace validation and failed API preserve draft', async ({ page }) => {
    await prepareLocalBrowserSession(page);
    await page.route(url => url.pathname.startsWith('/api/'), route => route.fulfill({ status: 500, json: { success: false, error: { code: 'FIXTURE_FAILURE', message: 'כשל בדיקה בסגירה' } } }));
    await page.goto('/e2e/field-input-audit/input-audit.html'); await page.getByRole('button', { name: 'פתח closure' }).click();
    const summary = page.getByLabel('סיכום טיפול / פתרון');
    await summary.fill('  '); await page.getByRole('button', { name: 'סגור פנייה', exact: true }).click();
    await expect(page.getByText('נדרש למלא סיכום טיפול')).toBeVisible(); await expect(summary).toHaveValue('  ');
    await summary.fill('סיכום עברי Details'); await page.getByRole('button', { name: 'סגור פנייה', exact: true }).click();
    await expect(page.getByText('אירעה תקלה פנימית בשרת. יש לנסות שוב לאחר בדיקת מצב הפעולה.')).toBeVisible(); await expect(summary).toHaveValue('סיכום עברי Details');
});

test('identity creation remains case-sensitive; names are untouched and email is outside the creation form', async ({ page }) => {
    await page.route(url => url.pathname.startsWith('/api/'), route => route.fulfill({ json: { success: true, data: { items: [], roles: [], systems: [], environments: [], subEnvironments: [], rooms: [] } } }));
    await page.goto('/e2e/field-input-audit/input-audit.html'); await page.getByRole('button', { name: 'פתח identity' }).click();
    const identifier = page.locator('.user-management-surface').getByLabel('מספר אישי', { exact: true });
    await identifier.fill('S001234'); await expect(identifier).toHaveValue('S001234');
    await identifier.fill(''); await identifier.blur(); await expect(identifier).toHaveValue('');
    await page.getByLabel('שם מלא', { exact: true }).fill('דניאל בדיקה'); await expect(page.getByLabel('שם מלא', { exact: true })).toHaveValue('דניאל בדיקה');
    await expect(page.locator('.user-management-surface input[type=email]')).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'צור משתמש', exact: true })).toBeDisabled();
});
