'use strict';

// Run with node e2e/itzi/run-isolated.cjs -- e2e/required-inquiry-table-columns.cjs.
const assert = require('node:assert/strict');
const { startAcceptanceBrowser, navigate, expect, ok, request, id } = require('./itzi/acceptance-browser-runtime.cjs');

const required = {
    priority: 'גבוהה-1',
    customerId: '00012345',
    customerName: 'Table test customer',
    phone: '0501234567',
    description: 'Description from the saved inquiry'
};
const custom = { id: 'columnCustom', name: 'Existing custom column', type: 'text', active: true, visible: true };

async function run() {
    const report = {};
    const env = await startAcceptanceBrowser({ report, configure: false, fixtureOptions: { roomFields: 'none' } });
    try {
        const { runtime, fixture } = env;
        const [room, other] = fixture.rooms.map(id);
        const url = '/api/settings/rooms/' + room;
        const call = (url, method = 'GET', body, version, actor = 'manager') => request(runtime, url, {
            token: fixture.users[actor].token, method, body,
            headers: version === undefined ? {} : { 'If-Match': String(version) }
        });
        const read = async (url = '/api/settings/rooms/' + room) => ok(await call(url));
        const before = await read();
        assert.deepEqual(before.value.fields, []);
        const otherBefore = ok(await call('/api/settings/rooms/' + other, 'GET', undefined, undefined, 'super'));
        ok(await call(url, 'PUT', { value: { ...before.value, fields: [custom], tableFields: [custom.id],
            tableLayoutVersion: 1, tableColumnSettings: {} } }, before.version));
        const { page } = await env.createPage();
        const openSettings = async () => {
            await navigate(page, 'settings');
            await page.getByRole('button', { name: 'הגדרות תצוגה', exact: true }).click();
            await page.getByRole('button', { name: 'פנייה בטבלה', exact: true }).click();
            await expect(page.locator('.tamar-table-layout-panel')).toBeVisible();
        };
        const refreshSettings = async () => {
            await page.reload();
            await openSettings();
        };
        const card = id => page.locator(`.tamar-table-layout-card[data-column-id="${id}"]`);
        const picker = page.getByRole('button', { name: 'הוסף עמודה', exact: true });
        const menu = name => page.getByRole('menuitem', { name, exact: true });
        const selected = () => page.locator('.tamar-table-layout-card:not([data-column-id="ticketNumber"])')
            .evaluateAll(nodes => nodes.map(node => node.dataset.columnId));
        const waitSaved = order => expect.poll(async () => (await read()).value.tableFields).toEqual(order);

        await openSettings();
        assert.deepEqual(await selected(), [custom.id]);
        const general = (await read()).value.general;
        const names = new Map(await page.evaluate(async general => (await import('/src/features/inquiries/layout/inquiryTableLayout.js'))
            .inquiryTableFields({ general }).map(({ id, name }) => [id, name]), general));
        await picker.click();
        for (const name of names.values()) await expect(menu(name)).toHaveCount(1);
        await expect(menu(custom.name)).toHaveCount(0);
        await page.keyboard.press('Escape');

        for (const id of Object.keys(required)) {
            await picker.click();
            await menu(names.get(id)).click();
            await expect(card(id)).toHaveCount(1);
            await picker.click();
            await expect(menu(names.get(id))).toHaveCount(0);
            await page.keyboard.press('Escape');
        }
        const order = ['priority', custom.id, 'customerId', 'customerName', 'phone', 'description'];
        await card('priority').getByRole('button', { name: /למיקום הקודם/ }).click();
        await card('phone').getByRole('textbox').fill('Contact number');
        await card('phone').getByRole('combobox').selectOption('wide');
        await card('description').getByLabel('גלישת טקסט', { exact: true }).check();
        await waitSaved(order);
        await expect.poll(async () => (await read()).value.tableColumnSettings?.description?.wrap).toBe(true);
        await refreshSettings();
        assert.deepEqual(await selected(), order);
        await expect(card('phone').getByRole('textbox')).toHaveValue('Contact number');
        await expect(card('phone').getByRole('combobox')).toHaveValue('wide');
        await expect(card('description').getByLabel('גלישת טקסט', { exact: true })).toBeChecked();

        const payload = { roomId: room, subject: 'Test inquiry for required table columns', priority: 'HIGH',
            description: required.description, fieldValues: { customerId: required.customerId, customerName: required.customerName,
                phone: required.phone, [custom.id]: 'Saved custom value' } };
        const ticket = ok(await call('/api/tickets', 'POST', payload));
        await navigate(page, 'open');
        const row = page.getByTestId('board-item-row').filter({ hasText: ticket.ticketNumber });
        const cell = id => row.locator(`[data-column-id="${id}"]`);
        for (const [id, value] of Object.entries(required)) await expect(cell(id)).toContainText(value);
        await expect(cell('phone')).toContainText('Contact number');
        await expect(cell('description')).toHaveClass(/tamar-table-wrap/);
        await expect(cell(custom.id)).toContainText(payload.fieldValues[custom.id]);
        assert.deepEqual(await row.locator('[data-column-id]').evaluateAll(nodes => nodes.map(node => node.dataset.columnId)),
            ['ticketNumber', ...order]);

        await openSettings();
        await card('phone').getByLabel('הצג עמודה', { exact: true }).uncheck();
        await expect.poll(async () => (await read()).value.tableColumnSettings.phone.visible).toBe(false);
        await refreshSettings();
        await expect(card('phone').getByLabel('הצג עמודה', { exact: true })).not.toBeChecked();
        await picker.click();
        await expect(menu(names.get('phone'))).toHaveCount(0);
        await page.keyboard.press('Escape');
        await navigate(page, 'open');
        await expect(cell('phone')).toHaveCount(0);
        await openSettings();
        for (const id of Object.keys(required)) await card(id).getByRole('button', { name: /הסר את העמודה/ }).click();
        await waitSaved([custom.id]);
        await refreshSettings();
        assert.deepEqual(await selected(), [custom.id]);
        await picker.click();
        for (const id of Object.keys(required)) await expect(menu(names.get(id))).toHaveCount(1);
        await page.keyboard.press('Escape');
        await navigate(page, 'open');
        await expect(cell(custom.id)).toContainText(payload.fieldValues[custom.id]);
        for (const id of Object.keys(required)) await expect(cell(id)).toHaveCount(0);

        for (const id of Object.keys(required)) {
            // The existing POST contract supplies MEDIUM when priority is omitted.
            const patch = id === 'priority' ? { priority: '' } : id === 'description' ? { description: '' }
                : { fieldValues: { ...payload.fieldValues, [id]: '' } };
            const createResponse = await call('/api/tickets', 'POST', { ...payload, ...patch });
            assert.equal(createResponse.status, 400, `create must reject blank ${id}`);
            const editResponse = await call('/api/tickets/' + ticket.id, 'PATCH', patch, ticket.version);
            assert.equal(editResponse.status, 400, `edit must reject blank ${id}`);
            console.log(`PASS ${id}: available, deduplicated, saved, rendered, refreshed, removed and still validated`);
        }
        const saved = await read();
        assert.deepEqual(saved.value.fields.map(field => field.id), [custom.id]);
        assert.equal((await call(url, 'PUT', { value: saved.value }, saved.version, 'ordinary')).status, 403);
        assert.deepEqual(ok(await call('/api/settings/rooms/' + other, 'GET', undefined, undefined, 'super')).value, otherBefore.value);
        assert.deepEqual(report.pageErrors || [], []);
        console.log(`PASS existing custom field, ordering, title, width, wrap, visibility, room scope and permissions in ${report.browserChannel} ${report.browserVersion}`);
    } finally {
        await env.close();
    }
}
run().catch(error => { console.error(error); process.exitCode = 1; });
