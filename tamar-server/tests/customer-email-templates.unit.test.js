'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { renderCustomerEmail, TEMPLATE_VERSION } = require('../src/modules/customerNotifications/customerEmailTemplates.js');
const { PREVIEW_SNAPSHOT, createCustomerEmailPreview } = require('../src/modules/customerNotifications/customerEmailPreview.js');
const render = (eventType = 'OPENED', snapshot = PREVIEW_SNAPSHOT, templateVersion = TEMPLATE_VERSION) => renderCustomerEmail({ eventType, snapshot, templateVersion });

test('v1 subject/html/text remain byte-identical for queued messages', () => {
    const expected = {
        OPENED: ['8fc240ce25fb9a3680297e8c152be685fb8eb42802ea9b45e99a616b56594751', '0bb240a05ee0708e9851a49c3661850238b59b5c8e56299bd7d444536da102a4', 'dc01a3b8abd464bbe1541e0ff6044be58dea4f370f5633d00b0a36b900f683ab'],
        CLOSED: ['7bf5fa0bc6777425f7430469a9bb77be0a368e69eee45bd8de8a928a97088587', '76fc92785f90cf90edce4ea8f6ec83e1db20b247fb834435af32bb4177d11b93', '6b40174506ea66d20ba64723a0ea9fe958ec5702b9d0a17991e218723445613d']
    };
    for (const eventType of ['OPENED', 'CLOSED']) {
        const result = render(eventType, PREVIEW_SNAPSHOT, 1);
        assert.equal(result.templateVersion, 1);
        assert.deepEqual(['subject', 'html', 'text'].map(key => createHash('sha256').update(result[key]).digest('hex')), expected[eventType]);
    }
});
test('v2 Hebrew business content agrees between HTML and plain text and is deterministic', () => {
    for (const [type, subject, headline, body, label, status] of [
        ['OPENED', 'אישור קבלת פנייה', 'הפנייה שלך התקבלה בהצלחה', 'הפנייה שלך נפתחה ונקלטה במערכת.', 'מצב בזמן הפתיחה', 'פתוחה'],
        ['CLOSED', 'אישור סגירת פנייה', 'הפנייה שלך נסגרה', 'הטיפול בפנייתך הסתיים והפנייה נסגרה במערכת.', 'מצב בזמן הסגירה', 'סגורה']
    ]) {
        const result = render(type);
        assert.equal(result.subject, `${subject} TAMAR-DEMO-000001`);
        assert.equal(result.templateVersion, 2);
        assert.deepEqual(result, render(type));
        for (const value of [headline, body, label, status, 'שלום לקוח לדוגמה,', 'TAMAR-DEMO-000001', '15.01.2026', '10:30', 'זוהי הודעה אוטומטית ממערכת תמר.']) {
            assert.ok(result.html.includes(value), `HTML missing ${value}`);
            assert.ok(result.text.includes(value), `Text missing ${value}`);
        }
        assert.match(result.html, /<html lang="he" dir="rtl">/);
        assert.match(result.html, /charset="UTF-8"/);
        assert.equal(Buffer.from(result.html, 'utf8').toString('utf8'), result.html);
        assert.doesNotMatch(result.text, /<\/?(?:table|p|html)\b/);
        assert.doesNotMatch(result.html, /<script|<img|<a\s|<link|https?:|url\(/i);
    }
});
test('Jerusalem event-time date includes winter/summer offsets and historical opening status', () => {
    assert.match(render('OPENED', { ...PREVIEW_SNAPSHOT, eventAt: '2026-01-10T10:15:00Z', status: 'CLOSED' }).text, /12:15.*\nמצב בזמן הפתיחה: פתוחה/);
    assert.match(render('CLOSED', { ...PREVIEW_SNAPSHOT, eventAt: '2026-07-10T10:15:00Z', status: 'OPEN' }).text, /13:15.*\nמצב בזמן הסגירה: סגורה/);
});
test('escapes all untrusted HTML, strips header/bidi injection and ignores internal fields', () => {
    const result = render('CLOSED', { ...PREVIEW_SNAPSHOT, customerName: `<script>"&'</script>`,
        ticketNumber: 'DEMO\r\n\u202e123', description: 'PRIVATE_DESCRIPTION', closureSummary: 'PRIVATE_SUMMARY',
        personalNumber: 'PRIVATE_NUMBER', handlingRoomName: 'PRIVATE_ROOM', chat: 'PRIVATE_CHAT', environmentName: 'PRIVATE_ENV' });
    assert.match(result.html, /&lt;script&gt;&quot;&amp;&#39;&lt;\/script&gt;/);
    assert.doesNotMatch(result.html, /<script>/);
    assert.doesNotMatch(result.subject, /[\r\n\u202e]/);
    assert.doesNotMatch(JSON.stringify(result), /PRIVATE_/);
    assert.match(result.html, /dir="ltr"[^>]*>DEMO 123<\/p>/);
});
test('long and missing names/numbers stay bounded, contain safely, and optional name has neutral greeting', () => {
    const long = render('OPENED', { ...PREVIEW_SNAPSHOT, customerName: 'א'.repeat(2000), ticketNumber: 'X'.repeat(2000) });
    assert.ok(long.text.includes('א'.repeat(200)));
    assert.ok(!long.text.includes('א'.repeat(201)));
    assert.equal(long.subject.length, 'אישור קבלת פנייה '.length + 200);
    assert.match(long.html, /word-break:break-all/);
    assert.match(render('OPENED', { ...PREVIEW_SNAPSHOT, customerName: undefined }).text, /\nשלום,\n/);
    assert.throws(() => render('OPENED', { ...PREVIEW_SNAPSHOT, ticketNumber: '' }));
    assert.throws(() => render('OPENED', { ...PREVIEW_SNAPSHOT, eventAt: 'invalid' }));
    assert.throws(() => render('REOPENED'));
    for (const version of [0, 3, '2', null]) assert.throws(() => render('OPENED', PREVIEW_SNAPSHOT, version));
});
test('preview is exactly the current renderer output, with fixed synthetic data and sender allowlist', () => {
    for (const type of ['OPENED', 'CLOSED']) {
        const result = createCustomerEmailPreview(type, { from: 'relay@example.test', password: 'SECRET' });
        assert.deepEqual(result, { ...render(type), eventType: type, from: 'relay@example.test', recipient: 'customer@example.test', previewOnly: true });
        assert.doesNotMatch(JSON.stringify(result), /SECRET/);
    }
    assert.equal(createCustomerEmailPreview('OPENED').from, null);
});
