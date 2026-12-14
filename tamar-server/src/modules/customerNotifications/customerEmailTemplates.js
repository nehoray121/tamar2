'use strict';

// Canonical renderer for delivery AND preview. Each version is immutable: queued
// jobs select their recorded version, never the default of a later deployment.
const TEMPLATE_VERSION = 2;
const SUPPORTED_TEMPLATE_VERSIONS = Object.freeze([1, 2]);
const escapeHtml = value => String(value).replace(/[&<>"']/g, character => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
})[character]);
const oneLine = (value, limit) => String(value ?? '')
    .replace(/[\x00-\x1f\x7f\u2028\u2029\u202a-\u202e\u2066-\u2069]/g, ' ')
    .replace(/\s+/g, ' ').trim().slice(0, limit);
const statusLabels = Object.freeze({ OPEN: 'פתוחה', IN_PROGRESS: 'בטיפול', CLOSED: 'סגורה' });

// Frozen v1 output, including whitespace and copy, for previously queued jobs.
function renderVersion1({ eventType, snapshot }) {
    if (!snapshot || !snapshot.eventAt) throw new TypeError('Customer notification event time is required');
    const eventAt = new Date(snapshot.eventAt);
    if (!Number.isFinite(eventAt.getTime())) throw new TypeError('Invalid customer notification event time');
    const ticketNumber = oneLine(snapshot.ticketNumber, 120);
    if (!ticketNumber) throw new TypeError('Customer notification inquiry number is required');
    const customerName = oneLine(snapshot.customerName, 160);
    const when = new Intl.DateTimeFormat('he-IL', {
        timeZone: 'Asia/Jerusalem', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
    }).format(eventAt);
    const closed = eventType === 'CLOSED';
    const confirmation = closed ? 'פנייתך נסגרה.' : 'פנייתך התקבלה בהצלחה.';
    const greeting = customerName ? `שלום ${customerName},` : 'שלום,';
    const lines = [greeting, '', confirmation, `מספר הפנייה: ${ticketNumber}`, `${closed ? 'מועד הסגירה' : 'מועד הפתיחה'}: ${when} (שעון ישראל)`];
    if (!closed) lines.push(`מצב הפנייה במועד הפתיחה: ${statusLabels[snapshot.status] || 'פתוחה'}`);
    lines.push('', 'תמר');
    const subject = `${closed ? 'אישור סגירת פנייה' : 'אישור קבלת פנייה'} ${ticketNumber}`;
    const html = `<!doctype html>
<html lang="he" dir="rtl">
<head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1"></head>
<body dir="rtl" style="margin:0;padding:24px;background:#f5f7fa;color:#172133;font-family:Arial,sans-serif;text-align:right;line-height:1.7">
<main style="max-width:560px;margin:auto;padding:24px;background:#ffffff;border:1px solid #dce3eb;border-radius:12px">
<p>${escapeHtml(greeting)}</p>
<h1 style="font-size:20px;margin:12px 0">${escapeHtml(confirmation)}</h1>
<p>מספר הפנייה: <bdi dir="auto">${escapeHtml(ticketNumber)}</bdi><br>
${closed ? 'מועד הסגירה' : 'מועד הפתיחה'}: <bdi dir="ltr">${escapeHtml(when)}</bdi> (שעון ישראל)${closed ? '' : `<br>מצב הפנייה במועד הפתיחה: ${escapeHtml(statusLabels[snapshot.status] || 'פתוחה')}`}</p>
<p style="margin-top:24px">תמר</p>
</main>
</body></html>`;
    return { subject, text: lines.join('\n'), html, templateVersion: 1 };
}

// The palette follows src/styles.css and tailwind.config.js. System fonts keep
// email self-contained; no remote Assistant font or unsupported logo is loaded.
const eventsV2 = Object.freeze({
    OPENED: Object.freeze({ subject: 'אישור קבלת פנייה', headline: 'הפנייה שלך התקבלה בהצלחה',
        message: 'הפנייה שלך נפתחה ונקלטה במערכת.', dateLabel: 'תאריך ושעת פתיחה',
        statusLabel: 'מצב בזמן הפתיחה', status: 'פתוחה', badge: 'אישור פתיחת פנייה',
        accent: '#1E4DB7', tint: '#eff6ff', border: '#c9e1ff' }),
    UPDATED: Object.freeze({ subject: 'עדכון פנייה', headline: 'הפנייה שלך עודכנה',
        message: 'פרטי הפנייה עודכנו במערכת.', dateLabel: 'תאריך ושעת העדכון',
        statusLabel: 'מצב בזמן העדכון', status: 'פתוחה', badge: 'עדכון פנייה',
        accent: '#1E4DB7', tint: '#eff6ff', border: '#c9e1ff' }),
    CLOSED: Object.freeze({ subject: 'אישור סגירת פנייה', headline: 'הפנייה שלך נסגרה',
        message: 'הטיפול בפנייתך הסתיים והפנייה נסגרה במערכת.', dateLabel: 'תאריך ושעת סגירה',
        statusLabel: 'מצב בזמן הסגירה', status: 'סגורה', badge: 'אישור סגירת פנייה',
        accent: '#047857', tint: '#ecfdf5', border: '#a7f3d0' })
});

function renderVersion2({ eventType, snapshot }) {
    const event = eventsV2[eventType];
    if (!snapshot?.eventAt) throw new TypeError('Customer notification event time is required');
    const occurredAt = new Date(snapshot.eventAt);
    if (!Number.isFinite(occurredAt.getTime())) throw new TypeError('Invalid customer notification event time');
    const ticketNumber = oneLine(snapshot.ticketNumber, 200);
    if (!ticketNumber) throw new TypeError('Customer notification inquiry number is required');
    const customerName = oneLine(snapshot.customerName, 200);
    const greeting = customerName ? `שלום ${customerName},` : 'שלום,';
    const when = new Intl.DateTimeFormat('he-IL', { timeZone: 'Asia/Jerusalem', year: 'numeric',
        month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(occurredAt);
    const footer = 'זוהי הודעה אוטומטית ממערכת תמר.';
    // Read only approved customer-safe values. Room names, summaries and other
    // internal fields intentionally have no rendering path, even if supplied.
    const subject = `${event.subject} ${ticketNumber}`;
    const text = ['תמר', '', event.headline, '', greeting, event.message, '', `מספר פנייה: ${ticketNumber}`,
        `${event.dateLabel}: ${when} (שעון ישראל)`, `${event.statusLabel}: ${event.status}`, '', footer].join('\n');
    const html = `<!doctype html>
<html lang="he" dir="rtl">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light">
<title>${escapeHtml(event.subject)}</title>
<style>@media only screen and (max-width:480px){.email-outer{padding:16px 10px!important}.email-content{padding:24px 20px!important}.email-title{font-size:25px!important}.email-number{font-size:22px!important}}</style>
</head>
<body dir="rtl" style="margin:0;padding:0;width:100%;background-color:#F4F5FA;color:#0f172a;font-family:Arial,'Segoe UI',sans-serif;text-align:right;-webkit-text-size-adjust:100%">
<table role="presentation" dir="rtl" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#F4F5FA" style="width:100%;table-layout:fixed;border-collapse:collapse">
<tr><td class="email-outer" align="center" style="padding:32px 16px">
<!--[if mso]><table role="presentation" width="600" cellpadding="0" cellspacing="0" border="0"><tr><td><![endif]-->
<table role="presentation" dir="rtl" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;max-width:600px;table-layout:fixed;border-collapse:separate">
<tr><td align="right" style="padding:0 8px 20px;color:#1E4DB7;font-size:32px;font-weight:800;line-height:1.2">תמר<br><span style="font-size:13px;font-weight:400;color:#475569;line-height:1.8">עדכון בנוגע לפנייה שלך</span></td></tr>
<tr><td bgcolor="#ffffff" style="background-color:#ffffff;border:1px solid #e5e7eb;border-top:4px solid #1E4DB7;border-radius:16px;overflow:hidden">
<table role="presentation" dir="rtl" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;table-layout:fixed;border-collapse:collapse">
<tr><td class="email-content" align="right" style="padding:32px">
<span style="display:inline-block;padding:5px 12px;border:1px solid ${event.border};border-radius:20px;background-color:${event.tint};color:${event.accent};font-size:12px;font-weight:bold;line-height:1.6">${event.badge}</span>
<h1 class="email-title" style="margin:20px 0 22px;font-size:30px;font-weight:700;line-height:1.35;color:#0f172a">${event.headline}</h1>
<p style="margin:0 0 8px;font-size:16px;line-height:1.8;word-wrap:break-word;overflow-wrap:anywhere">${escapeHtml(greeting)}</p>
<p style="margin:0 0 26px;font-size:16px;line-height:1.8;color:#475569">${event.message}</p>
<table role="presentation" dir="rtl" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#f8fbff" style="width:100%;table-layout:fixed;background-color:#f8fbff;border:1px solid #c9e1ff;border-radius:12px;border-collapse:separate">
<tr><td align="right" style="padding:20px 20px 18px">
<p style="margin:0 0 7px;font-size:13px;line-height:1.6;color:#475569">מספר פנייה</p>
<p class="email-number" dir="ltr" style="direction:ltr;unicode-bidi:isolate;text-align:right;margin:0;color:#1E4DB7;font-size:26px;font-weight:bold;line-height:1.4;word-break:break-all;overflow-wrap:anywhere">${escapeHtml(ticketNumber)}</p>
</td></tr>
<tr><td align="right" style="padding:16px 20px 20px;border-top:1px solid #c9e1ff">
<p style="margin:0 0 5px;font-size:13px;line-height:1.6;color:#475569">${event.dateLabel}</p>
<p style="margin:0 0 16px;font-size:15px;line-height:1.7;color:#0f172a"><span dir="ltr" style="display:inline-block;direction:ltr;unicode-bidi:isolate">${escapeHtml(when)}</span> <span style="font-size:12px;color:#475569">(שעון ישראל)</span></p>
<p style="margin:0;font-size:13px;line-height:1.8;color:#475569">${event.statusLabel}: <strong style="color:${event.accent}">${event.status}</strong></p>
</td></tr></table>
</td></tr></table>
</td></tr>
<tr><td align="center" style="padding:22px 16px 8px;font-size:12px;line-height:1.8;color:#475569">${footer}</td></tr>
</table>
<!--[if mso]></td></tr></table><![endif]-->
</td></tr></table>
</body></html>`;
    return { subject, html, text, templateVersion: 2 };
}

const renderers = Object.freeze({ 1: renderVersion1, 2: renderVersion2 });
function renderCustomerEmail({ eventType, snapshot, templateVersion = TEMPLATE_VERSION }) {
    if (!Object.hasOwn(eventsV2, eventType) || !SUPPORTED_TEMPLATE_VERSIONS.includes(templateVersion)
        || (eventType === 'UPDATED' && templateVersion === 1)) {
        throw new TypeError('Unsupported customer notification template');
    }
    return renderers[templateVersion]({ eventType, snapshot });
}

module.exports = { TEMPLATE_VERSION, SUPPORTED_TEMPLATE_VERSIONS, renderCustomerEmail };
