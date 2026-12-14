const AppError = require('../errors/AppError.js');

const invalidWindowsIdentity = () => new AppError({
    statusCode: 401, code: 'WINDOWS_AUTHENTICATION_REQUIRED',
    message: 'An authenticated IIS Windows request is required'
});

function singleHeader(request, name, { required = false, invalid = invalidWindowsIdentity } = {}) {
    const value = request.headers[name];
    let count = 0;
    const raw = request.rawHeaders || [];
    for (let i = 0; i < raw.length; i += 2) {
        if (raw[i].toLowerCase() === name) count++;
    }
    if (count > 1 || (required && (count !== 1 || !value))
        || (value !== undefined && typeof value !== 'string')) throw invalid();
    return value;
}

const validSid = value => typeof value === 'string'
    && /^S-1-5-21-(?:0|[1-9][0-9]{0,9})(?:-(?:0|[1-9][0-9]{0,9})){3}$/.test(value)
    && value.split('-').slice(4).every(part => Number(part) <= 0xffffffff);

function readPromotedIdentity(request, claims, allowedDomain) {
    const logonUser = singleHeader(request, 'x-iisnode-logon_user') || '';
    const authUser = singleHeader(request, 'x-iisnode-auth_user') || '';
    const nativeAuth = singleHeader(request, 'x-iisnode-auth_type') || '';
    const account = logonUser || authUser;
    const match = /^([A-Za-z0-9][A-Za-z0-9-]{0,14})\\([A-Za-z0-9]{1,32})(?![\s\S])/.exec(account);
    if (!match || match[1].toUpperCase() !== allowedDomain
        || (logonUser && authUser && logonUser.toUpperCase() !== authUser.toUpperCase())
        || typeof claims.account !== 'string' || account.toUpperCase() !== claims.account.toUpperCase()
        || !/^(Negotiate|Kerberos|NTLM)$/i.test(nativeAuth)
        || typeof claims.nativeAuth !== 'string' || nativeAuth.toUpperCase() !== claims.nativeAuth.toUpperCase()
        || !['Kerberos', 'NTLM'].includes(claims.authenticationType)
        || (nativeAuth.toUpperCase() !== 'NEGOTIATE' && nativeAuth.toUpperCase() !== claims.authenticationType.toUpperCase())
        || !validSid(claims.sid)) throw invalidWindowsIdentity();
    return { domain: match[1].toUpperCase(), samAccountName: match[2], personalNumber: match[2], sid: claims.sid };
}

module.exports = { invalidWindowsIdentity, singleHeader, validSid, readPromotedIdentity };
