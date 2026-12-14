'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { startAcceptanceBrowser, expect, navigate, id, request, ok } = require('../itzi/acceptance-browser-runtime.cjs');

const input = process.env.TAMAR_VISIBILITY_ROOM_SNAPSHOTS;
if (!input) throw new Error('TAMAR_VISIBILITY_ROOM_SNAPSHOTS is required');
const snapshots = JSON.parse(fs.readFileSync(input, 'utf8'));
const modalName = 'עיצוב טופס פתיחת פנייה';

async function main() {
    const env = await startAcceptanceBrowser({ loginMode: 'LOCAL', configure: false, fixtureOptions: { roomFields: 'none' } });
    try {
        const api = (route, options = {}) => request(env.runtime, route, {
            personalNumber: env.fixture.users.super.personalNumber, ...options
        }).then(ok);
        const readList = scope => scope.locator('[data-creation-field]').evaluateAll(rows => rows.map(row => row.dataset.creationField));
        for (const [index, [key, snapshot]] of Object.entries(snapshots).entries()) {
            const roomId = id(env.fixture.rooms[index]);
            const route = `/api/settings/rooms/${roomId}`;
            const get = () => api(route);
            const update = (state, changes) => api(route, { method: 'PUT', headers: { 'If-Match': `"${state.version}"` },
                body: { value: { ...state.value, ...changes } } });
            await update(await get(), { fields: snapshot.fields, inquiryCreationLayout: snapshot.layout });
            const { page, context } = await env.createPage({ actor: 'super', roomId, viewport: { width: 1440, height: 900 },
                theme: key === 'maintenance' ? 'dark' : 'light' });
            try {
                const target = snapshot.fields[0];
                const initialVisibility = target.showInNewInquiry !== false;
                const open = async () => {
                    await navigate(page, 'settings');
                    await page.getByRole('button', { name: 'הגדרות פנייה', exact: true }).click();
                    await page.getByRole('button', { name: 'תצוגה', exact: true }).click();
                    return page.getByRole('dialog', { name: modalName });
                };
                const dialog = await open();
                const tile = dialog.locator(`[data-layout-field="${target.id}"]`);
                const eye = tile.getByRole('button', { name: `הצגת ${target.name} בטופס פתיחת פנייה`, exact: true });
                const save = dialog.getByRole('button', { name: 'שמירת שינויים', exact: true });
                const cancel = dialog.getByRole('button', { name: 'ביטול', exact: true });
                await expect(dialog.locator('[data-creation-field]')).toHaveCount(snapshot.fields.length + 1);
                await expect(eye).toHaveAttribute('aria-pressed', String(initialVisibility));
                await expect(dialog.locator('[data-layout-field="treatment"] .tamar-creation-visibility')).toHaveCount(0);
                const original = await get();
                assert.deepEqual(original.value.fields.map(field => field.showInNewInquiry), snapshot.fields.map(field => field.showInNewInquiry));

                await tile.getByRole('button', { name: `הקדמת ${target.name}`, exact: true }).click();
                await tile.locator('summary').click();
                await tile.getByRole('combobox', { name: `רוחב ${target.name}`, exact: true }).selectOption('רוחב מלא');
                await save.click();
                await expect(dialog).toBeHidden();
                let saved = await get();
                assert.deepEqual(saved.value.inquiryCreationLayout.room[0], { id: target.id, width: 'רוחב מלא' });
                assert.deepEqual(saved.value.fields.map((field, index) => Object.fromEntries(
                    Object.keys(original.value.fields[index]).map(key => [key, field[key]]))), original.value.fields);
                const fieldsBeforeToggle = saved.value.fields;

                await open();
                await eye.click();
                await expect(eye).toHaveAttribute('aria-pressed', String(!initialVisibility));
                await expect(tile).toBeVisible();
                assert.equal((await get()).version, saved.version);
                await cancel.click();
                await dialog.getByRole('button', { name: 'אישור', exact: true }).click();
                await expect(dialog).toBeHidden();
                await open();
                await expect(eye).toHaveAttribute('aria-pressed', String(initialVisibility));
                await eye.click();
                if (initialVisibility) await expect(tile).toHaveAttribute('data-hidden-in-form', 'true');
                else await expect(tile).not.toHaveAttribute('data-hidden-in-form', 'true');
                await page.screenshot({ path: path.join(env.output, `${key}-editor.png`) });
                await save.click();
                await expect(dialog).toBeHidden();
                saved = await get();
                assert.deepEqual(saved.value.fields, fieldsBeforeToggle.map(field => field.id === target.id
                    ? { ...field, showInNewInquiry: !initialVisibility } : field));
                assert.deepEqual(saved.value.inquiryCreationLayout.room[0], { id: target.id, width: 'רוחב מלא' });

                await navigate(page, 'new');
                const form = page.locator('.inquiry-workspace .inquiry-room-card');
                const expectedIds = saved.value.inquiryCreationLayout.room.filter(({ id }) => id === 'treatment'
                    || saved.value.fields.some(field => field.id === id && field.showInNewInquiry !== false)).map(item => item.id);
                await expect.poll(() => readList(form)).toEqual(expectedIds);
                await page.screenshot({ path: path.join(env.output, `${key}-form.png`) });

                const newField = { id: 'visibility-added-active', name: 'שדה חדש בעורך', type: 'text', active: true, visible: true, showInNewInquiry: false };
                await update(saved, { fields: [...saved.value.fields, newField] });
                await open();
                await expect(dialog.locator(`[data-layout-field="${newField.id}"]`)).toHaveAttribute('data-hidden-in-form', 'true');
                await expect(eye).toHaveAttribute('aria-pressed', String(!initialVisibility));
                if (key === 'main') {
                    const checkedField = snapshot.fields[1];
                    const current = await get();
                    await dialog.getByRole('button', { name: 'ביטול', exact: true }).click();
                    const withCheck = await update(current, { general: { ...current.value.general, submissionGuidelines: {
                        enabled: true, title: 'הנחיות לחדר', description: '', items: [{ id: 'automatic-check', active: true,
                            kind: 'automatic', text: 'יש להזין ערך', fieldId: checkedField.id, check: 'nonempty' }]
                    } } });
                    await open();
                    await dialog.getByRole('button', { name: `הצגת ${checkedField.name} בטופס פתיחת פנייה`, exact: true }).click();
                    await save.click();
                    await expect(dialog.getByRole('alert')).toContainText('משמש בדיקה אוטומטית פעילה');
                    assert.equal((await get()).version, withCheck.version);
                }
                console.log(JSON.stringify({ room: snapshot.name, originalFieldIds: snapshot.fields.map(field => field.id),
                    initialVisibility, form: expectedIds, screenshotPrefix: key, passed: true }));
            } finally { await context.close(); }
        }
    } finally { await env.close(); }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
