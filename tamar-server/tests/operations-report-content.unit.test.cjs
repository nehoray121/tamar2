'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { gzipSync } = require('node:zlib');
const content = require('../src/modules/itzi/operationsReportContent.js');
const { HARD_MAX_REPORT_BYTES, reportValidator, receiptValidator } = require('../src/modules/itzi/operationsReportPolicy.js');
const fail = code => error => error.code === code;

test('HTML original UTF-8 bytes (including Hebrew/BOM/CRLF) survive one gzip copy with exact SHA-256', async () => {
    const bytes = Buffer.from('\ufeff<!doctype html>\r\n<html><body><h1>דו״ח תקלה</h1><table><tr><td>מחשב</td><td>QA-01</td></tr></table></body></html>\r\n'.repeat(100));
    const metadata = content.validateReportBody(bytes, 'text/html; charset=UTF-8');
    const compressed = await content.compressReport(bytes);
    assert.deepEqual(await content.originalReport({ ...metadata, content: compressed, storedBytes: compressed.length }), bytes);
    assert.equal(metadata.sha256, createHash('sha256').update(bytes).digest('hex'));
    assert.equal(metadata.originalBytes, bytes.length); assert(compressed.length < bytes.length / 5);
    assert.deepEqual(await content.originalReport({ ...metadata, content: { _bsontype: 'Binary', value: () => compressed }, storedBytes: compressed.length }), bytes);
});

test('limits count original bytes, config is bounded, and invalid UTF-8/content types fail before storage', () => {
    assert.equal(content.maxReportBytes(), 5 * 1024 * 1024);
    assert.equal(content.maxReportBytes('1024'), 1024);
    for (const invalid of [0, -1, 'invalid', 1.5, HARD_MAX_REPORT_BYTES + 1]) assert.throws(() => content.maxReportBytes(invalid));
    assert.throws(() => content.validateReportBody(Buffer.alloc(0), 'text/html'), fail('EMPTY_REPORT'));
    assert.throws(() => content.validateReportBody(Buffer.from([0xc0, 0xaf]), 'text/html'), fail('INVALID_REPORT_UTF8'));
    assert.throws(() => content.validateReportBody(Buffer.from('<p>\0</p>'), 'text/html'), fail('INVALID_REPORT_UTF8'));
    assert.throws(() => content.validateReportBody(Buffer.from('<p>א</p>'), 'text/html', 8), fail('REPORT_TOO_LARGE'));
    for (const type of ['application/json', 'text/html;charset=iso-8859-1', 'text/html;foo=bar', undefined]) assert.throws(() => content.validateReportBody(Buffer.from('<p>x</p>'), type), fail('INVALID_REPORT_CONTENT_TYPE'));
    assert.throws(() => content.validateReportBody(Buffer.alloc(content.DEFAULT_MAX_REPORT_BYTES + 1, 65), 'text/html'), fail('REPORT_TOO_LARGE'));
    assert.equal(content.validateReportBody(Buffer.alloc(content.DEFAULT_MAX_REPORT_BYTES, 65), 'text/html').originalBytes, content.DEFAULT_MAX_REPORT_BYTES);
});

test('corrupt bytes, size mismatch and decompression expansion cannot bypass stored SHA and original-size bound', async () => {
    const buffer = Buffer.from('<p>safe</p>'), compressed = gzipSync(buffer);
    const valid = { ...content.validateReportBody(buffer, 'text/html'), content: compressed, storedBytes: compressed.length };
    for (const changes of [{ sha256: '0'.repeat(64) }, { storedBytes: 1 }, { originalBytes: 1 }, { content: Buffer.from('garbage'), storedBytes: 7 }, { originalBytes: HARD_MAX_REPORT_BYTES + 1 }]) {
        await assert.rejects(content.originalReport({ ...valid, ...changes }), fail('REPORT_STORAGE_CORRUPT'));
    }
});

test('maintained sanitizer removes scripts, handlers, forms, frames, CSS, navigation and remote resource URLs', () => {
    const dangerous = Buffer.from(`<!doctype html><html><head><base href="https://evil.invalid"><meta http-equiv="refresh" content="0;url=https://evil.invalid"><style>body{background:url(https://evil.invalid)}</style></head><body onload="alert(1)"><h1>דו״ח</h1><p id="bad" style="background:url(https://evil.invalid)" onclick="alert(1)">safe text</p><a href="javascript:alert(1)">link text</a><img src="https://evil.invalid/x" onerror="alert(1)"><script>alert('execute')</script><iframe srcdoc="<script>alert(1)</script>"></iframe><object data="https://evil.invalid"></object><form action="https://evil.invalid"><input name="secret"><button>send</button></form><svg><a href="javascript:alert(1)">SVG</a></svg><math><mtext><img src=x onerror=alert(1)></mtext></math><video src="https://evil.invalid"></video><table><tr><td>still readable</td></tr></table><!-- comment --></body></html>`);
    const html = content.renderSafeReport(dangerous), body = html.slice(html.indexOf('<body>'));
    assert.match(body, /דו״ח/); assert.match(body, /safe text/); assert.match(body, /<td>still readable<\/td>/);
    for (const token of ['evil.invalid', 'alert(', 'onload=', 'onclick=', 'onerror=', '<script', '<iframe', '<object', '<form', '<input', '<img', '<svg', '<math', 'style=', 'href=', 'src=', '<!--']) assert.equal(body.includes(token), false, token);
    assert.match(html, /http-equiv="Content-Security-Policy"/); assert.match(html, /default-src 'none'/); assert.match(html, /sandbox/);
    assert.match(content.securityHeaders['Content-Security-Policy'], /sandbox; frame-ancestors 'self'/);
    assert.equal(content.securityHeaders['Cache-Control'], 'no-store'); assert.equal(content.securityHeaders['X-Content-Type-Options'], 'nosniff');
});

test('Mongo validators allow current-cycle treatment or preserved legacy closure, with metadata-only receipts', () => {
    assert.equal(reportValidator.$jsonSchema.properties.content.bsonType, 'binData');
    assert.equal(reportValidator.$jsonSchema.properties.encoding.enum[0], 'gzip');
    assert.equal(reportValidator.$jsonSchema.properties.originalBytes.maximum, HARD_MAX_REPORT_BYTES);
    assert.deepEqual(reportValidator.$jsonSchema.oneOf[1].anyOf, [{ required: ['treatmentCycle'] }, { required: ['closureEventId', 'closureVersion', 'closureEventAt'] }]);
    assert.equal(reportValidator.$jsonSchema.required.includes('content'), true);
    assert.equal(receiptValidator.$jsonSchema.additionalProperties, false);
    for (const key of ['content', 'html', 'rawPayload']) assert.equal(Object.hasOwn(receiptValidator.$jsonSchema.properties, key), false);
    assert.equal(receiptValidator.$jsonSchema.required.includes('expectedVersion'), true);
});
