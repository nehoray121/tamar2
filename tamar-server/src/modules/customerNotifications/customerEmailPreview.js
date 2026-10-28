'use strict';
const { renderCustomerEmail } = require('./customerEmailTemplates.js');

// Fixed synthetic data; no model, outbox, SMTP adapter or environment lookup.
const PREVIEW_SNAPSHOT = Object.freeze({ customerName: 'לקוח לדוגמה', ticketNumber: 'TAMAR-DEMO-000001',
    eventAt: '2026-01-15T08:30:00Z', status: 'OPEN' });
const PREVIEW_RECIPIENT = 'customer@example.test';
function createCustomerEmailPreview(eventType, { from = null } = {}) {
    return { ...renderCustomerEmail({ eventType, snapshot: PREVIEW_SNAPSHOT }),
        eventType, from: from || null, recipient: PREVIEW_RECIPIENT, previewOnly: true };
}
module.exports = { createCustomerEmailPreview, PREVIEW_SNAPSHOT, PREVIEW_RECIPIENT };
