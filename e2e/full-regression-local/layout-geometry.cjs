'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { startAcceptanceBrowser, expect, navigate, id, request } = require('../itzi/acceptance-browser-runtime.cjs');

const output = process.env.TAMAR_ITZI_TEST_OUTPUT;
assert.ok(output && process.env.TAMAR_TEST_OWNERSHIP);
const before = process.argv.includes('--before');
const openerLabel = before ? 'עיצוב טופס פתיחת פנייה' : 'תצוגה';

const fields = [
    { id: 'qa-one', name: 'שדה ראשון', type: 'text' },
    { id: 'qa-two', name: 'שדה שני', type: 'text' },
    { id: 'qa-three', name: 'שדה שלישי', type: 'time' },
    { id: 'qa-note', name: 'הערות', type: 'longtext' },
    { id: 'qa-last', name: 'כל האפשרויות', type: 'checkboxes', options: ['אפשרות 1', 'אפשרות 2'] }
];
const placements = [
    ...fields.slice(0, 3).map(({ id }) => ({ id, width: 'שליש רוחב' })),
    { id: 'treatment', width: 'חצי רוחב' },
    { id: 'qa-note', width: 'חצי רוחב' },
    { id: 'qa-last', width: 'רוחב מלא' }
];

function measure(workspace) {
    const rect = element => {
        const { x, y, width, height } = element.getBoundingClientRect();
        const { backgroundColor, borderRadius, fontSize } = getComputedStyle(element);
        return { x, y, width, height, backgroundColor, borderRadius, fontSize };
    };
    const scroller = workspace.querySelector('.inquiry-workspace__scroll');
    const roomBody = workspace.querySelector('.inquiry-room-card__body');
    const chrome = Object.fromEntries([['dialog', workspace], ['header', workspace.querySelector('.tamar-creation-header')],
        ['body', scroller], ['footer', workspace.querySelector('.tamar-creation-footer')]]
        .filter(([, node]) => node).map(([name, node]) => {
            const css = getComputedStyle(node);
            const { y, height } = node.getBoundingClientRect();
            return [name, { y, height, borderTop: css.borderTop, borderBottom: css.borderBottom, outline: css.outline, shadow: css.boxShadow }];
        }));
    return {
        chrome,
        workspace: rect(workspace),
        system: rect(workspace.querySelector('.system-fields-card')),
        room: rect(workspace.querySelector('.inquiry-room-card')),
        scrollTop: scroller.scrollTop,
        scrollHeight: scroller.scrollHeight,
        clientHeight: scroller.clientHeight,
        roomScrollHeight: roomBody.scrollHeight,
        roomClientHeight: roomBody.clientHeight,
        overflow: scroller.scrollWidth - scroller.clientWidth,
        systemOrder: Array.from(workspace.querySelectorAll('[data-inquiry-system-field]'), field => field.dataset.inquirySystemField),
        systemControls: Array.from(workspace.querySelectorAll('[data-inquiry-system-field]'), rect),
        fields: Object.fromEntries(Array.from(workspace.querySelectorAll('[data-creation-field]'), field => [
            field.dataset.creationField, { ...rect(field), control: rect(field.querySelector('input, textarea, fieldset, .tamar-time-trigger')),
                resize: getComputedStyle(field.querySelector('input, textarea, fieldset, .tamar-time-trigger')).resize }
        ]))
    };
}

const close = (first, second, label) => assert.ok(Math.abs(first - second) <= 1, `${label} (${first}, ${second})`);

async function main() {
    const env = await startAcceptanceBrowser({ loginMode: 'LOCAL', configure: false, fixtureOptions: { roomFields: 'none' } });
    const comparisons = [];
    try {
        const roomId = id(env.fixture.rooms[0]);
        const route = '/api/settings/rooms/' + roomId;
        const personalNumber = env.fixture.users.manager.personalNumber;
        const { data: initial } = await request(env.runtime, route, { personalNumber });
        const update = await request(env.runtime, route, {
            personalNumber, method: 'PUT', headers: { 'If-Match': `"${initial.version}"` },
            body: { value: { ...initial.value, fields, inquiryCreationLayout: { room: placements } } }
        });
        assert.equal(update.status, 200, JSON.stringify(update.body?.error));

        for (const [theme, viewport] of [
            ['light', { width: 1920, height: 1080 }], ['dark', { width: 1920, height: 1080 }],
            ['light', { width: 1600, height: 900 }], ['dark', { width: 1600, height: 900 }],
            ['light', { width: 1440, height: 900 }], ['dark', { width: 1440, height: 900 }],
            ['light', { width: 1366, height: 768 }], ['dark', { width: 1366, height: 768 }],
            ['light', { width: 390, height: 844 }], ['dark', { width: 390, height: 844 }]
        ]) {
            const { context, page } = await env.createPage({ theme, viewport });
            try {
                const name = `${theme}-${viewport.width}`;
                if (viewport.width === 1440) {
                    const cdp = await context.newCDPSession(page);
                    await cdp.send('Emulation.setDeviceMetricsOverride', { ...viewport, deviceScaleFactor: 2, mobile: false });
                    assert.equal(await page.evaluate(() => devicePixelRatio), 2);
                }
                await navigate(page, 'new');
                const form = page.locator('.inquiry-workspace');
                await expect(form.locator('[data-creation-field]')).toHaveCount(6);
                await page.evaluate(() => document.fonts.ready);
                const real = await form.evaluate(measure);
                await page.screenshot({ path: path.join(output, `${name}-form.png`) });

                await navigate(page, 'settings');
                await page.getByRole('button', { name: 'הגדרות פנייה', exact: true }).click();
                const opener = page.getByRole('button', { name: openerLabel, exact: true });
                if (!before) {
                    const panelHeading = page.getByRole('heading', { name: 'שדות פעילים', exact: true });
                    const headingRow = panelHeading.locator('xpath=ancestor::section[1]/*[1]');
                    await expect(headingRow.getByRole('button', { name: openerLabel, exact: true })).toBeVisible();
                    await expect(opener.locator('svg')).toHaveCount(1);
                    assert.ok((await opener.boundingBox()).height <= 30);
                    if (viewport.width === 1440) await page.screenshot({ path: path.join(output, `${name}-settings.png`) });
                }
                await opener.click();
                const editor = page.getByRole('dialog', { name: 'עיצוב טופס פתיחת פנייה' });
                await expect(editor.locator('[data-creation-field]')).toHaveCount(6);
                await page.evaluate(() => document.fonts.ready);
                const preview = await editor.evaluate(measure);
                await page.screenshot({ path: path.join(output, `${name}-editor.png`) });
                comparisons.push({ name, real, preview });
                if (before) continue;
                assert.deepEqual(preview.systemOrder, ['customerId', 'customerName', 'phone', 'priority', 'description']);
                assert.deepEqual(preview.systemOrder, real.systemOrder);
                assert.equal(preview.scrollTop, 0, 'Opening the editor starts above the system fields');
                assert.ok(preview.scrollHeight <= preview.clientHeight + 1, `${name} should not scroll the modal body`);
                assert.ok(preview.chrome.header.height <= 63 && preview.chrome.footer.height <= 59, `${name} compact chrome`);
                for (const field of preview.systemControls) {
                    assert.ok(field.y >= preview.chrome.body.y && field.y + field.height <= preview.chrome.footer.y, `${name} system control is fully visible`);
                }
                assert.equal(await editor.locator('[data-creation-system-preview] [draggable=true]').count(), 0);
                assert.equal(await editor.locator('[data-layout-field=treatment] select').count(), 0);
                assert.equal(await editor.locator('[data-layout-field=treatment] textarea').count(), 1);
                close(preview.workspace.x * 2 + preview.workspace.width, viewport.width, `${name} horizontal center`);
                close(preview.workspace.y * 2 + preview.workspace.height, viewport.height, `${name} vertical center`);
                assert.ok(preview.workspace.x >= 10 && preview.workspace.y >= 10);
                assert.match(preview.chrome.header.outline, /\bnone\b/);
                assert.equal(preview.chrome.header.shadow, 'none');
                assert.match(preview.chrome.body.borderTop, /^0px/);
                assert.equal(await page.locator('html').evaluate(html => getComputedStyle(html).overflow), 'hidden');
                assert.equal(preview.fields.treatment.resize, 'none');
                assert.equal(real.fields.treatment.resize, 'vertical');
                assert.ok(await editor.getByRole('button', { name: 'סגירת עורך הפריסה' }).evaluate(button => button === document.activeElement));
                assert.ok(await editor.locator('#tamar-creation-title').evaluate(node => parseFloat(getComputedStyle(node).fontSize)) >= 24);
                const firstTools = editor.locator('[data-layout-field=qa-one] .tamar-creation-tools');
                assert.ok((await firstTools.locator('button').first().boundingBox()).height < (await firstTools.locator('summary').boundingBox()).height);
                const [resetBox, saveBox] = await Promise.all([
                    editor.getByRole('button', { name: 'איפוס עיצוב לברירת מחדל' }).boundingBox(),
                    editor.getByRole('button', { name: 'שמירת שינויים' }).boundingBox()
                ]);
                assert.ok(resetBox.x > saveBox.x);
                close(resetBox.y + resetBox.height / 2, saveBox.y + saveBox.height / 2, `${name} footer alignment`);
                assert.equal(await editor.getByRole('button', { name: 'צ׳אט' }).count(), 0);
                assert.equal(await editor.locator('.tamar-creation-system-field > svg').count(), 5);
                assert.equal(await editor.locator('[data-layout-field=treatment]').getByText('שדה קבוע').count(), 1);
                assert.equal(await editor.locator('[data-layout-field=treatment]').getByRole('button', { name: /מחיקת/u }).count(), 0);
                assert.ok(real.overflow <= 1 && preview.overflow <= 1);
                for (const { id } of placements) {
                    close(real.fields[id].control.height, preview.fields[id].control.height, `${name} ${id} control height`);
                    for (const property of ['backgroundColor', 'fontSize', 'borderRadius']) {
                        assert.equal(real.fields[id].control[property], preview.fields[id].control[property]);
                    }
                }
                const { fields: layout } = preview;
                if (viewport.width >= 1366) {
                    assert.ok(preview.system.x > preview.room.x);
                    const proportion = geometry => geometry.system.width / (geometry.system.width + geometry.room.width);
                    assert.ok(Math.abs(proportion(real) - proportion(preview)) < .001);
                    assert.ok(Math.abs(proportion(preview) - .36) < .001);
                    close(layout['qa-one'].y, layout['qa-two'].y, 'First and second third-width fields share one row');
                    close(layout['qa-one'].y, layout['qa-three'].y, 'All three third-width fields share one row');
                    close(layout.treatment.y, layout['qa-note'].y, 'Both half-width fields share one row');
                    assert.ok(layout['qa-last'].width > layout.treatment.width && layout.treatment.width > layout['qa-one'].width);
                } else if (viewport.width === 390) {
                    close(layout['qa-one'].width, layout['qa-last'].width, 'Mobile fields use a single column');
                    assert.ok(layout['qa-one'].y < layout['qa-two'].y);
                    const footer = editor.locator('.tamar-creation-footer');
                    const beforeScroll = await footer.boundingBox();
                    assert.ok(preview.roomScrollHeight > preview.roomClientHeight);
                    await editor.locator('.inquiry-room-card__body').evaluate(node => { node.scrollTop = node.scrollHeight; });
                    await page.screenshot({ path: path.join(output, `${name}-editor-room-fields.png`) });
                    assert.deepEqual(await footer.boundingBox(), beforeScroll);
                }
                await expect(editor.getByRole('button', { name: 'הקדמת שדה ראשון' })).toBeDisabled();
                await expect(editor.getByRole('button', { name: 'הזזת כל האפשרויות בהמשך' })).toBeDisabled();
                const promote = editor.getByRole('button', { name: 'הקדמת אופן טיפול בפנייה' });
                await promote.focus();
                await promote.press('Enter');
                await expect(editor.locator('[data-creation-field]').nth(2)).toHaveAttribute('data-creation-field', 'treatment');
                await expect(editor.locator('[data-creation-field=treatment]')).toHaveAttribute('data-field-width', 'חצי רוחב');
                await editor.getByRole('button', { name: 'איפוס עיצוב לברירת מחדל' }).click();
                await editor.getByRole('button', { name: 'אישור', exact: true }).click();
                await expect(editor.locator('[data-creation-field]').first()).toHaveAttribute('data-creation-field', 'treatment');
                const reset = await editor.evaluate(measure);
                for (const dimension of ['width', 'height']) {
                    close(reset.fields.treatment.control[dimension], preview.fields.treatment.control[dimension], `${name} treatment after reset ${dimension}`);
                }
                if (viewport.width === 1920) {
                    const edit = editor.locator('[data-layout-field=qa-one] summary');
                    await edit.dragTo(editor.locator('[data-layout-field=qa-last]'));
                    await editor.getByRole('button', { name: 'מחיקת כל האפשרויות' }).click();
                    await editor.getByRole('button', { name: 'אישור', exact: true }).click();
                    await expect(editor.locator('[data-layout-field=qa-last]')).toHaveCount(0);
                    await editor.getByRole('button', { name: 'סגירת עורך הפריסה' }).click();
                    await editor.getByRole('button', { name: 'אישור', exact: true }).click();
                    await expect(editor).toBeHidden();
                    assert.equal(await page.locator('html').evaluate(html => html.classList.contains('tamar-creation-modal-open')), false);
                    assert.ok((await request(env.runtime, route, { personalNumber })).data.value.fields.some(field => field.id === 'qa-last'));
                }
            } finally { await context.close(); }
        }
        if (before) return;
        const { context, page } = await env.createPage({ viewport: { width: 1366, height: 768 } });
        try {
            await navigate(page, 'settings');
            const opener = page.getByRole('button', { name: openerLabel, exact: true });
            await opener.click();
            const editor = page.getByRole('dialog', { name: 'עיצוב טופס פתיחת פנייה' });
            await editor.getByRole('button', { name: 'מחיקת כל האפשרויות' }).click();
            await editor.getByRole('button', { name: 'אישור', exact: true }).click();
            await editor.getByRole('button', { name: 'שמירת שינויים' }).click();
            await expect(editor).toBeHidden();
            let stored = (await request(env.runtime, route, { personalNumber })).data;
            assert.ok(!stored.value.fields.some(field => field.id === 'qa-last'));
            assert.ok(!stored.value.inquiryCreationLayout.room.some(field => field.id === 'qa-last'));

            for (const [name, custom] of [['many', Array.from({ length: 24 }, (_, index) => ({
                id: 'qa-many-' + index, name: 'שדה ' + (index + 1), type: 'longtext', width: 'רוחב מלא'
            }))], ['no-custom', []]]) {
                const update = await request(env.runtime, route, { personalNumber, method: 'PUT',
                    headers: { 'If-Match': String(stored.version) }, body: { value: { ...stored.value, fields: custom, inquiryCreationLayout: null } } });
                assert.equal(update.status, 200, JSON.stringify(update.body?.error));
                stored = update.data;
                await page.reload();
                await opener.click();
                await expect(editor.locator('[data-creation-field]')).toHaveCount(custom.length + 1);
                const geometry = await editor.evaluate(measure);
                assert.ok(geometry.scrollHeight <= geometry.clientHeight + 1);
                if (custom.length) {
                    assert.ok(geometry.roomScrollHeight > geometry.roomClientHeight);
                    await editor.locator('[data-layout-field=qa-many-23] summary').click();
                    await expect(editor.getByRole('combobox', { name: 'רוחב שדה 24', exact: true })).toBeInViewport();
                    await editor.getByRole('combobox', { name: 'רוחב שדה 24', exact: true }).selectOption('שליש רוחב');
                    await expect(editor.locator('[data-creation-field=qa-many-23]')).toHaveAttribute('data-field-width', 'שליש רוחב');
                    await editor.getByRole('button', { name: 'ביטול', exact: true }).click();
                    await editor.getByRole('button', { name: 'אישור', exact: true }).click();
                    await opener.click();
                } else assert.ok(geometry.roomScrollHeight <= geometry.roomClientHeight);
                assert.ok(geometry.overflow <= 1);
                await page.screenshot({ path: path.join(output, `${name}-editor.png`) });
                await editor.getByRole('button', { name: 'ביטול', exact: true }).click();
            }
        } finally { await context.close(); }
        console.log(JSON.stringify({ comparisons: comparisons.map(({ name }) => name), passed: true }));
    } finally {
        fs.writeFileSync(path.join(output, 'layout-geometry.json'), JSON.stringify(comparisons, null, 2));
        await env.close();
    }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
