'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path');
const { startAcceptanceBrowser, expect, ok, request, id } = require('./itzi/acceptance-browser-runtime.cjs');
const { startProductionBrowser } = require('./itzi/production-browser-runtime.cjs');
const customerFields = require('../tamar-server/tests/helpers/ticketCustomerFields.js');
const production = process.argv.includes('--production');

async function run() {
    process.chdir(path.resolve(__dirname, '../tamar-front'));
    const report = { mode: production ? 'production' : 'dev', checks: [] };
    const env = await (production ? startProductionBrowser : startAcceptanceBrowser)({ configure: false, report, fixtureOptions: { roomFields: 'none' } });
    try {
        const f = env.fixture, [room, other] = f.rooms.map(id), prefix = '/api/settings/rooms/';
        const call = (url, method = 'GET', body, version, actor = 'super') => request(env.runtime, url, { token: f.users[actor].token,
            method, body, headers: version == null ? {} : { 'If-Match': String(version) } }).then(ok);
        const long = 'Initial   Administrator  Test User';
        const veryLong = 'א'.repeat(240) + ' שם משפחה';
        const User = require('../tamar-server/src/modules/users/models/User.js');
        await User.updateOne({ _id: f.users.manager.id }, { $set: { displayName: long } });
        await User.updateOne({ _id: f.users.ordinary.id }, { $set: { displayName: 'ישראל' } });
        await User.updateOne({ _id: f.users.environmentAdmin.id }, { $set: { displayName: veryLong } });
        const short = f.users.super.user.displayName;
        const initial = await call(prefix + room);
        await call(prefix + room, 'PUT', { value: { ...initial.value, fields: [{ id: 'customCode', name: 'קוד בדיקה', type: 'text' }, { id: 'customQueue', name: 'צוות בדיקה', type: 'text' }] } }, initial.version);
        for (const actor of ['super', 'manager', 'ordinary', 'environmentAdmin']) await call('/api/tickets', 'POST', { roomId: room, subject: 'בדיקת שורת פנייה ' + actor, description: 'ערך פנייה אמיתי במסד הבדיקה', priority: 'LOW', fieldValues: customerFields({ customCode: 'קוד אמיתי', customQueue: 'צוות אמיתי' }) }, undefined, actor);
        await call('/api/tickets', 'POST', { roomId: other, subject: 'בדיקת החדר השני', description: 'נתוני בדיקה בחדר השני', fieldValues: customerFields() });
        const otherOriginal = await call(prefix + other);
        const { page } = await env.createPage({ actor: 'super' });
        const go = label => page.getByRole('button', { name: label, exact: true }).click();
        const openSettings = async () => { await go('הגדרות מערכת'); await go('הגדרות תצוגה'); await go('פנייה בטבלה'); await expect(page.locator('.tamar-table-layout-panel')).toHaveAttribute('data-inquiry-table-version', '3'); };
        await openSettings();
        await expect(page.locator('.tamar-table-layout-count')).toContainText('0 עמודות');
        const card = id => page.locator('.tamar-table-layout-card[data-column-id="' + id + '"]');
        await expect(card('createdBy')).toHaveCount(0);
        await go('הוסף עמודה');
        const menu = page.getByRole('menu', { name: 'שדות זמינים להוספה' });
        await expect(menu.getByRole('menuitem')).toHaveCount(14);
        for (const name of ['רמת דחיפות', 'מספר אישי של הלקוח', 'שם הלקוח', 'טלפון ליצירת קשר', 'תיאור תקלה']) {
            await expect(menu.getByRole('menuitem', { name, exact: true })).toHaveCount(1);
        }
        await page.screenshot({ path: path.join(env.output, report.mode + '-system-options.png') });
        await menu.getByRole('menuitem', { name: 'פותח פנייה', exact: true }).click();
        await go('הוסף עמודה');
        await menu.getByRole('menuitem', { name: 'שם הלקוח', exact: true }).click();
        await go('הוסף עמודה'); await menu.getByRole('menuitem', { name: 'טלפון ליצירת קשר', exact: true }).click();
        for (const name of ['קוד בדיקה', 'צוות בדיקה']) { await go('הוסף עמודה'); await menu.getByRole('menuitem', { name, exact: true }).click(); }
        await card('createdBy').getByRole('combobox').selectOption('compact');
        const previewCreator = page.getByTestId('live-display-preview').locator('[data-column-id="createdBy"]');
        const narrow = await previewCreator.evaluate(el => el.getBoundingClientRect().width);
        await card('createdBy').getByRole('combobox').selectOption('wide');
        assert.ok(await previewCreator.evaluate(el => el.getBoundingClientRect().width) > narrow);
        await card('createdBy').getByRole('textbox').fill('נפתח על ידי');
        await card('createdBy').getByRole('combobox').selectOption('medium');
        await card('phone').dragTo(card('createdBy'));
        const order = await page.locator('.tamar-table-layout-card').evaluateAll(nodes => nodes.map(node => node.dataset.columnId).filter(id => id !== 'ticketNumber'));
        assert.deepEqual(order, ['phone', 'createdBy', 'customerName', 'customCode', 'customQueue']);
        await expect.poll(async () => (await call(prefix + room)).value.tableFields).toEqual(order);
        await expect.poll(async () => (await call(prefix + room)).value.tableColumnSettings?.createdBy?.title).toBe('נפתח על ידי');
        await page.reload(); await openSettings();
        await expect(card('createdBy').getByRole('textbox')).toHaveValue('נפתח על ידי');
        await expect(card('createdBy').getByRole('combobox')).toHaveValue('medium');
        await card('phone').getByLabel('הצג עמודה', { exact: true }).uncheck();
        await expect.poll(async () => (await call(prefix + room)).value.tableColumnSettings?.phone?.visible).toBe(false);
        await card('phone').getByLabel('הצג עמודה', { exact: true }).check();
        await expect.poll(async () => (await call(prefix + room)).value.tableColumnSettings?.phone?.visible).toBe(true);
        for (const [width, theme] of [[1366, 'light'], [1920, 'dark'], [390, 'dark']]) {
            await page.setViewportSize({ width, height: 1000 });
            await page.evaluate(theme => { localStorage.setItem('tamar-theme-preference', theme); window.dispatchEvent(new StorageEvent('storage', { key: 'tamar-theme-preference', newValue: theme })); }, theme);
            await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
            const editors = await page.locator('.tamar-table-layout-card').evaluateAll(nodes => nodes.map(el => ({ id: el.dataset.columnId, height: el.getBoundingClientRect().height, overflow: el.scrollWidth > el.clientWidth + 1 })));
            assert.equal(editors.find(el => el.id === 'ticketNumber').height, 56);
            assert.ok(editors.filter(el => el.id !== 'ticketNumber').every(el => el.height <= 170 && !el.overflow), JSON.stringify(editors));
            assert.equal(await page.getByTestId('live-display-preview').getByTestId('board-item-row').evaluate(el => el.getBoundingClientRect().height), 56);
            await page.screenshot({ path: path.join(env.output, report.mode + '-compact-settings-' + width + '.png') });
        }
        await page.setViewportSize({ width: 1366, height: 1000 });
        report.checks.push('compact column editor cards <=170px; fixed number 56px; preview 56px at desktop/mobile and light/dark');
        report.checks.push('system menu, add, drag, title, width, hide/show, API save and reload');
        await go('פניות פתוחות');
        const rows = page.getByTestId('board-item-row'); await expect(rows).toHaveCount(4);
        await expect(rows.locator('[data-column-id="createdBy"]')).toHaveText(['א'.repeat(240) + ' שם...', 'ישראל', 'Initial Administrator...', short]);
        const fullName = rows.locator('[data-column-id="createdBy"] [title="Initial Administrator Test User"]');
        await expect(fullName).toHaveText('Initial Administrator...');
        await fullName.hover();
        await expect(fullName).toHaveAttribute('title', 'Initial Administrator Test User');
        await expect(rows.locator('[data-column-id="customCode"]').first()).toContainText('קוד אמיתי');
        await expect(rows.filter({ hasText: short })).toHaveCount(1);
        const measure = () => rows.evaluateAll(nodes => nodes.map(row => {
            const cell = row.querySelector('[data-column-id="createdBy"]'), text = cell.querySelector('.inquiry-secondary-text');
            const r = row.getBoundingClientRect(), c = cell.getBoundingClientRect(), t = text.getBoundingClientRect();
            return { height: r.height, width: c.width, padding: [getComputedStyle(row).paddingTop, getComputedStyle(row).paddingInlineStart], nameText: cell.textContent, inside: c.top >= r.top && c.bottom <= r.bottom && t.bottom <= r.bottom,
                iconCount: cell.querySelectorAll('svg').length, footer: row.querySelectorAll('[data-testid="ticket-action-actors"]').length,
                creatorCount: row.querySelectorAll('[data-column-id="createdBy"]').length, ellipsis: getComputedStyle(text).textOverflow,
                nowrap: getComputedStyle(text).whiteSpace, overflow: text.scrollWidth > text.clientWidth,
                columns: [...row.querySelectorAll('[data-column-id]')].map(node => node.dataset.columnId) };
        }));
        for (const width of [1366, 1920, 2560, 390]) {
            await page.setViewportSize({ width, height: width === 390 ? 844 : 1000 });
            for (const theme of ['light', 'dark']) {
                // Exercise the actual theme context using the same storage event
                // that synchronizes an ordinary second browser tab.
                await page.evaluate(theme => { localStorage.setItem('tamar-theme-preference', theme); window.dispatchEvent(new StorageEvent('storage', { key: 'tamar-theme-preference', newValue: theme })); }, theme);
                await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
                const result = await measure();
                assert.deepEqual(result.map(row => row.height), [56, 56, 56, 56]);
                for (const row of result) {
                    assert.ok(row.width > 0); assert.deepEqual(row.padding, ['8px', '12px']); assert.ok(!row.nameText.includes('פותח פנייה')); assert.equal(row.inside, true); assert.equal(row.iconCount, 1); assert.equal(row.footer, 0); assert.equal(row.creatorCount, 1);
                    assert.equal(row.ellipsis, 'ellipsis'); assert.equal(row.nowrap, 'nowrap'); assert.deepEqual(row.columns, ['ticketNumber', ...order]);
                }
                assert.ok(result.some(row => row.overflow), 'long name really overflows and is visually ellipsized');
                if (width >= 1366) {
                    const scroll = await rows.first().locator('..').evaluate(el => ({ x: el.scrollWidth > el.clientWidth + 1, y: el.scrollHeight > el.clientHeight + 1 }));
                    assert.deepEqual(scroll, { x: false, y: false }, 'no unnecessary horizontal or vertical list scrolling');
                }
                await page.screenshot({ path: path.join(env.output, report.mode + '-' + width + '-' + theme + '.png') });
                report.checks.push(width + 'px ' + theme + ': original 56px rows, User icon, two-word name/tooltip, no footer/scroll overflow');
            }
        }
        await page.setViewportSize({ width: 1366, height: 1000 });
        await page.goto(env.origin + '/?roomId=' + other); await expect(page.locator('.dashboard-page-v4b')).toBeVisible(); await go('פניות פתוחות');
        await expect(rows).toHaveCount(1); await expect(rows.locator('[data-column-id="phone"]')).toHaveCount(0);
        assert.deepEqual((await call(prefix + other)).value, otherOriginal.value);
        await page.goto(env.origin + '/?roomId=' + room); await expect(page.locator('.dashboard-page-v4b')).toBeVisible(); await go('פניות פתוחות');
        await expect(rows).toHaveCount(4); assert.deepEqual((await measure())[0].columns, ['ticketNumber', ...order]);
        const current = await call(prefix + room);
        await call(prefix + room, 'PUT', { value: { ...current.value, tableFields: [], tableColumnSettings: {} } }, current.version);
        await page.reload(); await openSettings();
        const onlyNumber = page.getByTestId('live-display-preview').getByTestId('board-item-row');
        assert.equal(await onlyNumber.evaluate(el => el.getBoundingClientRect().height), 56);
        assert.deepEqual(await onlyNumber.locator('[data-column-id]').evaluateAll(nodes => nodes.map(n => n.dataset.columnId)), ['ticketNumber']);
        await go('פניות פתוחות'); await expect(rows).toHaveCount(4);
        assert.deepEqual(await rows.evaluateAll(nodes => nodes.map(el => el.getBoundingClientRect().height)), [56, 56, 56, 56]);
        await page.screenshot({ path: path.join(env.output, report.mode + '-number-only.png') });
        report.checks.push('number-only preview and actual rows stay 56px; pagination retained');
        report.checks.push('room switch and return retain independent room settings');
        for (let i = 0; i < 3; i++) await call('/api/tickets', 'POST', { roomId: room, subject: 'בדיקת עמוד מלא ' + i, description: 'נתוני בדיקה למסך נמוך', fieldValues: customerFields() });
        await page.setViewportSize({ width: 1440, height: 675 });
        await page.reload(); await go('פניות פתוחות');
        await expect(rows).toHaveCount(7);
        assert.deepEqual(await rows.evaluateAll(nodes => nodes.map(el => el.getBoundingClientRect().height)), Array(7).fill(56));
        const compactList = await page.locator('.tamar-ticket-rows').evaluate(el => ({ gap: getComputedStyle(el).rowGap, scroll: el.scrollHeight > el.clientHeight + 1 }));
        assert.deepEqual(compactList, { gap: '2px', scroll: false }, 'a full page fits the actual short desktop viewport');
        await expect(page.getByRole('button', { name: '< קודם', exact: true })).toBeVisible();
        await page.screenshot({ path: path.join(env.output, report.mode + '-seven-rows-short-screen.png') });
        report.checks.push('1440x675 full page: seven 56px rows, no inner vertical scroll, visible pagination');
        if (production) {
            const scripts = await page.locator('script[src]').evaluateAll(nodes => nodes.map(node => node.src));
            assert.ok(scripts.length && scripts.every(url => url.includes('/assets/')));
            await expect(page.locator('meta[name="tamar-build-id"]')).toHaveAttribute('content', env.receipt.sourceHash);
            assert.equal((await fetch(env.origin + '/src/main.jsx')).status, 404);
            report.sourceHash = env.receipt.sourceHash;
            report.checks.push('actual minified production assets, build receipt, no Vite/source modules');
        }
        assert.deepEqual(report.pageErrors || [], []);
        console.log('PASS ' + report.mode + ': ' + report.checks.join('; '));
        fs.writeFileSync(path.join(env.output, report.mode + '-visible-columns-report.json'), JSON.stringify(report, null, 2));
    } finally { await env.close(); }
}
run().catch(error => { console.error(error); process.exitCode = 1; });
