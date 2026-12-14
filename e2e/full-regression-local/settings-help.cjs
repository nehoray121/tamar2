'use strict';

const assert = require('node:assert/strict');
const path = require('node:path');
const { startAcceptanceBrowser, expect, navigate, id, request, ok } = require('../itzi/acceptance-browser-runtime.cjs');

const general = ['התנהגות פניות', 'הפעלת שיוך משתמשים', 'שיוך אוטומטי', 'צליל סגירה', 'כמות פניות בעמוד',
    'SLA', 'הנחיות לפני שליחת פנייה', 'תבניות תיאור תקלה', 'רשימת התבניות'];
const themes = [{ theme: 'light', viewport: { width: 1920, height: 1080 } },
    { theme: 'dark', viewport: { width: 1366, height: 768 } },
    { theme: 'dark', viewport: { width: 390, height: 844 }, hasTouch: true }];

async function main() {
    const env = await startAcceptanceBrowser({ loginMode: 'LOCAL', configure: false });
    try {
        const roomId = id(env.fixture.rooms[0]);
        const settings = (options = {}) => request(env.runtime, `/api/settings/rooms/${roomId}`, {
            personalNumber: env.fixture.users.super.personalNumber, ...options
        }).then(ok);
        const initial = await settings();
        const { version: initialVersion } = await settings({ method: 'PUT', headers: { 'If-Match': `"${initial.version}"` },
            body: { value: { ...initial.value, general: { ...initial.value.general, incidentDescriptionTemplates: [
                { id: 'qa-help-template', title: 'תקלה לדוגמה', content: 'תקלה שמדווחת מהחדר.', enabled: true }
            ] } } } });
        for (const options of themes) {
            const { page, context } = await env.createPage({ actor: 'super', roomId, ...options });
            try {
                await navigate(page, 'settings');
                const getButton = label => page.getByRole('button', { name: label, exact: true });
                const help = label => getButton(`מידע על ${label}`);
                const bubble = page.getByRole('tooltip');
                await expect(help('שדות פעילים')).toBeVisible();
                await expect(help('בחרו תבנית')).toBeVisible();
                await page.locator('[data-template-type="select"]').click();
                await expect(help('עורך השדה')).toBeVisible();
                await expect(help('בחירה קבועה או תלויה')).toBeVisible();
                await getButton('הגדרות תצוגה').click();
                await expect(help('עריכת תצורת פנייה')).toBeVisible();
                await expect(help('תצוגה מקדימה חיה')).toBeVisible();
                await getButton('פנייה בטבלה').click();
                await expect(help('שדות בשורת פנייה')).toBeVisible();
                await getButton('הגדרות כלליות').click();
                await page.evaluate(() => document.fonts.ready.then(() => undefined));
                await expect(page.getByTestId('sla-policy-version')).toBeVisible();
                for (const label of general) await expect(help(label)).toBeVisible();
                await expect(help('עריכת תבנית')).toBeVisible();

                const verifyBubble = async (text) => {
                    await expect(bubble).toHaveText(text);
                    const box = await bubble.boundingBox();
                    assert.ok(box.x >= 15 && box.y >= 15 && box.x + box.width <= options.viewport.width - 15
                        && box.y + box.height <= options.viewport.height - 15, JSON.stringify(box));
                    assert.equal(await bubble.evaluate(node => node.scrollWidth <= node.clientWidth && node.scrollHeight <= node.clientHeight), true);
                };
                const content = page.locator('.tamar-settings-content');
                const measure = () => content.evaluate(node => [node.scrollHeight, node.scrollWidth, node.clientWidth]);
                const before = await measure();
                assert.ok(before[1] <= before[2], JSON.stringify(before));
                const initialAssignment = await page.getByRole('checkbox', { name: 'הפעלת שיוך משתמשים', exact: true }).isChecked();
                if (options.hasTouch) {
                    await help('הפעלת שיוך משתמשים').tap();
                    await verifyBubble('קובע אם אפשר לבחור משתמש מהחדר לשיוך לפנייה.');
                } else {
                    await help('הפעלת שיוך משתמשים').hover();
                    await verifyBubble('קובע אם אפשר לבחור משתמש מהחדר לשיוך לפנייה.');
                    await bubble.hover();
                    await expect(bubble).toBeVisible();
                    await page.getByRole('heading', { name: 'התנהגות פניות' }).hover();
                    await expect(bubble).toBeHidden();
                    await page.keyboard.press('Tab');
                    await help('הפעלת שיוך משתמשים').focus();
                    await verifyBubble('קובע אם אפשר לבחור משתמש מהחדר לשיוך לפנייה.');
                    await page.keyboard.press('Escape');
                    await expect(bubble).toBeHidden();
                    await expect(help('הפעלת שיוך משתמשים')).toBeFocused();
                    await page.keyboard.press('Enter');
                    await verifyBubble('קובע אם אפשר לבחור משתמש מהחדר לשיוך לפנייה.');
                }
                assert.deepEqual(await measure(), before);
                assert.equal(await page.getByRole('checkbox', { name: 'הפעלת שיוך משתמשים', exact: true }).isChecked(), initialAssignment);
                await page.screenshot({ path: path.join(env.output, `settings-help-${options.theme}-${options.viewport.width}.png`) });
                await page.getByRole('heading', { name: 'התנהגות פניות' }).click();
                await expect(bubble).toBeHidden();

                const atEdge = help('תבניות תיאור תקלה');
                await atEdge.scrollIntoViewIfNeeded();
                await atEdge.click();
                await verifyBubble('הכינו נוסחים שאפשר לבחור במקום להקליד תיאור מאפס.');
                await atEdge.click();
                await expect(bubble).toBeHidden();
                const hideHelp = await page.addStyleTag({ content: '.tamar-setting-help { display: none !important; }' });
                const without = await measure();
                assert.ok(before[0] - without[0] <= 6 && without[1] === before[1], JSON.stringify({ before, without }));
                await hideHelp.evaluate(node => node.remove());

                const overlaps = await content.locator('.tamar-setting-help').evaluateAll(buttons => buttons.flatMap(anchor => {
                    const { left, top, right, bottom } = anchor.getBoundingClientRect();
                    const region = anchor.closest('section, .tamar-sla-card');
                    return Array.from(region?.querySelectorAll('button, select, input') ?? []).filter(node => node !== anchor).flatMap(node => {
                        const box = node.getBoundingClientRect();
                        return box.left < right && box.top < bottom && box.right > left && box.bottom > top
                            ? [{ help: anchor.getAttribute('aria-label'), other: node.textContent.trim() }] : [];
                    });
                }));
                assert.deepEqual(overlaps, []);
                console.log(JSON.stringify({ ...options, verified: general.length, layout: { before, without }, passed: true }));
            } finally { await context.close(); }
        }
        assert.equal((await settings()).version, initialVersion);
    } finally { await env.close(); }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
