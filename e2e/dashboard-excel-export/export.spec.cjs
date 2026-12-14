const path = require('node:path');
const fs = require('node:fs/promises');
const { pathToFileURL } = require('node:url');
const { test, expect } = require('@playwright/test');
const ExcelJS = require('../../scripts/frontend-dependencies.cjs')('exceljs');
const JSZip = require('../../scripts/frontend-dependencies.cjs')('jszip');
const H = require('../responsive-viewport/mock-harness.cjs');
const { dismissLearningOffer } = require('../support/local-browser-session.cjs');
const createAnalyticsController = require('../../tamar-server/src/api/controllers/AnalyticsController.js');
const output = path.resolve(process.env.TAMAR_EXCEL_OUTPUT || 'artifacts/dashboard-excel-integration-20261014');

async function setup(browser, page, { size = 72, categoryCount = 6, theme = 'light', legacy = false } = {}) {
    await dismissLearningOffer(page);
    await page.addInitScript(() => {
        const createObjectUrl = URL.createObjectURL;
        window.__exportMimes = [];
        URL.createObjectURL = function(blob) { window.__exportMimes.push(blob.type); return createObjectUrl.call(this, blob); };
    });
    const { makeExportFixture } = await import(pathToFileURL(path.resolve('tamar-front/tests/fixtures/dashboardExportFixture.mjs')));
    const source = makeExportFixture({ size, categoryCount });
    let delay = 0;
    const f = await H.setup(browser, { existingPage: page, view: 'dashboard', localMode: true, theme, configure(state) {
        state.settings.fields.push({ id: 'tags', name: 'תחום שירות', type: 'multiselect', visible: true, active: true, options: [...source.labels, 'קטגוריה ללא פניות'] });
        state.overrides.unshift(async ({ url, method, request, reply }) => {
            if (url.pathname !== '/api/dashboard' || method !== 'GET') return false;
            if (delay) await new Promise(resolve => setTimeout(resolve, delay));
            const filters = Object.fromEntries(url.searchParams);
            if (legacy) expect(filters).not.toHaveProperty('includeExportDetails');
            // Run the current controller and its real query/Accept parser. Only
            // the repository-backed aggregation is replaced by synthetic data.
            const controller = createAnalyticsController({ analyticsService: { async aggregate(user, query) {
                expect(user).toBe(H.ids.user);
                expect(query.roomId).toBe(H.ids.room);
                expect(query.includeExportDetails).toBe(true);
                const from = query.dateFrom?.toISOString().slice(0, 10);
                const to = query.dateTo?.toISOString().slice(0, 10);
                const selected = source.rows.filter(item => (!from || item.date >= from) && (!to || item.date <= to)
                    && (!query.slaStatus || query.slaStatus === 'all' || query.slaStatus === 'none'));
                const payload = source.aggregate(selected, query);
                if (legacy) delete payload.exportSchema;
                return payload;
            } } });
            await controller.dashboard({ user: { _id: H.ids.user }, query: filters, headers: request.headers() }, {
                setHeader(name, value) { expect([name, value]).toEqual(['Cache-Control', 'no-store']); },
                json({data}) { return reply(data); }
            });
            return true;
        });
    } });
    await expect(page.locator('.tamar-period-trend-v2')).toBeVisible();
    // The shared fixture server bootstraps Light at its root URL. Select the
    // requested theme through the real control before validating the export.
    if (await page.locator('html').getAttribute('data-theme') !== theme) {
        await page.getByRole('button', { name: theme === 'dark' ? 'מעבר למצב כהה' : 'מעבר למצב בהיר', exact: true }).click();
    }
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
    return { ...f, source, setDelay(value) { delay = value; } };
}

async function exported(page, button, name) {
    await expect(button).toBeEnabled();
    const event = page.waitForEvent('download');
    await button.click();
    const download = await event;
    expect(download.suggestedFilename()).toMatch(/\.xlsx$/);
    await fs.mkdir(path.join(output, 'samples'), { recursive: true });
    const target = path.join(output, 'samples', name + '.xlsx');
    await download.saveAs(target);
    const bytes = await fs.readFile(target);
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(bytes);
    const zip = await JSZip.loadAsync(bytes);
    const chart = await zip.file('xl/charts/chart1.xml').async('string');
    expect(workbook.worksheets.map(sheet => sheet.name)).toEqual(['לוח בקרה','סיכום','פרטי פניות','שיוכים לקטגוריות','סיכום קטגוריות']);
    expect(workbook.views[0].activeTab).toBe(0);
    for (const sheet of workbook.worksheets) {
        expect(sheet.views[0].rightToLeft).toBe(true);
        expect(sheet.getCell('A5').alignment.horizontal).toBe('center');
    }
    for (const name of ['פרטי פניות','שיוכים לקטגוריות','סיכום קטגוריות']) {
        expect(workbook.getWorksheet(name).views[0].ySplit).toBe(5);
    }
    const strings = await zip.file('xl/sharedStrings.xml').async('string');
    expect(strings).not.toContain('PRIVATE-SECRET');
    expect(strings).not.toContain('DO-NOT-EXPORT');
    expect(chart).toContain('<c:f>');
    expect(Object.keys(zip.files).filter(name => name.startsWith('xl/media/'))).toEqual([]);
    expect(await page.evaluate(() => window.__exportMimes.at(-1))).toBe('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    return { workbook, chart, zip, bytes };
}

function checkCounts(result, unique, memberships, categoryCount) {
    const summary = result.workbook.getWorksheet('סיכום');
    const details=result.workbook.getWorksheet('פרטי פניות');
    expect(details.rowCount).toBe(Math.max(6, unique + 5));
    expect(new Set(details.getColumn(1).values.slice(6).filter(Boolean)).size).toBe(unique);
    const headers=details.getRow(5).values;
    for(const label of ['מספר פנייה','תיאור הפנייה','סביבה','תת־סביבה','חדר','תחום שירות','סוג שירות › סוג בדיקה','מצב SLA','טלפון ליצירת קשר']) expect(headers).toContain(label);
    const memberSheet=result.workbook.getWorksheet('שיוכים לקטגוריות');
    expect(memberSheet.getTable('TamarMemberships')).toBeTruthy();
    expect(result.workbook.getWorksheet('סיכום קטגוריות').getTable('TamarCategories')).toBeTruthy();
    expect(summary.getCell(`B${Math.max(7, 6 + categoryCount)}`).value.result || 0).toBe(memberships);
    expect(result.workbook.getWorksheet('לוח בקרה').getCell('A10').value.result || 0).toBe(unique);
    const values = result.chart.match(/<c:numCache>([\s\S]*?)<\/c:numCache>/)[1];
    const counts = [...values.matchAll(/<c:v>(\d+)<\/c:v>/g)].map(m => +m[1]);
    expect(counts.length).toBe(categoryCount);
    expect(counts.reduce((a, b) => a + b, 0)).toBe(memberships);
}

for (const theme of ['light', 'dark']) test(`actual controls: period pages, overlapping distribution, filters and ${theme} theme`, async ({ browser, page }) => {
    const f = await setup(browser, page, { theme });
    await page.locator('.tamar-period-trend-v2').getByRole('button', { name: 'הרחב', exact: true }).click();
    const periodButton = page.getByRole('button', { name: 'הורדת הנתונים ל־Excel', exact: true });
    await page.locator('.dashboard-chart-v4a').getByRole('button', { name: 'הבא', exact: true }).click();
    const period = await exported(page, periodButton, theme === 'light' ? 'period' : 'period-dark');
    checkCounts(period, 72, 72, 18);
    expect(period.chart).toContain('<c:barDir val="col"');
    await page.getByRole('button', { name: 'מזער', exact: true }).click();
    await page.locator('.tamar-claude-dashboard-card:has(.tamar-claude-donut)').getByRole('button', { name: 'הרחב', exact: true }).click();
    await page.getByRole('combobox', { name: 'קטגוריה', exact: true }).selectOption('tags');
    const donutButton = page.getByRole('button', { name: 'הורדת נתוני ההתפלגות ל־Excel', exact: true });
    const distribution = await exported(page, donutButton, theme === 'light' ? 'distribution' : 'distribution-dark');
    checkCounts(distribution, 72, 96, 6);
    expect(distribution.chart).toContain('<c:doughnutChart>');
    expect(distribution.workbook.getWorksheet('סיכום').getCell('D6').value.result).toBeGreaterThan(distribution.workbook.getWorksheet('סיכום').getCell('C6').value.result);
    await page.screenshot({ path: path.join(output, `actual-controls-${theme}.png`), fullPage: true });
    await expect(donutButton).toHaveCount(1);
    await page.getByRole('combobox', { name: 'סוג תרשים', exact: true }).selectOption('pie');
    await expect(page.locator('.tamar-claude-donut')).toHaveAttribute('data-chart-type', 'pie');
    await expect(page.locator('.tamar-claude-donut__center')).toHaveCount(0);
    expect(await page.locator('path.tamar-claude-donut__segment').first().getAttribute('d')).toMatch(/ Z$/);
    const pie = await exported(page, donutButton, theme === 'light' ? 'pie' : 'pie-dark');
    checkCounts(pie, 72, 96, 6);
    expect(pie.chart).toContain('<c:pieChart>');
    expect(pie.chart).not.toContain('<c:doughnutChart>');
    expect(pie.workbook.getWorksheet('סיכום').getCell('A5').value).toBe(distribution.workbook.getWorksheet('סיכום').getCell('A5').value);
    await page.screenshot({ path: path.join(output, `pie-controls-${theme}.png`), fullPage: true });
    // A date change must disable export immediately, including before the next response.
    f.setDelay(600);
    await page.getByLabel('מתאריך', { exact: true }).fill('2026-01-01');
    await expect(donutButton).toBeDisabled();
    const filtered = await exported(page, donutButton, `filtered-${theme}`);
    const selected = f.source.rows.filter(item => item.date >= '2026-01-01');
    checkCounts(filtered, selected.length, selected.reduce((n, item) => n + item.tags.length, 0), 6);
    expect(filtered.chart).toContain('<c:pieChart>');
    await page.getByLabel('מתאריך', { exact: true }).fill('2027-01-01');
    const empty = await exported(page, donutButton, `empty-${theme}`);
    checkCounts(empty, 0, 0, 0);
    expect(empty.chart).toContain('<c:pieChart>');
    await expect(page.locator('.tamar-claude-donut__segment')).toHaveCount(0);
    await page.getByRole('combobox', { name: 'סוג תרשים', exact: true }).selectOption('doughnut');
    await expect(page.locator('.dashboard-pie-empty')).toHaveText('אין פניות להצגה');
    const switchedBack = await exported(page, donutButton, `switch-back-${theme}`);
    checkCounts(switchedBack, 0, 0, 0);
    expect(switchedBack.chart).toContain('<c:doughnutChart>');
    await page.getByLabel('מתאריך', { exact: true }).fill('');
    await expect(page.locator('.tamar-claude-donut')).toHaveAttribute('data-chart-type', 'doughnut');
    await expect(page.locator('.tamar-claude-donut__center')).toBeVisible();
    expect(f.state.writes).toEqual([]);
    expect(f.state.unknown).toEqual([]);
    expect(f.state.errors).toEqual([]);
});

for (const theme of ['light', 'dark']) test(`all 18 categories beyond donut cap, priority keys and numeric sort: ${theme}`, async ({ browser, page }) => {
    const f = await setup(browser, page, { size: 360, categoryCount: 18, theme });
    const filename = name => theme === 'light' ? name : `${name}-dark`;
    await page.locator('.tamar-claude-dashboard-card:has(.tamar-claude-donut)').getByRole('button', { name: 'הרחב', exact: true }).click();
    const button = page.getByRole('button', { name: 'הורדת נתוני ההתפלגות ל־Excel' });
    const priorities = await exported(page, button, filename('priority-keys'));
    checkCounts(priorities, 360, 360, 4);
    await page.getByRole('combobox', { name: 'סוג תרשים', exact: true }).selectOption('pie');
    const priorityPie = await exported(page, button, filename('priority-pie'));
    checkCounts(priorityPie, 360, 360, 4);
    expect(priorityPie.chart).toContain('<c:pieChart>');
    await page.getByRole('combobox', { name: 'קטגוריה', exact: true }).selectOption('tags');
    await page.locator('.tamar-claude-category-panel').getByRole('button', { name: 'הבא', exact: true }).click();
    const all = await exported(page, button, filename('many-categories'));
    checkCounts(all, 360, 480, 18);
    expect(all.chart).toContain('<c:pieChart>');
    await page.getByRole('button', { name: 'מזער', exact: true }).click();
    await page.locator('.tamar-period-trend-v2').getByRole('button', { name: 'הרחב', exact: true }).click();
    await page.getByRole('combobox', { name: 'מיון', exact: true }).selectOption('asc');
    const categoryColumns = await exported(page, page.getByRole('button', { name: 'הורדת הנתונים ל־Excel', exact: true }), filename('category-columns'));
    checkCounts(categoryColumns, 360, 480, 19);
    expect(categoryColumns.workbook.getWorksheet('סיכום').getCell('B6').value).toBe(0);
    expect(f.state.writes).toEqual([]);
    expect(f.state.errors).toEqual([]);
});

test('daily, weekly, range and SLA filters use the selected response', async ({ browser, page }) => {
    const f = await setup(browser, page);
    await page.locator('.tamar-period-trend-v2').getByRole('button', { name: 'הרחב', exact: true }).click();
    const button = page.getByRole('button', { name: 'הורדת הנתונים ל־Excel', exact: true });
    for (const [grouping, label] of [['daily', 'יומי'], ['weekly', 'שבועי']]) {
        await page.getByRole('button', { name: label, exact: true }).click();
        const result = await exported(page, button, grouping);
        const expected = f.source.aggregate(f.source.rows, { grouping });
        checkCounts(result, 72, 72, expected.trend.length);
    }
    await page.getByLabel('עד', { exact: true }).fill('2025-06-30');
    const result = await exported(page, button, 'date-end');
    const selected = f.source.rows.filter(item => item.date <= '2025-06-30');
    checkCounts(result, selected.length, selected.length, f.source.aggregate(selected, { grouping: 'weekly' }).trend.length);
    await page.getByRole('combobox', { name: 'SLA', exact: true }).selectOption('breached');
    const empty = await exported(page, button, 'sla-empty');
    checkCounts(empty, 0, 0, 0);
    expect(f.state.writes).toEqual([]);
    expect(f.state.errors).toEqual([]);
});

test('a filter change during lazy loading cannot mix export snapshots', async ({ browser, page }) => {
    await setup(browser, page);
    await page.locator('.tamar-period-trend-v2').getByRole('button', { name: 'הרחב', exact: true }).click();
    let release, started;
    const gate = new Promise(resolve => { release = resolve; });
    const intercepted = new Promise(resolve => { started = resolve; });
    await page.route('**/src/features/dashboard/export/dashboardWorkbook.js*', async route => {
        started(); await gate; await route.continue();
    });
    const download = page.waitForEvent('download');
    await page.getByRole('button', { name: 'הורדת הנתונים ל־Excel', exact: true }).click();
    await intercepted;
    await page.getByLabel('מתאריך', { exact: true }).fill('2026-01-01');
    release();
    const bytes = await fs.readFile(await (await download).path());
    const workbook = new ExcelJS.Workbook(); await workbook.xlsx.load(bytes);
    expect(workbook.getWorksheet('לוח בקרה').getCell('A10').value.result).toBe(72);
    expect(workbook.getWorksheet('לוח בקרה').getCell('A6').value).not.toContain('2026-01-01');
    expect(workbook.getWorksheet('פרטי פניות').rowCount).toBe(77);
});

test('permission changes while preparing a workbook cancel the download', async ({ browser, page }) => {
    await setup(browser, page);
    await page.locator('.tamar-period-trend-v2').getByRole('button', { name: 'הרחב', exact: true }).click();
    let release, started;
    const gate = new Promise(resolve => { release = resolve; });
    const intercepted = new Promise(resolve => { started = resolve; });
    await page.route('**/src/features/dashboard/export/dashboardWorkbook.js*', async route => {
        started(); await gate; await route.continue();
    });
    let downloads = 0;
    page.on('download', () => { downloads++; });
    await page.getByRole('button', { name: 'הורדת הנתונים ל־Excel', exact: true }).click();
    await intercepted;
    await page.evaluate(async () => {
        const store = (await import('/src/store/session.store.js')).useSessionStore;
        store.setState({ memberships: [...store.getState().memberships] });
    });
    release();
    await expect(page.getByText('ההרשאה או החדר השתנו במהלך הכנת הדוח. יש לייצא מחדש.', { exact: true })).toBeVisible();
    expect(downloads).toBe(0);
    expect(await page.evaluate(() => window.__exportMimes)).toEqual([]);
});

test('permission changes before clicking require a fresh authorized response', async ({ browser, page }) => {
    const f = await setup(browser, page);
    await page.locator('.tamar-period-trend-v2').getByRole('button', { name: 'הרחב', exact: true }).click();
    const button = page.getByRole('button', { name: 'הורדת הנתונים ל־Excel', exact: true });
    await expect(button).toBeEnabled();
    f.setDelay(600);
    await page.evaluate(async () => {
        const store = (await import('/src/store/session.store.js')).useSessionStore;
        store.setState({ memberships: [...store.getState().memberships] });
    });
    await expect(button).toBeDisabled();
    await expect(button).toBeEnabled();
    expect(f.state.writes).toEqual([]);
});

test('Light and Dark exports use identical workbook and chart styling', async ({ browser }) => {
    async function capture(theme) {
        const page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, locale: 'he-IL' });
        try {
            await setup(browser, page, { theme });
            await page.locator('.tamar-period-trend-v2').getByRole('button', { name: 'הרחב', exact: true }).click();
            const period = await exported(page, page.getByRole('button', { name: 'הורדת הנתונים ל־Excel', exact: true }), `parity-period-${theme}`);
            await page.getByRole('button', { name: 'מזער', exact: true }).click();
            await page.locator('.tamar-claude-dashboard-card:has(.tamar-claude-donut)').getByRole('button', { name: 'הרחב', exact: true }).click();
            await page.getByRole('combobox', { name: 'קטגוריה', exact: true }).selectOption('tags');
            const button = page.getByRole('button', { name: 'הורדת נתוני ההתפלגות ל־Excel', exact: true });
            const distribution = await exported(page, button, `parity-distribution-${theme}`);
            await page.getByRole('combobox', { name: 'סוג תרשים', exact: true }).selectOption('pie');
            const pie = await exported(page, button, `parity-pie-${theme}`);
            return [period.zip, distribution.zip, pie.zip];
        } finally {
            await page.close();
        }
    }
    const light = await capture('light');
    const dark = await capture('dark');
    for (const [index, zip] of light.entries()) {
        for (const part of ['xl/styles.xml', 'xl/charts/chart1.xml', 'xl/drawings/drawing1.xml']) {
            expect(await zip.file(part).async('string')).toBe(await dark[index].file(part).async('string'));
        }
    }
});

for (const theme of ['light', 'dark']) test(`single-period export keeps one real centered column with integer ticks: ${theme}`, async ({browser,page}) => {
    const f = await setup(browser,page,{size:1,categoryCount:1,theme});
    const filename = name => theme === 'light' ? name : `${name}-dark`;
    await page.locator('.tamar-period-trend-v2').getByRole('button',{name:'הרחב',exact:true}).click();
    const result = await exported(page,page.getByRole('button',{name:'הורדת הנתונים ל־Excel',exact:true}),filename('single-period'));
    checkCounts(result,1,1,1);
    expect(result.chart).toContain('<c:majorUnit val="1"');
    expect(result.chart).toContain('<c:gapWidth val="500"');
    await page.getByRole('button', { name: 'מזער', exact: true }).click();
    await page.locator('.tamar-claude-dashboard-card:has(.tamar-claude-donut)').getByRole('button', { name: 'הרחב', exact: true }).click();
    await page.getByRole('combobox', { name: 'סוג תרשים', exact: true }).selectOption('pie');
    await expect(page.locator('circle.tamar-claude-donut__segment')).toHaveCount(1);
    await expect(page.locator('circle.tamar-claude-donut__segment')).not.toHaveAttribute('fill', 'none');
    const pie = await exported(page, page.getByRole('button', { name: 'הורדת נתוני ההתפלגות ל־Excel', exact: true }), filename('single-pie'));
    checkCounts(pie, 1, 1, 1);
    expect(pie.chart).toContain('<c:pieChart>');
    await page.getByRole('button', { name: 'מזער', exact: true }).click();
    await expect(page.locator('.tamar-claude-donut')).toHaveAttribute('data-chart-type', 'pie');
    expect(f.state.writes).toEqual([]);
});

test('an older running server keeps the dashboard usable and export disabled without a compatibility notice', async ({browser,page}) => {
    const f=await setup(browser,page,{legacy:true});
    await page.locator('.tamar-period-trend-v2').getByRole('button',{name:'הרחב',exact:true}).click();
    await expect(page.getByRole('button',{name:'הורדת הנתונים ל־Excel',exact:true})).toBeDisabled();
    await expect(page.getByText('לוח הבקרה זמין. לייצוא Excel מפורט נדרש שרת מעודכן התומך בפרטי פניות.', { exact: true })).toHaveCount(0);
    await expect(page.locator('.dashboard-chart-v4a')).toBeVisible();
    await page.getByRole('button', { name: 'מזער', exact: true }).click();
    await page.locator('.tamar-claude-dashboard-card:has(.tamar-claude-donut)').getByRole('button', { name: 'הרחב', exact: true }).click();
    await page.getByRole('combobox', { name: 'סוג תרשים', exact: true }).selectOption('pie');
    await expect(page.locator('.tamar-claude-donut')).toHaveAttribute('data-chart-type', 'pie');
    await expect(page.getByRole('button', { name: 'הורדת נתוני ההתפלגות ל־Excel', exact: true })).toBeDisabled();
    expect(f.state.writes).toEqual([]);
    expect(f.state.errors).toEqual([]);
});

test('changing chart type during lazy loading preserves the clicked Pie snapshot', async ({ browser, page }) => {
    await setup(browser, page);
    await page.locator('.tamar-claude-dashboard-card:has(.tamar-claude-donut)').getByRole('button', { name: 'הרחב', exact: true }).click();
    await page.getByRole('combobox', { name: 'סוג תרשים', exact: true }).selectOption('pie');
    let release, started;
    const gate = new Promise(resolve => { release = resolve; });
    const intercepted = new Promise(resolve => { started = resolve; });
    await page.route('**/src/features/dashboard/export/dashboardWorkbook.js*', async route => {
        started(); await gate; await route.continue();
    });
    const download = page.waitForEvent('download');
    const button = page.getByRole('button', { name: 'הורדת נתוני ההתפלגות ל־Excel', exact: true });
    await button.click();
    await intercepted;
    await page.getByRole('combobox', { name: 'סוג תרשים', exact: true }).selectOption('doughnut');
    await expect(button).toBeDisabled();
    release();
    const zip = await JSZip.loadAsync(await fs.readFile(await (await download).path()));
    const chart = await zip.file('xl/charts/chart1.xml').async('string');
    expect(chart).toContain('<c:pieChart>');
    expect(chart).not.toContain('<c:doughnutChart>');
    await expect(button).toBeEnabled();
});

// Supplemental regression for the expanded distribution header. The original
// thirteen export scenarios above remain unchanged and retain their ordering.
async function settleExpandedDistribution(page) {
    await page.evaluate(async () => {
        await document.fonts.ready;
        let previous = '', same = 0;
        for (let i = 0; i < 90; i++) {
            await new Promise(requestAnimationFrame);
            const current = [...document.querySelectorAll('.tamar-claude-dashboard-card--expanded .tamar-claude-card-header, .tamar-claude-urgency-header-actions > *, .tamar-claude-donut--expanded')]
                .map(node => { const r = node.getBoundingClientRect(); return [r.x, r.y, r.width, r.height].map(value => Math.round(value * 100)).join(','); }).join(';');
            same = current === previous ? same + 1 : 0;
            if (same >= 5) return;
            previous = current;
        }
        throw Error('Expanded distribution header did not settle within ninety frames');
    });
}

async function expandedHeaderGlyphs(locator, requireVisible = false) {
    return locator.evaluate((root, visible) => {
        const failures = [], glyphs = [], header = root.closest('.tamar-claude-card-header');
        const pack = r => ({ left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height });
        if (!header) return { failures: [{ rule: 'header-glyph-owner-required' }], glyphs };
        const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
        while (walker.nextNode()) {
            const text = walker.currentNode, parent = text.parentElement;
            if (parent.closest('option, .sr-only')) continue;
            const clipping = [];
            for (let ancestor = parent; ancestor; ancestor = ancestor.parentElement) {
                const style = getComputedStyle(ancestor), r = ancestor.getBoundingClientRect();
                if (style.overflowX !== 'visible' || style.overflowY !== 'visible') clipping.push({ tag: ancestor.tagName, className: String(ancestor.className), overflowX: style.overflowX, overflowY: style.overflowY,
                    rect: { left: r.left + ancestor.clientLeft, top: r.top + ancestor.clientTop, right: r.left + ancestor.clientLeft + ancestor.clientWidth, bottom: r.top + ancestor.clientTop + ancestor.clientHeight } });
                if (!visible && ancestor === header) break;
            }
            for (let i = 0; i < text.length; i++) if (text.textContent[i].trim()) {
                const range = document.createRange(); range.setStart(text, i); range.setEnd(text, i + 1);
                for (const r of range.getClientRects()) if (r.width && r.height) {
                    const glyph = { character: text.textContent[i], rect: pack(r), parent: { tag: parent.tagName, className: String(parent.className) }, clipping };
                    glyphs.push(glyph);
                    for (const clip of clipping) {
                        if (clip.overflowX !== 'visible' && (r.left < clip.rect.left - 1 || r.right > clip.rect.right + 1)) failures.push({ rule: 'header-glyph-horizontal-clip', glyph, clip });
                        if (clip.overflowY !== 'visible' && (r.top < clip.rect.top - 1 || r.bottom > clip.rect.bottom + 1)) failures.push({ rule: 'header-glyph-vertical-clip', glyph, clip });
                    }
                    if (visible && (r.left < -1 || r.right > innerWidth + 1 || r.top < -1 || r.bottom > innerHeight + 1)) failures.push({ rule: 'reached-header-glyph-in-viewport', glyph });
                }
            }
        }
        return { requireVisible: visible, root: pack(root.getBoundingClientRect()), text: root.textContent.trim(), glyphs, failures };
    }, requireVisible);
}

async function expandedHeaderGeometry(page) {
    const geometry = await page.evaluate(() => {
        const failures = [], box = node => { const r = node.getBoundingClientRect(); return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height }; };
        const contained = (inner, outer, rule) => { if (inner.left < outer.left - 1 || inner.right > outer.right + 1 || inner.top < outer.top - 1 || inner.bottom > outer.bottom + 1) failures.push({ rule, inner, outer }); };
        const disjoint = (a, b, rule) => { const overlap = { width: Math.min(a.right, b.right) - Math.max(a.left, b.left), height: Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) }; if (overlap.width > .02 && overlap.height > .02) failures.push({ rule, a, b, overlap }); };
        const card = document.querySelector('.tamar-claude-dashboard-card--expanded:has(.tamar-claude-urgency-expanded)');
        if (!card) return { failures: [{ rule: 'exact-expanded-distribution-card-required' }] };
        const header = card.querySelector(':scope > .tamar-claude-card-header'), main = header.querySelector(':scope > .tamar-claude-card-header__main'), actions = header.querySelector('.tamar-claude-urgency-header-actions');
        const rects = { card: box(card), header: box(header), main: box(main), actions: box(actions), icon: box(main.querySelector('.tamar-claude-icon-chip')) };
        for (const name of ['main', 'actions', 'icon']) contained(rects[name], rects.header, name + '-contained-in-header');
        disjoint(rects.main, rects.actions, 'header-main-disjoint-from-actions');
        const glyphs = node => {
            const result = [], walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
            while (walker.nextNode()) {
                const text = walker.currentNode, parent = text.parentElement;
                if (parent.closest('option, .sr-only')) continue;
                for (let i = 0; i < text.length; i++) if (text.textContent[i].trim()) {
                    const range = document.createRange(); range.setStart(text, i); range.setEnd(text, i + 1);
                    for (const r of range.getClientRects()) if (r.width && r.height) result.push({ character: text.textContent[i], left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height });
                }
            }
            return result;
        };
        const text = ['.tamar-claude-card-title', '.tamar-claude-card-subtitle'].map(selector => { const node = main.querySelector(selector); return { selector, text: node.textContent.trim(), rect: box(node), glyphs: glyphs(node) }; });
        for (const entry of text) { if (!entry.text || !entry.glyphs.length) failures.push({ rule: 'nonempty-heading-glyphs', entry }); for (const glyph of entry.glyphs) { contained(glyph, rects.header, 'heading-glyph-in-header'); contained(glyph, rects.main, 'heading-glyph-in-main'); } }
        const controls = [...actions.querySelectorAll('select,input,button')].map(node => {
            const style = getComputedStyle(node), rect = box(node), wrapper = node.closest('.tamar-claude-toolbar-pill,.tamar-sla-filter') || node;
            const minimize = node.classList.contains('tamar-claude-expand-btn');
            const item = { tag: node.tagName, label: node.getAttribute('aria-label') || node.closest('label')?.textContent.trim() || node.title, disabled: node.disabled, value: node.value, position: style.position, minimize, rect, wrapper: box(wrapper), glyphs: glyphs(wrapper) };
            if (rect.width < 24 || rect.height < 24) failures.push({ rule: 'control-minimum-24px', item });
            contained(rect, minimize ? rects.header : rects.actions, minimize ? 'absolute-minimize-in-header' : 'flow-control-in-actions'); contained(item.wrapper, rects.header, 'filter-pill-in-header');
            if (minimize && style.position !== 'absolute') failures.push({ rule: 'known-minimize-header-gutter-contract', item });
            for (const entry of text) for (const glyph of entry.glyphs) disjoint(glyph, item.wrapper, 'heading-glyph-disjoint-from-filter');
            disjoint(rects.icon, item.wrapper, 'header-icon-disjoint-from-filter');
            for (const glyph of item.glyphs) contained(glyph, item.wrapper, 'full-filter-label-in-pill');
            if (node.tagName === 'SELECT') {
                const selectedText = node.selectedOptions[0]?.textContent || '', canvas = document.createElement('canvas'), context = canvas.getContext('2d');
                const fallbackFont = `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`; context.font = style.font || fallbackFont;
                const spacing = Number.parseFloat(style.letterSpacing) || 0, width = context.measureText(selectedText).width + Math.max(0, selectedText.length - 1) * spacing;
                const paddingLeft = parseFloat(style.paddingLeft), paddingRight = parseFloat(style.paddingRight), custom = node.classList.contains('tamar-claude-select-input');
                const expectedOffset = custom ? 2 : 8, expectedPadding = custom ? 22 : 32;
                const arrow = { appearance: style.appearance, backgroundImage: style.backgroundImage, backgroundSize: style.backgroundSize, backgroundPosition: style.backgroundPosition, backgroundPositionX: style.backgroundPositionX, backgroundPositionY: style.backgroundPositionY, backgroundOrigin: style.backgroundOrigin, backgroundRepeat: style.backgroundRepeat, paddingLeft, paddingRight, direction: style.direction, expectedOffset, expectedPadding };
                const offset = parseFloat(style.backgroundPositionX), knownKind = custom || !!node.closest('.tamar-sla-filter');
                arrow.reservedPaddingContainsArrow = Number.isFinite(offset) && offset >= 0 && offset + 14 <= paddingLeft;
                arrow.knownContract = knownKind && style.appearance === 'none' && style.direction === 'rtl' && style.backgroundImage.startsWith('url("data:image/svg+xml,') && style.backgroundSize === '14px 14px' && style.backgroundPositionX === expectedOffset + 'px' && style.backgroundPositionY === '50%' && style.backgroundOrigin === 'padding-box' && style.backgroundRepeat === 'no-repeat' && paddingLeft === expectedPadding && node.clientHeight >= 14 && arrow.reservedPaddingContainsArrow;
                if (!arrow.knownContract) failures.push({ rule: 'known-css-select-arrow-reservation', arrow });
                const available = node.clientWidth - paddingLeft - paddingRight;
                const lineHeight = parseFloat(style.lineHeight) || parseFloat(style.fontSize) * 1.2, availableHeight = node.clientHeight - (parseFloat(style.paddingTop) || 0) - (parseFloat(style.paddingBottom) || 0);
                item.selectedText = { method: 'Native selected-text fit estimate; canvas typography, computed padding subtracted once, verified CSS arrow inside that padding', text: selectedText, width, available, lineHeight, availableHeight, font: context.font, fallbackUsed: !style.font, letterSpacing: spacing, arrow };
                if (!selectedText || ![width, available, lineHeight, availableHeight].every(value => Number.isFinite(value) && value > 0) || width > available + 1 || lineHeight > availableHeight + 1) failures.push({ rule: 'native-selected-text-fit', item });
            }
            return item;
        });
        if (controls.length !== 7) failures.push({ rule: 'seven-expanded-controls-required', count: controls.length });
        if (controls.filter(item => item.minimize).length !== 1 || controls.filter(item => !item.minimize).length !== 6) failures.push({ rule: 'one-absolute-minimize-and-six-flow-controls', controls });
        for (let i = 0; i < controls.length; i++) for (let j = i + 1; j < controls.length; j++) disjoint(controls[i].wrapper, controls[j].wrapper, 'filter-pills-disjoint');
        const outer = [document.documentElement, document.body, document.querySelector('.dashboard-page-v4b')].map(node => ({ tag: node.tagName, className: node.className, clientWidth: node.clientWidth, scrollWidth: node.scrollWidth, scrollLeft: node.scrollLeft, scrollTop: node.scrollTop }));
        for (const entry of outer) if (entry.scrollWidth > entry.clientWidth + 1 || entry.scrollLeft) failures.push({ rule: 'no-horizontal-overflow', entry });
        return { failures, rects, text, controls, outer, theme: document.documentElement.dataset.theme, viewport: { width: innerWidth, height: innerHeight }, fonts: document.fonts.status };
    });
    geometry.glyphClipping = await expandedHeaderGlyphs(page.locator('.tamar-claude-dashboard-card--expanded > .tamar-claude-card-header'));
    geometry.failures.push(...geometry.glyphClipping.failures);
    return geometry;
}

const { reachExpandedTargetWithWheel, proveDrilldownScroll } = require('./drilldown-geometry.cjs');

for (const width of [390, 420, 768, 769, 1208]) for (const theme of ['light', 'dark']) test(`expanded distribution header remains separate and reachable at ${width}px ${theme}`, async ({ browser, page }) => {
    const height = width <= 420 ? 740 : width <= 769 ? 600 : 588;
    const id = `expanded-header-${width}-${theme}`, record = { id, width, height, theme, states: [], reach: [] };
    let fixture;
    try {
        await page.setViewportSize({ width, height }); fixture = await setup(browser, page, { theme });
        await page.locator('.tamar-claude-dashboard-card:has(.tamar-claude-donut)').getByRole('button', { name: 'הרחב', exact: true }).click();
        const sizes = width === 768 ? [768, 720, 721] : [width];
        for (const currentWidth of sizes) {
            await page.setViewportSize({ width: currentWidth, height });
            for (const chartType of ['doughnut', 'pie']) {
                const selector = page.getByRole('combobox', { name: 'סוג תרשים', exact: true });
                record.reach.push({ target: 'chart-type', proof: await reachExpandedTargetWithWheel(page, selector, { actionable: true }) });
                await selector.selectOption(chartType); await expect(page.locator('.tamar-claude-donut--expanded')).toHaveAttribute('data-chart-type', chartType); await settleExpandedDistribution(page);
                const state = { width: currentWidth, chartType, geometry: await expandedHeaderGeometry(page), targets: [] }; record.states.push(state);
                expect(state.geometry.failures).toEqual([]); expect(state.geometry.theme).toBe(theme); expect(state.geometry.fonts).toBe('loaded');
                const main = page.locator('.tamar-claude-dashboard-card--expanded > .tamar-claude-card-header > .tamar-claude-card-header__main');
                const titleTarget = { target: 'full-title-subtitle-icon', proof: await reachExpandedTargetWithWheel(page, main), glyphProof: await expandedHeaderGlyphs(main, true) };
                state.targets.push(titleTarget); expect(titleTarget.glyphProof.glyphs.length).toBeGreaterThan(0); expect(titleTarget.glyphProof.failures).toEqual([]);
                await page.screenshot({ path: path.join(output, `${id}-${currentWidth}-${chartType}-header.png`), fullPage: false });
                const actions = page.locator('.tamar-claude-urgency-header-actions'), controls = actions.locator('select,input,button'), pills = page.locator('.tamar-claude-urgency-header-actions > *'); await expect(controls).toHaveCount(7); await expect(pills).toHaveCount(7);
                const namedControls = [actions.getByRole('combobox', { name: 'סוג תרשים', exact: true }), actions.getByRole('button', { name: 'הורדת נתוני ההתפלגות ל־Excel', exact: true }), actions.getByRole('combobox', { name: 'סינון SLA', exact: true }), actions.getByLabel('מתאריך', { exact: true }), actions.getByLabel('עד', { exact: true }), actions.getByRole('combobox', { name: 'קטגוריה', exact: true }), actions.getByRole('button', { name: 'מזער', exact: true })];
                for (let index = 0; index < 7; index++) {
                    await expect(namedControls[index]).toHaveCount(1);
                    const pillTarget = { target: `full-filter-pill-${index}`, proof: await reachExpandedTargetWithWheel(page, pills.nth(index)), glyphProof: await expandedHeaderGlyphs(pills.nth(index), true) };
                    state.targets.push(pillTarget); expect(pillTarget.glyphProof.failures).toEqual([]);
                    const controlTarget = { target: `control-${index}`, proof: await reachExpandedTargetWithWheel(page, namedControls[index], { actionable: true }), glyphProof: await expandedHeaderGlyphs(namedControls[index], true) };
                    state.targets.push(controlTarget); expect(controlTarget.glyphProof.failures).toEqual([]);
                }
                const svg = page.locator('.tamar-claude-donut--expanded > svg');
                state.targets.push({ target: 'entire-chart-svg', proof: await reachExpandedTargetWithWheel(page, svg) });
                state.chart = await svg.evaluate(node => { const rect = node.getBoundingClientRect(), parent = node.parentElement.getBoundingClientRect(); return { rect: { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom }, parent: { left: parent.left, top: parent.top, right: parent.right, bottom: parent.bottom }, label: node.getAttribute('aria-label') }; });
                expect(state.chart.rect.left).toBeGreaterThanOrEqual(state.chart.parent.left - 1); expect(state.chart.rect.right).toBeLessThanOrEqual(state.chart.parent.right + 1); expect(state.chart.rect.top).toBeGreaterThanOrEqual(state.chart.parent.top - 1); expect(state.chart.rect.bottom).toBeLessThanOrEqual(state.chart.parent.bottom + 1);
                expect(state.chart.label).toContain('72'); await expect(page.locator('.tamar-claude-donut--expanded')).toHaveAttribute('data-chart-type', chartType);
                for (const target of state.targets) for (const observation of target.proof.observations) { expect(observation.htmlTop).toBe(0); expect(observation.bodyTop).toBe(0); }
                await page.screenshot({ path: path.join(output, `${id}-${currentWidth}-${chartType}-chart.png`), fullPage: false });
            }
        }
        record.drilldown = [];
        await page.setViewportSize({ width, height }); await settleExpandedDistribution(page);
        await expect(page.locator('.tamar-claude-drilldown__row')).toHaveCount(3);
        await proveDrilldownScroll(page, record.drilldown, 3);
        await page.screenshot({ path: path.join(output, id + '-drilldown-action.png'), fullPage: false });
        const collapse = page.getByRole('button', { name: 'מזער', exact: true }); record.reach.push({ target: 'collapse', proof: await reachExpandedTargetWithWheel(page, collapse, { actionable: true }) }); await collapse.click();
        await expect(page.locator('.tamar-claude-dashboard-card--expanded')).toHaveCount(0); await expect(page.locator('.tamar-claude-donut')).toHaveAttribute('data-chart-type', 'pie');
        if ([390, 420, 1208].includes(width)) {
            await page.locator('.tamar-claude-dashboard-card:has(.tamar-claude-donut)').getByRole('button', { name: 'הרחב', exact: true }).click(); await settleExpandedDistribution(page);
            // The real application paginates three rows. This separately labeled
            // layout fixture repeats their exact DOM, without styles or handlers,
            // solely to activate the existing vertical body scrollbar.
            record.manyRowsFixture = await page.locator('.tamar-claude-drilldown__body').evaluate(body => {
                const originals = [...body.children]; if (originals.length !== 3) throw Error('Three actual source rows required');
                const markup = originals.map(row => row.outerHTML);
                for (let repetition = 0; repetition < 3; repetition++) for (const row of originals) body.appendChild(row.cloneNode(true));
                return { originalRows: 3, totalRows: body.children.length, markup, styleAttributesChanged: false, handlersCopied: false };
            });
            await proveDrilldownScroll(page, record.drilldown, 12);
            await page.screenshot({ path: path.join(output, id + '-drilldown-many-rows-last.png'), fullPage: false });
        }
        expect(fixture.state.writes).toEqual([]); expect(fixture.state.unknown).toEqual([]); expect(fixture.state.errors).toEqual([]); expect(fixture.state.console).toEqual([]); record.status = 'PASS';
    } catch (error) { record.status = 'FAIL'; record.error = error.stack; throw error; }
    finally {
        if (fixture) record.transport = { requests: fixture.state.requests, writes: fixture.state.writes, unknown: fixture.state.unknown, pageErrors: fixture.state.errors, console: fixture.state.console };
        await fs.mkdir(output, { recursive: true }); await fs.writeFile(path.join(output, id + '.json'), JSON.stringify(record, null, 2));
        await page.screenshot({ path: path.join(output, id + '-final.png'), fullPage: false }).catch(() => {});
    }
});

// Appended to the existing export suite after the shared helper extraction.
for (const theme of ['light', 'dark']) test(`canonical priority selection separates CRITICAL and HIGH: ${theme}`, async ({ browser, page }) => {
    const id = `priority-selection-${theme}`, proof = { theme, selections: [], modals: [], segmentClicks: [] };
    let fixture;
    try {
        await page.setViewportSize({ width: 1600, height: 900 }); fixture = await setup(browser, page, { theme });
        const expected = key => fixture.source.rows.filter(item => item.priorityKey === key).map(item => item.id).sort();
        expect(expected('CRITICAL')).toHaveLength(18); expect(expected('HIGH')).toHaveLength(18);
        expect(expected('CRITICAL').some(value => expected('HIGH').includes(value))).toBe(false);
        const card = page.locator('.tamar-claude-dashboard-card:has(.tamar-claude-donut)');
        const clickSegment = async index => {
            const segment = page.locator('path.tamar-claude-donut__segment').nth(index);
            await segment.scrollIntoViewIfNeeded();
            const point = await segment.evaluate(node => {
                const local = node.getPointAtLength(node.getTotalLength() / 2), matrix = node.getScreenCTM();
                const screen = new DOMPoint(local.x, local.y).matrixTransform(matrix);
                return { x: screen.x, y: screen.y, hit: document.elementFromPoint(screen.x, screen.y) === node };
            });
            expect(point.hit).toBe(true); proof.segmentClicks.push({ index, ...point });
            await page.mouse.click(point.x, point.y);
        };
        const assertModal = async (key, trigger) => {
            const dialog = page.getByRole('dialog'); await expect(dialog).toBeVisible();
            const ids = await dialog.locator('.dashboard-modal-inquiry-row-v4b__id').allTextContents();
            expect(ids.map(value => value.trim()).sort()).toEqual(expected(key));
            proof.modals.push({ key, trigger, ids });
            await dialog.getByRole('button', { name: 'סגור', exact: true }).click(); await expect(dialog).toHaveCount(0);
        };
        await card.getByRole('button', { name: 'הרחב', exact: true }).click();
        for (const [key, label, index] of [['CRITICAL', 'קריטית', 0], ['HIGH', 'גבוהה', 1]]) {
            const category = page.locator('.tamar-claude-category').filter({ has: page.getByText(label, { exact: true }) });
            await reachExpandedTargetWithWheel(page, category, { actionable: true }); await category.click();
            await expect(category).toHaveAttribute('data-selected', 'true'); await expect(page.locator('.tamar-claude-category[data-selected="true"]')).toHaveCount(1);
            const all = [], pages = [], next = page.locator('.tamar-claude-drilldown').getByRole('button', { name: 'הבא', exact: true });
            for (let pageIndex = 0; pageIndex < 6; pageIndex++) {
                await expect(page.locator('.tamar-claude-drilldown .tamar-claude-pager span')).toHaveText(`עמוד ${pageIndex + 1} מתוך 6`);
                const ids = await page.locator('.tamar-claude-drilldown__row > strong').allTextContents(); expect(ids).toHaveLength(3);
                expect(ids.every(value => expected(key).includes(value))).toBe(true); all.push(...ids); pages.push(ids);
                if (pageIndex < 5) { await reachExpandedTargetWithWheel(page, next, { actionable: true }); await next.click(); await expect.poll(() => page.locator('.tamar-claude-drilldown__row > strong').allTextContents()).not.toEqual(ids); }
                else await expect(next).toBeDisabled();
            }
            expect(all.slice().sort()).toEqual(expected(key)); proof.selections.push({ key, label, pages });
            await clickSegment(index); await expect(category).toHaveAttribute('data-selected', 'true');
            await expect(page.locator('.tamar-claude-drilldown .tamar-claude-pager span')).toHaveText('עמוד 1 מתוך 6');
            const resetIds = await page.locator('.tamar-claude-drilldown__row > strong').allTextContents();
            expect(resetIds).toEqual(pages[0]);
        }
        await page.screenshot({ path: path.join(output, `${id}-expanded.png`), fullPage: true });
        await page.getByRole('button', { name: 'מזער', exact: true }).click();
        for (const [key, label, index] of [['CRITICAL', 'קריטית', 0], ['HIGH', 'גבוהה', 1]]) {
            await clickSegment(index); await assertModal(key, 'donut');
            await page.locator('.tamar-claude-urgency-legend__row').filter({ has: page.getByText(label, { exact: true }) }).click();
            await assertModal(key, 'legend');
        }
        expect(fixture.state.writes).toEqual([]); expect(fixture.state.unknown).toEqual([]); expect(fixture.state.errors).toEqual([]);
        expect(fixture.state.console).toEqual([]); expect(fixture.state.failed).toEqual([]); expect(fixture.state.httpErrors).toEqual([]);
    } finally {
        if (fixture) Object.assign(proof, { console: fixture.state.console, errors: fixture.state.errors, failed: fixture.state.failed, httpErrors: fixture.state.httpErrors });
        await fs.mkdir(output, { recursive: true }); await fs.writeFile(path.join(output, `${id}.json`), JSON.stringify(proof, null, 2));
        await page.screenshot({ path: path.join(output, `${id}-final.png`), fullPage: true });
    }
});
