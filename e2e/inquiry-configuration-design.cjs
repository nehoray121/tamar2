'use strict';

// Use the isolated Mongo runner. --before captures the original card.
const assert = require('node:assert/strict');
const path = require('node:path');
const { startAcceptanceBrowser, navigate, expect, ok, request, id } = require('./itzi/acceptance-browser-runtime.cjs');

async function run() {
    const report = {};
    const env = await startAcceptanceBrowser({ report, configure: false, fixtureOptions: { roomFields: 'none' } });
    try {
        const { runtime, fixture, output } = env;
        const room = id(fixture.rooms[0]);
        const url = '/api/settings/rooms/' + room;
        const call = async (method, body, version) => ok(await request(runtime, url, {
            token: fixture.users.manager.token, method, body,
            headers: version === undefined ? {} : { 'If-Match': String(version) }
        }));
        const custom = { id: 'config-test-custom', name: 'שם שדה מותאם אישית עם תיאור ארוך במיוחד ובלי רווחים כאןמילהארוכהמאודלבחינתגלישה',
            type: 'text', active: true, visible: true, required: false };
        const customSection = { id: 'card-design-test', title: 'שדות בדיקה', fields: [{ id: custom.id, visible: true, width: 'חצי רוחב' }] };
        const initial = await call('GET');
        const original = await call('PUT', { value: { ...initial.value, fields: [custom], inquiryDetailSections: [
            { id: 'card-design-system', title: 'שדות מערכת לבדיקה', fields: [{ id: 'priority', visible: true, width: 'חצי רוחב' }] }, customSection
        ] } }, initial.version);
        const { page } = await env.createPage({ viewport: { width: 1150, height: 1050 } });
        const display = async () => {
            await navigate(page, 'settings');
            await page.getByRole('button', { name: 'הגדרות תצוגה', exact: true }).click();
            await expect(page.locator('.tamar-display-workspace[data-surface="details"]')).toBeVisible();
        };
        const card = fieldId => page.getByTestId(`layout-field-${fieldId}`);
        const priority = card('priority');
        const read = async () => (await call('GET')).value;
        const savedRef = async fieldId => (await read()).inquiryDetailSections.flatMap(section => section.fields).find(field => field.id === fieldId);
        await display();
        await page.evaluate(() => document.fonts.ready);
        const before = process.argv.includes('--before');
        const matchWidth = await page.addStyleTag({ content: '.tamar-display-editor [data-inquiry-field="priority"] { grid-column: 1 / -1; width: 601px; max-width: 100%; }' });
        await priority.screenshot({ path: path.join(output, before ? 'priority-before.png' : 'priority-after.png'), animations: 'disabled' });
        const screenshotWidth = await page.addStyleTag({ content: '.tamar-display-editor [data-inquiry-field="priority"] { grid-column: 1 / -1; width: 228px; max-width: 100%; }' });
        await priority.screenshot({ path: path.join(output, before ? 'priority-narrow-before.png' : 'priority-narrow-after.png'), animations: 'disabled' });
        const narrowBox = await priority.boundingBox();
        await screenshotWidth.evaluate(el => el.remove());
        console.log(`Screenshot-width card (CSS pixels): ${narrowBox.width} x ${narrowBox.height}`);
        if (before) {
            assert.equal((await call('GET')).version, original.version);
            console.log('Original priority card captured at reference width. Opening the editor did not save settings.');
            return;
        }
        const geometry = await priority.evaluate(el => {
            const rect = node => { const { x, y, width, height } = node.getBoundingClientRect(); return { x, y, width, height }; };
            const box = rect(el);
            return Object.fromEntries([['card', el], ['handle', el.querySelector('[draggable="true"]')], ['badge', el.querySelector('.tamar-layout-default-badge')],
                ['input', el.querySelector('.tamar-config-card-label input')], ['widths', el.querySelector('.tamar-config-card-widths')],
                ['eye', el.querySelector('.tamar-config-card-visibility')]].map(([key, node]) => {
                const r = rect(node); return [key, { x: r.x - box.x, y: r.y - box.y, width: r.width, height: r.height }];
            }));
        });
        console.log('Reference-width geometry (CSS pixels): ' + JSON.stringify(geometry));
        assert.equal(Math.round(geometry.card.width), 601);
        assert.ok(Math.abs(geometry.card.height - 341) <= 4);
        assert.equal(Math.round(geometry.handle.width), 68);
        assert.equal(Math.round(geometry.eye.width), 68);
        assert.equal(Math.round(narrowBox.width), 228);
        assert.ok(narrowBox.height < 170);
        assert.ok(geometry.handle.x > geometry.badge.x && geometry.eye.x < geometry.widths.x);
        await matchWidth.evaluate(el => el.remove());
        assert.equal((await call('GET')).version, original.version, 'opening the editor must not save');

        const edit = priority.getByRole('textbox', { name: 'כותרת בתצוגת הפרטים: רמת דחיפות' });
        const longLabel = 'רמת דחיפות לתצוגה בכרטיס עם כותרת ארוכה בעברית '.repeat(2).trim();
        await edit.fill(longLabel);
        const width = (id, span) => page.getByTestId(`layout-width-${id}-${span}`);
        for (const [span, value] of [[12, 'רוחב מלא'], [4, 'שליש רוחב'], [6, 'חצי רוחב']]) {
            await width('priority', span).click();
            await expect(width('priority', span)).toHaveAttribute('aria-pressed', 'true');
            await expect.poll(async () => (await savedRef('priority')).width).toBe(value);
        }
        await expect(priority.getByRole('button', { name: 'תמיד מוצג בתצוגת משתמש' })).toBeDisabled();
        await expect(priority.getByTitle('הסתרה בתצוגת משתמש', { exact: true })).toHaveCount(0);
        const visibility = card(custom.id).getByTitle('הסתרה בתצוגת משתמש', { exact: true });
        await visibility.click();
        await expect.poll(async () => (await savedRef(custom.id)).visible).toBe(false);
        await card(custom.id).getByTitle('הצגה בתצוגת משתמש', { exact: true }).click();
        await expect.poll(async () => (await savedRef(custom.id)).visible).toBe(true);
        const phone = card('phone');
        const drag = phone.getByRole('button', { name: /^גרירת/ });
        const destination = page.locator('.tamar-display-editor [data-inquiry-section="card-design-test"] > header');
        await drag.dragTo(destination);
        await expect.poll(async () => (await read()).inquiryDetailSections.find(s => s.id === 'card-design-test').fields.map(f => f.id))
            .toEqual(['phone', custom.id]);
        await card(custom.id).getByRole('button', { name: /^גרירת/ }).press('ArrowUp');
        await expect.poll(async () => (await read()).inquiryDetailSections.find(s => s.id === 'card-design-test').fields.map(f => f.id))
            .toEqual([custom.id, 'phone']);
        await page.reload();
        await display();
        await expect(edit).toHaveValue(longLabel);
        await expect(width('priority', 6)).toHaveAttribute('aria-pressed', 'true');
        await expect(destination.locator('..').locator('[data-inquiry-field]').first()).toHaveAttribute('data-inquiry-field', custom.id);
        console.log('PASS title, every width, locked and editable visibility, native drag, keyboard reorder, autosave and reload.');

        for (const [label, viewport] of Object.entries({ desktop: { width: 1560, height: 1000 }, narrow: { width: 1024, height: 900 }, mobile: { width: 390, height: 844 } })) {
            await page.setViewportSize(viewport);
            await card(custom.id).scrollIntoViewIfNeeded();
            const check = await page.locator('.tamar-display-editor .tamar-config-card').evaluateAll(cards => cards.map(card => ({
                id: card.dataset.testid, rtl: getComputedStyle(card).direction === 'rtl',
                fits: card.scrollWidth <= card.clientWidth + 1,
                controlsFit: [...card.querySelectorAll('button, input')].every(control => {
                    const r = control.getBoundingClientRect(), outer = card.getBoundingClientRect();
                    return r.width === 0 || (r.left >= outer.left && r.right <= outer.right);
                })
            })));
            assert.ok(check.length > 5 && check.every(value => value.rtl && value.fits && value.controlsFit), JSON.stringify(check));
            await page.screenshot({ path: path.join(output, `${label}.png`), animations: 'disabled' });
        }
        await edit.focus();
        await expect(edit).toBeFocused();
        assert.equal(await edit.evaluate(el => getComputedStyle(el).outlineStyle), 'solid');
        const half = width('priority', 6);
        await half.hover();
        await expect(half).toHaveAttribute('aria-pressed', 'true');
        await page.getByRole('button', { name: 'פנייה בטבלה', exact: true }).click();
        await expect(page.locator('.tamar-table-layout-panel')).toBeVisible();
        await expect(page.locator('.tamar-config-card')).toHaveCount(0);
        await navigate(page, 'new');
        await expect(page.locator('[data-inquiry-system-field="priority"]')).toBeVisible();
        await expect(page.locator('.tamar-config-card')).toHaveCount(0);
        assert.deepEqual(report.pageErrors || [], []);
        console.log(`PASS RTL, scroll, long text, focus, hover and multiple cards on desktop, narrow desktop and mobile. Table layout and new inquiry are outside the card styles. ${report.browserChannel} ${report.browserVersion}`);
    } finally {
        await env.close();
    }
}

run().catch(error => { console.error(error); process.exitCode = 1; });
