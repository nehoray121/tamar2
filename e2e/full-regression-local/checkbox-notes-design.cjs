'use strict';

const assert = require('node:assert/strict');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { startAcceptanceBrowser, expect, navigate, id, request, ok } = require('../itzi/acceptance-browser-runtime.cjs');
const { showTicket } = require('./browser.cjs');

const long = 'בדיקת ציוד עם שם אפשרות ארוך במיוחד כדי לבדוק שבירת שורה';
const placeholder = 'בחרו הערה המתאימה לתוצאת הבדיקה';
const widths = ['שליש רוחב', 'חצי רוחב', 'רוחב מלא'];
const fields = widths.map((width, i) => ({ id: `qa-design-${i}`, type: 'checkboxes', name: `קבוצת בדיקה ${i + 1}`, width,
    placeholder: 'טקסט מנחה מקורי לשדה', options: [long, 'תוצאה נוספת'],
    checkboxNotes: { enabled: true, title: 'הערה', placeholder, onlyChecked: true, required: true, clearOnUncheck: true,
        options: [{ id: 'long-option', label: long }, { id: 'second-option', label: 'תוצאה נוספת' }], values: ['בוצע', 'לטיפול'] } }));

async function main() {
    const env = await startAcceptanceBrowser({ loginMode: 'LOCAL', configure: false, fixtureOptions: { roomFields: 'none' } });
    try {
        const roomId = id(env.fixture.rooms[0]);
        const route = `/api/settings/rooms/${roomId}`;
        const api = (url, options = {}) => request(env.runtime, url, { personalNumber: env.fixture.users.super.personalNumber, ...options }).then(ok);
        const state = await api(route);
        await api(route, { method: 'PUT', headers: { 'If-Match': `"${state.version}"` }, body: { value: { ...state.value, fields,
            inquiryCreationLayout: { room: fields.map(({ id, width }) => ({ id, width })) } } } });
        const ticket = await api('/api/tickets', { method: 'POST', body: { roomId, clientRequestId: randomUUID(), subject: 'התאמת קבוצות תיבות סימון',
            description: 'פניית בדיקה מבודדת', priority: 'LOW', fieldValues: { customerId: '0000000123', customerName: 'לקוח בדיקה', phone: '0501234567',
                ...Object.fromEntries(fields.map(field => [field.id, { checkboxChoices: [['long-option', long, 'בוצע', true]] }])) } } });
        const cases = [['light', 1600, 900, false], ['dark', 1366, 768, false], ['dark', 390, 844, true]];
        const verifyRows = async scope => {
            const measurement = await scope.evaluate(node => {
                const selects = [...node.querySelectorAll('.tamar-checkbox-note-select')];
                const uncut = selects.every(select => {
                    const label = select.querySelector('.inquiry-room-select__label');
                    return select.scrollWidth <= select.clientWidth + 1 && label.scrollWidth <= label.clientWidth + 1
                        && label.scrollHeight <= label.clientHeight + 1 && getComputedStyle(label).whiteSpace === 'normal';
                });
                return { uncut, widths: selects.map(select => select.getBoundingClientRect().width),
                    direction: getComputedStyle(node).direction, noOverflow: node.scrollWidth <= node.clientWidth + 1 };
            });
            assert.equal(measurement.uncut, true, JSON.stringify(measurement));
            assert.equal(measurement.noOverflow, true, JSON.stringify(measurement));
            assert.equal(measurement.direction, 'rtl');
            assert.equal(new Set(measurement.widths).size, 1);
            return measurement.widths[0];
        };
        for (const [theme, width, height, hasTouch] of cases) {
            const { page, context } = await env.createPage({ actor: 'super', roomId, viewport: { width, height }, theme, hasTouch });
            try {
                const shot = name => page.screenshot({ path: path.join(env.output, `${theme}-${width}-${name}.png`) });
                await navigate(page, 'settings');
                await page.getByRole('button', { name: 'הגדרות פנייה', exact: true }).click();
                await page.locator('.tamar-settings-active-region').getByText(fields[2].name, { exact: true }).click();
                const section = page.locator('[data-editor-section="checkbox-notes"]');
                const preview = section.getByRole('complementary');
                await expect(preview.getByText('טקסט מנחה מקורי לשדה')).toHaveCount(0);
                await expect(preview.getByText('אפשר לסמן ולבחור כאן כדי לבדוק את ההתנהגות')).toBeVisible();
                await expect(section.getByRole('checkbox', { name: 'חובה לבחור הערה לכל אפשרות שסומנה' })).toHaveCount(0);
                const sameHeight = await section.locator('.tamar-checkbox-note-add').evaluate(node =>
                    Math.abs(node.querySelector('input').getBoundingClientRect().height - node.querySelector('button').getBoundingClientRect().height) <= 1);
                assert.equal(sameHeight, true);
                await verifyRows(preview.getByRole('group'));
                if (!hasTouch) await shot('editor');
                await navigate(page, 'new');
                const fieldWidths = [];
                for (const field of fields) {
                    const fieldset = page.locator(`[data-creation-field="${field.id}"]`).getByRole('group');
                    await expect(fieldset.getByText(placeholder).first()).toBeVisible();
                    fieldWidths.push(await verifyRows(fieldset));
                    const checked = fieldset.getByRole('checkbox', { name: long, exact: true });
                    await checked.check();
                }
                if (width > 390) assert.ok(fieldWidths[2] > fieldWidths[1] && fieldWidths[1] > fieldWidths[0], JSON.stringify(fieldWidths));
                const select = page.getByRole('combobox', { name: `הערה עבור ${long}`, exact: true }).first();
                if (hasTouch) await select.tap(); else await select.click();
                await expect(page.getByRole('option', { name: 'בוצע', exact: true })).toBeVisible();
                await shot('form');
                await page.getByRole('option', { name: 'בוצע', exact: true }).click();
                if (!hasTouch) {
                    const modal = await showTicket(page, ticket, 'open');
                    await expect(modal.locator('.tamar-checkbox-note-summary .tamar-checkbox-note-badge')).toHaveCount(3);
                    await expect(modal.locator('.tamar-checkbox-note-summary select')).toHaveCount(0);
                    await modal.locator('.tamar-checkbox-note-summary').first().scrollIntoViewIfNeeded();
                    await shot('read');
                    await modal.getByRole('button', { name: 'עריכת פנייה', exact: true }).click();
                    const editedSelect = modal.getByRole('combobox', { name: `הערה עבור ${long}`, exact: true }).first();
                    await expect(editedSelect).toBeVisible();
                    await editedSelect.scrollIntoViewIfNeeded();
                    await shot('edit');
                }
                console.log(JSON.stringify({ theme, width, height, fieldWidths, hasTouch, passed: true }));
            } finally { await context.close(); }
        }
    } finally { await env.close(); }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
