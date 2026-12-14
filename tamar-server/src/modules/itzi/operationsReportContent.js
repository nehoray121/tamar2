const { createHash } = require('node:crypto');
const { gzip, gunzip } = require('node:zlib');
const { promisify } = require('node:util');
const { TextDecoder } = require('node:util');
const { FilterXSS } = require('xss');
const AppError = require('../../shared/errors/AppError.js');
const { HARD_MAX_REPORT_BYTES } = require('./operationsReportPolicy.js');

const DEFAULT_MAX_REPORT_BYTES = 5 * 1024 * 1024;
const MAX_CONCURRENT_REPORT_PROCESSING = 4;
let activeProcessing = 0;
const gzipAsync = promisify(gzip), gunzipAsync = promisify(gunzip);
const fail = (statusCode, code, message) => { throw new AppError({ statusCode, code, message }); };
function maxReportBytes(input = process.env.ITZI_REPORT_MAX_BYTES) {
    if (input === undefined || input === '') return DEFAULT_MAX_REPORT_BYTES;
    const value = Number(input);
    if (!Number.isSafeInteger(value) || value < 1 || value > HARD_MAX_REPORT_BYTES) throw new Error(`ITZI_REPORT_MAX_BYTES must be an integer between 1 and ${HARD_MAX_REPORT_BYTES}`);
    return value;
}
async function boundedProcessing(operation) {
    if (activeProcessing >= MAX_CONCURRENT_REPORT_PROCESSING) fail(503, 'REPORT_PROCESSING_BUSY', 'Report processing is busy; retry the same request later');
    activeProcessing += 1;
    try { return await operation(); } finally { activeProcessing -= 1; }
}
function decodeUtf8(buffer) {
    try { return new TextDecoder('utf-8', { fatal: true }).decode(buffer); }
    catch { fail(422, 'INVALID_REPORT_UTF8', 'Report must contain valid UTF-8 HTML'); }
}
function validateReportBody(buffer, contentType, maxBytes = maxReportBytes()) {
    if (typeof contentType !== 'string' || !/^text\/html\s*(?:;\s*charset\s*=\s*(?:utf-8|"utf-8"))?\s*$/i.test(contentType)) fail(415, 'INVALID_REPORT_CONTENT_TYPE', 'Report requires text/html with UTF-8 encoding');
    if (!Buffer.isBuffer(buffer) || !buffer.length) fail(422, 'EMPTY_REPORT', 'A non-empty raw HTML body is required');
    if (buffer.length > maxBytes) fail(413, 'REPORT_TOO_LARGE', `Report exceeds ${maxBytes} original bytes`);
    const text = decodeUtf8(buffer);
    if (text.includes('\u0000')) fail(422, 'INVALID_REPORT_UTF8', 'Report cannot contain NUL characters');
    return { originalBytes: buffer.length, sha256: createHash('sha256').update(buffer).digest('hex') };
}
async function compressReport(buffer) {
    return boundedProcessing(async () => await gzipAsync(buffer, { level: 9 }));
}
function storedBuffer(value) {
    if (Buffer.isBuffer(value)) return value;
    // Lean Mongoose buffers are BSON Binary values, not UTF-8 strings.
    if (value?._bsontype === 'Binary' && typeof value.value === 'function') return Buffer.from(value.value());
    fail(500, 'REPORT_STORAGE_CORRUPT', 'Stored report could not be read');
}
async function originalReport(report) {
    return boundedProcessing(async () => {
        let buffer;
        try {
            const compressed = storedBuffer(report.content);
            if (compressed.length !== report.storedBytes || !Number.isSafeInteger(report.originalBytes) || report.originalBytes < 1 || report.originalBytes > HARD_MAX_REPORT_BYTES) throw new Error('Invalid metadata');
            buffer = await gunzipAsync(compressed, { maxOutputLength: report.originalBytes });
            if (buffer.length !== report.originalBytes || createHash('sha256').update(buffer).digest('hex') !== report.sha256) throw new Error('Integrity mismatch');
        } catch { fail(500, 'REPORT_STORAGE_CORRUPT', 'Stored report failed its integrity check'); }
        return buffer;
    });
}
const allowedTags = ['p', 'div', 'span', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'br', 'hr', 'strong', 'b', 'em', 'i', 'u', 's', 'small', 'sub', 'sup', 'pre', 'code', 'kbd', 'samp', 'blockquote', 'ul', 'ol', 'li', 'dl', 'dt', 'dd', 'table', 'thead', 'tbody', 'tfoot', 'tr', 'th', 'td', 'caption'];
const sanitizer = new FilterXSS({
    whiteList: Object.fromEntries(allowedTags.map(tag => [tag, []])),
    stripIgnoreTag: true,
    stripIgnoreTagBody: ['script', 'style', 'noscript', 'iframe', 'frame', 'frameset', 'object', 'embed', 'svg', 'math', 'form', 'button', 'textarea', 'select', 'template', 'title', 'head'],
    allowCommentTag: false,
    css: false
});
const staticTags = new Set([...allowedTags, 'html', 'head', 'body', 'meta', 'title', '!doctype']);

function requireStaticHtml(buffer) {
    let allowed = true;
    new FilterXSS({
        whiteList: Object.fromEntries([...staticTags].map(tag => [tag, ['lang', 'dir', 'charset']])),
        onTag(tag, source) {
            if (tag === '!doctype') {
                if (!/^<!doctype\s+html\s*>$/i.test(source)) allowed = false;
                return '';
            }
            if (!staticTags.has(tag)) allowed = false;
        },
        onTagAttr(_tag, name) { if (!['lang', 'dir', 'charset', 'class', 'id'].includes(name)) allowed = false; }
    }).process(decodeUtf8(buffer));
    if (!allowed) fail(422, 'INVALID_REPORT_HTML', 'Only static HTML without scripts or external resources is accepted');
}
const REPORT_CSP = "default-src 'none'; script-src 'none'; connect-src 'none'; img-src 'none'; media-src 'none'; frame-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'; style-src 'unsafe-inline'; sandbox";
const securityHeaders = Object.freeze({
    'Content-Security-Policy': `${REPORT_CSP}; frame-ancestors 'self'`,
    'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer'
});
function renderSafeReport(buffer) {
    const fragment = sanitizer.process(decodeUtf8(buffer));
    // Only fixed server-owned CSS is permitted; no source style/URL attributes survive.
    return '<!doctype html><html dir="auto"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="' + REPORT_CSP + '"><meta name="referrer" content="no-referrer"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Operations report</title><style>body{font:16px system-ui,sans-serif;line-height:1.6;margin:1rem;overflow-wrap:anywhere;color:#172033;background:#fff}table{border-collapse:collapse;max-width:100%;display:block;overflow:auto}td,th{border:1px solid #aab3c2;padding:.4rem}pre{white-space:pre-wrap}blockquote{border-inline-start:3px solid #aab3c2;margin-inline:0;padding-inline:1rem}@media(prefers-color-scheme:dark){body{background:#152033;color:#eef2f8}td,th{border-color:#61728a}}</style></head><body>' + fragment + '</body></html>';
}
module.exports = { DEFAULT_MAX_REPORT_BYTES, MAX_CONCURRENT_REPORT_PROCESSING, maxReportBytes, validateReportBody, requireStaticHtml, compressReport, originalReport, renderSafeReport, REPORT_CSP, securityHeaders };
