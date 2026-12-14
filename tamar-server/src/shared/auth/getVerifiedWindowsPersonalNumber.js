const { timingSafeEqual } = require('node:crypto');
const AppError = require('../errors/AppError.js');

const domainName = /^[a-z0-9][a-z0-9-]{0,14}$/i;
const accountName = /^([A-Za-z0-9][A-Za-z0-9-]{0,14})\\([A-Za-z0-9]{1,32})(?![\s\S])/;
const iisnodePipe = /^\\\\\.\\pipe\\[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const proofValue = /^[a-f0-9]{64}$/;
const trustedSockets = new WeakMap();

function createIisWindowsIdentityListener({ pipe, iisnodeVersion, domain, key }) {
    if (process.platform !== 'win32' || !iisnodeVersion || !iisnodePipe.test(pipe)) {
        throw new Error('Verified Windows sign-in requires the named pipe inherited from iisnode');
    }
    if (!domainName.test(domain || '')) {
        throw new Error('TAMAR_WINDOWS_AUTH_DOMAIN must be the Windows domain name used before the backslash');
    }
    if (!proofValue.test(key || '')) {
        throw new Error('TAMAR_IIS_IDENTITY_KEY must be a 32-byte secret in lowercase hexadecimal');
    }

    const trust = { domain: domain.toUpperCase(), key: Buffer.from(key, 'hex') };
    return {
        pipe,
        attachTo(server) {
            server.on('connection', socket => {
                if (server.address() === pipe) trustedSockets.set(socket, trust);
            });
        }
    };
}

function singleHeader(req, name) {
    const values = req.headersDistinct[name];
    return values?.length === 1 ? values[0] : undefined;
}

async function getVerifiedWindowsPersonalNumber(req) {
    const trust = trustedSockets.get(req.socket);
    if (!trust) {
        throw new AppError({
            statusCode: 503,
            code: 'ORGANIZATIONAL_IDENTITY_NOT_CONFIGURED',
            message: 'Organizational sign-in is not configured'
        });
    }

    // iisnode appends promoted server variables to the original HTTP headers.
    // IIS must reject client copies of the reserved headers before injecting its proof.
    const proof = singleHeader(req, 'x-tamar-iis-identity-key');
    if (!proof || !proofValue.test(proof) || !timingSafeEqual(Buffer.from(proof, 'hex'), trust.key)) return null;

    const authUser = singleHeader(req, 'x-iisnode-auth_user');
    const logonUser = singleHeader(req, 'x-iisnode-logon_user');
    const authType = singleHeader(req, 'x-iisnode-auth_type');
    if (!authUser || !logonUser || authUser.toUpperCase() !== logonUser.toUpperCase()
        || !/^(Negotiate|Kerberos|NTLM)$/i.test(authType || '')) return null;

    const account = accountName.exec(authUser);
    return account && account[1].toUpperCase() === trust.domain ? account[2] : null;
}

module.exports = getVerifiedWindowsPersonalNumber;
module.exports.createIisWindowsIdentityListener = createIisWindowsIdentityListener;
