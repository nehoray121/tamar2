'use strict';
const decodeQP = value => Buffer.from(value.replace(/=\r?\n/g, '').replace(/=([0-9a-f]{2})/gi, (_, hex) => String.fromCharCode(parseInt(hex, 16))), 'latin1').toString('utf8');
function decodeMessage(raw) {
    const boundary = raw.match(/boundary="([^"]+)"/i)?.[1];
    if (!boundary) throw Error('Missing multipart boundary');
    const parts = {};
    for (const part of raw.split('--' + boundary)) {
        const split = part.indexOf('\r\n\r\n');
        if (split < 0) continue;
        const headers = part.slice(0, split), body = part.slice(split + 4).replace(/\r\n$/, '');
        const type = headers.match(/Content-Type: text\/(plain|html); charset=utf-8/i)?.[1];
        if (!type) continue;
        parts[type] = /Content-Transfer-Encoding: base64/i.test(headers) ? Buffer.from(body.replace(/\s/g, ''), 'base64').toString('utf8')
            : /Content-Transfer-Encoding: quoted-printable/i.test(headers) ? decodeQP(body) : body;
    }
    const subject = raw.match(/^Subject: (.*(?:\r\n[ \t].*)*)/mi)?.[1].replace(/\r\n[ \t]+/g, ' ')
        .replace(/\?=\s+=\?/g, '?==?').replace(/=\?UTF-8\?([BQ])\?([^?]+)\?=/gi, (_, encoding, value) =>
            encoding.toUpperCase() === 'B' ? Buffer.from(value, 'base64').toString('utf8') : decodeQP(value.replace(/_/g, ' ')));
    return { subject, html: parts.html, text: parts.plain };
}
const normalizeLines = value => String(value).replace(/\r\n/g, '\n').replace(/\n$/, '');
module.exports = { decodeMessage, normalizeLines };
