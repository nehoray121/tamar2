const { test } = require('@playwright/test');
const { expect, runtime, open, navigate, capture } = require('./browser-helpers.cjs');
const run = runtime();
async function api(url, actor = 'room', method = 'GET', body, version) {
    const response = await fetch(run.api + '/api' + url, { method, headers: { Authorization: 'Bearer ' + run.actors[actor].token, 'Content-Type': 'application/json', ...(version === undefined ? {} : { 'If-Match': String(version) }) }, ...(body ? { body: JSON.stringify(body) } : {}) });
    const result = await response.json(); if (!response.ok) throw Error(JSON.stringify(result)); return result.data;
}
const settingsUrl = '/settings/rooms/' + run.rooms[0].id;
async function settings() { return api(settingsUrl); }
async function reset() {
    const current = await settings();
    const value = { ...current.value, fields: [{ id: 'persisted-new-name', name: 'שדה חדש', type: 'text', active: true, visible: true, showInRow: true, showInDetails: true, showInNewInquiry: true, width: 'חצי רוחב', group: 'room', scope: 'room', required: false }], sections: [], tableFields: [] };
    delete value.dashboardKpiIds;
    await api(settingsUrl, 'room', 'PUT', { value }, current.version);
}
async function display(page) { await navigate(page, 'settings'); await page.getByRole('button', { name: 'הגדרות תצוגה', exact: true }).click(); }
async function addTableColumn(page, name) {
    await page.getByRole('button', { name: 'הוסף עמודה', exact: true }).click();
    await page.getByRole('menu', { name: 'שדות זמינים להוספה' }).getByRole('menuitem', { name, exact: true }).click();
}
async function savedSelection(predicate) { await expect.poll(async () => predicate((await settings()).value)).toBe(true); }
const modal = page => page.locator('.dashboard-modal-v4b--inquiries');
async function bodyClick(page, title) {
    const card = page.locator('.tamar-claude-kpi').filter({ has: page.getByText(title, { exact: true }) });
    const box = await card.boundingBox(); await page.mouse.click(box.x + box.width / 2, box.y + box.height - 18);
}

test.beforeEach(reset);
test('ordinary account: every metric, body and keyboard, pagination, real inquiry details', async ({ browser }) => {
    const { page, context, errors } = await open(browser, 'user');
    await expect(page.getByRole('button', { name: 'עריכת מדדים', exact: true })).toHaveCount(0);
    await expect(page.locator('.tamar-claude-kpi__action, .tamar-kpi-add-card')).toHaveCount(0);
    const data = await api('/dashboard?roomId=' + run.rooms[0].id, 'user');
    const cases = [['פניות פתוחות', data.metrics.open], ['פניות באיחור', data.metrics.overdue], ['דחופות פתוחות', data.metrics.urgentOpen], ['ללא גורם מטפל', data.metrics.unassigned], ['זמן טיפול ממוצע', data.metrics.closed], ['טופלו לאחרונה', data.metrics.recentlyHandled]];
    for (const [title, count] of cases) {
        if (title === 'זמן טיפול ממוצע') await page.getByRole('button', { name: 'פתח פירוט עבור ' + title }).press('Enter');
        else if (title === 'דחופות פתוחות') await page.getByRole('button', { name: 'פתח פירוט עבור ' + title }).press('Space');
        else await bodyClick(page, title);
        await expect(modal(page).getByRole('heading', { name: title, exact: true })).toBeVisible();
        await expect(modal(page).locator('.dashboard-count-chip-v4b strong')).toHaveText(String(count));
        await expect(modal(page).locator('.dashboard-modal-inquiry-row-v4b')).toHaveCount(Math.min(count, 25));
        if (title === 'פניות פתוחות') {
            const first = await modal(page).locator('.dashboard-modal-inquiry-row-v4b').first().getAttribute('aria-label');
            await modal(page).getByRole('button', { name: 'הבא', exact: true }).click();
            await expect(modal(page).getByText(/עמוד 2 מתוך/)).toBeVisible();
            await expect(modal(page).locator('.dashboard-modal-inquiry-row-v4b').first()).not.toHaveAttribute('aria-label', first);
            await capture(page, 'after-regular-kpi-pagination-dark');
        }
        if (title === 'זמן טיפול ממוצע') await capture(page, 'after-average-contributors');
        await page.keyboard.press('Escape'); await expect(modal(page)).toHaveCount(0);
    }
    await capture(page, 'after-regular-dashboard-dark');
    await bodyClick(page, 'פניות פתוחות');
    await modal(page).locator('.dashboard-modal-inquiry-row-v4b').first().click();
    await expect(page.getByTestId('ticket-details-modal')).toBeVisible();
    await expect(page.getByTestId('ticket-details-modal')).toContainText('נתוני בדיקה מבודדים');
    await capture(page, 'after-inquiry-from-metric');
    expect(errors).toEqual([]); await context.close();
});

test('manager saves order and removal; ordinary and other-room accounts cannot manage', async ({ browser }) => {
    const { page, context, errors } = await open(browser, 'room');
    await page.getByRole('button', { name: 'עריכת מדדים', exact: true }).click();
    await page.locator('.tamar-kpi-editor-card').filter({ hasText: 'טופלו לאחרונה' }).hover();
    await page.getByRole('button', { name: 'הסר את טופלו לאחרונה', exact: true }).click();
    await page.locator('.tamar-kpi-editor-available').filter({ hasText: 'סה״כ פניות' }).click();
    await page.getByRole('button', { name: 'העבר את סה״כ פניות למעלה', exact: true }).click();
    await page.locator('.tamar-kpi-editor__footer').getByRole('button', { name: 'שמירה', exact: true }).click();
    await savedSelection(value => value.dashboardKpiIds?.[4] === 'total');
    await expect(page.locator('.tamar-kpi-editor')).toHaveCount(0);
    await page.getByRole('button', { name: 'עריכת מדדים', exact: true }).click();
    await page.getByRole('button', { name: 'הסר את פניות באיחור', exact: true }).click();
    await page.locator('.tamar-kpi-editor__footer').getByRole('button', { name: 'שמירה', exact: true }).click();
    await savedSelection(value => !value.dashboardKpiIds.includes('overdue'));
    await expect(modal(page)).toHaveCount(0);
    await capture(page, 'after-manager-metrics');
    await page.reload(); await expect(page.locator('.dashboard-page-v4b')).toBeVisible();
    await expect(page.getByRole('button', { name: 'פתח פירוט עבור פניות באיחור', exact: true })).toHaveCount(0);
    await bodyClick(page, 'סה״כ פניות');
    await expect(modal(page).locator('.dashboard-count-chip-v4b strong')).toHaveText('310');
    await modal(page).getByRole('textbox').fill('QA-310');
    await expect(modal(page).locator('.dashboard-modal-inquiry-row-v4b')).toHaveCount(1);
    await expect(modal(page)).toContainText('QA-310');
    await page.keyboard.press('Escape');
    await navigate(page, 'dashboard', 1);
    await expect(page.locator('.dashboard-page-v4b')).toBeVisible();
    await expect(page.getByRole('button', { name: 'עריכת מדדים', exact: true })).toHaveCount(0);
    await bodyClick(page, 'פניות פתוחות'); await expect(modal(page).getByText('לא נמצאו פניות', { exact: true })).toBeVisible();
    await capture(page, 'after-other-room-empty-metric');
    await page.keyboard.press('Escape'); await navigate(page, 'dashboard', 0);
    await expect(page.getByRole('button', { name: 'עריכת מדדים', exact: true })).toBeVisible();
    expect(errors).toEqual([]); await context.close();
    for (const actor of ['sub', 'environment', 'otherRoom', 'otherSub', 'otherEnvironment']) {
        const entry = await open(browser, actor);
        if (actor === 'sub' || actor === 'environment') await expect(entry.page.getByRole('button', { name: 'עריכת מדדים', exact: true })).toBeVisible();
        else await expect(entry.page.getByRole('button', { name: 'עריכת מדדים', exact: true })).toHaveCount(0);
        await entry.context.close();
    }
});

test('active date filter and empty results; failed list has retry and no unfiltered fallback', async ({ browser }) => {
    const { page, context } = await open(browser, 'user');
    await page.locator('.tamar-period-trend-v2').getByRole('button', { name: 'הרחב', exact: true }).click();
    const dates = page.locator('input[type="date"]');
    const zeroResponse = page.waitForResponse(r => new URL(r.url()).pathname === '/api/dashboard' && r.ok());
    await dates.first().fill('2099-01-01');
    await zeroResponse;
    await page.getByRole('button', { name: 'מזער', exact: true }).click();
    await expect(page.locator('.tamar-claude-kpi').first().locator('.tamar-claude-kpi__value')).toHaveText('0');
    await bodyClick(page, 'פניות פתוחות');
    await expect(modal(page).getByText('לא נמצאו פניות', { exact: true })).toBeVisible();
    await capture(page, 'after-filtered-zero'); await page.keyboard.press('Escape');
    await page.locator('.tamar-period-trend-v2').getByRole('button', { name: 'הרחב', exact: true }).click();
    const responsePromise = page.waitForResponse(r => new URL(r.url()).pathname === '/api/dashboard' && r.ok());
    await dates.first().fill(new Date(Date.now() - 3 * 86400000).toISOString().slice(0,10));
    const dashResponse = await responsePromise;
    await page.getByRole('button', { name: 'מזער', exact: true }).click();
    const dash = (await dashResponse.json()).data;
    await bodyClick(page, 'פניות פתוחות'); await expect(modal(page).locator('.dashboard-count-chip-v4b strong')).toHaveText(String(dash.metrics.open));
    await page.keyboard.press('Escape');
    await page.route('**/api/dashboard/kpi-items?**', route => route.fulfill({ status: 503, json: { success: false, error: { message: 'כשל בדיקה מבוקר', code: 'TEST_FAILURE' } } }));
    await bodyClick(page, 'פניות פתוחות'); await expect(modal(page).getByRole('alert')).toBeVisible();
    await expect(modal(page).getByText('לא נמצאו פניות', { exact: true })).toHaveCount(0);
    await page.unroute('**/api/dashboard/kpi-items?**'); await modal(page).getByRole('button', { name: 'נסה שוב' }).click();
    await expect(modal(page).locator('.dashboard-count-chip-v4b strong')).toHaveText(String(dash.metrics.open));
    await context.close();
});

for (const theme of ['dark', 'light']) test('display existing and newly created fields persist and match details and row: ' + theme, async ({ browser }) => {
    const { page, context, errors } = await open(browser, 'room', theme);
    await display(page);
    await expect(page.getByText('לא נבחרו שדות חדר לתצוגה', { exact: true })).toBeVisible();
    await expect(page.getByTestId('ticket-detail-card')).toHaveCount(8);
    await page.getByRole('button', { name: 'הוסף קבוצת שדות', exact: true }).click();
    await page.getByRole('combobox', { name: /הוסף שדה לקבוצה/ }).selectOption('persisted-new-name');
    await expect(page.getByTestId('live-display-preview').locator('[data-inquiry-field="persisted-new-name"]')).toContainText('ערך לדוגמה');
    await savedSelection(value => value.sections.flatMap(s => s.fields).some(f => f.id === 'persisted-new-name'));
    await capture(page, 'after-details-' + theme);
    await page.getByRole('button', { name: 'פנייה בטבלה', exact: true }).click();
    const picker = page.getByRole('button', { name: 'הוסף עמודה', exact: true });
    await picker.focus(); await page.keyboard.press('ArrowDown'); await page.keyboard.press('Enter');
    await expect(page.getByText('1 מתוך 6 עמודות', { exact: true })).toBeVisible();
    await expect(page.getByTestId('live-display-preview')).toContainText('שדה חדש');
    await savedSelection(value => value.tableFields.length === 1);
    // Return to fields via the actual settings navigation, then create.
    await page.getByRole('button', { name: 'הגדרות פנייה', exact: true }).click();
    await page.locator('[data-template-type="text"]').click();
    await page.getByLabel('שם השדה', { exact: true }).fill('שדה נוסף ' + theme);
    await page.getByLabel('טקסט מנחה', { exact: true }).fill('טקסט בדיקה');
    await page.getByLabel('שדה חובה', { exact: true }).check();
    await page.getByRole('button', { name: 'שמירה', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'בחר תבנית', exact: true })).toBeVisible();
    await expect(page.locator('[data-template-type][aria-pressed="true"]')).toHaveCount(0);
    const persisted = (await settings()).value;
    const newField = persisted.fields.find(f => f.name === 'שדה נוסף ' + theme); expect(newField).toBeTruthy();
    expect(persisted.tableFields).toEqual(['persisted-new-name']);
    expect(persisted.sections.flatMap(s => s.fields).map(f => f.id)).toEqual(['persisted-new-name']);
    await capture(page, 'after-field-create-reset-' + theme);
    await page.getByRole('button', { name: 'הגדרות תצוגה', exact: true }).click();
    await page.getByRole('combobox', { name: /הוסף שדה לקבוצה/ }).selectOption(newField.id);
    await savedSelection(value => value.sections.flatMap(s => s.fields).length === 2);
    await page.getByRole('button', { name: 'פנייה בטבלה', exact: true }).click();
    await addTableColumn(page, newField.name);
    await expect(page.getByText('2 מתוך 6 עמודות', { exact: true })).toBeVisible();
    await picker.click();
    await expect(page.getByRole('menuitem', { name: newField.name, exact: true })).toHaveCount(0);
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'העבר את העמודה שדה נוסף ' + theme + ' למיקום הקודם', exact: true }).click();
    await savedSelection(value => value.tableFields[0] === newField.id);
    await expect(page.getByTestId('live-display-preview')).toContainText('ערך לדוגמה');
    await capture(page, 'after-table-' + theme);
    await page.reload(); await expect(page.locator('.dashboard-page-v4b')).toBeVisible(); await display(page);
    await expect(page.getByTestId('live-display-preview')).toContainText('שדה נוסף ' + theme);
    await page.getByRole('button', { name: 'פנייה בטבלה', exact: true }).click();
    await expect(page.getByText('2 מתוך 6 עמודות', { exact: true })).toBeVisible();
    const previewRow = page.getByTestId('live-display-preview').getByTestId('board-item-row');
    expect(await previewRow.locator('.inquiry-muted-text').allTextContents()).toEqual(['', 'שדה נוסף ' + theme, 'שדה חדש']);
    await page.getByRole('button', { name: 'הסר את העמודה שדה חדש מהטבלה', exact: true }).click();
    await expect(previewRow).not.toContainText('שדה חדש');
    await expect(page.getByText('1 מתוך 6 עמודות', { exact: true })).toBeVisible();
    await savedSelection(value => value.tableFields.length === 1);
    await addTableColumn(page, 'שדה חדש');
    await savedSelection(value => value.tableFields.join(',') === [newField.id, 'persisted-new-name'].join(','));
    await navigate(page, 'open_complaints');
    const actualRow = page.getByTestId('board-item-row').first();
    await expect(actualRow).toContainText('ערך שמור');
    const actualValues = await actualRow.locator('.inquiry-secondary-text').allTextContents();
    expect(actualValues[1]).toBe('לא זמין'); expect(actualValues[2]).toMatch(/^ערך שמור/);
    await capture(page, 'after-real-table-' + theme);
    await navigate(page, 'dashboard'); await bodyClick(page, 'פניות פתוחות');
    await modal(page).locator('.dashboard-modal-inquiry-row-v4b').first().click();
    await expect(page.getByTestId('ticket-details-modal')).toContainText('שדה נוסף ' + theme);
    await expect(page.getByTestId('ticket-details-modal').locator('[data-inquiry-field="persisted-new-name"]')).toContainText('ערך שמור');
    await capture(page, 'after-real-details-' + theme);
    expect(errors).toEqual([]); await context.close();
});

test('create failure and validation preserve draft; double save guarded; second creation clean; edit stays open', async ({ browser }) => {
    const { page, context, errors } = await open(browser, 'room'); await navigate(page, 'settings');
    await page.locator('[data-template-type="select"]').click();
    await page.getByLabel('שם השדה', { exact: true }).fill('');
    await page.getByRole('button', { name: 'שמירה', exact: true }).click();
    await expect(page.getByRole('alert')).toContainText('יש להזין שם');
    await page.getByLabel('שם השדה', { exact: true }).fill('טיוטה נשמרת');
    await page.getByLabel('טקסט מנחה', { exact: true }).fill('לא לאבד');
    await page.getByLabel('שדה חובה', { exact: true }).check();
    await page.route('**/api/settings/rooms/*', route => route.request().method() === 'PUT' ? route.fulfill({ status: 503, json: { success: false, error: { code: 'TEST_SAVE_FAILURE', message: 'השמירה נכשלה בבדיקה' } } }) : route.continue());
    await page.getByRole('button', { name: 'שמירה', exact: true }).click();
    await expect(page.locator('.tfe-error[role="alert"]')).toBeVisible();
    await expect(page.getByLabel('שם השדה', { exact: true })).toHaveValue('טיוטה נשמרת');
    await expect(page.getByLabel('טקסט מנחה', { exact: true })).toHaveValue('לא לאבד');
    await expect(page.getByLabel('שדה חובה', { exact: true })).toBeChecked();
    await capture(page, 'after-create-failure-preserves-draft');
    await page.unroute('**/api/settings/rooms/*');
    let writes = 0;
    await page.route('**/api/settings/rooms/*', async route => {
        if (route.request().method() === 'PUT') { writes++; await new Promise(resolve => setTimeout(resolve, 350)); }
        await route.continue();
    });
    await page.getByRole('button', { name: 'שמירה', exact: true }).evaluate(button => { button.click(); button.click(); });
    await expect(page.getByRole('heading', { name: 'בחר תבנית', exact: true })).toBeVisible(); expect(writes).toBe(1);
    const first = (await settings()).value.fields.find(f => f.name === 'טיוטה נשמרת'); expect(first).toBeTruthy();
    await page.locator('[data-template-type="select"]').click();
    await expect(page.getByLabel('שם השדה', { exact: true })).toHaveValue('שדה חדש');
    await expect(page.getByLabel('שדה חובה', { exact: true })).not.toBeChecked();
    await expect(page.getByLabel('טקסט מנחה', { exact: true })).not.toHaveValue('לא לאבד');
    await expect(page.getByRole('radio', { name: 'ללא תלות', exact: true })).toBeChecked();
    await page.getByLabel('שם השדה', { exact: true }).fill('שדה שני'); await page.getByRole('button', { name: 'שמירה', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'בחר תבנית', exact: true })).toBeVisible();
    const after = (await settings()).value; expect(after.fields).toHaveLength(3); expect(new Set(after.fields.map(f => f.id)).size).toBe(3);
    expect(after.sections).toEqual([]); expect(after.tableFields).toEqual([]);
    await page.getByText('שדה שני', { exact: true }).click();
    await page.getByLabel('שם השדה', { exact: true }).fill('שדה שני נערך'); await page.getByRole('button', { name: 'שמירה', exact: true }).click();
    await expect(page.locator('[data-editor-mode="edit"]')).toBeVisible();
    await expect(page.getByText('השינויים נשמרו', { exact: true })).toBeVisible();
    await expect(page.getByLabel('שם השדה', { exact: true })).toHaveValue('שדה שני נערך');
    await capture(page, 'after-edit-remains-open'); expect(errors).toEqual([]); await context.close();
});

test('settings loading failure differs from an empty room and retries', async ({ browser }) => {
    const { page, context } = await open(browser, 'room');
    await page.route('**/api/settings/rooms/*', route => route.fulfill({ status: 503, json: { success: false, error: { code: 'TEST_FAILURE', message: 'תקלה בטעינה' } } }));
    await navigate(page, 'settings');
    await expect(page.getByRole('button', { name: /נסה שוב/ })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'בחר תבנית', exact: true })).toHaveCount(0);
    await capture(page, 'after-settings-load-error');
    await page.unroute('**/api/settings/rooms/*'); await page.getByRole('button', { name: /נסה שוב/ }).click();
    await expect(page.getByRole('heading', { name: 'בחר תבנית', exact: true })).toBeVisible();
    await context.close();
});

test('table eligibility, six-column limit, removal and immediate preview in light RTL', async ({ browser }) => {
    const current = await settings();
    const template = current.value.fields[0];
    const fields = [template, ...['text', 'select', 'multiselect', 'date', 'time', 'longtext'].map((type, i) => ({ ...template, id: 'eligible-' + i, type, name: 'עמודה ' + i, options: ['א', 'ב'] })),
        { ...template, id: 'inactive', active: false }, { ...template, id: 'invisible', visible: false }, { ...template, id: 'details-only', showInRow: false }];
    await api(settingsUrl, 'room', 'PUT', { value: { ...current.value, fields } }, current.version);
    const { page, context, errors } = await open(browser, 'room', 'light');
    await bodyClick(page, 'פניות פתוחות'); await expect(modal(page).locator('.dashboard-modal-inquiry-row-v4b')).toHaveCount(25);
    await capture(page, 'after-kpi-light'); await page.keyboard.press('Escape');
    await display(page); await page.getByRole('button', { name: 'פנייה בטבלה', exact: true }).click();
    const picker = page.getByRole('button', { name: 'הוסף עמודה', exact: true });
    await picker.click();
    expect(await page.getByRole('menuitem').allTextContents()).toEqual(fields.slice(0, 7).map(f => f.name));
    await page.keyboard.press('Escape');
    for (const field of fields.slice(0, 6)) await addTableColumn(page, field.name);
    await expect(page.getByText('6 מתוך 6 עמודות', { exact: true })).toBeVisible();
    await expect(picker).toBeDisabled();
    await savedSelection(value => value.tableFields.length === 6);
    await page.getByRole('button', { name: 'הסר את העמודה עמודה 2 מהטבלה', exact: true }).click();
    await expect(page.getByText('5 מתוך 6 עמודות', { exact: true })).toBeVisible();
    await expect(page.getByTestId('live-display-preview')).not.toContainText('עמודה 2');
    await picker.click();
    expect(await page.getByRole('menuitem').allTextContents()).toEqual(['עמודה 2', 'עמודה 5']);
    await page.getByRole('menuitem', { name: 'עמודה 5', exact: true }).click();
    await savedSelection(value => value.tableFields.at(-1) === 'eligible-5');
    await expect(page.getByTestId('live-display-preview')).toContainText('עמודה 5');
    await capture(page, 'after-six-columns-light'); expect(errors).toEqual([]); await context.close();
});

test('dependent creation clears options, cached parent, mapping navigation and preview answers', async ({ browser }) => {
    const current = await settings();
    const parent = { ...current.value.fields[0], id: 'parent-qa', name: 'אב לבדיקה', type: 'select', options: Array.from({ length: 7 }, (_, i) => 'אב ' + (i + 1)) };
    await api(settingsUrl, 'room', 'PUT', { value: { ...current.value, fields: [...current.value.fields, parent] } }, current.version);
    const { page, context, errors } = await open(browser, 'room'); await navigate(page, 'settings');
    await page.locator('[data-template-type="select"]').click();
    await page.getByLabel('שם השדה', { exact: true }).fill('ילד ראשון');
    await page.getByRole('button', { name: /אפשרויות בחירה/ }).click();
    await page.getByRole('textbox', { name: 'אפשרות חדשה', exact: true }).fill('אפשרות ייחודית');
    await page.getByRole('button', { name: 'הוספה', exact: true }).click();
    await page.getByRole('radio', { name: 'תלוי בשדה אחר', exact: true }).check();
    await page.getByRole('combobox', { name: 'שדה אב', exact: true }).selectOption(parent.id);
    await page.getByRole('button', { name: 'קבוצת ערכי האב הבאה', exact: true }).click();
    await expect(page.getByRole('tab', { name: 'אב 6', exact: true })).toHaveAttribute('aria-selected', 'true');
    await page.getByRole('group', { name: 'אפשרויות למיפוי', exact: true }).getByLabel('אפשרות ייחודית', { exact: true }).check();
    // Exercise the dependency cache before saving, then leave populated preview answers.
    await page.getByRole('radio', { name: 'ללא תלות', exact: true }).check();
    await page.getByRole('radio', { name: 'תלוי בשדה אחר', exact: true }).check();
    await expect(page.getByRole('combobox', { name: 'שדה אב', exact: true })).toHaveValue(parent.id);
    await page.getByRole('button', { name: 'תצוגה מקדימה', exact: true }).click();
    await page.getByRole('combobox', { name: parent.name, exact: true }).selectOption('אב 6');
    await page.getByRole('combobox', { name: 'ילד ראשון', exact: true }).selectOption('אפשרות ייחודית');
    await capture(page, 'before-dependent-create-save');
    await page.getByRole('button', { name: 'שמירה', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'בחר תבנית', exact: true })).toBeVisible();
    const saved = (await settings()).value.fields.find(f => f.name === 'ילד ראשון');
    expect(saved.parentId).toBe(parent.id); expect(saved.dependencyMap['אב 6']).toEqual(['אפשרות ייחודית']);
    await page.locator('[data-template-type="select"]').click();
    await expect(page.getByRole('radio', { name: 'ללא תלות', exact: true })).toBeChecked();
    await expect(page.getByLabel('שם השדה', { exact: true })).toHaveValue('שדה חדש');
    await page.getByRole('button', { name: /אפשרויות בחירה/ }).click();
    await expect(page.getByRole('list', { name: 'אפשרויות השדה', exact: true })).not.toContainText('אפשרות ייחודית');
    await expect(page.getByRole('textbox', { name: 'אפשרות חדשה', exact: true })).toHaveValue('');
    await page.getByRole('radio', { name: 'תלוי בשדה אחר', exact: true }).check();
    await expect(page.getByRole('combobox', { name: 'שדה אב', exact: true })).toHaveValue('');
    await page.getByRole('combobox', { name: 'שדה אב', exact: true }).selectOption(parent.id);
    await expect(page.getByRole('tab', { name: 'אב 1', exact: true })).toHaveAttribute('aria-selected', 'true');
    await expect(page.getByRole('group', { name: 'אפשרויות למיפוי', exact: true }).locator('input:checked')).toHaveCount(0);
    await page.getByRole('button', { name: 'תצוגה מקדימה', exact: true }).click();
    await expect(page.getByRole('combobox', { name: parent.name, exact: true })).toHaveValue('');
    await expect(page.getByRole('combobox', { name: 'שדה חדש', exact: true })).toHaveValue('');
    await expect(page.locator('.tfe-error[role="alert"]')).toHaveCount(0);
    await capture(page, 'after-dependent-reset'); expect(errors).toEqual([]); await context.close();
});

test('settings waiting for the server shows loading rather than empty fields', async ({ browser }) => {
    const { page, context } = await open(browser, 'room');
    let release; const ready = new Promise(resolve => { release = resolve; });
    await page.route('**/api/settings/rooms/*', async route => { await ready; await route.continue(); });
    await navigate(page, 'settings');
    try {
        await expect(page.getByText('טוען נתונים...', { exact: true })).toBeVisible();
        await expect(page.getByRole('heading', { name: 'בחר תבנית', exact: true })).toHaveCount(0);
        await capture(page, 'after-settings-loading');
    } finally { release(); }
    await expect(page.getByRole('heading', { name: 'בחר תבנית', exact: true })).toBeVisible();
    await context.close();
});

test('all 14 catalog metrics open their server population for an ordinary user', async ({ browser }) => {
    const dashboard = await api('/dashboard?roomId=' + run.rooms[0].id, 'user');
    const m = dashboard.metrics;
    const catalog = [
        ['open', 'פניות פתוחות', m.open], ['overdue', 'פניות באיחור', m.overdue],
        ['urgent', 'דחופות פתוחות', m.urgentOpen], ['unassigned', 'ללא גורם מטפל', m.unassigned],
        ['averageTime', 'זמן טיפול ממוצע', m.closed], ['recentlyHandled', 'טופלו לאחרונה', m.recentlyHandled],
        ['total', 'סה״כ פניות', m.total], ['closed', 'פניות סגורות', m.closed],
        ['openedToday', 'נפתחו היום', m.openedToday], ['closureRate', 'אחוז סגירה', m.closed],
        ['unassignedRate', 'אחוז ללא מטפל', m.unassigned], ['overdueRate', 'אחוז באיחור', m.overdue],
        ['urgentRate', 'אחוז דחופות', m.urgentOpen], ['assignedOpen', 'פתוחות עם מטפל', m.open - m.unassigned]
    ];
    for (let start = 0; start < catalog.length; start += 6) {
        const group = catalog.slice(start, start + 6), current = await settings();
        await api(settingsUrl, 'room', 'PUT', { value: { ...current.value, dashboardKpiIds: group.map(([id]) => id) } }, current.version);
        const { page, context, errors } = await open(browser, 'user');
        for (const [, title, count] of group) {
            await expect(page.getByRole('button', { name: 'פתח פירוט עבור ' + title, exact: true })).toBeVisible();
            await bodyClick(page, title);
            await expect(modal(page).getByRole('heading', { name: title, exact: true })).toBeVisible();
            await expect(modal(page).locator('.dashboard-count-chip-v4b strong')).toHaveText(String(count));
            if (count) await expect(modal(page).locator('.dashboard-modal-inquiry-row-v4b')).toHaveCount(Math.min(count, 25));
            else await expect(modal(page).getByText('לא נמצאו פניות', { exact: true })).toBeVisible();
            await page.keyboard.press('Escape');
        }
        expect(errors).toEqual([]); await context.close();
    }
});
