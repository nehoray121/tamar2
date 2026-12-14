const { timingSafeEqual } = require('node:crypto');
const AppError = require('../errors/AppError.js');
const { requireIisPipe } = require('./windowsTransport.js');

// Only the listener's trust settings are shared. Never cache a Windows account
// on the server or the pipe: iisnode can reuse a connection for another user.
const listeners = new WeakMap();
const proofPattern = /^[a-f0-9]{64}$/;
const domainPattern = /^(?:[a-z0-9][a-z0-9-]{0,14}|(?=.{1,253}$)[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+)$/i;
const logonPattern = /^([^\\,]+)\\[^\\,]+$/;

function createIisLoginListener(runtime, extract = require('./getVerifiedWindowsPersonalNumber.js')) {
    const { pipe, iisnodeVersion, domain, loginDomain = domain, key } = runtime;
    requireIisPipe(pipe);
    if (!/^\\\\\.\\pipe\\[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(pipe) || !iisnodeVersion?.trim()) {
        throw new Error('Windows sign-in requires the inherited iisnode listener');
    }
    if (!domainPattern.test(loginDomain || '') || !proofPattern.test(key || '')) {
        throw new Error('Check TAMAR_LOGIN_WINDOWS_AUTH_DOMAIN (or TAMAR_WINDOWS_AUTH_DOMAIN) and TAMAR_IIS_IDENTITY_KEY');
    }
    if (typeof extract !== 'function') throw new Error('A Windows personal number extractor is required');
    // Older deployments also register their own socket checks. Retain those
    // checks for all callers, including the existing independent IT-Zi gate.
    const legacy = extract.createIisWindowsIdentityListener?.(runtime);
    return {
        pipe,
        attachTo(server) {
            legacy?.attachTo(server);
            listeners.set(server, { pipe, domain: loginDomain.toUpperCase(), proof: Buffer.from(key, 'hex'), extract });
        }
    };
}

function single(req, name) {
    const values = req.headersDistinct[name];
    return values?.length === 1 && values[0] === req.headers[name] ? values[0] : undefined;
}

async function readWindowsLogin(req) {
    const server = req.socket.server;
    const trust = listeners.get(server);
    if (!trust || server.address() !== trust.pipe || req.socket.remoteAddress !== undefined || req.socket.localAddress !== undefined) {
        throw new AppError({ statusCode: 503, code: 'ORGANIZATIONAL_IDENTITY_NOT_CONFIGURED',
            message: 'Windows login requires the configured iisnode listener' });
    }
    const proof = single(req, 'x-tamar-iis-identity-key');
    if (!proofPattern.test(proof || '') || !timingSafeEqual(Buffer.from(proof, 'hex'), trust.proof)) {
        throw new AppError({ statusCode: 401, code: 'ORGANIZATIONAL_IIS_PROOF_INVALID',
            message: 'The IIS request proof is missing or invalid' });
    }

    // LOGON_USER is the Windows account IIS mapped for this request. AUTH_USER
    // may describe the identity before mapping, so it is not an identity input here.
    const logon = single(req, 'x-iisnode-logon_user');
    const match = logonPattern.exec(logon || '');
    if (!match) {
        throw new AppError({ statusCode: 401, code: 'ORGANIZATIONAL_IIS_LOGON_USER_INVALID',
            message: 'The IIS Windows account is missing or invalid' });
    }
    if (match[1].toUpperCase() !== trust.domain) {
        throw new AppError({ statusCode: 403, code: 'ORGANIZATIONAL_IIS_DOMAIN_DENIED',
            message: 'The IIS Windows account is outside the configured login domain' });
    }
    const type = single(req, 'x-iisnode-auth_type');
    if (req.headersDistinct['x-iisnode-auth_type'] !== undefined
        && (type === undefined || (type && !/^(Negotiate|Kerberos|NTLM)$/i.test(type)))) {
        throw new AppError({ statusCode: 401, code: 'ORGANIZATIONAL_IIS_AUTH_TYPE_INVALID',
            message: 'The IIS authentication type is invalid' });
    }
    const getVerifiedWindowsPersonalNumber = trust.extract;
    let personalNumber;
    try {
        personalNumber = await getVerifiedWindowsPersonalNumber(req);
    } catch {
        throw new AppError({ statusCode: 503, code: 'ORGANIZATIONAL_IDENTITY_UNAVAILABLE',
            message: 'Organizational identity verification is unavailable' });
    }
    // The older bundled extractor can read AUTH_USER. Keep it bound to LOGON_USER.
    if (getVerifiedWindowsPersonalNumber.createIisWindowsIdentityListener
        && (typeof personalNumber !== 'string' || !logon.endsWith('\\' + personalNumber))) {
        throw new AppError({ statusCode: 401, code: 'ORGANIZATIONAL_IIS_EXTRACTOR_REJECTED',
            message: 'The extractor did not return the verified Windows account identifier' });
    }
    return personalNumber;
}

module.exports = { createIisLoginListener, readWindowsLogin };
