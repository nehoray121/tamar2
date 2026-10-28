import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { build } from 'esbuild';
import { normalizeCustomerEmail, customerEmailError, CUSTOMER_EMAIL_INVALID, CUSTOMER_EMAIL_MISSING } from '../../../inquiries/domain/customerEmail.js';
import { restoreInquiryDraftValues } from '../../../inquiries/domain/inquiryDraftValues.js';
import { inquiryDraftRepository } from '../../../inquiries/services/inquiryDraftRepository.js';
import { inquiryDetailLayout } from '../../../inquiries/layout/inquiryDetailLayout.js';
import { createTicketsApi } from '../../api/ticketsApi.js';
import { customerNotificationCanRetry, customerNotificationLabel, customerNotificationPending } from '../customerNotificationStatus.js';

const require = createRequire(import.meta.url);
const serverEmail = require('../../../../../../tamar-server/src/modules/customerNotifications/emailAddress.js');
const { renderCustomerEmail, TEMPLATE_VERSION } = require('../../../../../../tamar-server/src/modules/customerNotifications/customerEmailTemplates.js');
async function component(relative) {
    const compiled = await build({ entryPoints: [fileURLToPath(new URL(relative, import.meta.url))], bundle: true, write: false, platform: 'node', format: 'cjs', packages: 'external', logLevel: 'silent' });
    const result = { exports: {} };
    Function('require', 'module', 'exports', compiled.outputFiles[0].text)(require, result, result.exports);
    return result.exports;
}

test('single customer mailbox validation agrees with server, rejects injection and lists, permits internal DNS names', () => {
    const cases = [
        [undefined, ''], ['', ''], ['   ', ''], [' customer+tag@example.test ', 'customer+tag@example.test'],
        ['A.B@relay', 'A.B@relay'], ["customer!#$%&'*+/=?^_`{|}~-@EXAMPLE.TEST", "customer!#$%&'*+/=?^_`{|}~-@EXAMPLE.TEST"],
        [null, null], [123, null], [['a@b'], null], ['a@example.test\r\nBcc: b@example.test', null], ['\ta@example.test', null],
        ['a@example.test\n', null], ['a@example.test,b@example.test', null], ['a@example.test;b@example.test', null],
        ['Name <a@example.test>', null], ['mailto:a@example.test', null], ['"a b"@example.test', null],
        ['a..b@example.test', null], ['.a@example.test', null], ['a.@example.test', null],
        ['a@-example.test', null], ['a@example-.test', null], ['a@example..test', null], ['a@exam_ple.test', null],
        ['a@localhost.', null], ['a\u0000@example.test', null], ['a@exämple.test', null], [' a@example.test\u00a0', null],
        [`${'a'.repeat(65)}@example.test`, null], [`a@${'b'.repeat(64)}.test`, null],
        [`${'a'.repeat(64)}@${['b'.repeat(63), 'c'.repeat(63), 'd'.repeat(63)].join('.')}`, null]
    ];
    for (const [input, expected] of cases) {
        assert.equal(normalizeCustomerEmail(input), expected, JSON.stringify(input));
        assert.equal(normalizeCustomerEmail(input), serverEmail.normalizeCustomerEmail(input), `server parity: ${JSON.stringify(input)}`);
        assert.equal(customerEmailError(input), expected === null ? CUSTOMER_EMAIL_INVALID : '');
    }
});

test('invalid customer email and internal closure summary survive draft save/reload without changing identity', async () => {
    const previous = globalThis.window;
    const values = new Map();
    globalThis.window = { localStorage: { getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value), removeItem: key => values.delete(key) } };
    try {
        const fields = { personalId: '00Ab12', customerName: 'לקוח בדיקה', customerEmail: 'invalid,address', phone: '000', closureSummary: 'סיכום פנימי' };
        await inquiryDraftRepository.save('synthetic-customer-draft', { fields });
        const loaded = await inquiryDraftRepository.load('synthetic-customer-draft');
        const restored = restoreInquiryDraftValues(Object.fromEntries(Object.keys(fields).map(key => [key, ''])), loaded.payload.fields);
        assert.deepEqual(restored, fields);
        assert.equal(customerEmailError(restored.customerEmail), CUSTOMER_EMAIL_INVALID);
        assert.equal(restored.personalId, '00Ab12');
    } finally { globalThis.window = previous; }
});

test('legacy email control remains optional LTR with missing-recipient help while current detail defaults stay limited to actual system fields', async () => {
    const { default: EmailField } = await component('../../../inquiries/components/CustomerEmailField.jsx');
    const empty = renderToStaticMarkup(React.createElement(EmailField, { value: '', onChange() {} }));
    assert.match(empty, /type="email"[^>]*dir="ltr"/);
    assert.match(empty, /דוא״ל הלקוח \(אופציונלי\)/);
    assert.ok(empty.includes(CUSTOMER_EMAIL_MISSING));
    assert.doesNotMatch(empty, /required=""/);
    const invalid = renderToStaticMarkup(React.createElement(EmailField, { value: 'broken', onChange() {} }));
    assert.match(invalid, /aria-invalid="true"/);
    assert.ok(invalid.includes(CUSTOMER_EMAIL_INVALID));
    const detail = inquiryDetailLayout({ fields: [], sections: [] });
    assert.equal(detail.fields.filter(field => field.id === 'customerEmail').length, 0, 'Current product does not invent a customer email field in the fixed detail controls');
    const legacyEmailField = { id: 'customerEmail', name: 'דוא״ל הלקוח', type: 'email', required: false };
    const { default: FormField } = await component('../../../inquiries/layout/InquiryFormField.jsx');
    const editing = renderToStaticMarkup(React.createElement(FormField, { field: legacyEmailField, value: 'synthetic@example.test', editable: true }));
    assert.match(editing, /dir="ltr"/);
    assert.match(editing, /value="synthetic@example.test"/);
});

test('notification API uses encoded canonical ticket and event IDs with no recipient override', async () => {
    const calls = [];
    const api = createTicketsApi((path, options) => { calls.push({ path, options }); return Promise.resolve({ data: { notifications: [] } }); });
    const signal = new AbortController().signal;
    await api.customerNotifications('canonical/ticket', { signal });
    await api.retryCustomerNotification('canonical/ticket', 'event/id', { signal });
    assert.equal(calls[0].path, '/api/tickets/canonical%2Fticket/customer-notifications');
    assert.equal(calls[0].options.signal, signal);
    assert.deepEqual(calls[1], { path: '/api/tickets/canonical%2Fticket/customer-notifications/event%2Fid/retry', options: { method: 'POST', body: {}, signal } });
});

test('delivery status distinguishes relay acceptance, skip causes, failure and uncertain outcome; retry only authorized failures', async () => {
    const records = [
        { id: 'opened', eventType: 'OPENED', state: 'ACCEPTED', recipientMasked: 's***@e***', attemptCount: 1, eventAt: '2026-01-10T10:00:00Z', canRetry: true },
        { id: 'closed', eventType: 'CLOSED', state: 'FAILED', attemptCount: 2, canRetry: true },
        { id: 'unknown', eventType: 'CLOSED', state: 'UNKNOWN', canRetry: true },
        { id: 'missing', eventType: 'OPENED', state: 'SKIPPED', skipReason: 'MISSING_RECIPIENT' },
        { id: 'disabled', eventType: 'OPENED', state: 'SKIPPED', skipReason: 'DELIVERY_DISABLED' }
    ];
    assert.deepEqual(records.map(customerNotificationCanRetry), [false, true, false, false, false]);
    assert.equal(customerNotificationPending({ state: 'IN_FLIGHT' }), true);
    assert.equal(customerNotificationCanRetry({ state: 'FAILED', canRetry: false }), false);
    assert.match(customerNotificationLabel(records[0]), /התקבלה בשרת הדואר/);
    const { CustomerNotificationsView } = await component('../CustomerNotifications.jsx');
    const html = renderToStaticMarkup(React.createElement(CustomerNotificationsView, { notifications: records }));
    assert.match(html, /אישור פתיחה/);
    assert.match(html, /אישור סגירה/);
    assert.match(html, /לא הוזנה כתובת/);
    assert.match(html, /משלוח הדוא״ל מושבת/);
    assert.match(html, /תוצאת השליחה אינה ידועה/);
    assert.equal([...html.matchAll(/>ניסיון נוסף<\/button>/g)].length, 1);
    assert.doesNotMatch(html, /נמסרה ללקוח/);
    assert.match(html, /s\*\*\*@e\*\*\*/);
});

test('opening and closure templates use event-time Israel timezone, Hebrew UTF8 alternatives and safe allowlisted snapshots', () => {
    const snapshot = { customerName: 'לקוחה <script>alert(1)</script>', ticketNumber: 'TEST-001\r\nBcc: injected', eventAt: new Date('2026-01-10T10:15:00Z'), status: 'OPEN', personalNumber: 'SECRET-ID', description: 'SECRET-DESCRIPTION', chat: 'SECRET-CHAT', closureSummary: 'SECRET-SUMMARY', handlingRoomName: 'צוות בדיקה' };
    const opened = renderCustomerEmail({ eventType: 'OPENED', snapshot, templateVersion: TEMPLATE_VERSION });
    assert.match(opened.subject, /^אישור קבלת פנייה /);
    assert.doesNotMatch(opened.subject, /[\r\n]/);
    assert.match(opened.text, /הפנייה שלך התקבלה בהצלחה/);
    assert.match(opened.text, /12:15/);
    assert.match(opened.text, /מצב בזמן הפתיחה: פתוחה/);
    assert.match(opened.html, /<html lang="he" dir="rtl">/);
    assert.match(opened.html, /charset="UTF-8"/);
    assert.match(opened.html, /&lt;script&gt;/);
    assert.doesNotMatch(opened.html, /<script>|https?:|<img|<a\s/);
    const closed = renderCustomerEmail({ eventType: 'CLOSED', snapshot: { ...snapshot, eventAt: '2026-07-10T10:15:00Z', status: 'CLOSED' } });
    assert.match(closed.subject, /^אישור סגירת פנייה /);
    assert.match(closed.text, /הפנייה שלך נסגרה/);
    assert.match(closed.text, /תאריך ושעת סגירה:.*13:15/);
    assert.match(closed.text, /\n\n/);
    for (const message of [opened, closed]) assert.doesNotMatch(JSON.stringify(message), /SECRET-/);
    assert.throws(() => renderCustomerEmail({ eventType: 'OPENED', snapshot: { ...snapshot, eventAt: 'bad date' } }));
    assert.throws(() => renderCustomerEmail({ eventType: 'REOPENED', snapshot }));
});

test('publish-and-close confirmation describes actual closed status and keeps internal summary out of customer content', async () => {
    const { default: PublishActions } = await component('../../../inquiries/components/PublishActions.jsx');
    const html = renderToStaticMarkup(React.createElement(PublishActions, { isPublishConfirmOpen: true, closureSummary: 'טיוטת סיכום פנימי', treatmentRequired: true, treatmentField: { type: 'select', options: ['טופל במקום'] }, treatmentMode: 'טופל במקום' }));
    assert.match(html, /הפנייה תפורסם במצב סגור/);
    assert.match(html, /aria-label="סיכום טיפול פנימי"/);
    assert.match(html, /טיוטת סיכום פנימי/);
    assert.match(html, /הסיכום מיועד לצוות/);
    assert.doesNotMatch(html, /דוא[״"]ל|אימייל|customerEmail/);
    assert.match(html, /<select aria-label="אופן טיפול לסגירה"/);
    assert.match(html, /<option value="טופל במקום" selected="">/);
});
