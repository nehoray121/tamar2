'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { startAcceptanceBrowser, expect, navigate, id, request, ok } = require('../itzi/acceptance-browser-runtime.cjs');
const Setting = require('../../tamar-server/src/modules/settings/models/OrganizationSetting.js');

const title = 'עיצוב טופס פתיחת פנייה';
const half = 'חצי רוחב';
const third = 'שליש רוחב';
const full = 'רוחב מלא';
const treatment = { id: 'treatment', width: half, type: 'longtext' };
const legacy = { id: 'field-longtext-00000000-0000-4000-8000-000000000001', name: 'תיאור תקלה', type: 'longtext', width: half };
const field = (id, name = id) => ({ id, name, type: 'text', width: half });
const report = message => console.log(JSON.stringify({ check: message }));
const baselineModules = new Set([
    'features/inquiries/components/RoomFieldsCard.jsx', 'features/inquiries/domain/inquiryFormFields.js',
    'features/inquiries/hooks/useInquiryForm.js', 'features/inquiries/layout/inquiryCreationLayout.js',
    'features/settings/components/InquiryCreationLayoutEditor.jsx', 'features/settings/constants/settingsDefaults.js',
    'features/settings/services/settingsRepository.js'
].map(name => `tamar-front/src/${name}`));

async function main() {
    const baseline = process.argv.includes('--baseline');
    const browserPlugins = baseline ? [{ name: 'previous-creation-sources', enforce: 'pre', load(id) {
        const relative = path.relative(path.resolve(__dirname, '../..'), id.split('?')[0]);
        if (!baselineModules.has(relative.split(path.sep).join('/'))) return;
        const previous = path.join(process.env.TAMAR_CREATION_BASELINE, relative);
        return fs.readFileSync(previous, 'utf8');
    } }] : [];
    const transport = {};
    const env = await startAcceptanceBrowser({ loginMode: 'LOCAL', configure: false, fixtureOptions: { roomFields: 'none' }, browserPlugins, report: transport });
    try {
        const [one, five] = env.fixture.rooms.map(id);
        const twenty = id(env.fixture.graphs[1].rooms[0]);
        const personalNumber = env.fixture.users.super.personalNumber;
        const api = (route, options = {}) => request(env.runtime, route, { personalNumber, ...options }).then(ok);
        const settings = roomId => `/api/settings/rooms/${roomId}`;
        const save = (roomId, previous, patch) => api(settings(roomId), { method: 'PUT', headers: { 'If-Match': `"${previous.version}"` }, body: { value: { ...previous.value, ...patch } } });
        const store = (roomId, patch) => Setting.updateOne({ scopeId: roomId, namespace: 'room-settings' }, { $set: patch });
        const open = async page => {
            await navigate(page, 'settings');
            await page.getByRole('button', { name: 'הגדרות פנייה', exact: true }).click();
            await page.getByRole('button', { name: 'תצוגה', exact: true }).click();
            return page.getByRole('dialog', { name: title });
        };
        const readFields = locator => locator.locator('[data-creation-field]').evaluateAll(items => items.map(item => ({
            id: item.dataset.creationField, width: item.dataset.fieldWidth, type: item.dataset.fieldType
        })));
        const shape = (definition, width = definition.width) => ({ id: definition.id, width, type: definition.type });
        const compare = async (page, wanted, screenshot, inspect = async () => {}, previewOnly = []) => {
            const editor = await open(page);
            await expect(editor.locator('[data-creation-field]')).toHaveCount(wanted.length + previewOnly.length);
            assert.deepEqual(await readFields(editor), [...wanted, ...previewOnly]);
            await inspect(editor);
            if (screenshot) {
                await page.evaluate(() => document.fonts.ready);
                await page.screenshot({ path: path.join(env.output, screenshot) });
            }
            await editor.getByRole('button', { name: 'ביטול', exact: true }).click();
            await navigate(page, 'new');
            const form = page.locator('.inquiry-workspace .inquiry-room-card');
            await expect(form.locator('[data-creation-field]')).toHaveCount(wanted.length);
            assert.deepEqual(await readFields(form), wanted);
            return form;
        };

        const placed = (field, width = field.width) => ({ id: field.id, width });
        await save(one, await api(settings(one)), { fields: [legacy], inquiryCreationLayout: { room: [placed(treatment)] } });
        const { page } = await env.createPage({ actor: 'super', roomId: one, viewport: { width: 1440, height: 900 } });
        if (baseline) {
            const editor = await open(page);
            await expect(editor.locator('[data-creation-field=treatment]')).toBeVisible();
            assert.deepEqual((await readFields(editor)).map(item => item.id), ['treatment']);
            await page.screenshot({ path: path.join(env.output, 'before-missing-field.png') });
            report('A room with one active custom longtext named תיאור תקלה showed only treatment');
            return;
        }
        await compare(page, [treatment, shape(legacy)], 'one-field.png');
        report('A custom field with the system description label is shown in both surfaces despite a partial layout');

        const historicValue = 'טקסט שמור לפני שינוי סוג ומחיקה';
        const historic = await api('/api/tickets', { method: 'POST', body: { roomId: one, subject: 'פנייה היסטורית לבדיקה',
            description: 'תיאור היסטורי', priority: 'LOW', fieldValues: { customerId: '0000000123', customerName: 'לקוח בדיקה',
                phone: '0500000000', [legacy.id]: historicValue } } });

        let editor = await open(page);
        await editor.getByRole('button', { name: `הקדמת ${legacy.name}` }).click();
        await editor.locator(`[data-layout-field="${legacy.id}"] summary`).click();
        await editor.getByRole('combobox', { name: `רוחב ${legacy.name}`, exact: true }).selectOption(full);
        await editor.getByRole('button', { name: 'שמירת שינויים', exact: true }).click();
        await expect(editor).toBeHidden();
        assert.deepEqual((await api(settings(one))).value.inquiryCreationLayout.room, [placed(legacy, full), placed(treatment)]);

        const newName = 'שדה שנוצר אחרי שמירת פריסה';
        await page.locator('[data-template-type="text"]').click();
        await page.getByLabel('שם השדה', { exact: true }).fill(newName);
        await page.locator('.tamar-central-field-editor').getByRole('button', { name: 'שמירה', exact: true }).click();
        await expect(page.locator('.tamar-settings-active-region').getByText(newName, { exact: true })).toBeVisible();
        let current = await api(settings(one));
        const added = current.value.fields.find(item => item.name === newName);
        assert.ok(added && !current.value.inquiryCreationLayout.room.some(item => item.id === added.id));
        await compare(page, [shape(legacy, full), treatment, shape(added)]);
        report('New field appended without refresh, preserving saved order and width');

        await navigate(page, 'settings');
        await page.locator('.tamar-settings-active-region').getByText(legacy.name, { exact: true }).click();
        const edited = { ...legacy, name: 'תיאור מותאם ששמו השתנה', placeholder: 'הנחיה מעודכנת' };
        const fieldEditor = page.locator('.tamar-central-field-editor');
        await fieldEditor.getByLabel('שם השדה', { exact: true }).fill(edited.name);
        await fieldEditor.getByLabel('טקסט מנחה', { exact: true }).fill(edited.placeholder);
        await fieldEditor.getByRole('button', { name: 'שמירה', exact: true }).click();
        await expect(page.locator('.tamar-settings-active-region').getByText(edited.name, { exact: true })).toBeVisible();
        const match = `[data-creation-field="${legacy.id}"]`;
        const form = await compare(page, [shape(edited, full), treatment, shape(added)], undefined, async dialog => {
            await expect(dialog.locator(`${match} textarea`)).toHaveAttribute('placeholder', edited.placeholder);
        });
        await expect(form.locator(`${match} textarea`)).toHaveAttribute('placeholder', edited.placeholder);
        report('Name and placeholder updated through settings without refresh');

        current = await api(settings(one));
        const select = { ...edited, type: 'select', options: ['אפשרות בדיקה א', 'אפשרות בדיקה ב'] };
        await save(one, current, { fields: current.value.fields.map(item => item.id === legacy.id ? select : item) });
        const actual = await compare(page, [shape(select, full), treatment, shape(added)], undefined, async dialog => {
            await expect(dialog.locator(`${match} [role=combobox]`)).toHaveAttribute('aria-label', edited.name);
        });
        const control = actual.getByRole('combobox', { name: edited.name, exact: true });
        await control.click();
        await expect(page.getByRole('option', { name: select.options[1], exact: true })).toBeVisible();
        await control.press('Escape');
        assert.equal((await api(`/api/tickets/${historic.id}`)).fieldValues[legacy.id], historicValue);
        report('A server-side type change retained the field ID, width and historical ticket value');

        editor = await open(page);
        await editor.getByRole('button', { name: `מחיקת ${edited.name}`, exact: true }).click();
        await editor.getByRole('button', { name: 'אישור', exact: true }).click();
        await editor.getByRole('button', { name: 'שמירת שינויים', exact: true }).click();
        await expect(editor).toBeHidden();
        await compare(page, [treatment, shape(added)]);
        await navigate(page, 'settings');
        const settingsTab = page.getByRole('button', { name: 'הגדרות פנייה', exact: true });
        await expect(settingsTab).toBeVisible();
        await page.reload();
        await expect(settingsTab).toBeVisible();
        await compare(page, [treatment, shape(added)]);
        current = await api(settings(one));
        assert.ok(!current.value.fields.some(item => item.id === legacy.id));
        assert.ok(!current.value.inquiryCreationLayout.room.some(item => item.id === legacy.id));
        assert.equal((await api(`/api/tickets/${historic.id}`)).fieldValues[legacy.id], historicValue);
        report('Deletion appeared immediately, persisted after refresh and did not erase the stored ticket value');

        const fiveFields = [legacy, field('five-2', 'ערך חוזר'), field('five-3', 'ערך חוזר'), field('five-4', 'קוד 04'), field('five-5', 'קוד 05')];
        const excluded = [{ ...field('not-in-creation'), showInNewInquiry: false }, { ...field('inactive'), active: false }, { ...field('hidden'), visible: false }];
        await save(five, await api(settings(five)), { fields: [...fiveFields, ...excluded] });
        const legacyLayout = [placed(fiveFields[2], third), placed(legacy, full), placed(legacy, half), { id: 'deleted-legacy-reference', width: full }, placed(treatment, full)];
        await store(five, { 'value.inquiryCreationLayout.room': legacyLayout,
            'value.fields.0.key': 'incidentDescription', 'value.fields.0.role': 'incident-description' });
        const selectRoom = async roomId => {
            await page.goto(env.origin + '/#/dashboard?roomId=' + roomId);
            await expect.poll(() => page.evaluate(async () => (await import('/src/store/session.store.js')).useSessionStore.getState().selectedRoom?.id)).toBe(roomId);
        };
        await selectRoom(five);
        const fiveExpected = [shape(fiveFields[2], third), shape(legacy, full), treatment, ...[1, 3, 4].map(index => shape(fiveFields[index]))];
        await compare(page, fiveExpected, 'five-fields-legacy-layout.png', undefined, [shape(excluded[0])]);
        const creation = await api(`/api/tickets/creation-targets/${five}/settings?roomId=${five}`);
        assert.deepEqual(creation.value.fields.map(item => item.id), fiveFields.map(item => item.id));
        assert.deepEqual(creation.value.inquiryCreationLayout.room, fiveExpected.slice(0, 3).map(item => placed(item)));
        report('Legacy layout repaired by ID; old widths preserved, duplicate references dropped, same-name fields kept and exclusions respected');

        const twentyFields = Array.from({ length: 20 }, (_, index) => ({
            ...field(`room-control-${index + 1}`, `שדה חדר ${String(index + 1).padStart(2, '0')}`), width: third
        }));
        await save(twenty, await api(settings(twenty)), { fields: twentyFields, inquiryCreationLayout: { room: [placed(treatment)] } });
        await selectRoom(twenty);
        await page.setViewportSize({ width: 1920, height: 1080 });
        await compare(page, [treatment, ...twentyFields.map(item => shape(item))], 'twenty-fields.png', async dialog => {
            await expect(dialog.locator('[data-creation-field="room-control-20"]')).toBeInViewport();
        });
        await selectRoom(five);
        await compare(page, fiveExpected, undefined, undefined, [shape(excluded[0])]);
        report('Room changes showed exactly 1, 5 and 20 configured fields in the editor and live form');
    } catch (error) {
        if (transport.pageErrors?.length) console.error(transport.pageErrors);
        throw error;
    } finally { await env.close(); }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
