const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { fail } = require('../validation.js');
const prefix = '/api/integrations/itzi/v2';
const defaultPublicFile = path.resolve(__dirname, '../../../../itzi-iis-public.json');
const supported = (method, url) => (method === 'POST' && url === prefix + '/intake-requests') ||
    (method === 'GET' && /^\/api\/integrations\/itzi\/v2\/intake-requests\/(?:[a-f0-9]{24}|by-external\/[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12})$/.test(url));
const extensionScope = (method, url) => {
    const pathname = url.split('?')[0];
    if (method === 'GET' && pathname === prefix + '/catalog') return 'catalog:read';
    if (method === 'GET' && (pathname === prefix + '/inquiries' || /^\/api\/integrations\/itzi\/v2\/inquiries\/[a-f0-9]{24}$/.test(pathname))) return 'inquiries:read';
    if (method === 'POST' && /^\/api\/integrations\/itzi\/v2\/inquiries\/[a-f0-9]{24}\/close$/.test(pathname)) return 'inquiries:close';
    return null;
};
const header = (req, name) => {
    const value = req.headers[name];
    if (typeof value !== 'string' || req.rawHeaders.filter((h, i) => i % 2 === 0 && h.toLowerCase() === name).length !== 1) fail(401, 'ITZI_WINDOWS_REQUIRED', 'A verified IIS Windows connection is required');
    return value;
};
function createWindowsConnectionGate(service, { readTrust = () => JSON.parse(fs.readFileSync(defaultPublicFile, 'utf8')), now = Date.now } = {}) {
    const seen = new Map();
    return (req, res, next) => Promise.resolve().then(async () => {
        require('../config.js').assertEnabled(service.config);
        // This prefix has ONE authentication mechanism. Person/body headers,
        // old credentials and direct Negotiate reaching Node are not accepted.
        if (req.headers.authorization || req.headers['x-itzi-user-token']) fail(401, 'ITZI_WINDOWS_REQUIRED', 'Use the IIS Windows integration address');
        const extraScope = extensionScope(req.method, req.originalUrl);
        if (!supported(req.method, req.originalUrl) && !(extraScope && service.config.supportV22Enabled === true)) fail(503, 'ITZI_ENDPOINT_NOT_ENABLED', 'This integration endpoint is not enabled');
        const clientId = header(req, 'x-tamar-iis-client');
        const sid = header(req, 'x-tamar-iis-sid');
        const time = header(req, 'x-tamar-iis-time');
        const nonce = header(req, 'x-tamar-iis-nonce');
        const signature = header(req, 'x-tamar-iis-signature');
        if (!/^[a-f0-9]{24}$/.test(clientId) || sid.length > 184 || !/^S-1-5-21-(?:\d+-){3}\d+$/.test(sid) || !/^\d{13}$/.test(time) ||
            !/^[a-f0-9]{32}$/.test(nonce) || !/^[A-Za-z0-9+/]{342}==$/.test(signature) || Math.abs(now() - Number(time)) > 30000) {
            fail(401, 'ITZI_WINDOWS_PROOF_INVALID', 'The IIS connection proof is invalid or expired');
        }
        let trust, key;
        try {
            trust = readTrust();
            if (trust.version !== 1 || !/^[a-f0-9]{24}$/.test(trust.clientId)) throw Error();
            key = crypto.createPublicKey({ key: trust.publicKey, format: 'jwk' });
            if (key.asymmetricKeyType !== 'rsa' || key.asymmetricKeyDetails.modulusLength !== 2048) throw Error();
        } catch { fail(503, 'ITZI_WINDOWS_BRIDGE_CONFIGURATION', 'The IIS trust configuration is unavailable'); }
        if (trust.clientId !== clientId) fail(401, 'ITZI_WINDOWS_PROOF_INVALID', 'The IIS connection proof is invalid');
        const rawBody = req.itziRawBody || Buffer.alloc(0);
        const digest = crypto.createHash('sha256').update(rawBody).digest('hex');
        const canonical = ['ITZI-IIS-1', req.method, req.originalUrl, clientId, sid, time, nonce, digest, req.headers['idempotency-key'] || ''].join('\n');
        if (!crypto.verify('RSA-SHA256', Buffer.from(canonical, 'utf8'), key, Buffer.from(signature, 'base64'))) fail(401, 'ITZI_WINDOWS_PROOF_INVALID', 'The IIS connection proof is invalid');
        const instant = now();
        for (const [value, expires] of seen) if (expires < instant) seen.delete(value);
        if (seen.has(nonce)) fail(401, 'ITZI_WINDOWS_PROOF_REPLAY', 'The IIS request proof was already used');
        if (seen.size >= 10000) fail(429, 'ITZI_RATE_LIMITED', 'Retry later');
        seen.set(nonce, Number(time) + 30000);
        req.itziContext = await service.authenticateWindowsConnection(clientId, extraScope || (req.method === 'POST' ? 'intake:write' : 'intake:read'));
        if (extraScope) req.itziContext.connectionIdentityKey = crypto.createHash('sha256').update(clientId + '\n' + sid).digest('hex');
        // Connection SID is not a requester identity or a /me ownership binding.
    }).then(() => next(), next);
}
module.exports = { createWindowsConnectionGate, supported, extensionScope, defaultPublicFile };
