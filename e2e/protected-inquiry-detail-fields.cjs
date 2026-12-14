'use strict';

const assert = require('node:assert/strict');
const path = require('node:path');
const { startAcceptanceBrowser, navigateThroughSidebar, navigate, expect, ok, request, id } = require('./itzi/acceptance-browser-runtime.cjs');

const protectedValues = {
    priority: 'גבוהה-1', customerId: '00012345', customerName: 'Detail probe customer',
    phone: '0501234567', description: 'Detail probe description', treatment: 'טופל במקום'
};
const protectedIds = Object.keys(protectedValues);
const optionalWithClosedValues = ['ticketNumber', 'subject', 'status', 'createdBy', 'openDate', 'closedBy', 'closingDate', 'updatedAt', 'customDetail'];

async function run() {
    const report = {};
    const env = await startAcceptanceBrowser({ report, loginMode: 'LOCAL', configure: false, fixtureOptions: { roomFields: 'none' } });
    try {
        const { runtime, fixture, output } = env;
        const [room, other] = fixture.rooms.map(id);
        const url = '/api/settings/rooms/' + room;
        const otherUrl = '/api/settings/rooms/' + other;
        const call = (uri, method = 'GET', body, version, actor = 'manager') => request(runtime, uri, {
            token: fixture.users[actor].token, method, body,
            headers: version === undefined ? {} : { 'If-Match': String(version) }
        });
        const settings = async () => ok(await call(url));
        const initial = await settings();
        assert.deepEqual(initial.value.fields, []);
        const otherBefore = ok(await call(otherUrl, 'GET', undefined, undefined, 'super'));
        const { page } = await env.createPage();
        const configure = async () => {
            await navigateThroughSidebar(page, 'settings');
            await page.getByRole('button', { name: 'הגדרות תצוגה', exact: true }).click();
            await expect(page.locator('.tamar-display-workspace[data-surface="details"]')).toBeVisible();
        };
        const card = id => page.getByTestId('layout-field-' + id);
        const visible = id => card(id).getByTitle('הסתרה בתצוגת משתמש', { exact: true });
        const hidden = id => card(id).getByTitle('הצגה בתצוגת משתמש', { exact: true });
        const locked = () => page.locator('.tamar-config-card').filter({ has: page.getByRole('button', { name: 'תמיד מוצג בתצוגת משתמש' }) });
        const confirmLocked = async () => {
            await expect(locked()).toHaveCount(6);
            for (const fieldId of protectedIds) {
                await expect(card(fieldId).getByRole('button', { name: 'תמיד מוצג בתצוגת משתמש' })).toBeDisabled();
                await expect(visible(fieldId)).toHaveCount(0);
            }
        };
        await configure();
        await confirmLocked();
        assert.equal((await settings()).version, initial.version);
        const hiddenProtection = [{ id: 'hidden', title: 'Test', fields: protectedIds.map(fieldId => ({
            id: fieldId, visible: false, width: 'רוחב מלא'
        })) }];
        for (const item of hiddenProtection[0].fields) {
            const result = await call(url, 'PUT', { value: { inquiryDetailSections: [{ ...hiddenProtection[0], fields: [item] }] } }, initial.version);
            assert.equal(result.status, 400, item.id);
        }
        const custom = { id: 'customDetail', type: 'text', name: 'Custom detail', active: true, visible: true };
        const seeded = ok(await call(url, 'PUT', { value: { ...initial.value, fields: [custom], sections: [
            { id: 'custom', title: 'Custom', fields: [{ id: custom.id, visible: true, width: 'חצי רוחב' }] }
        ] } }, initial.version));
        const reload = async () => { await page.reload(); await configure(); };
        await reload();
        await confirmLocked();
        const configurable = await page.locator('.tamar-config-card').evaluateAll(cards => cards
            .filter(card => card.querySelector('button[title="הסתרה בתצוגת משתמש"]'))
            .map(card => card.getAttribute('data-testid').slice('layout-field-'.length)));
        assert.ok(optionalWithClosedValues.every(fieldId => configurable.includes(fieldId)));
        assert.equal(await page.locator('.tamar-config-card').count(), configurable.length + protectedIds.length);

        const { priority, description, ...fieldValues } = protectedValues;
        const payload = { roomId: room, subject: 'Detail visibility test inquiry', description, priority: 'HIGH',
            fieldValues: { ...fieldValues, [custom.id]: 'Saved detail' } };
        const ticket = ok(await call('/api/tickets', 'POST', payload));
        const ticketUrl = '/api/tickets/' + ticket.id;
        ok(await call(ticketUrl + '/close', 'POST', { closureSummary: 'Closed in detail acceptance test' }, ticket.version));
        const oldTicket = ok(await call(ticketUrl));
        const modal = page.getByTestId('ticket-details-modal');
        const value = id => modal.locator(`[data-inquiry-field-content="${id}"] dd`);
        const openTicket = async () => {
            await navigate(page, 'history');
            await page.getByTestId('board-item-row').filter({ hasText: ticket.ticketNumber }).click();
            await expect(modal.getByTestId('ticket-detail-card').first()).toBeVisible();
        };
        const closeTicket = () => modal.getByTestId('ticket-details-close').click();
        await openTicket();
        for (const id of optionalWithClosedValues) await expect(value(id)).toBeVisible();
        for (const [id, expected] of Object.entries(protectedValues)) await expect(value(id)).toHaveText(expected);
        await closeTicket();

        await configure();
        for (const id of configurable) await visible(id).click();
        await expect.poll(async () => {
            const fields = (await settings()).value.inquiryDetailSections?.flatMap(section => section.fields) || [];
            return configurable.filter(id => fields.some(field => field.id === id && field.visible === false));
        }).toEqual(configurable);
        await reload();
        await confirmLocked();
        for (const id of configurable) await expect(hidden(id)).toBeEnabled();
        const style = await card('ticketNumber').evaluate(el => ({ rtl: getComputedStyle(el).direction, radius: parseFloat(getComputedStyle(el).borderTopRightRadius) }));
        assert.equal(style.rtl, 'rtl');
        assert.ok(style.radius > 0);
        await card('ticketNumber').screenshot({ path: path.join(output, 'optional-hidden-card.png') });
        await card('customerName').screenshot({ path: path.join(output, 'protected-card.png') });
        await openTicket();
        for (const id of configurable) await expect(value(id)).toHaveCount(0);
        for (const [id, expected] of Object.entries(protectedValues)) await expect(value(id)).toHaveText(expected);
        await expect(modal.getByRole('heading', { name: 'פרטי הפנייה', exact: true })).toBeVisible();
        await expect(modal.getByText(ticket.ticketNumber, { exact: true })).toHaveCount(0);
        await expect(modal.getByText('הפנייה נסגרה', { exact: true })).toHaveCount(0);
        await closeTicket();
        await configure();
        for (const id of optionalWithClosedValues) await hidden(id).click();
        await expect.poll(async () => {
            const fields = (await settings()).value.inquiryDetailSections.flatMap(section => section.fields);
            return optionalWithClosedValues.every(id => fields.some(field => field.id === id && field.visible));
        }).toBe(true);
        await openTicket();
        for (const id of optionalWithClosedValues) await expect(value(id)).toBeVisible();
        await expect(modal.getByRole('heading', { name: ticket.ticketNumber, exact: true })).toBeVisible();
        assert.deepEqual(ok(await call(ticketUrl)), oldTicket);
        const saved = await settings();
        for (const key of ['fields', 'tableFields', 'tableColumnSettings', 'sections', 'general'])
            assert.deepEqual(saved.value[key], seeded.value[key]);
        assert.deepEqual(ok(await call(otherUrl, 'GET', undefined, undefined, 'super')), otherBefore);
        assert.deepEqual(report.pageErrors || [], []);
        console.log(`PASS exactly six protected detail cards; ${configurable.length} optional cards hideable; save, refresh, individual inquiry, room isolation, and existing data in ${report.browserChannel} ${report.browserVersion}.`);
    } finally {
        await env.close();
    }
}

run().catch(error => { console.error(error); process.exitCode = 1; });
