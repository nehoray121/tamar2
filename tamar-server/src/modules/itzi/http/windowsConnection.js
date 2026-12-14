const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const AppError = require('../../../shared/errors/AppError.js');
const { isSid } = require('../windowsDirectory.js');
const { fail } = require('../validation.js');
const { scopeFor, redactRequestLogPath } = require('./windowsContract.js');
const { createWindowsProofReplay, proofWindowMs } = require('./windowsProofReplay.js');
const defaultPublicFile = path.resolve(__dirname, '../../../../itzi-iis-public.json');
const supported = (method, url) => Boolean(scopeFor({}, method, url));
const extensionScope = (method, url) => supported(method, url) ? null : scopeFor({ supportV22Enabled: true }, method, url);
const missingProofHeader = () => new AppError({
    statusCode: 401, code: 'ITZI_WINDOWS_REQUIRED', message: 'A verified IIS Windows connection is required'
});
function header(request, name, required = true) {
    const values = request.headersDistinct[name];
    if (!required && values === undefined) return undefined;
    if (values?.length !== 1 || !values[0]) throw missingProofHeader();
    return values[0];
}
function createWindowsConnectionGate(service, { readTrust = () => JSON.parse(fs.readFileSync(defaultPublicFile, 'utf8')), now = Date.now,
    nonceDirectory = service.config.windowsNonceDirectory, useIisIdentity = false, nativeOptions } = {}) {
    // Selecting native IIS is exclusive. An invalid native profile cannot fall
    // through to the legacy transport.
    if (useIisIdentity || service.config.iisNativeProfile !== undefined) {
        const native = require('./iisNativeConnection.js').createIisNativeGate(service, nativeOptions);
        return (req, res, next) => {
            redactRequestLogPath(req, res);
            req.itziUsesIisIdentity = true;
            return native(req, res, next);
        };
    }
    const reserveProof = createWindowsProofReplay(nonceDirectory, now);
    return (req, res, next) => Promise.resolve().then(async () => {
        redactRequestLogPath(req, res);
        require('../config.js').assertEnabled(service.config);
        req.itziAuthStage = 'iis_transport';
        const address = req.socket.remoteAddress;
        if (address !== undefined && !/^(?:::1|(?:::ffff:)?127(?:\.[0-9]{1,3}){3})$/i.test(address)) {
            fail(401, 'ITZI_WINDOWS_REQUIRED', 'Use the IIS Windows integration address');
        }
        req.itziAuthStage = 'unexpected_credential';
        const authorization = header(req, 'authorization', false);
        if (Object.hasOwn(req.headers, 'x-itzi-user-token')
            || (authorization !== undefined && !/^(?:NTLM|Negotiate)[ \t]+[A-Za-z0-9+/]+={0,2}$/i.test(authorization))) {
            fail(401, 'ITZI_WINDOWS_REQUIRED', 'Use the IIS Windows integration address');
        }
        // IIS may forward its Windows negotiation header. Only the signed
        // request proof below authenticates this request to Node.
        req.itziAuthStage = 'proof_headers';
        const clientId = header(req, 'x-tamar-iis-client');
        const sid = header(req, 'x-tamar-iis-sid');
        const time = header(req, 'x-tamar-iis-time');
        const nonce = header(req, 'x-tamar-iis-nonce');
        const signature = header(req, 'x-tamar-iis-signature');
        req.itziAuthStage = 'proof_format_or_age';
        if (!/^[a-f0-9]{24}$/.test(clientId) || !isSid(sid) || !/^\d{13}$/.test(time) ||
            !/^[a-f0-9]{32}$/.test(nonce) || !/^[A-Za-z0-9+/]{342}==$/.test(signature) || Math.abs(now() - Number(time)) > proofWindowMs) {
            fail(401, 'ITZI_WINDOWS_PROOF_INVALID', 'The IIS connection proof is invalid or expired');
        }
        req.itziAuthStage = 'trust_configuration';
        let trust, key;
        try {
            trust = readTrust();
            if (trust.version !== 1 || !/^[a-f0-9]{24}$/.test(trust.clientId)) throw Error();
            key = crypto.createPublicKey({ key: trust.publicKey, format: 'jwk' });
            if (key.asymmetricKeyType !== 'rsa' || key.asymmetricKeyDetails.modulusLength !== 2048) throw Error();
        } catch { fail(503, 'ITZI_WINDOWS_BRIDGE_CONFIGURATION', 'The IIS trust configuration is unavailable'); }
        req.itziAuthStage = 'proof_signature';
        if (trust.clientId !== clientId) fail(401, 'ITZI_WINDOWS_PROOF_INVALID', 'The IIS connection proof is invalid');
        const rawBody = req.itziRawBody || Buffer.alloc(0);
        const digest = crypto.createHash('sha256').update(rawBody).digest('hex');
        const canonical = ['ITZI-IIS-1', req.method, req.originalUrl, clientId, sid, time, nonce, digest, req.headers['idempotency-key'] || ''].join('\n');
        if (!crypto.verify('RSA-SHA256', Buffer.from(canonical, 'utf8'), key, Buffer.from(signature, 'base64'))) fail(401, 'ITZI_WINDOWS_PROOF_INVALID', 'The IIS connection proof is invalid');
        req.itziAuthStage = 'proof_replay';
        await reserveProof(clientId, nonce, Number(time));
        const ownerKey = crypto.createHash('sha256').update(clientId + '\n' + sid).digest('hex');
        req.itziAuthStage = 'route_scope';
        const scope = scopeFor(service.config, req.method, req.originalUrl);
        if (!scope) fail(404, 'NOT_IMPLEMENTED', 'This integration endpoint is not enabled');
        req.itziAuthStage = 'connection_authorization';
        req.itziContext = await service.authenticateWindowsConnection(clientId, scope);
        if (req.itziContext.client.revokedIdentityKeys?.includes(ownerKey)) fail(403, 'ITZI_IDENTITY_REVOKED', 'The Windows account is revoked for this connection');
        Object.assign(req.itziContext, { windowsSid: sid, windowsOwnerKey: ownerKey, connectionIdentityKey: ownerKey });
        delete req.itziAuthStage;
    }).then(() => next(), next);
}
module.exports = { createWindowsConnectionGate, supported, extensionScope, defaultPublicFile };
