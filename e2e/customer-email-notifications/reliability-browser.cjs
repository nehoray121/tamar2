'use strict';

const assert = require('node:assert/strict');
const path = require('node:path');
const { startAcceptanceBrowser, expect, id, request } = require('../itzi/acceptance-browser-runtime.cjs');
const { createThroughUi, showTicket } = require('../full-regression-local/browser.cjs');
const { createCapture } = require('./smtp-capture.cjs');
const Worker = require('../../tamar-server/src/modules/customerNotifications/CustomerNotificationWorker.js');
const { sendSmtpEmail } = require('../../tamar-server/src/modules/customerNotifications/integrations/smtpTransport.cjs');

async function main() {
    const output = process.env.TAMAR_ITZI_TEST_OUTPUT;
    const env = await startAcceptanceBrowser({ loginMode: 'LOCAL', configure: false, fixtureOptions: { roomFields: 'none', legacyActorTokens: false } });
    let relay;
    try {
        relay = await createCapture();
        const worker = new Worker({ sendEmail: (message, metadata) => sendSmtpEmail(message, { ...metadata, source: {
            NODE_ENV: 'test', CUSTOMER_EMAIL_MODE: 'capture', SMTP_HOST: '127.0.0.1', SMTP_PORT: relay.port, SMTP_TLS_MODE: 'plain'
        } }) });
        const roomId = id(env.fixture.rooms[0]);
        const settings = await request(env.runtime, '/api/environments/' + id(env.fixture.environment) + '/email-settings', {
            personalNumber: env.fixture.users.super.personalNumber,
            method: 'PUT', headers: { 'If-Match': '0' },
            body: { defaultEmailDomain: 'IAF.idf.il', fromAddress: 'fixture@example.test' }
        });
        assert.equal(settings.status, 200, JSON.stringify(settings.body?.error));
        const { page } = await env.createPage({ actor: 'manager', roomId });
        const ticket = await createThroughUi(page, 'בדיקת מצב הודעת דוא״ל');
        const dialog = await showTicket(page, ticket, 'open');
        const notices = dialog.getByTestId('customer-notifications');
        const row = notices.locator('[data-notification-id]').first();
        await expect(row).toHaveAttribute('data-notification-state', 'QUEUED');
        await expect(notices.getByText('התקבלה בשרת הדואר', { exact: false })).toHaveCount(0);
        relay.state.mode = 'reject';
        await worker.runOnce();
        await expect(row).toHaveAttribute('data-notification-state', 'FAILED');
        assert.equal(relay.messages.length, 0);
        await row.scrollIntoViewIfNeeded();
        await page.screenshot({ path: path.join(output, 'mail-rejected.png') });

        relay.state.mode = 'accept';
        const requested = page.waitForResponse(response => response.url().endsWith('/retry') && response.request().method() === 'POST');
        await notices.getByRole('button', { name: 'ניסיון נוסף' }).click();
        assert.equal((await requested).status(), 200);
        await expect(row).toHaveAttribute('data-notification-state', 'QUEUED');
        await worker.runOnce();
        await expect(row).toHaveAttribute('data-notification-state', 'ACCEPTED');
        await expect(notices.getByText('התקבלה בשרת הדואר', { exact: false })).toBeVisible();
        assert.equal(relay.messages.length, 1);
        await page.screenshot({ path: path.join(output, 'mail-accepted.png') });
        console.log('A real browser request produced one outbox record and showed failure and relay acknowledgment accurately.');
    } finally {
        await relay?.close();
        await env.close();
    }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
