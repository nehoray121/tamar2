'use strict';

const Environment = require('../organization/models/Environment.js');
const { normalizeCustomerEmail, recipientEmail } = require('./emailAddress.js');

// Preserve the stored delivery-mode value used by existing outbox validators.
const ACTIVE_DELIVERY_MODE = 'smtp';
const DEFAULTS = Object.freeze({ mode: 'external', pollMs: 2000, concurrency: 2, batchSize: 50,
    maxAttempts: 3, retryBaseMs: 5000, leaseMs: 90000, deliveryTimeoutMs: 30000 });

function deliveryPolicy(source = process.env) {
    const mode = String(source.CUSTOMER_EMAIL_MODE || '').trim().toLowerCase();
    return { ...DEFAULTS, mode: ['disabled', 'smtp', 'capture'].includes(mode) ? mode : DEFAULTS.mode,
        notifyOnUpdate: String(source.CUSTOMER_EMAIL_NOTIFY_ON_UPDATE || '').trim().toLowerCase() === 'true' };
}

async function readEnvironmentMailSettings(environmentId, session) {
    const environment = await Environment.findById(environmentId).select('emailSettings').session(session || null).lean();
    return environment?.emailSettings;
}

function notificationRecipient(personalNumber, domain) {
    try {
        const suffix = domain?.startsWith('@') ? domain : domain ? '@' + domain : null;
        return normalizeCustomerEmail(recipientEmail(personalNumber, suffix) || '') || null;
    } catch {
        return null;
    }
}

module.exports = { ACTIVE_DELIVERY_MODE, DEFAULTS, deliveryPolicy, readEnvironmentMailSettings, notificationRecipient };
