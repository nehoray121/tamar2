'use strict';

const assert = require('node:assert/strict');
const path = require('node:path');
const { startAcceptanceBrowser, expect, navigate, request, ok, id } = require('../itzi/acceptance-browser-runtime.cjs');

function checkboxField(id, name, count) {
    const options = Array.from({ length: count }, (_, index) => `אפשרות ${index + 1}`);
    return { id, name, type: 'checkboxes', options, checkboxNotes: { enabled: true, title: 'הערה', placeholder: 'בחרו הערה…',
        options: options.map((label, index) => ({ id: `${id}-${index}`, label })), values: ['דחוף', 'לטיפול', 'בוצע', 'לא רלוונטי'],
        onlyChecked: true, required: true, clearOnUncheck: true } };
}

async function main() {
    const env = await startAcceptanceBrowser({ loginMode: 'LOCAL', configure: false, fixtureOptions: { roomFields: 'none' } });
    try {
        const roomId = id(env.fixture.rooms[0]);
        const route = `/api/settings/rooms/${roomId}`;
        const api = options => request(env.runtime, route, { personalNumber: env.fixture.users.super.personalNumber, ...options }).then(ok);
        const state = await api();
        const compact = checkboxField('qa-checks-short', 'קבוצת סימון קצרה', 4);
        const tall = checkboxField('qa-checks-tall', 'קבוצת סימון ארוכה', 26);
        const fields = [compact, tall];
        await api({ method: 'PUT', headers: { 'If-Match': `"${state.version}"` }, body: { value: { ...state.value, fields } } });

        for (const [theme, width, height, wide] of [['light', 1920, 1080, true], ['dark', 1366, 768, true], ['light', 390, 844, false]]) {
            const { page, context } = await env.createPage({ actor: 'super', roomId, theme, viewport: { width, height }, hasTouch: !wide });
            try {
                await navigate(page, 'settings');
                await page.getByRole('button', { name: 'הגדרות פנייה', exact: true }).click();
                const select = async field => {
                    await page.locator('.tamar-settings-active-region').getByText(field.name, { exact: true }).click();
                    await expect(page.locator(`.tamar-central-field-editor[data-field-id="${field.id}"]`)).toBeVisible();
                };
                const editor = page.locator('.tamar-central-field-editor');
                const footer = editor.locator('.tfe-footer');
                const options = editor.locator('[data-editor-section="options"] .tfe-section-toggle');
                const notes = editor.locator('[data-editor-section="checkbox-notes"] .tfe-section-toggle');
                const toggle = async (button, expanded) => {
                    if (await button.getAttribute('aria-expanded') !== String(expanded)) await button.click();
                    await expect(button).toHaveAttribute('aria-expanded', String(expanded));
                };
                const geometry = () => editor.evaluate(article => {
                    const body = article.querySelector('.tfe-body');
                    const workspace = article.closest('.tamar-settings-content');
                    const windowScroller = article.closest('.tamar-settings-page');
                    const client = element => ({ height: element.clientHeight, scroll: element.scrollHeight });
                    return { innerOverflow: getComputedStyle(body).overflowY,
                        body: client(body), workspace: client(workspace), page: client(windowScroller),
                        horizontal: body.scrollWidth - body.clientWidth };
                });
                const record = async (scenario, innerScroll, innerOverflow) => {
                    const dims = await geometry();
                    assert.equal(dims.innerOverflow, innerOverflow, JSON.stringify(dims));
                    assert.equal(dims.body.scroll - dims.body.height > 1, innerScroll, JSON.stringify(dims));
                    assert.ok(dims.horizontal <= 1, JSON.stringify(dims));
                    await footer.scrollIntoViewIfNeeded();
                    await expect(footer).toBeInViewport();
                    console.log(JSON.stringify({ viewport: `${width}x${height}`, theme, scenario, ...dims, footerReachable: true }));
                };
                await page.evaluate(() => document.fonts.ready);
                await select(compact);
                if (width === 1920) {
                    await toggle(options, true);
                    await toggle(notes, true);
                    await record('both expanded, compact field', false, 'auto');
                    const demo = editor.getByRole('complementary', { name: 'תצוגה מקדימה של ההערות' });
                    await demo.getByRole('checkbox', { name: 'אפשרות 1', exact: true }).check();
                    await demo.getByRole('combobox', { name: 'הערה עבור אפשרות 1', exact: true }).click();
                    await page.getByRole('option', { name: 'דחוף', exact: true }).click();
                    await demo.getByRole('checkbox', { name: 'אפשרות 3', exact: true }).check();
                    await expect(demo.getByText('יש לבחור הערה', { exact: true })).toBeVisible();
                    await editor.screenshot({ path: path.join(env.output, 'tamar-editor-reference.png') });
                }
                await select(tall);
                for (const [optionState, noteState] of [[false, false], [true, false], [false, true], [true, true], [false, true]]) {
                    await toggle(options, optionState);
                    await toggle(notes, noteState);
                    const internal = wide && optionState && noteState;
                    await record(`options=${optionState}, notes=${noteState}`, internal, internal ? 'auto' : 'visible');
                    if (internal) {
                        const body = editor.locator('.tfe-body');
                        await body.evaluate(node => { node.scrollTop = node.scrollHeight; });
                        assert.ok(await body.evaluate(node => node.scrollTop > 0));
                        await expect(footer).toBeInViewport();
                        await page.screenshot({ path: path.join(env.output, `tamar-checkbox-overflow-${width}.png`) });
                    }
                }
            } finally { await context.close(); }
        }
    } finally { await env.close(); }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
