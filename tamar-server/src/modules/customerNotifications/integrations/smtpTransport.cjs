'use strict';

const { readFile } = require('node:fs/promises');
const { normalizeCustomerEmail } = require('../emailAddress.js');

const loopback = host => ['127.0.0.1', '::1', 'localhost'].includes(host.toLowerCase());
const failure = (state, code, responseCode = null) => ({ state, code, responseCode });

function classify(error, submitting) {
    const responseCode = Number.isInteger(error?.responseCode) ? error.responseCode : null;
    if (error?.code === 'EAUTH' || responseCode === 535) return failure('FAILED', 'SMTP_AUTHENTICATION_FAILED', responseCode);
    if (responseCode >= 500 && responseCode < 600) return failure('FAILED', 'SMTP_PERMANENT_REJECTION', responseCode);
    if (responseCode >= 400 && responseCode < 500) return failure('RETRY', 'SMTP_TEMPORARY_REJECTION', responseCode);
    if (error?.code === 'ETLS' || /CERT|SELF_SIGNED|UNABLE_TO_VERIFY|TLS/.test(String(error?.code || ''))
        || /certificate|self.signed|unable to verify|(?:start)?tls.*(?:alert|protocol)/i.test(String(error?.message || ''))) {
        return failure('FAILED', 'SMTP_TLS_CONFIGURATION');
    }
    if (submitting) return failure('UNKNOWN', 'SMTP_OUTCOME_UNKNOWN');
    return failure('RETRY', 'SMTP_CONNECTION_FAILED');
}

async function sendSmtpEmail(message, { signal, messageId, text, eventAt, source = process.env } = {}) {
    const mode = String(source.CUSTOMER_EMAIL_MODE || '').trim().toLowerCase();
    if (!['smtp', 'capture'].includes(mode)) return failure('FAILED', 'EMAIL_INTEGRATION_NOT_CONFIGURED');
    const host = String(source.SMTP_HOST || '').trim();
    const tlsMode = String(source.SMTP_TLS_MODE || 'starttls').trim().toLowerCase();
    const capture = mode === 'capture';
    const user = String(source.SMTP_USER || '').trim();
    const pass = source.SMTP_PASSWORD || '';
    const port = Number(source.SMTP_PORT || (tlsMode === 'tls' ? 465 : 587));
    if (!host || !Number.isInteger(port) || port < 1 || port > 65535
        || !['tls', 'starttls', 'plain'].includes(tlsMode) || (!capture && tlsMode === 'plain')
        || (capture && (String(source.NODE_ENV).trim().toLowerCase() === 'production' || !loopback(host)))
        || Boolean(user) !== Boolean(pass) || (tlsMode === 'plain' && user)) {
        return failure('FAILED', 'SMTP_CONFIGURATION_INVALID');
    }
    const { from, to, replyTo, subject, html } = message;
    if (!normalizeCustomerEmail(from) || !normalizeCustomerEmail(to) || (replyTo && !normalizeCustomerEmail(replyTo))) {
        return failure('FAILED', 'SMTP_ADDRESS_INVALID');
    }
    const boundedTime = (key, fallback) => {
        const value = Number(source[key]);
        return Number.isInteger(value) && value >= 100 && value <= 120000 ? value : fallback;
    };
    let content, ca, SMTPConnection;
    try {
        if (source.SMTP_CA_FILE) ca = await readFile(source.SMTP_CA_FILE.trim());
        SMTPConnection = require('nodemailer/lib/smtp-connection');
        const MailComposer = require('nodemailer/lib/mail-composer');
        content = await new MailComposer({ from, to, replyTo: replyTo || undefined, subject, html, text,
            messageId, date: eventAt, disableFileAccess: true, disableUrlAccess: true }).compile().build();
    } catch {
        return failure('FAILED', 'SMTP_CONFIGURATION_INVALID');
    }
    if (signal?.aborted) return classify(null, false);
    return new Promise(resolve => {
        const servername = source.SMTP_TLS_SERVERNAME?.trim();
        const connection = new SMTPConnection({ host, port, secure: tlsMode === 'tls', requireTLS: tlsMode === 'starttls',
            ignoreTLS: tlsMode === 'plain', opportunisticTLS: false,
            connectionTimeout: boundedTime('SMTP_CONNECTION_TIMEOUT_MS', 10000),
            greetingTimeout: boundedTime('SMTP_GREETING_TIMEOUT_MS', 10000),
            socketTimeout: boundedTime('SMTP_SOCKET_TIMEOUT_MS', 20000),
            tls: { rejectUnauthorized: true, minVersion: 'TLSv1.2', ...(ca && { ca }), ...(servername && { servername }) },
            logger: false, debug: false, transactionLog: false });
        let submitting = false;
        let settled = false;
        function finish(outcome) {
            if (settled) return;
            settled = true;
            signal?.removeEventListener('abort', interrupted);
            connection.close();
            resolve(outcome);
        }
        const interrupted = () => finish(classify(null, submitting));
        const rejected = error => finish(classify(error, submitting));
        const send = () => {
            if (settled) return;
            submitting = true;
            connection.send({ from, to: [to] }, content, (error, response) => {
                if (error) return rejected(error);
                const code = Number(String(response?.response || '').slice(0, 3));
                if (!response?.accepted?.length || !(code >= 200 && code < 300)) return interrupted();
                finish({ state: 'ACCEPTED', code: null, responseCode: code });
            });
        };
        connection.on('error', rejected);
        connection.on('end', interrupted);
        signal?.addEventListener('abort', interrupted, { once: true });
        connection.connect(() => {
            if (settled) return;
            if (user) connection.login({ user, pass }, error => error ? rejected(error) : send());
            else send();
        });
    });
}

module.exports = { sendSmtpEmail };
