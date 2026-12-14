'use strict';
// Isolated API + MongoDB + real browser. Run with verify-mongodb-4.2.0.js.
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const { startAcceptanceBrowser, navigate, expect, ok } = require('./itzi/acceptance-browser-runtime.cjs');
const { request, id, configPath, configInput, ingest, body } = require('./itzi/windows-fixture.cjs');
const { TEMPLATE } = require('../tamar-server/src/modules/itzi/managedFields.js');
const customerFields = require('../tamar-server/tests/helpers/ticketCustomerFields.js');

async function run() {
    process.chdir(path.resolve(__dirname, '../tamar-front'));
    const env = await startAcceptanceBrowser({ report: {}, configure: false, fixtureOptions: { roomFields: 'none' }, windowsOnly: true });
    try {
        const { runtime, fixture: f } = env, [room, other] = f.rooms.map(id);
        const call = (url, method = 'GET', body, version) => request(runtime, url, {
            token: f.users.super.token, method, body, headers: version == null ? {} : { 'If-Match': String(version) }
        }).then(ok);
        const settingsUrl = '/api/settings/rooms/' + room;
        const before = await call(settingsUrl), otherBefore = await call('/api/settings/rooms/' + other);
        assert.equal(before.version, 0);
        assert.equal(before.value.roomId, room);
        assert.deepEqual(before.value.fields, []);
        assert.deepEqual(before.value.tableFields, []);
        assert.equal(before.value.tableColumnSettings, undefined);
        assert.equal(typeof before.value.general.incidentDescription.label, 'string');
        const { page } = await env.createPage({ actor: 'super' });
        const errors = []; page.on('pageerror', error => errors.push(error.message));
        const settings = async () => {
            await page.getByRole('button', { name: 'הגדרות מערכת', exact: true }).click();
            await page.getByRole('button', { name: 'הגדרות תצוגה', exact: true }).click();
            await page.getByRole('button', { name: 'תצורת פנייה', exact: true }).click();
            for (const id of ['priority', 'customerId', 'customerName', 'phone', 'description']) {
                await expect(page.getByTestId('layout-field-' + id)).toBeVisible();
            }
            await page.getByRole('button', { name: 'פנייה בטבלה', exact: true }).click();
            await expect(page.locator('.tamar-table-layout-panel')).toBeVisible();
        };
        await settings();
        const native = await page.evaluate(async () => (await import('/src/features/inquiries/layout/inquiryTableLayout.js')).inquiryTableSystemFields.map(f => ({ id: f.id, name: f.name })));
        await page.getByRole('button', { name: 'הוסף עמודה', exact: true }).click();
        for (const field of native) await expect(page.getByRole('menuitem', { name: field.name, exact: true })).toHaveCount(1);
        await expect(page.getByRole('menuitem', { name: 'מספר פנייה', exact: true })).toHaveCount(0);
        await expect(page.locator('.tamar-table-layout-card')).toHaveCount(1);
        await page.keyboard.press('Escape');
        console.log('PASS all 12 native fields available with empty custom settings; fixed number excluded');
        const fresh = await call(settingsUrl);
        await call(settingsUrl, 'PUT', { value: { ...fresh.value, fields: [{ id: 'columnCustom', name: 'עמודת בדיקה', type: 'text', required: false, active: true, visible: true, showInRow: true }] } }, fresh.version);
        await page.reload(); await settings();
        const selected = ['customerId', 'customerName', 'phone', 'priority', 'description', 'status', 'openDate', 'closingDate', 'createdBy', 'closedBy', 'closureSummary', 'subject'];
        for (const field of [...selected.map(id => native.find(f => f.id === id)), { id: 'columnCustom', name: 'עמודת בדיקה' }]) {
            await page.getByRole('button', { name: 'הוסף עמודה', exact: true }).click();
            await page.getByRole('menuitem', { name: field.name, exact: true }).click();
        }
        await page.getByRole('button', { name: 'הוסף עמודה', exact: true }).click();
        const menu = page.getByRole('menu', { name: 'שדות זמינים להוספה' });
        await expect(menu.getByRole('menuitem')).toHaveCount(0);
        await expect(menu.getByRole('status')).toBeVisible();
        await page.keyboard.press('Escape');
        const card = id => page.locator('.tamar-table-layout-card[data-column-id="' + id + '"]');
        const fixed = card('ticketNumber');
        await expect(fixed).toHaveAttribute('draggable', 'false');
        await expect(fixed.locator('button,input,select')).toHaveCount(0);
        await card('phone').getByRole('textbox').fill('טלפון לבדיקה');
        await card('phone').getByRole('combobox').selectOption('wide');
        await card('description').getByLabel('גלישת טקסט', { exact: true }).check();
        await card('customerId').getByLabel('הצג עמודה', { exact: true }).uncheck();
        await card('subject').getByRole('button', { name: /הסר את העמודה/ }).click();
        await card('columnCustom').dragTo(card('customerName'));
        const order = await page.locator('.tamar-table-layout-card').evaluateAll(nodes => nodes.map(n => n.dataset.columnId).filter(id => id !== 'ticketNumber'));
        assert.equal(order[1], 'columnCustom');
        await expect.poll(async () => (await call(settingsUrl)).value.tableFields).toEqual(order);
        await expect.poll(async () => (await call(settingsUrl)).value.tableColumnSettings?.phone?.title).toBe('טלפון לבדיקה');
        const saved = await call(settingsUrl);
        assert.equal(saved.value.fields[0].name, 'עמודת בדיקה');
        assert.equal(saved.value.fields.length, 1);
        const preview = page.getByTestId('live-display-preview').getByTestId('board-item-row');
        const visible = ['ticketNumber', ...order.filter(id => id !== 'customerId')];
        const renderedIds = locator => locator.locator('[data-column-id]').evaluateAll(nodes => nodes.map(n => n.dataset.columnId));
        assert.deepEqual(await renderedIds(preview), visible);
        const previewWidth = await preview.locator('[data-column-id="phone"]').evaluate(el => el.getBoundingClientRect().width);
        assert.ok(previewWidth > 0);
        await page.reload(); await settings();
        await expect(card('phone').getByRole('textbox')).toHaveValue('טלפון לבדיקה');
        await expect(card('phone').getByRole('combobox')).toHaveValue('wide');
        assert.deepEqual(await renderedIds(preview), visible);
        const output = process.env.TAMAR_ITZI_TEST_OUTPUT;
        if (output) await page.screenshot({ path: path.join(output, 'columns-editor-desktop.png') });
        await page.setViewportSize({ width: 390, height: 844 });
        await page.getByRole('button', { name: 'הוסף עמודה', exact: true }).click();
        await expect(page.getByRole('menuitem', { name: 'נושא', exact: true })).toBeVisible();
        const menuBounds = await page.getByRole('menu', { name: 'שדות זמינים להוספה' }).boundingBox();
        assert.ok(menuBounds.x >= 0 && menuBounds.x + menuBounds.width <= 390, JSON.stringify(menuBounds));
        await page.keyboard.press('Escape');
        if (output) await page.screenshot({ path: path.join(output, 'columns-editor-mobile.png') });
        await page.setViewportSize({ width: 1440, height: 1000 });
        const fixedAttempt = await call(settingsUrl);
        const fixedResult = await call(settingsUrl, 'PUT', { value: { ...fixedAttempt.value, tableFields: ['ticketNumber', ...order],
            tableColumnSettings: { ...fixedAttempt.value.tableColumnSettings, ticketNumber: { title: 'אסור', visible: false } } } }, fixedAttempt.version);
        assert.deepEqual(fixedResult.value.tableFields, order);
        assert.equal(fixedResult.value.tableColumnSettings.ticketNumber, undefined);
        console.log('PASS 13 columns, drag reorder, rename, width, wrapping, hide, remove, API persistence and reload');
        const ticket = await call('/api/tickets', 'POST', { roomId: room, subject: 'בדיקת עמודות מערכת', description: 'תיאור אמיתי של פנייה לבדיקת עמודות', priority: 'HIGH', fieldValues: customerFields({ customerName: 'לקוח לבדיקת עמודות', columnCustom: 'ערך חדר אמיתי' }) });
        const invalid = await request(runtime, '/api/tickets', { token: f.users.super.token, method: 'POST', body: { roomId: room, subject: 'בדיקה חסרה', description: 'בדיקה', fieldValues: { customerName: 'לקוח', phone: '0500000000' } } });
        assert.ok(invalid.status >= 400, 'Hidden customerId remains mandatory');
        await navigate(page, 'open');
        const row = page.getByTestId('board-item-row').filter({ hasText: ticket.ticketNumber });
        await expect(row).toBeVisible(); assert.deepEqual(await renderedIds(row), visible);
        await expect(row.locator('[data-column-id="customerName"]')).toContainText('לקוח לבדיקת עמודות');
        await expect(row.locator('[data-column-id="columnCustom"]')).toContainText('ערך חדר אמיתי');
        await expect(row.locator('[data-column-id="phone"]')).toContainText('טלפון לבדיקה');
        await expect(row.locator('[data-column-id="phone"]')).toContainText('0500000000');
        await expect(row.locator('[data-column-id="priority"]')).toContainText('גבוהה');
        await expect(row.locator('[data-column-id="description"]')).toContainText('תיאור אמיתי של פנייה לבדיקת עמודות');
        await expect(row.locator('[data-column-id="createdBy"]')).not.toContainText('לא זמין');
        assert.ok(await row.locator('[data-column-id="phone"]').evaluate(el => el.getBoundingClientRect().width) > 0);
        if (output) { fs.mkdirSync(output, { recursive: true }); await page.screenshot({ path: path.join(output, 'columns-desktop.png') }); }
        await page.getByRole('button', { name: 'מעבר למצב כהה', exact: true }).click();
        await page.setViewportSize({ width: 390, height: 844 });
        assert.ok(await row.locator('[data-column-id="phone"]').evaluate(el => el.getBoundingClientRect().width) > 0);
        const pinned = await row.locator('[data-column-id="ticketNumber"]').boundingBox();
        assert.ok(pinned.x >= 0 && pinned.x + pinned.width <= 390, JSON.stringify(pinned));
        assert.equal(await row.evaluate(el => getComputedStyle(el).direction), 'rtl');
        const scroll = row.locator('..');
        assert.ok(await scroll.evaluate(el => el.scrollWidth > el.clientWidth));
        await scroll.evaluate(el => { el.scrollLeft = -500; });
        const afterScroll = await row.locator('[data-column-id="ticketNumber"]').boundingBox();
        assert.ok(Math.abs(afterScroll.x - pinned.x) <= 16 && afterScroll.x >= 0 && afterScroll.x + afterScroll.width <= 390,
            'number stays pinned inside viewport: ' + JSON.stringify({ pinned, afterScroll }));
        if (output) await page.screenshot({ path: path.join(output, 'columns-mobile-dark.png') });
        await page.setViewportSize({ width: 1440, height: 1000 });
        await row.getByRole('button', { name: 'סגור פנייה', exact: true }).click();
        const dialog = page.getByTestId('close-inquiry-dialog');
        await dialog.locator('textarea').fill('סיכום אמיתי לבדיקת עמודות');
        await dialog.getByRole('button', { name: 'סגור פנייה', exact: true }).click();
        await expect(dialog).toHaveCount(0);
        await navigate(page, 'history');
        await expect(row).toBeVisible();
        await expect(row.locator('[data-column-id="closureSummary"]')).toContainText('סיכום אמיתי לבדיקת עמודות');
        await expect(row.locator('[data-column-id="closedBy"]')).not.toContainText('לא זמין');
        await expect(row.locator('[data-column-id="closingDate"]')).not.toContainText('טרם נסגר');
        assert.deepEqual(await renderedIds(row), visible);
        assert.deepEqual((await call('/api/settings/rooms/' + other)).value, otherBefore.value);
        // Received transfers use the same saved room columns, with the real
        // inquiry opening date, independently of transfer event timestamps.
        const outside = await call('/api/tickets', 'POST', { roomId: other, subject: 'עמודות בפנייה מועברת', description: 'בדיקת העברה', fieldValues: customerFields({ customerName: 'לקוח מועבר', columnCustom: 'ערך בהעברה' }) });
        await call('/api/tickets/' + outside.id + '/transfers', 'POST', { destinationRoomId: room, reason: 'בדיקת עמודות לאחר העברה' }, outside.version);
        await navigate(page, 'external');
        await page.getByRole('button', { name: 'פניות שהתקבלו', exact: true }).click();
        const received = page.getByTestId('board-item-row').filter({ hasText: outside.ticketNumber });
        await expect(received).toBeVisible();
        assert.deepEqual(await renderedIds(received), visible);
        await expect(received.locator('[data-column-id="customerName"]')).toContainText('לקוח מועבר');
        const sender = await env.createPage({ actor: 'super', roomId: other });
        await navigate(sender.page, 'external');
        await sender.page.getByRole('button', { name: 'פניות שנשלחו', exact: true }).click();
        const sent = sender.page.getByTestId('board-item-row').filter({ hasText: outside.ticketNumber });
        await expect(sent).toBeVisible();
        assert.deepEqual(await renderedIds(sent), ['ticketNumber'], 'sender room retains its own empty layout');
        await sender.context.close();
        const beforeMapping = await call(settingsUrl);
        const mappingFields = TEMPLATE.map((template, index) => ({
            id: 'intake-field-' + index, name: template.name, type: template.type, maxLength: template.maxLength,
            group: 'room', scope: 'room', showInRow: false
        }));
        await call(settingsUrl, 'PUT', { value: {
            ...beforeMapping.value, fields: [...beforeMapping.value.fields, ...mappingFields]
        } }, beforeMapping.version);
        const bindings = Object.fromEntries(TEMPLATE.map((template, index) => [template.sourceKey, mappingFields[index].id]));
        const configured = await call(configPath(f), 'PUT', { ...configInput(f), bindings });
        assert.equal(configured.readiness, 'READY');
        assert.deepEqual((await call(settingsUrl)).value.tableFields, order);
        const receipt = ok(await ingest(runtime, f, body(f, { subject: 'בדיקת עמודות בקבלת בקשות' })));
        assert.equal(receipt.routeStatus, 'RESOLVED');
        await page.reload();
        await page.getByRole('button', { name: /קבלת בקשות/ }).click();
        const intake = page.locator('[data-board-item-id="' + receipt.intakeRequestId + '"]');
        await expect(intake).toBeVisible();
        await expect(intake.locator('[data-column-id="status"]')).toContainText('ממתינה לבדיקה');
        await expect(intake.locator('[data-column-id="openDate"]')).toContainText('זמן קבלה');
        await expect(intake.locator('[data-column-id="closingDate"]')).toHaveCount(0);
        assert.deepEqual(await renderedIds(intake), visible.filter(id => !['closingDate', 'closedBy', 'createdBy', 'closureSummary'].includes(id)));
        console.log('PASS received transfer values and IT-Zi receipt semantics, provisioning preserves columns');
        const last = await call(settingsUrl);
        await call(settingsUrl, 'PUT', { value: { ...last.value, tableFields: [], tableColumnSettings: {} } }, last.version);
        await navigate(page, 'open');
        await navigate(page, 'history');
        await expect.poll(() => renderedIds(row)).toEqual(['ticketNumber']);
        await settings();
        assert.deepEqual(await renderedIds(preview), ['ticketNumber']);
        console.log('PASS explicit empty layout leaves exactly the fixed number in preview and real history');
        assert.deepEqual(errors, []);
        console.log('PASS actual open/history values, fixed number, RTL, mobile dark mode, unchanged required validation and other room');
    } finally { await env.close(); }
}
run().catch(error => { console.error(error); process.exitCode = 1; });
