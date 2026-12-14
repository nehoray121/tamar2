const { randomUUID } = require('node:crypto');
const AppError = require('../errors/AppError.js');
const { loadJose } = require('./AccessTokenVerifier.js');
const { authenticationError } = require('./authenticationErrors.js');
const { accessSessionKey } = require('./AccessSessionRevocation.js');

const provider = 'tamar-verified-personal-number';
const audience = 'tamar-browser-api';
const tokenType = 'tamar-personal-number-session+jwt';
const header = 'x-tamar-access-token';
const identifierPattern = /^[A-Za-z0-9]{1,32}(?![\s\S])/u;
const mode = 'verified_personal_number';
const isSessionIdentity = auth => auth?.provider === provider && auth.authenticationMode === mode;
const accountError = (statusCode, code, message) => new AppError({ statusCode, code, message });

function verifyPersonalNumber(value) {
    if (typeof value !== 'string' || !identifierPattern.test(value)) {
        throw authenticationError('IDENTITY_CLAIMS_INVALID', undefined, 'invalid_verified_personal_number');
    }
    return value;
}

function createPersonalNumberSessionService({ config, userRepository, authenticatedIdentityService, personalNumberService, now = Date.now }) {
    const { signingKey, ttlSeconds, maxSeconds } = config.personalNumberSession;
    const key = Buffer.from(signingKey, 'base64');
    const clock = () => Math.floor(now() / 1000);
    const readToken = value => {
        if (typeof value !== 'string' || !value) throw authenticationError('AUTHENTICATION_REQUIRED');
        if (value.length > config.tokenMaxLength || !/^[\w-]+\.[\w-]+\.[\w-]+$/u.test(value)) throw authenticationError();
        return value;
    };

    function mapSession(claims, token) {
        const auth = {
            provider, authenticationMode: mode, subject: claims.sub, sessionId: claims.sid, accountKey: claims.account,
            tokenIssuedAt: new Date(claims.iat * 1000), tokenExpiresAt: new Date(claims.exp * 1000),
            sessionExpiresAt: new Date(claims.end * 1000)
        };
        return { ...auth, sessionRevocationKey: accessSessionKey(auth, token) };
    }

    async function verify(value, { forLogout = false } = {}) {
        const token = readToken(value);
        let claims;
        try {
            const { compactVerify } = await loadJose();
            const { payload, protectedHeader } = await compactVerify(token, key, { algorithms: ['HS256'] });
            if (protectedHeader.typ !== tokenType) throw authenticationError();
            claims = JSON.parse(Buffer.from(payload).toString('utf8'));
        } catch {
            throw authenticationError();
        }
        const current = clock();
        if (claims?.iss !== provider || claims.aud !== audience ||
            typeof claims.sub !== 'string' || !/^[\da-f]{24}$/u.test(claims.sub) ||
            typeof claims.sid !== 'string' || !/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/u.test(claims.sid) ||
            typeof claims.account !== 'string' || !/^[\w-]{43}$/u.test(claims.account) ||
            ![claims.start, claims.iat, claims.exp, claims.end].every(Number.isSafeInteger) ||
            claims.start > claims.iat || claims.iat > current || claims.exp <= claims.iat ||
            claims.exp > claims.end || claims.end - claims.start > maxSeconds ||
            claims.exp - claims.iat > ttlSeconds) throw authenticationError();
        if (current >= claims.end || (!forLogout && current >= claims.exp)) {
            throw authenticationError('ACCESS_TOKEN_EXPIRED', undefined, 'expired');
        }
        return { auth: mapSession(claims, token), claims };
    }

    async function issue({ subject, accountKey, sessionId = randomUUID(), start = clock(), end = start + maxSeconds }) {
        const issued = clock();
        const expiry = Math.min(issued + ttlSeconds, end);
        if (issued >= expiry) throw authenticationError('ACCESS_TOKEN_EXPIRED');
        const { SignJWT } = await loadJose();
        const accessToken = await new SignJWT({ account: accountKey, sid: sessionId, start, end })
            .setProtectedHeader({ alg: 'HS256', typ: tokenType })
            .setIssuer(provider).setAudience(audience).setSubject(subject)
            .setIssuedAt(issued).setExpirationTime(expiry).sign(key);
        return { accessToken, expiresIn: expiry - issued, refreshable: expiry < end, actorId: subject };
    }

    async function loginWithPersonalNumber(personalNumber) {
        const number = verifyPersonalNumber(personalNumber);
        const user = await userRepository.findByPersonalNumber(number, { includeIdentityProtection: true });
        if (!user) throw accountError(403, 'USER_NOT_PROVISIONED', 'The authenticated user is not registered in Tamar');
        const auth = { provider, authenticationMode: mode, subject: String(user._id), accountKey: personalNumberService.sessionAccountKey(number) };
        const access = await authenticatedIdentityService.getAuthenticationState(auth);
        return { ...access, ...await issue(auth) };
    }

    async function renew(token, personalNumber) {
        const number = verifyPersonalNumber(personalNumber);
        const { auth, claims } = await verify(token);
        if (personalNumberService.sessionAccountKey(number) !== auth.accountKey) {
            throw accountError(403, 'ORGANIZATIONAL_IDENTITY_CHANGED', 'The current organizational identity differs from the Tamar session');
        }
        const access = await authenticatedIdentityService.getAuthenticationState(auth);
        return { ...access, ...await issue({ ...auth, start: claims.start, end: claims.end }) };
    }

    async function fromHttp(request, options) {
        const occurrences = request.rawHeaders?.filter((name, index) => index % 2 === 0 && name.toLowerCase() === header).length;
        if (occurrences > 1) throw authenticationError();
        return (await verify(request.headers[header], options)).auth;
    }

    async function fromSocket(socket) {
        return (await verify(socket.handshake?.auth?.accessToken)).auth;
    }

    return { loginWithPersonalNumber, renew, fromHttp, fromSocket };
}

module.exports = { createPersonalNumberSessionService, isSessionIdentity, provider };
