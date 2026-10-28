'use strict';
const { normalizeCustomerEmail } = require('./emailAddress.js');
const loopback = host => ['127.0.0.1', 'localhost', '::1', '[::1]'].includes(String(host).toLowerCase());
const DEFAULTS = Object.freeze({ mode: 'disabled', pollMs: 2000, concurrency: 2, batchSize: 50,
    maxAttempts: 3, retryBaseMs: 30000, retryMaxMs: 1800000, leaseMs: 90000,
    connectionTimeoutMs: 10000, greetingTimeoutMs: 10000, socketTimeoutMs: 20000, deliveryTimeoutMs: 30000 });
function readCustomerEmailConfig(source = process.env, nodeEnv = source.NODE_ENV) {
    const value = (name, fallback = '') => String(source[name] ?? fallback).trim();
    const number = (name, fallback, min, max) => {
        const result = Number(value(name, fallback));
        if (!Number.isInteger(result) || result < min || result > max) throw new Error(`${name} must be an integer between ${min} and ${max}`);
        return result;
    };
    const mode = value('CUSTOMER_EMAIL_MODE', DEFAULTS.mode);
    if (!['disabled', 'smtp', 'capture'].includes(mode)) throw new Error('CUSTOMER_EMAIL_MODE must be disabled, smtp or capture');
    const tlsMode = value('SMTP_TLS_MODE', 'starttls');
    if (!['tls', 'starttls', 'plain'].includes(tlsMode)) throw new Error('SMTP_TLS_MODE must be tls, starttls or plain');
    const host = value('SMTP_HOST');
    if (mode === 'capture' && (nodeEnv === 'production' || !loopback(host))) throw new Error('Capture SMTP requires a loopback host outside production');
    if (mode === 'smtp' && tlsMode === 'plain') throw new Error('SMTP mode requires TLS or mandatory STARTTLS; plain is only available for loopback capture');
    const from = normalizeCustomerEmail(source.SMTP_FROM ?? '');
    const replyTo = normalizeCustomerEmail(source.SMTP_REPLY_TO ?? '');
    const authUser = value('SMTP_USER');
    const authPassword = String(source.SMTP_PASSWORD ?? '');
    let configurationError = null;
    if (mode !== 'disabled' && (!host || !from || replyTo === null || Boolean(authUser) !== Boolean(authPassword))) configurationError = 'SMTP_CONFIGURATION_INVALID';
    const config = {
        ...DEFAULTS, mode, tlsMode, host, port: number('SMTP_PORT', tlsMode === 'tls' ? 465 : 587, 1, 65535),
        from: from || '', replyTo: replyTo || null, authUser, authPassword,
        caFile: value('SMTP_CA_FILE') || null, servername: value('SMTP_TLS_SERVERNAME') || null, configurationError,
        pollMs: number('CUSTOMER_EMAIL_POLL_MS', DEFAULTS.pollMs, 250, 60000),
        concurrency: number('CUSTOMER_EMAIL_CONCURRENCY', DEFAULTS.concurrency, 1, 8),
        batchSize: number('CUSTOMER_EMAIL_BATCH_SIZE', DEFAULTS.batchSize, 1, 200),
        maxAttempts: number('CUSTOMER_EMAIL_MAX_ATTEMPTS', DEFAULTS.maxAttempts, 1, 10),
        retryBaseMs: number('CUSTOMER_EMAIL_RETRY_BASE_MS', DEFAULTS.retryBaseMs, 250, 3600000),
        retryMaxMs: number('CUSTOMER_EMAIL_RETRY_MAX_MS', DEFAULTS.retryMaxMs, 250, 86400000),
        leaseMs: number('CUSTOMER_EMAIL_LEASE_MS', DEFAULTS.leaseMs, 2000, 900000),
        connectionTimeoutMs: number('SMTP_CONNECTION_TIMEOUT_MS', DEFAULTS.connectionTimeoutMs, 250, 120000),
        greetingTimeoutMs: number('SMTP_GREETING_TIMEOUT_MS', DEFAULTS.greetingTimeoutMs, 250, 120000),
        socketTimeoutMs: number('SMTP_SOCKET_TIMEOUT_MS', DEFAULTS.socketTimeoutMs, 250, 120000),
        deliveryTimeoutMs: number('SMTP_DELIVERY_TIMEOUT_MS', DEFAULTS.deliveryTimeoutMs, 500, 180000)
    };
    if (config.leaseMs < config.deliveryTimeoutMs + 1000) throw new Error('CUSTOMER_EMAIL_LEASE_MS must exceed SMTP_DELIVERY_TIMEOUT_MS by at least 1000ms');
    if (config.retryMaxMs < config.retryBaseMs) throw new Error('CUSTOMER_EMAIL_RETRY_MAX_MS must be at least CUSTOMER_EMAIL_RETRY_BASE_MS');
    return Object.freeze(config);
}
module.exports = { DEFAULTS, readCustomerEmailConfig };
