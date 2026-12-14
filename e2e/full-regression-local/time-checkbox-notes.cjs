'use strict';

const assert = require('node:assert/strict');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { startAcceptanceBrowser, expect, navigate, id, request, ok } = require('../itzi/acceptance-browser-runtime.cjs');
const { fillManual, showTicket } = require('./browser.cjs');
const { selectTransferDestination } = require('../inquiry-ui/transfer-destination.cjs');

const group = { id: 'qa-check-notes', name: 'בדיקות ציוד', type: 'checkboxes', options: ['אנטנה', 'מכשיר', 'כבל'] };
const widths = ['שליש רוחב', 'חצי רוחב', 'רוחב מלא'];
const times = widths.map((width, index) => ({ type: 'time', id: `qa-clock-${index}`, name: `שעת בדיקה ${index + 1}`, width }));

async function main() {
    const env = await startAcceptanceBrowser({ loginMode: 'LOCAL', configure: false, fixtureOptions: { roomFields: 'none' } });
    try {
        const [room, other] = env.fixture.rooms.map(id);
        const api = (route, options = {}) => request(env.runtime, route, { personalNumber: env.fixture.users.super.personalNumber, ...options });
        const settingsRoute = roomId => `/api/settings/rooms/${roomId}`;
        const read = roomId => api(settingsRoute(roomId)).then(ok);
        const seed = async (roomId, fields) => {
            const existing = await read(roomId);
            await api(settingsRoute(roomId), { method: 'PUT', headers: { 'If-Match': `"${existing.version}"` },
                body: { value: { ...existing.value, fields, inquiryCreationLayout: { room: fields.map(field => ({ id: field.id, width: field.width || 'רוחב מלא' })) } } } }).then(ok);
        };
        await seed(room, [...times, group]);
        await seed(other, [{ ...group, options: ['יעד בלבד'] }, ...times]);
        const createApi = (roomId, fieldValues, subject, extra = {}) => api('/api/tickets', { method: 'POST', body: { roomId, subject, clientRequestId: randomUUID(), ...extra,
            description: 'לצורכי בדיקת שדה והערות בלבד', priority: 'LOW', fieldValues: {
                customerId: '0000000123', customerName: 'לקוח בדיקה', phone: '0501234567', ...fieldValues
            } } });
        const old = await createApi(room, { [group.id]: ['אנטנה'], [times[0].id]: '13:05' }, 'ערכים היסטוריים').then(ok);
        const { page } = await env.createPage({ actor: 'super', roomId: room, viewport: { width: 1600, height: 900 } });
        const openSettings = async () => {
            await navigate(page, 'settings');
            await page.getByRole('button', { name: 'הגדרות פנייה', exact: true }).click();
            await page.locator('.tamar-settings-active-region').getByText(group.name, { exact: true }).click();
            return page.locator('.tamar-central-field-editor');
        };
        const editor = await openSettings();
        const noteSection = editor.locator('[data-editor-section="checkbox-notes"]');
        const enable = noteSection.getByRole('switch', { name: 'הצגת הערה לצד כל אפשרות' });
        await expect(enable).not.toBeChecked();
        await noteSection.locator('.tamar-checkbox-notes-toggle').click();
        await expect(noteSection.getByText('טרם הוגדרו ערכי הערה.', { exact: true })).toBeVisible();
        for (const note of ['דחוף', 'לטיפול', 'בוצע']) {
            await noteSection.getByRole('textbox', { name: 'ערך הערה חדש' }).fill(note);
            await noteSection.getByRole('button', { name: 'הוספה', exact: true }).click();
        }
        await noteSection.getByRole('textbox', { name: 'ערך הערה חדש' }).fill(' דחוף ');
        await noteSection.getByRole('button', { name: 'הוספה', exact: true }).click();
        await expect(noteSection.getByRole('alert')).toContainText('כבר קיים');
        await noteSection.getByRole('textbox', { name: 'ערך הערה חדש' }).clear();
        const start = noteSection.locator('li.tfe-option').first();
        await start.dragTo(noteSection.locator('li.tfe-option').last());
        await expect(noteSection.locator('li.tfe-option').last()).toContainText('דחוף');
        const sort = noteSection.getByRole('button', { name: 'סידור הערך דחוף' });
        for (const key of ['Space', 'Home', 'Space']) await sort.press(key);
        await expect(noteSection.locator('li.tfe-option').first()).toContainText('דחוף');
        for (const key of ['Space', 'End', 'Enter']) await sort.press(key);
        await expect(noteSection.locator('li.tfe-option').last()).toContainText('דחוף');
        const preview = noteSection.getByRole('complementary');
        await preview.getByRole('checkbox', { name: 'אנטנה', exact: true }).check();
        await expect(preview.getByText('יש לבחור הערה')).toBeVisible();
        const choose = async (scope, option, note) => {
            await scope.getByRole('combobox', { name: `הערה עבור ${option}` }).click();
            await page.getByRole('option', { name: note, exact: true }).click();
        };
        await choose(preview, 'אנטנה', 'דחוף');
        await preview.getByRole('checkbox', { name: 'כבל', exact: true }).check();
        await noteSection.screenshot({ path: path.join(env.output, '01-notes-editor-detail.png') });
        await page.screenshot({ path: path.join(env.output, '01-editor.png') });
        await editor.getByRole('button', { name: 'שמירה', exact: true }).click();
        const currentField = async () => (await read(room)).value.fields.find(field => field.id === group.id);
        await expect.poll(async () => (await currentField()).checkboxNotes?.enabled).toBe(true);
        const original = (await currentField()).checkboxNotes;
        assert.deepEqual(original.values, ['לטיפול', 'בוצע', 'דחוף']);
        const ids = new Map(original.options.map(option => [option.label, option.id]));
        assert.equal(new Set(ids.values()).size, 3);
        assert.equal((await read(other)).value.fields.find(field => field.id === group.id).checkboxNotes, undefined);
        await page.getByRole('button', { name: 'תצוגה', exact: true }).click();
        const layout = page.getByRole('dialog', { name: 'עיצוב טופס פתיחת פנייה' });
        await expect(layout.locator('[data-layout-field="qa-check-notes"] .tamar-checkbox-notes')).toBeVisible();
        await expect(layout.locator('.tamar-time-trigger')).toHaveCount(3);
        await layout.getByRole('button', { name: 'ביטול', exact: true }).click();

        await fillManual(page, 'פנייה עם הערות נפרדות');
        const form = page.locator('.inquiry-room-card');
        for (const [index, field] of times.entries()) {
            const trigger = form.locator(`[data-creation-field="${field.id}"] .tamar-time-trigger`);
            const triggerBox = await trigger.boundingBox();
            await trigger.click({ position: { x: 10, y: triggerBox.height / 2 } });
            const popup = page.getByRole('dialog', { name: `בחירת שעה עבור ${field.name}` });
            await expect(popup).toBeVisible();
            const menu = await popup.boundingBox();
            assert.ok(Math.abs(menu.width - triggerBox.width) <= 1, JSON.stringify({ menu, triggerBox }));
            assert.ok(menu.x >= 0 && menu.x + menu.width <= 1600 && menu.y >= 0 && menu.y + menu.height <= 900);
            if (index === 0) {
                await page.screenshot({ path: path.join(env.output, '02-time-picker.png') });
                await popup.getByRole('listbox', { name: 'שעות' }).press('End');
                await page.keyboard.press('Enter');
                await page.keyboard.press('ArrowDown');
                await page.keyboard.press('Enter');
                await expect(trigger).toContainText('23:01');
            } else if (index === 1) {
                await page.keyboard.press('Escape');
                await expect(trigger).toBeFocused();
            } else {
                await page.getByRole('textbox', { name: 'שם הלקוח', exact: true }).click();
            }
            await expect(popup).toBeHidden();
        }
        const fieldset = form.getByRole('group', { name: group.name });
        await expect(fieldset.getByRole('combobox', { name: 'הערה עבור אנטנה' })).toBeDisabled();
        const first = fieldset.getByRole('checkbox', { name: 'אנטנה' });
        await first.check();
        const publish = page.getByRole('button', { name: 'פרסם פנייה', exact: true });
        await publish.click();
        await expect(fieldset.getByText('יש לבחור הערה')).toBeVisible();
        await choose(fieldset, 'אנטנה', 'דחוף');
        await first.uncheck();
        await first.check();
        await expect(fieldset.getByRole('combobox', { name: 'הערה עבור אנטנה' })).toContainText('בחרו הערה');
        await choose(fieldset, 'אנטנה', 'דחוף');
        await fieldset.getByRole('checkbox', { name: 'מכשיר' }).check();
        await fieldset.getByRole('combobox', { name: 'הערה עבור מכשיר' }).click();
        await page.screenshot({ path: path.join(env.output, '03-form-notes-open.png') });
        await page.getByRole('option', { name: 'לטיפול', exact: true }).click();
        const posted = page.waitForResponse(response => new URL(response.url()).pathname === '/api/tickets' && response.request().method() === 'POST');
        await publish.click();
        const response = await posted;
        const body = await response.json();
        assert.equal(response.status(), 201, JSON.stringify(body.error));
        const ticket = body.data;
        assert.equal(ticket.fieldValues[times[0].id], '23:01');
        assert.deepEqual(ticket.fieldValues[group.id].checkboxChoices.map(row => row.slice(2)), [['דחוף', true], ['לטיפול', true]]);
        const rejected = await createApi(room, { [group.id]: { checkboxChoices: [[ids.get('אנטנה'), 'אנטנה', '', true]] } }, 'הערה חסרה');
        assert.equal(rejected.status, 400);

        await page.reload();
        const ticketRoute = `/api/tickets/${ticket.id}`;
        const saved = await api(ticketRoute).then(ok);
        const modal = await showTicket(page, ticket, 'open');
        await expect(modal.locator('.tamar-checkbox-note-badge').filter({ hasText: 'דחוף' })).toBeVisible();
        await expect(modal.locator('.tamar-checkbox-note-badge').filter({ hasText: 'לטיפול' })).toBeVisible();
        await page.screenshot({ path: path.join(env.output, '04-saved-ticket.png') });
        assert.equal(saved.fieldValues[group.id].checkboxChoices[0][0], ids.get('אנטנה'));
        assert.deepEqual((await api(`/api/tickets/${old.id}`).then(ok)).fieldValues[group.id], ['אנטנה']);
        await modal.getByRole('button', { name: 'עריכת פנייה', exact: true }).click();
        await choose(modal, 'מכשיר', 'בוצע');
        const patched = page.waitForResponse(res => new URL(res.url()).pathname === ticketRoute && res.request().method() === 'PATCH');
        await modal.getByRole('button', { name: 'שמור שינויים', exact: true }).click();
        assert.equal((await patched).status(), 200);
        await expect(modal.locator('.tamar-checkbox-note-badge').filter({ hasText: 'בוצע' })).toBeVisible();
        await modal.getByText('היסטוריית פעולות', { exact: true }).click();
        await expect(modal.getByText(/אנטנה — דחוף, מכשיר — לטיפול.*אנטנה — דחוף, מכשיר — בוצע/)).toBeVisible();
        const edited = await api(ticketRoute).then(ok);
        assert.equal(edited.fieldValues[group.id].checkboxChoices[1][0], ids.get('מכשיר'));

        await modal.getByTestId('ticket-details-close').click();
        await openSettings();
        await editor.getByRole('button', { name: /אפשרויות בחירה/ }).click();
        const option = editor.getByRole('button', { name: 'עריכת האפשרות אנטנה', exact: true });
        await option.press('Space');
        await option.press('End');
        await option.press('Space');
        await option.press('F2');
        await editor.getByRole('textbox', { name: 'שם האפשרות', exact: true }).fill('אנטנת שירות');
        await editor.getByRole('textbox', { name: 'שם האפשרות', exact: true }).press('Enter');
        await editor.getByRole('button', { name: 'שמירה', exact: true }).click();
        await expect.poll(async () => (await currentField()).options).toEqual(['מכשיר', 'כבל', 'אנטנת שירות']);
        assert.equal((await currentField()).checkboxNotes.options.find(item => item.label === 'אנטנת שירות').id, ids.get('אנטנה'));
        await noteSection.locator('.tamar-checkbox-notes-toggle').click();
        await editor.getByRole('button', { name: 'שמירה', exact: true }).click();
        await expect.poll(async () => (await currentField()).checkboxNotes.enabled).toBe(false);
        await navigate(page, 'new');
        await expect(form.getByRole('checkbox', { name: 'אנטנת שירות', exact: true })).toBeVisible();
        await expect(form.getByRole('combobox', { name: 'הערה עבור אנטנת שירות' })).toHaveCount(0);
        assert.deepEqual((await api(ticketRoute).then(ok)).fieldValues[group.id], edited.fieldValues[group.id]);

        const remote = { ...group, id: 'qa-destination-checks', name: 'בדיקות יעד', options: ['ציוד חלופי'],
            checkboxNotes: { ...original, values: ['אושר'], options: [{ id: 'remote-option', label: 'ציוד חלופי' }] } };
        await seed(other, [remote, ...times]);
        const direct = await createApi(room, { [remote.id]: { checkboxChoices: [['remote-option', 'ציוד חלופי', 'אושר', true]] },
            [times[0].id]: '07:05' }, 'שליחה ישירה עם הערה', { destinationRoomId: other }).then(ok);
        assert.equal(direct.fieldValues[remote.id].checkboxChoices[0][2], 'אושר');
        const transferModal = await showTicket(page, ticket, 'open');
        await selectTransferDestination(transferModal, other);
        await transferModal.getByPlaceholder('הסיבה להעברת הפנייה').fill('בדיקת העברה עם הערות');
        await transferModal.getByRole('checkbox', { name: 'ציוד חלופי', exact: true }).check();
        await choose(transferModal, 'ציוד חלופי', 'אושר');
        const transfer = page.waitForResponse(res => new URL(res.url()).pathname === `${ticketRoute}/transfers` && res.request().method() === 'POST');
        await transferModal.getByRole('button', { name: 'שליחת הפנייה', exact: true }).click();
        assert.equal((await transfer).status(), 201);
        const transferred = await api(ticketRoute).then(ok);
        assert.deepEqual(transferred.fieldValues[group.id], edited.fieldValues[group.id]);
        assert.equal(transferred.fieldValues[remote.id].checkboxChoices[0][2], 'אושר');
        console.log(JSON.stringify({ checks: ['settings drag, IDs and preview', 'room isolation', 'three picker widths, focus and keyboard', 'required, clear and separate notes', 'persisted time, notes and legacy value', 'edit and history', 'stable option after rename and reorder', 'disable without loss', 'direct send and existing transfer'], passed: true }));
    } finally { await env.close(); }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
