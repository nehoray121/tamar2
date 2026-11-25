'use strict';
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { startAcceptanceBrowser, expect, navigate, id } = require('../itzi/acceptance-browser-runtime.cjs');
const { login, api, responseFor, assertOk, ownedTickets, screenshots, log } = require('./browser.cjs');

const source = `
    const trace = window.__tamarRegressionContact = { lookups: [], phones: [], saves: [] };
    export async function findCustomerByPersonalNumber(number) {
        trace.lookups.push(number);
        if (number === '1') {
            await new Promise(resolve => { trace.finishStaleLookup = resolve; });
            return { displayName: 'תשובה ישנה', FullName: 'תשובה ישנה' };
        }
        if (number === 'A') return { displayName: 'לקוח סינתטי', FullName: 'שם מלא סינתטי ממקור הבדיקה' };
        if (number === '2') return null;
        if (number === '3') throw Error('Synthetic directory unavailability');
    }
    export async function getPhoneByPersonalNumber(number) {
        trace.phones.push(number);
        if (number === 'A') return '0500012345';
        if (number === '2') return null;
    }
    export async function savePhone(number, phone) {
        trace.saves.push([number, phone]);
        return trace.saveResult;
    }
`;
const plugin = {
    name: 'tamar-isolated-contact-contract-mock', enforce: 'pre',
    transform(_source, moduleId) {
        if (moduleId.split('?')[0].replaceAll('\\', '/').endsWith('/features/inquiries/services/customerContactIntegrations.js')) return source;
    }
};

async function run() {
    const env = await startAcceptanceBrowser({ loginMode: 'LOCAL', configure: false,
        fixtureOptions: { roomFields: 'none', legacyActorTokens: false }, browserPlugins: [plugin] });
    try {
        const room = id(env.fixture.rooms[0]);
        const { page } = await login(env, 'manager', room);
        await navigate(page, 'new');
        const number = page.getByRole('textbox', { name: 'מספר אישי של הלקוח', exact: true });
        const name = page.getByRole('textbox', { name: 'שם הלקוח', exact: true });
        const phone = page.getByRole('textbox', { name: 'טלפון ליצירת קשר', exact: true });
        const hint = page.getByTestId('customer-contact-result');
        await number.fill('1');
        await expect(hint).toHaveText('מחפש פרטים…');
        await number.fill('ש');
        await expect(number).toHaveValue('A');
        await expect(hint).toHaveText('שם מלא סינתטי ממקור הבדיקה');
        await expect(name).toHaveValue('לקוח סינתטי');
        await expect(phone).toHaveValue('0500012345');
        await page.evaluate(() => window.__tamarRegressionContact.finishStaleLookup());
        await expect(name).toHaveValue('לקוח סינתטי');
        await screenshots(page, 'contact-full-name-phone');
        await number.fill('2');
        await expect(hint).toHaveText('לא נמצאו פרטים. אפשר למלא ידנית.');
        await expect(name).toHaveValue('');
        await expect(phone).toHaveValue('');
        await number.fill('3');
        await expect(hint).toHaveText('חיפוש פרטים אינו זמין כרגע. אפשר למלא ידנית.');
        await number.fill('0000123456');
        await number.press('End');
        await number.press('7');
        await expect(number).toHaveValue('0000123456');
        await name.fill('לקוח ידני');
        await phone.fill('0500012345');
        await phone.press('End');
        await phone.press('6');
        await expect(phone).toHaveValue('0500012345');
        const issue = 'בדיקת פרסום והתחייבות';
        await page.locator('textarea[data-learning-anchor="form-description"]').fill(issue);
        for (const fieldValues of [{ customerId: '00001234567', phone: '0500012345' }, { customerId: '0000123456', phone: '05000123456' }]) {
            const invalid = await api(page, '/api/tickets', 'POST', {
                roomId: room, subject: issue, description: issue, priority: 'LOW', clientRequestId: randomUUID(),
                fieldValues: { ...fieldValues, customerName: 'לקוח ידני' }
            });
            assert.ok([400, 422].includes(invalid.status), JSON.stringify(invalid));
        }
        const tickets = ownedTickets(env.fixture);
        const publish = page.getByRole('button', { name: 'פרסם פנייה', exact: true });
        let simulateUnavailable = true;
        await page.route('**/api/tickets', route => simulateUnavailable && route.request().method() === 'POST'
            ? route.fulfill({ status: 503, json: { success: false, error: { code: 'SYNTHETIC_UNAVAILABLE', message: 'שירות הבדיקה אינו זמין' } } })
            : route.fallback());
        const failure = responseFor(page, '/api/tickets');
        await publish.click();
        assert.equal((await failure).status(), 503);
        assert.deepEqual(await page.evaluate(() => window.__tamarRegressionContact.saves), []);
        assert.equal(await tickets.model.countDocuments({ description: issue }), 0);
        simulateUnavailable = false;
        const posted = responseFor(page, '/api/tickets');
        await publish.click();
        const created = await assertOk(await posted, 201);
        const row = await tickets.find(created);
        assert.deepEqual([row.fieldValues.customerId, row.fieldValues.phone], ['0000123456', '0500012345']);
        await expect.poll(() => page.evaluate(() => window.__tamarRegressionContact.saves)).toEqual([['0000123456', '0500012345']]);
        await expect(page.getByText(/שמירת הטלפון בספר הטלפונים לא אושרה/)).toBeVisible();
        assert.equal(await tickets.model.countDocuments({ description: issue }), 1);
        await screenshots(page, 'contact-post-commit-warning');
        log('contact-contracts.passed', { staleIgnored: true, oneCharacterSearch: true, bothLengthLimits: true,
            manualOnError: true, retryAfter503: true, oneWriteAfterCommit: true, undefinedIsNotSuccess: true });
    } finally { await env.close(); }
}

run().catch(error => { log('contact-contracts.failed', { message: error.message, stack: error.stack }); process.exitCode = 1; });
