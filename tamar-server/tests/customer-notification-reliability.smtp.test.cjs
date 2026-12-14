'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { randomUUID } = require('node:crypto');
const { createCapture } = require('../../e2e/customer-email-notifications/smtp-capture.cjs');
const { sendSmtpEmail } = require('../src/modules/customerNotifications/integrations/smtpTransport.cjs');

const message = {
    from: 'notifications@example.test', to: 'synthetic@example.test', subject: 'בדיקת מעבדה',
    html: '<p>Private fixture content</p>', replyTo: 'reply@example.test'
};
const settings = port => ({ NODE_ENV: 'test', CUSTOMER_EMAIL_MODE: 'capture', SMTP_HOST: '127.0.0.1', SMTP_PORT: port,
    SMTP_TLS_MODE: 'plain', SMTP_CONNECTION_TIMEOUT_MS: 400, SMTP_GREETING_TIMEOUT_MS: 400, SMTP_SOCKET_TIMEOUT_MS: 400 });
const send = (source, data = message) => sendSmtpEmail(data, {
    source, signal: AbortSignal.timeout(3000), messageId: `<${randomUUID()}@fixture.invalid>`, text: 'Synthetic fixture text'
});

test('loopback relay acknowledges one, 100 sequential and 16 parallel deliveries', async t => {
    const relay = await createCapture();
    t.after(() => relay.close());
    const source = settings(relay.port);
    assert.deepEqual(await send(source), { state: 'ACCEPTED', code: null, responseCode: 250 });
    for (let index = 0; index < 100; index++) assert.equal((await send(source)).state, 'ACCEPTED');
    const results = await Promise.all(Array.from({ length: 16 }, () => send(source)));
    assert.ok(results.every(outcome => outcome.state === 'ACCEPTED'));
    assert.equal(relay.messages.length, 117);
    assert.equal(new Set(relay.messages.map(row => row.raw.match(/^Message-ID: (.+)$/m)[1])).size, 117);
    assert.ok(relay.messages.every(row => row.recipient === message.to
        && row.raw.includes('text/plain') && row.raw.includes('text/html')));
});

test('distinguishes refusal, transient rejection, invalid recipients and an ambiguous final acknowledgment', async t => {
    const relay = await createCapture();
    t.after(() => relay.close());
    const source = settings(relay.port);
    assert.equal((await send(source, { ...message, to: 'bad recipient' })).code, 'SMTP_ADDRESS_INVALID');
    assert.equal(relay.state.connections, 0);
    for (const [mode, state, code, count] of [
        ['temporary', 'RETRY', 'SMTP_TEMPORARY_REJECTION', 0],
        ['reject', 'FAILED', 'SMTP_PERMANENT_REJECTION', 0],
        ['ack-drop', 'UNKNOWN', 'SMTP_OUTCOME_UNKNOWN', 1],
        ['data-timeout', 'UNKNOWN', 'SMTP_OUTCOME_UNKNOWN', 2],
        ['accept', 'ACCEPTED', null, 3]
    ]) {
        relay.state.mode = mode;
        const result = await send(source);
        assert.equal(result.state, state);
        assert.equal(result.code, code);
        assert.equal(relay.messages.length, count);
    }
    assert.equal((await send({ ...source, NODE_ENV: ' production ' })).code, 'SMTP_CONFIGURATION_INVALID');
    assert.equal((await send({ ...source, CUSTOMER_EMAIL_MODE: 'smtp' })).code, 'SMTP_CONFIGURATION_INVALID');
    assert.equal((await send({})).code, 'EMAIL_INTEGRATION_NOT_CONFIGURED');
});

test('connection loss before SMTP is safe to retry after reconnecting', async () => {
    const relay = await createCapture();
    const original = settings(relay.port);
    await relay.close();
    assert.equal((await send(original)).code, 'SMTP_CONNECTION_FAILED');
    const replacement = await createCapture();
    try {
        assert.equal((await send(settings(replacement.port))).state, 'ACCEPTED');
        assert.equal(replacement.messages.length, 1);
    } finally {
        await replacement.close();
    }
});
