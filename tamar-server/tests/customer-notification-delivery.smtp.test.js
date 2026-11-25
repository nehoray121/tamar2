'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const net = require('node:net');
const SmtpTransport = require('../src/modules/customerNotifications/SmtpTransport.js');
const { readCustomerEmailConfig } = require('../src/modules/customerNotifications/config.js');
const { renderCustomerEmail } = require('../src/modules/customerNotifications/customerEmailTemplates.js');

// This test-only listener binds loopback and has no relay implementation.
async function captureServer(mode = 'accept') {
    const messages = [], commands = [], sockets = new Set();
    const server = net.createServer(socket => {
        sockets.add(socket); socket.on('close', () => sockets.delete(socket)); socket.on('error', () => {});
        let buffer = '', data = false, body = [];
        socket.setEncoding('utf8');
        if (mode !== 'no-greeting') socket.write('220 loopback.synthetic ESMTP\r\n');
        socket.on('data', chunk => {
            buffer += chunk;
            while (buffer.includes('\r\n')) {
                const split = buffer.indexOf('\r\n'), line = buffer.slice(0, split); buffer = buffer.slice(split + 2);
                if (data) {
                    if (line === '.') {
                        messages.push(body.join('\r\n')); body = []; data = false;
                        if (mode === 'drop-ack') socket.destroy();
                        else if (mode !== 'hold-ack') socket.write('250 2.0.0 accepted synthetic\r\n');
                    } else body.push(line.startsWith('..') ? line.slice(1) : line);
                    continue;
                }
                commands.push(line);
                if (/^(EHLO|HELO)/.test(line)) socket.write('250 loopback.synthetic\r\n');
                else if (line.startsWith('MAIL FROM:')) socket.write('250 2.1.0 sender okay\r\n');
                else if (line.startsWith('RCPT TO:')) socket.write(mode === 'reject' ? '550 5.1.1 synthetic rejected\r\n' : mode === 'temporary' ? '450 4.2.0 synthetic unavailable\r\n' : '250 2.1.5 recipient okay\r\n');
                else if (line === 'DATA') { data = true; socket.write('354 send data\r\n'); }
                else if (line === 'QUIT') socket.end('221 closing\r\n');
                else socket.write('500 unsupported\r\n');
            }
        });
    });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    return { port: server.address().port, messages, commands, async close() { for (const socket of sockets) socket.destroy(); await new Promise(resolve => server.close(resolve)); } };
}
function adapter(port) {
    return new SmtpTransport({ config: readCustomerEmailConfig({ NODE_ENV: 'test', TAMAR_EMAIL_DOMAIN: '@example.test', CUSTOMER_EMAIL_MODE: 'capture', SMTP_HOST: '127.0.0.1', SMTP_PORT: port,
        SMTP_TLS_MODE: 'plain', SMTP_FROM: 'relay@example.test', SMTP_CONNECTION_TIMEOUT_MS: 500, SMTP_GREETING_TIMEOUT_MS: 500,
        SMTP_SOCKET_TIMEOUT_MS: 500, SMTP_DELIVERY_TIMEOUT_MS: 1000, CUSTOMER_EMAIL_LEASE_MS: 3000 }) });
}
const message = () => ({ job: { from: 'relay@example.test', recipient: 'synthetic.customer@example.test', eventAt: new Date('2026-10-10T12:00:00Z'), messageId: '<stable-synthetic@customer-notifications.invalid>' },
    content: renderCustomerEmail({ eventType: 'OPENED', templateVersion: 1, snapshot: { customerName: 'לקוח בדיקה', ticketNumber: 'SYNTHETIC-42', eventAt: new Date('2026-10-10T12:00:00Z'), status: 'OPEN' } }) });

test('real loopback SMTP sends UTF-8 alternatives with stable Message-ID and one explicit recipient', async t => {
    const capture = await captureServer(); t.after(() => capture.close());
    const transport = adapter(capture.port); t.after(() => transport.close());
    assert.equal((await transport.send(message())).accepted, true);
    assert.equal(capture.messages.length, 1);
    const mime = capture.messages[0];
    assert.match(mime, /Message-ID: <stable-synthetic@customer-notifications.invalid>/i);
    assert.match(mime, /Content-Type: multipart\/alternative/i);
    assert.match(mime, /Content-Type: text\/plain; charset=utf-8/i);
    assert.match(mime, /Content-Type: text\/html; charset=utf-8/i);
    assert.match(mime, /Subject: =\?UTF-8\?/i);
    assert.equal(capture.commands.filter(command => command.startsWith('RCPT TO:')).length, 1);
    assert.equal(capture.commands.some(command => command.startsWith('AUTH')), false);
});
test('SMTP explicit permanent and temporary rejection remain distinguishable', async t => {
    for (const [mode, code] of [['reject', 'SMTP_PERMANENT_REJECTION'], ['temporary', 'SMTP_TEMPORARY_REJECTION']]) {
        const capture = await captureServer(mode); t.after(() => capture.close());
        const transport = adapter(capture.port); t.after(() => transport.close());
        await assert.rejects(transport.send(message()), { code });
        assert.equal(capture.messages.length, 0);
    }
});
test('lost acknowledgement and delivery timeout quarantine actual submitted message', async t => {
    for (const mode of ['drop-ack', 'hold-ack']) {
        const capture = await captureServer(mode); t.after(() => capture.close());
        const transport = adapter(capture.port); t.after(() => transport.close());
        await assert.rejects(transport.send(message()), { code: 'SMTP_OUTCOME_UNKNOWN', unknown: true });
        assert.equal(capture.messages.length, 1);
    }
});
test('greeting timeout is recoverable and shutdown closes an ambiguous in-flight session', async t => {
    const noGreeting = await captureServer('no-greeting'); t.after(() => noGreeting.close());
    const first = adapter(noGreeting.port); t.after(() => first.close());
    await assert.rejects(first.send(message()), { code: 'SMTP_CONNECTION_FAILED', permanent: false });
    assert.equal(noGreeting.messages.length, 0);
    const held = await captureServer('hold-ack'); t.after(() => held.close());
    const second = adapter(held.port);
    const pending = second.send(message());
    while (!held.messages.length) await new Promise(resolve => setTimeout(resolve, 5));
    second.close();
    await assert.rejects(pending, { code: 'SMTP_OUTCOME_UNKNOWN', unknown: true });
    assert.equal(held.messages.length, 1);
});
