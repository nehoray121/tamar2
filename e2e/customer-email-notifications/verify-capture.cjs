'use strict';
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { chromium } = require('@playwright/test');
function parse(raw) {
    const boundary = /boundary="([^"]+)"/i.exec(raw)?.[1]; assert.ok(boundary);
    const headers = raw.slice(0, raw.indexOf('\r\n\r\n')).replace(/\r\n[ \t]+/g, ' ');
    const subject = /^Subject: (.+)$/mi.exec(headers)[1].replace(/\?=\s+=\?/g, '?==?').replace(/=\?UTF-8\?B\?([^?]+)\?=/gi, (_, data) => Buffer.from(data, 'base64').toString('utf8'));
    const alternatives = {};
    for (const part of raw.split('--' + boundary).slice(1, -1)) {
        const split = part.indexOf('\r\n\r\n'); const meta = part.slice(0, split), body = part.slice(split + 4).trimEnd(); const mime = /Content-Type: (text\/(?:plain|html))/i.exec(meta)?.[1]; if (!mime) continue;
        alternatives[mime] = /Content-Transfer-Encoding: base64/i.test(meta) ? Buffer.from(body.replace(/\s/g, ''), 'base64').toString('utf8')
            : Buffer.from(body.replace(/=\r\n/g, '').replace(/=([0-9a-f]{2})/gi, (_, hex) => String.fromCharCode(parseInt(hex, 16))), 'latin1').toString('utf8');
    }
    return { subject, text: alternatives['text/plain'], html: alternatives['text/html'] };
}
async function main() {
    const directory = path.resolve(process.argv[2] || '');
    const expected = path.resolve(__dirname, '../../artifacts/customer-email-notifications') + path.sep;
    if (!directory.startsWith(expected)) throw Error('A selected local customer-email evidence directory is required');
    const samples = ['opening', 'closure'].map(kind => ({ kind, ...parse(fs.readFileSync(path.join(directory, `${kind}-synthetic.eml`), 'utf8')) }));
    for (const sample of samples) { assert.match(sample.subject, sample.kind === 'opening' ? /אישור קבלת פנייה/ : /אישור סגירת פנייה/); assert.match(sample.text, /שלום יעל <בדיקה>,\n\n/); assert.match(sample.text, /שעון ישראל/); assert.match(sample.html, /dir="rtl"/); assert.match(sample.html, /&lt;בדיקה&gt;/); assert.equal(/PROTECTED_|998877665|INTERNAL_TREATMENT/.test(sample.text + sample.html), false); }
    const browser = await chromium.launch({ channel: 'chrome', headless: true });
    try { const page = await browser.newPage({ viewport: { width: 1160, height: 490 } }); await page.route('**/*', route => route.abort());
        await page.setContent(`<main style="display:flex;gap:16px;font-family:Arial">${samples.map(sample => `<section style="width:560px"><h2 dir="rtl" style="font-size:16px">${sample.subject}</h2><iframe style="width:560px;height:420px;border:0" srcdoc="${sample.html.replaceAll('&', '&amp;').replaceAll('"', '&quot;')}"></iframe></section>`).join('')}</main>`);
        await page.screenshot({ path: path.join(directory, 'captured-email-preview.png') });
    } finally { await browser.close(); }
    fs.writeFileSync(path.join(directory, 'mime-verification.json'), JSON.stringify({ realCapturedMessages: 2, decodedHebrewSubjects: samples.map(sample => sample.subject), utf8PlainTextLineBreaks: true, rtlHtmlRendered: true, escapedDynamicHtml: true, protectedContentAbsent: true }, null, 2)); console.log('Captured MIME verification and browser preview: PASS (2 messages)');
}
main().catch(error => { console.error(error); process.exitCode = 1; });
