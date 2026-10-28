'use strict';
const fs = require('node:fs');
const SMTPConnection = require('nodemailer/lib/smtp-connection');
const MailComposer = require('nodemailer/lib/mail-composer');
const { normalizeCustomerEmail } = require('./emailAddress.js');

// Only these bounded diagnostics may leave the transport. Never retain SMTP text:
// relay errors routinely echo addresses, authentication details or message content.
function classifySmtpError(error, sending = false) {
    const responseCode = Number.isInteger(error?.responseCode) ? error.responseCode : null;
    if (error?.code === 'SMTP_CONFIGURATION_INVALID') return { code: 'SMTP_CONFIGURATION_INVALID', permanent: true, responseCode: null };
    if (error?.code === 'EAUTH' || responseCode === 535) return { code: 'SMTP_AUTHENTICATION_FAILED', permanent: true, responseCode };
    if (responseCode >= 500 && responseCode < 600) return { code: 'SMTP_PERMANENT_REJECTION', permanent: true, responseCode };
    if (responseCode >= 400 && responseCode < 500) return { code: 'SMTP_TEMPORARY_REJECTION', permanent: false, responseCode };
    if (error?.code === 'ETLS' || /CERT|SELF_SIGNED|UNABLE_TO_VERIFY|TLS/.test(String(error?.code || ''))) return { code: 'SMTP_TLS_CONFIGURATION', permanent: true, responseCode: null };
    if (sending || error?.outcomeUnknown) return { code: 'SMTP_OUTCOME_UNKNOWN', unknown: true, responseCode: null };
    return { code: 'SMTP_CONNECTION_FAILED', permanent: false, responseCode: null };
}
const transportError = details => Object.assign(new Error(details.code), details);

class SmtpTransport {
    constructor({ config }) { this.config = config; this.active = new Set(); this.stopped = false; }
    async send({ job, content }) {
        const config = this.config;
        const from = job.from;
        if (this.stopped || config.mode === 'disabled' || config.configurationError || !normalizeCustomerEmail(from) || !normalizeCustomerEmail(job.recipient)) {
            throw transportError({ code: 'SMTP_CONFIGURATION_INVALID', permanent: true });
        }
        let ca;
        try { if (config.caFile) ca = fs.readFileSync(config.caFile); }
        catch { throw transportError({ code: 'SMTP_CONFIGURATION_INVALID', permanent: true }); }
        const compiled = new MailComposer({
            from, to: job.recipient, ...(job.replyTo ? { replyTo: job.replyTo } : {}),
            messageId: job.messageId, date: new Date(job.eventAt),
            subject: content.subject, text: content.text, html: content.html,
            disableFileAccess: true, disableUrlAccess: true
        }).compile();
        const message = await new Promise((resolve, reject) => compiled.build((error, result) => error ? reject(transportError({ code: 'SMTP_CONFIGURATION_INVALID', permanent: true })) : resolve(result)));
        if (this.stopped) throw transportError({ code: 'SMTP_CONNECTION_FAILED', permanent: false });
        return new Promise((resolve, reject) => {
            const connection = new SMTPConnection({ host: config.host, port: config.port,
                secure: config.tlsMode === 'tls', requireTLS: config.tlsMode === 'starttls',
                ignoreTLS: config.mode === 'capture' && config.tlsMode === 'plain', opportunisticTLS: false,
                connectionTimeout: config.connectionTimeoutMs, greetingTimeout: config.greetingTimeoutMs,
                socketTimeout: config.socketTimeoutMs, dnsTimeout: config.connectionTimeoutMs,
                tls: { rejectUnauthorized: true, minVersion: 'TLSv1.2', ...(ca ? { ca } : {}), ...(config.servername ? { servername: config.servername } : {}) },
                ...(config.servername ? { servername: config.servername } : {}), logger: false, debug: false, transactionLog: false
            });
            let sending = false, settled = false;
            const finish = (error, info) => {
                if (settled) return;
                settled = true; clearTimeout(deadline); this.active.delete(cancel); connection.close();
                if (error) reject(transportError(classifySmtpError(error, sending)));
                else resolve({ accepted: true, responseCode: Number(String(info?.response || '').slice(0, 3)) || 250 });
            };
            const cancel = () => finish({ code: 'ETIMEDOUT' });
            this.active.add(cancel);
            const deadline = setTimeout(cancel, config.deliveryTimeoutMs);
            connection.on('error', error => finish(error));
            connection.on('end', () => { if (!settled) finish({ code: 'ECONNECTION' }); });
            const send = () => {
                if (settled) return;
                sending = true;
                connection.send({ from, to: [job.recipient] }, message, (error, info) => {
                    if (!error && !info?.accepted?.length) return finish({ code: 'EENVELOPE', responseCode: 550 });
                    finish(error, info);
                });
            };
            connection.connect(() => {
                if (settled) return;
                if (config.authUser) connection.login({ user: config.authUser, pass: config.authPassword }, error => error ? finish(error) : send());
                else send();
            });
        });
    }
    close() { this.stopped = true; for (const cancel of [...this.active]) cancel(); }
}
module.exports = SmtpTransport;
module.exports.classifySmtpError = classifySmtpError;
