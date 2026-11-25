const { chromium, expect } = require('@playwright/test');
const { spawn } = require('node:child_process');
const { mkdirSync, mkdtempSync, rmSync, writeFileSync } = require('node:fs');
const { tmpdir } = require('node:os');
const path = require('node:path');
const { installFixture, system, environment, sub, rooms, user, memberships } = require('./fixture.cjs');

const origin = 'http://127.0.0.1:35267';
const entry = `${origin}/e2e/super-admin-ui/index.html`;
const out = process.env.TAMAR_UI_EVIDENCE || 'artifacts/super-admin-ui/screenshots';
const shot = async (page, name) => {
    const filename = path.join(out, `${name}.png`);
    if (await page.evaluate(() => devicePixelRatio === 1)) {
        await page.screenshot({ path: filename, animations: 'disabled' });
        return;
    }
    // At Chrome's page zoom, capture the browser surface without converting a
    // CSS viewport rectangle into a screenshot clip.
    const cdp = await page.context().newCDPSession(page);
    try {
        const { data } = await cdp.send('Page.captureScreenshot', { format: 'png', fromSurface: true });
        writeFileSync(filename, Buffer.from(data, 'base64'));
    } finally { await cdp.detach(); }
};
const tab = (page, name) => page.getByRole('navigation', { name: 'טאבי מרכז שליטה' }).getByRole('button', { name });
const open = async (browser, size, timezoneId = 'Asia/Jerusalem') => {
    const context = await browser.newContext({ viewport: { width: size[0], height: size[1] }, timezoneId, locale: 'he-IL' });
    const page = await context.newPage();
    await page.clock.setFixedTime(new Date('2027-01-03T12:00:00Z'));
    return { context, page, state: await installFixture(page) };
};

async function baseline(browser) {
    if (process.env.TAMAR_UI_V1_HIERARCHY) {
        for (const size of [[390, 844], [1366, 768]]) {
            const { page, context, state } = await open(browser, size);
            try {
                await page.goto(`${entry}#/super-admin/users`);
                await page.getByText(user.displayName, { exact: true }).click();
                const value = page.getByRole('dialog').getByText(memberships[3].scopeLabel, { exact: true });
                await expect(value).toBeVisible();
                await value.locator('xpath=ancestor::article').evaluate(node => node.scrollIntoView({ block: 'center' }));
                await shot(page, `before-hierarchy-${size[0]}`);
                expect(state.errors).toEqual([]);
                console.log(`PASS V1 baseline screenshot at ${size.join('x')}; legacy path visible`);
            } finally { await context.close(); }
        }
        return;
    }
    const { page, context, state } = await open(browser, [390, 844]);
    await page.goto(`${entry}#/super-admin/overview`);
    await page.getByRole('button', { name: 'טווח מותאם' }).click();
    await page.locator('input[type=date]').first().scrollIntoViewIfNeeded();
    await shot(page, 'before-dashboard-390');
    console.log('Before date constraints', await page.locator('input[type=date]').evaluateAll(nodes => nodes.map(({ min, max }) => ({ min, max }))));
    await applyRange(page, '2026-12-30', '2027-01-01');
    await expect.poll(() => state.dates.at(-1)).toMatchObject({ dateFrom: '2026-12-30', dateTo: '2027-01-01' });
    await expect(page.locator('.tamar-control-center-overview svg circle.cursor-pointer')).toHaveCount(2);
    console.log('Before comparison range: 2026-12-30 to 2027-01-01; 2 plotted days');
    await tab(page, 'משתמשים והרשאות').click();
    await page.getByText(user.displayName, { exact: true }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByText('שיוך משתמש', { exact: true }).scrollIntoViewIfNeeded();
    await shot(page, 'before-permissions-390');
    console.log('Before permission width', await dialog.evaluate(node => ({ visible: node.clientWidth, scroll: node.scrollWidth, editor: node.querySelector('.user-management-surface').scrollWidth })));
    console.log('Fixture errors', state.errors);
    await context.close();
}

const sizes = [[1920, 1080], [1600, 900], [1366, 768], [1280, 720], [1024, 768], [768, 1024], [390, 844]];
const rangeText = '24/11/2026 – 01/01/2027';
const chart = page => page.getByRole('group', { name: 'מגמת פעילות לאורך זמן' });
const dateInput = page => page.locator('input[type=date]');
const applyRange = async (page, from, to) => {
    await dateInput(page).first().fill(from);
    await dateInput(page).last().fill(to);
    await page.getByRole('button', { name: 'החל', exact: true }).click();
};

async function inspectNativePicker(page, name, selectDay) {
    const input = dateInput(page).first();
    await input.scrollIntoViewIfNeeded();
    // Chromium places the native indicator on the left for the he-IL field.
    await input.click({ position: { x: 17, y: 18 } });
    if (name) await shot(page, `after-native-calendar-${name}`);
    if (selectDay) {
        await page.keyboard.press('ArrowLeft');
        await page.keyboard.press('Enter');
        await expect(input).toHaveValue('2026-11-25');
        await input.fill('2026-11-24');
    } else {
        await page.keyboard.press('Escape');
    }
    await expect(input).toHaveValue('2026-11-24');
}

const expectNoPageOverflow = async page => {
    const overflow = await page.locator('.tamar-control-center-page').evaluate(node => ({
        page: node.scrollWidth - node.clientWidth,
        document: document.documentElement.scrollWidth - innerWidth,
        direction: getComputedStyle(node).direction
    }));
    expect(overflow).toEqual({ page: 0, document: 0, direction: 'rtl' });
};

async function overview(page, state, name, full = false) {
    await page.goto(`${entry}#/super-admin/overview?extra=kept`);
    await expect(chart(page)).toBeVisible();
    await expect(page.getByText(/^מדד [1-6]$/u)).toHaveCount(6);
    expect(state.dates.at(-1)).toMatchObject({ dateFrom: '2026-12-21', dateTo: '2027-01-03' });
    if (full) {
        for (const [label, from] of [['7 ימים', '2026-12-28'], ['30 ימים', '2026-12-05'], ['14 ימים', '2026-12-21']]) {
            await page.getByRole('button', { name: label, exact: true }).click();
            await expect.poll(() => state.dates.at(-1).dateFrom).toBe(from);
        }
    }
    await page.getByRole('button', { name: 'טווח מותאם' }).click();
    await expect(dateInput(page).first()).toHaveValue('');
    await expect(dateInput(page).first()).toHaveAttribute('max', '2027-01-03');
    if (full) {
        const count = state.dates.length;
        await page.getByRole('button', { name: 'החל', exact: true }).click();
        await expect(page.getByRole('alert')).toHaveText('יש לבחור תאריך התחלה ותאריך סיום.');
        await applyRange(page, '2027-01-02', '2027-01-01');
        await expect(page.getByRole('alert')).toHaveText('תאריך הסיום לא יכול להיות מוקדם מתאריך ההתחלה.');
        await applyRange(page, '2027-01-01', '2027-01-04');
        await expect(page.getByRole('alert')).toHaveText('לא ניתן לבחור תאריך עתידי בטווח זה.');
        expect(state.dates.length).toBe(count);
        await applyRange(page, '2026-12-30', '2027-01-01');
        await expect(page.getByText('30/12/2026 – 01/01/2027', { exact: true })).toBeVisible();
        expect(state.dates.at(-1)).toMatchObject({ dateFrom: '2026-12-30', dateTo: '2027-01-01' });
        await expect(chart(page).locator('circle.cursor-pointer')).toHaveCount(2);
        console.log('After comparison range: 2026-12-30 to 2027-01-01; 2 plotted days');
    }
    await applyRange(page, '2026-11-24', '2027-01-01');
    await expect(page.getByText(rangeText, { exact: true })).toBeVisible();
    expect(state.dates.at(-1)).toMatchObject({ dateFrom: '2026-11-24', dateTo: '2027-01-01' });
    await expect(chart(page).locator('text').first()).toHaveText('24/11/2026');
    await expect(chart(page).locator('text').last()).toHaveText('01/01/2027');
    const ticks = await chart(page).evaluate(svg => ({
        svg: svg.getBoundingClientRect().toJSON(),
        labels: Array.from(svg.querySelectorAll('text'), label => label.getBoundingClientRect().toJSON())
    }));
    for (const [i, label] of ticks.labels.entries()) {
        expect(label.left).toBeGreaterThanOrEqual(ticks.svg.left - 1);
        expect(label.right).toBeLessThanOrEqual(ticks.svg.right + 1);
        if (i) expect(label.left).toBeGreaterThan(ticks.labels[i - 1].right);
    }
    for (const input of await dateInput(page).all()) {
        const box = await input.evaluate(node => {
            return { width: node.clientWidth, left: node.getBoundingClientRect().left, right: node.getBoundingClientRect().right,
                label: getComputedStyle(node.parentElement).direction, dir: node.dir, bidi: getComputedStyle(node).unicodeBidi };
        });
        expect(box.width).toBeGreaterThanOrEqual(140);
        expect(box.left).toBeGreaterThanOrEqual(0);
        expect(box.right).toBeLessThanOrEqual(await page.evaluate(() => innerWidth));
        expect([box.dir, box.bidi, box.label]).toEqual(['ltr', 'isolate', 'rtl']);
    }
    await expectNoPageOverflow(page);
    if (name) {
        await dateInput(page).first().scrollIntoViewIfNeeded();
        await shot(page, `after-dashboard-${name}`);
    }
    await inspectNativePicker(page, [390, 'zoom-150'].includes(name) ? name : null, full);
    await chart(page).focus();
    await expect(page.getByRole('status').filter({ has: page.locator('time') })).toContainText('24/11/2026');
    await chart(page).press('ArrowRight');
    await expect(page.getByRole('status').filter({ has: page.locator('time') })).toContainText('30/11/2026');
    if (full) {
        const point = chart(page).locator('circle.cursor-pointer').last();
        await point.hover();
        await expect(page.getByRole('status').filter({ has: page.locator('time') })).toContainText('01/01/2027');
        state.emptyTrend = true;
        await applyRange(page, '2026-10-01', '2026-10-02');
        await expect(page.getByText('אין נתוני פעילות בטווח התאריכים שנבחר.')).toBeVisible();
        await expect(page.getByText('01/10/2026 – 02/10/2026', { exact: true })).toBeVisible();
        state.emptyTrend = false;
        await page.getByRole('button', { name: 'איפוס', exact: true }).click();
        await expect(dateInput(page)).toHaveCount(0);
        await expect(chart(page)).toBeVisible();
        expect(state.dates.at(-1)).toMatchObject({ dateFrom: '2026-12-21', dateTo: '2027-01-03' });
    }
}

async function permissions(page, state, name, full = false) {
    await tab(page, 'משתמשים והרשאות').click();
    await expect(page).toHaveURL(/#\/super-admin\/users\?extra=kept$/);
    const table = page.getByRole('region', { name: 'רשימת משתמשים והרשאות' });
    const levels = (hierarchy) => hierarchy.locator(':scope > span > span');
    await expect(levels(table.locator('.permission-hierarchy'))).toHaveText(['סביבה', 'תת־סביבה', 'חדר']);
    await expect(table.locator('time')).toHaveText('24/11/2026 08:30');
    expect(await table.locator('time').evaluate(node => ({ clipped: node.clientWidth < node.scrollWidth, dir: getComputedStyle(node).direction }))).toEqual({ clipped: false, dir: 'ltr' });
    if (full) {
        await table.locator('time').evaluate(node => node.scrollIntoView({ block: 'nearest', inline: 'center' }));
        const regionBox = await table.boundingBox();
        const timeBox = await table.locator('time').boundingBox();
        expect(timeBox.x).toBeGreaterThanOrEqual(regionBox.x - 1);
        expect(timeBox.x + timeBox.width).toBeLessThanOrEqual(regionBox.x + regionBox.width + 1);
        const search = page.getByRole('textbox', { name: 'חיפוש משתמש' });
        await search.fill('מחרוזת לא קיימת');
        await expect(page.getByText('אין נתונים להצגה')).toBeVisible();
        await search.fill('משתמש בדיקה');
        await expect.poll(() => state.searches.at(-1)).toBe('משתמש בדיקה');
    }
    const row = table.getByRole('button', { name: new RegExp(user.displayName) });
    await row.click();
    const dialog = page.getByRole('dialog', { name: user.displayName });
    const scope = dialog.locator('select');
    await expect(scope).toHaveCount(5);
    await expect(scope.nth(2)).toHaveValue(environment.id);
    await expect(scope.nth(2)).toBeDisabled();
    await expect(scope.nth(3)).toHaveValue(sub.id);
    await expect(scope.nth(3)).toBeDisabled();
    await expect(scope.nth(4)).toHaveValue(rooms[0].id);
    for (const name of [environment.name, sub.name, rooms[0].name]) {
        const hits = dialog.locator('bdi').getByText(name, { exact: true });
        const text = hits.first();
        await expect(text).toBeAttached();
        expect(await text.evaluate(node => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(1);
    }
    const removable = memberships.length - 1;
    await expect(dialog.getByRole('button', { name: 'הסר שיוך', exact: true })).toHaveCount(removable);
    const hierarchy = dialog.locator('.permission-hierarchy');
    const checks = [
        [0, 'מנהל סביבה', ['סביבה'], [environment.name]],
        [1, 'מנהל תת־סביבה', ['סביבה', 'תת־סביבה'], [environment.name, sub.name]],
        [3, 'מנהל חדר', ['סביבה', 'תת־סביבה', 'חדר'], [environment.name, sub.name, rooms[1].name]],
        [10, 'מנהל־על', ['מערכת'], [system.name]],
        [11, 'משתמש בחדר', ['סביבה', 'תת־סביבה', 'חדר'], [environment.name, sub.name, 'שם לא זמין']]
    ];
    for (const [index, role, labels, values] of checks) {
        const group = hierarchy.nth(index);
        await expect(group.locator('xpath=ancestor::article')).toContainText(role);
        await expect(levels(group)).toHaveText(labels);
        await expect(group.locator('bdi')).toHaveText(values);
        const pairs = await group.evaluate(node => [...node.children].map(item => {
            const label = item.firstElementChild.getBoundingClientRect();
            const value = item.lastElementChild.getBoundingClientRect();
            const owner = node.getBoundingClientRect();
            return { x: label.right, y: label.top, above: label.bottom <= value.top + 1,
                wrapped: item.scrollWidth <= item.clientWidth + 1 && value.left >= owner.left - 1 && value.right <= owner.right + 1 };
        }));
        for (const [i, pair] of pairs.entries()) {
            expect(pair.above && pair.wrapped).toBe(true);
            if (i) expect(pair.y > pairs[i - 1].y + 1 || pair.x < pairs[i - 1].x).toBe(true);
        }
    }
    await expect(dialog.getByText('קטגוריה ישנה')).toHaveCount(0);
    const panel = await dialog.evaluate(node => ({
        dialog: node.scrollWidth - node.clientWidth,
        editor: node.querySelector('.user-management-surface').scrollWidth - node.querySelector('.user-management-surface').clientWidth,
        allControlsInside: Array.from(node.querySelectorAll('button,select')).every(control => {
            const bounds = control.getBoundingClientRect();
            return bounds.left >= -1 && bounds.right <= innerWidth + 1;
        })
    }));
    expect(panel).toEqual({ dialog: 0, editor: 0, allControlsInside: true });
    await expectNoPageOverflow(page);
    if (name) {
        await hierarchy.nth(3).locator('xpath=ancestor::article').evaluate(node => node.scrollIntoView({ block: 'center' }));
        await shot(page, `after-hierarchy-${name}`);
    }
    if (full) {
        await scope.first().selectOption('ENVIRONMENT_ADMIN');
        await expect(scope).toHaveCount(3);
        await scope.first().selectOption('SYSTEM_ADMIN');
        await expect(scope).toHaveCount(4);
        await scope.first().selectOption('ROOM_USER');
        await expect(scope).toHaveCount(5);
        await scope.nth(4).selectOption(rooms.at(-1).id);
        await dialog.getByRole('button', { name: 'הוסף שיוך משתמש' }).click();
        await expect(dialog.getByRole('button', { name: 'הסר שיוך', exact: true })).toHaveCount(removable + 1);
        expect(state.writes).toEqual([{ role: 'ROOM_USER', scope: {
            scopeType: 'ROOM', scopeId: rooms.at(-1).id, systemId: environment.systemId,
            environmentId: environment.id, subEnvironmentId: sub.id, roomId: rooms.at(-1).id
        } }]);
        expect(state.memberships.slice(0, memberships.length)).toEqual(memberships);
        await page.reload();
        await expect(page).toHaveURL(/#\/super-admin\/users\?extra=kept$/);
        await row.click();
        await expect(dialog.getByRole('button', { name: 'הסר שיוך', exact: true })).toHaveCount(removable + 1);
        const added = state.memberships.at(-1);
        const addedCard = hierarchy.last().locator('xpath=ancestor::article');
        await expect(addedCard).toContainText(rooms.at(-1).name);
        await addedCard.getByRole('button', { name: 'הסר שיוך', exact: true }).click();
        const confirmation = page.getByRole('dialog', { name: 'הסרת שיוך', exact: true });
        await expect(levels(confirmation.locator('.permission-hierarchy'))).toHaveText(['סביבה', 'תת־סביבה', 'חדר']);
        await confirmation.getByRole('button', { name: 'הסרת השיוך', exact: true }).click();
        await expect.poll(() => state.removals).toEqual([added.id]);
        await expect(hierarchy).toHaveCount(memberships.length);
        await page.reload();
        await row.click();
        await expect(hierarchy).toHaveCount(memberships.length);
        expect(state.memberships).toEqual(memberships);
    }
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    if (full) await expect(row).toBeFocused();
    if (full) {
        state.readOnly = true;
        await page.reload();
        await row.click();
        await expect(dialog.getByRole('button', { name: 'הוסף שיוך משתמש' })).toBeDisabled();
        await expect(dialog.locator('select').first().locator('option')).toHaveCount(1);
        await hierarchy.first().locator('xpath=ancestor::article').getByRole('button', { name: 'הסר שיוך', exact: true }).click();
        await expect(dialog.getByText('אין הרשאה להסיר את השיוך הזה.')).toBeVisible();
        expect(state.writes).toHaveLength(1);
        expect(state.removals).toHaveLength(1);
        await page.keyboard.press('Escape');
        await expect(dialog).toHaveCount(0);
    }
}

async function audit(page) {
    await tab(page, 'יומן שינויים').click();
    const region = page.getByRole('region', { name: 'אירועים ביומן השינויים' });
    await expect(region.locator('time')).toHaveText(['24/11/2026 08:30', '01/12/2026 00:05']);
    await expect(region.getByText('—', { exact: true })).toBeVisible();
    await page.getByRole('combobox', { name: 'סינון לפי תאריך' }).selectOption('2026-12-01');
    await expect(region.locator('time')).toHaveText('01/12/2026 00:05');
    await region.locator('time').click();
    const dialog = page.getByRole('dialog');
    await expect(dialog.locator('time')).toHaveText('01/12/2026 00:05');
    await dialog.getByRole('button', { name: 'סגור חלונית' }).click();
    await expectNoPageOverflow(page);
}

async function acceptance(browser) {
    for (const size of sizes) {
        const full = size[0] === 390;
        const name = [390, 1366].includes(size[0]) ? size[0] : null;
        const { context, page, state } = await open(browser, size, full ? 'America/Los_Angeles' : undefined);
        try {
            await overview(page, state, name, full);
            await permissions(page, state, name, full);
            await audit(page);
            expect(state.errors).toEqual([]);
            console.log(`PASS ${size.join('×')} overview, permissions, audit, console`);
        } finally { await context.close(); }
    }
}

async function zoomAcceptance() {
    for (const factor of [1.25, 1.5]) {
        const profile = mkdtempSync(path.join(tmpdir(), 'tamar-ui-zoom-'));
        const context = await chromium.launchPersistentContext(profile, {
            channel: 'chrome', viewport: null, locale: 'he-IL', timezoneId: 'Asia/Jerusalem',
            args: ['--window-size=1600,900', '--force-device-scale-factor=1']
        });
        try {
            const settings = context.pages()[0];
            await settings.goto('chrome://settings/appearance', { waitUntil: 'domcontentloaded' });
            await settings.locator('#zoomLevel').selectOption(String(factor));
            await expect(settings.locator('#zoomLevel')).toHaveValue(String(factor));
            const page = await context.newPage();
            await page.clock.setFixedTime(new Date('2027-01-03T12:00:00Z'));
            const state = await installFixture(page);
            await overview(page, state, `zoom-${factor * 100}`);
            expect(await page.evaluate(() => devicePixelRatio)).toBeCloseTo(factor, 2);
            await permissions(page, state, `zoom-${factor * 100}`);
            await audit(page);
            expect(state.errors).toEqual([]);
            console.log(`PASS Chrome page zoom ${factor * 100}% at ${await page.evaluate(() => `${innerWidth} by ${innerHeight} CSS px`)}`);
        } finally {
            await context.close();
            rmSync(profile, { recursive: true, force: true, maxRetries: 3 });
        }
    }
}

async function run() {
    mkdirSync(out, { recursive: true });
    const server = spawn(process.execPath, ['tamar-front/node_modules/vite/bin/vite.js', '--config', 'e2e/super-admin-ui/vite.config.mjs', '--port', '35267', '--strictPort'], { stdio: 'inherit' });
    try {
        await expect.poll(async () => (await fetch(entry).catch(() => null))?.status, { timeout: 20000 }).toBe(200);
        const browser = await chromium.launch({ channel: 'chrome' });
        try {
            if (process.env.TAMAR_UI_BASELINE) await baseline(browser);
            else await acceptance(browser);
        } finally { await browser.close(); }
        if (!process.env.TAMAR_UI_BASELINE) await zoomAcceptance();
    } finally { server.kill(); }
}

run().catch(error => { console.error(error); process.exitCode = 1; });
