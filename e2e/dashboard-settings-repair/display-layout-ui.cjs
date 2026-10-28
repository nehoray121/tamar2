const fs = require('node:fs'), path = require('node:path');
const { chromium, expect, open, navigate, runtime, output } = require('./browser-helpers.cjs');
const run = runtime();
const before = process.argv.includes('--before');
const names = ['נושא הפנייה', 'אזור שירות', 'איש קשר', 'תאריך יעד', 'סוג טיפול', 'צוות אחראי', 'הערות'];
const fields = names.map((name, i) => ({ id: 'layout-ui-' + i, name, type: 'text', active: true, visible: true, showInRow: true, showInDetails: true, showInNewInquiry: true, width: 'חצי רוחב', group: 'room', scope: 'room', required: false }));
async function settings(value) {
    const url = run.api + '/api/settings/rooms/' + run.rooms[0].id;
    const headers = { Authorization: 'Bearer ' + run.actors.room.token, 'Content-Type': 'application/json' };
    const response = await fetch(url, { headers }); expect(response.ok).toBe(true);
    const current = (await response.json()).data;
    if (!value) return current.value;
    const saved = await fetch(url, { method: 'PUT', headers: { ...headers, 'If-Match': String(current.version) }, body: JSON.stringify({ value: { ...current.value, ...value } }) });
    expect(saved.ok).toBe(true);
}
async function table(page) {
    await navigate(page, 'settings');
    await page.getByRole('button', { name: 'הגדרות תצוגה', exact: true }).click();
    await page.getByRole('button', { name: 'פנייה בטבלה', exact: true }).click();
    await page.evaluate(() => document.fonts.ready);
}
const editor = page => page.locator('section').filter({ has: page.getByRole('heading', { name: 'שדות בשורת פנייה', exact: true }) });
const cards = page => editor(page).locator('[draggable="true"]');
const card = (page, name) => cards(page).filter({ has: page.getByText(name, { exact: true }) });
const picker = page => page.getByRole('button', { name: 'הוסף עמודה', exact: true });
async function addColumn(page, name) {
    await picker(page).click();
    await page.getByRole('menu', { name: 'שדות זמינים להוספה' }).getByRole('menuitem', { name, exact: true }).click();
}
async function order(page, expected) {
    await expect.poll(async () => (await settings()).tableFields).toEqual(expected.map(i => fields[i].id));
    await expect.poll(() => cards(page).locator('span[title]').allTextContents()).toEqual(expected.map(i => names[i]));
    const labels = await page.getByTestId('live-display-preview').getByTestId('board-item-row').locator('.inquiry-muted-text').allTextContents();
    expect(labels.slice(1)).toEqual(expected.map(i => names[i]));
}
async function measure(page) {
    return cards(page).evaluateAll(nodes => nodes.map(node => ({ name: node.querySelector('span[title]').textContent,
        buttons: [...node.querySelectorAll('button')].map(el => { const b = el.getBoundingClientRect(); return { label: el.getAttribute('aria-label'), x: b.x, y: b.y, width: b.width, height: b.height, disabled: el.disabled, opacity: getComputedStyle(el).opacity, svgTransform: getComputedStyle(el.querySelector('svg')).transform, path: el.querySelector('path').getAttribute('d') }; }) })));
}
async function capture(page, suffix) {
    await editor(page).scrollIntoViewIfNeeded();
    await editor(page).screenshot({ path: path.join(output, (before ? 'before' : 'after') + '-display-' + suffix + '.png') });
    await page.screenshot({ path: path.join(output, (before ? 'before' : 'after') + '-display-page-' + suffix + '.png') });
}
(async () => {
    const browser = await chromium.launch({ channel: 'chrome', headless: true });
    const results = [];
    try {
        for (const theme of ['dark', 'light']) {
            await settings({ fields, sections: [], tableFields: fields.slice(0, 3).map(f => f.id) });
            const { page, context, errors } = await open(browser, 'room', theme);
            await table(page); await expect(cards(page)).toHaveCount(3);
            await capture(page, theme + '-add');
            const geometry = await measure(page);
            results.push({ theme, geometry });
            if (before) { await context.close(); continue; }
            for (const item of geometry) {
                const previous = item.buttons.find(b => b.label.endsWith('הקודם'));
                const next = item.buttons.find(b => b.label.endsWith('הבא'));
                const remove = item.buttons.find(b => b.label.startsWith('הסר'));
                expect(previous.x).toBeGreaterThan(remove.x + remove.width);
                expect(remove.x).toBeGreaterThan(next.x + next.width);
                expect(previous.y).toBe(next.y); expect(next.y).toBe(remove.y);
                expect(previous.svgTransform).toBe('none'); expect(next.svgTransform).toBe('none');
                expect(previous.path).toContain('M14 5l7 7'); expect(next.path).toContain('M10 19l-7-7');
            }
            await expect(cards(page).first().getByRole('button', { name: /הקודם$/ })).toBeDisabled();
            await expect(cards(page).last().getByRole('button', { name: /הבא$/ })).toBeDisabled();
            await expect(editor(page).getByRole('combobox')).toHaveCount(0);
            await expect(picker(page)).toHaveCount(1);
            const original = await card(page, names[1]).boundingBox();
            await card(page, names[1]).getByRole('button', { name: /הקודם$/ }).click();
            await order(page, [1, 0, 2]);
            expect((await card(page, names[1]).boundingBox()).x).toBeGreaterThan(original.x);
            await card(page, names[1]).getByRole('button', { name: /הבא$/ }).click();
            await order(page, [0, 1, 2]);
            expect((await card(page, names[1]).boundingBox()).x).toBe(original.x);
            // The header dropdown is the sole add action, including keyboard use.
            await picker(page).focus(); await page.keyboard.press('ArrowDown'); await page.keyboard.press('Enter');
            await order(page, [0, 1, 2, 3]);
            for (const i of [4, 5]) await addColumn(page, names[i]);
            await order(page, [0, 1, 2, 3, 4, 5]);
            await expect(picker(page)).toBeDisabled();
            await expect(editor(page)).toContainText('6 מתוך 6 עמודות');
            await capture(page, theme + '-six');
            await card(page, names[2]).getByRole('button', { name: /^הסר/ }).click();
            await order(page, [0, 1, 3, 4, 5]);
            await addColumn(page, names[6]);
            await order(page, [0, 1, 3, 4, 5, 6]);
            await page.reload(); await expect(page.locator('.dashboard-page-v4b')).toBeVisible(); await table(page);
            await order(page, [0, 1, 3, 4, 5, 6]);
            expect(errors).toEqual([]); await context.close();
            // No available fields is distinct from the six-column limit.
            await settings({ fields: fields.slice(0, 3), sections: [], tableFields: fields.slice(0, 3).map(f => f.id) });
            const empty = await open(browser, 'room', theme); await table(empty.page);
            await picker(empty.page).click();
            await expect(empty.page.getByRole('menu', { name: 'שדות זמינים להוספה' })).toContainText('אין שדות זמינים');
            await capture(empty.page, theme + '-no-fields');
            expect(empty.errors).toEqual([]); await empty.context.close();
        }
    } finally { await browser.close(); }
    fs.writeFileSync(path.join(output, before ? 'display-baseline.json' : 'display-results.json'), JSON.stringify(results, null, 2));
    console.log(before ? 'Display baseline captured in both themes.' : 'Display RTL movement, add/remove, six-column limit, empty state and server reload passed in both themes.');
})().catch(error => { console.error(error); process.exitCode = 1; });
