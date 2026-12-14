const { createHmac, randomUUID } = require('node:crypto');
const { loadJose } = require('./AccessTokenVerifier.js');
const AppError = require('../errors/AppError.js');
const { accessSessionKey, assertAccessSessionCurrent } = require('./AccessSessionRevocation.js');

const name = '__Host-tamar-windows';
const options = { httpOnly: true, secure: true, sameSite: 'strict', path: '/' };
const audience = 'tamar-windows-browser';
const type = 'tamar-windows-session+jwt';
const authError = code => new AppError({ statusCode: 401, code, message: 'A valid Tamar Windows session is required' });

function createWindowsSessionService({ config, signingKey, identityService, now = Date.now }) {
    const issuer = 'tamar-windows:' + config.domain;
    const key = createHmac('sha256', signingKey).update(issuer + '\n' + audience).digest();
    const clock = () => Math.floor(now() / 1000);
    const assertBoundary = () => {
        if (!config.trustBoundaryVerified) throw new AppError({
            statusCode: 503, code: 'WINDOWS_TRUST_BOUNDARY_UNVERIFIED',
            message: 'The Windows identity boundary must be verified before enabling Tamar sessions'
        });
    };
    const tokenFrom = request => {
        const matches = (request.headers.cookie || '').split(';').map(item => item.trim())
            .filter(item => item.startsWith(name + '='));
        if (!matches.length) return null;
        const token = matches[0].slice(name.length + 1);
        if (matches.length !== 1 || !token || token.length > 2048) throw authError('WINDOWS_SESSION_INVALID');
        return token;
    };
    const sessionIdentity = (identity, session, token) => Object.freeze({
        ...identity,
        sessionId: session.jti,
        tokenExpiresAt: new Date(session.exp * 1000),
        sessionExpiresAt: new Date(session.deadline * 1000),
        sessionRevocationKey: accessSessionKey({
            provider: identity.provider, subject: identity.subject, sessionId: session.jti
        }, token)
    });
    async function verify(token, identity, allowRefresh) {
        let session;
        try {
            const { compactVerify } = await loadJose();
            const { payload, protectedHeader } = await compactVerify(token, key, { algorithms: ['HS256'] });
            if (protectedHeader.typ !== type) throw authError('WINDOWS_SESSION_INVALID');
            session = JSON.parse(Buffer.from(payload).toString('utf8'));
        } catch {
            throw authError('WINDOWS_SESSION_INVALID');
        }
        const current = clock();
        if (session?.iss !== issuer || session.aud !== audience
            || session.sub !== identity.sid || session.number !== identity.personalNumber
            || !/^[a-f0-9-]{36}$/.test(session.jti)
            || !['started', 'iat', 'exp', 'deadline'].every(key => Number.isSafeInteger(session[key]))
            || session.started > session.iat || session.iat > current || session.exp <= session.iat
            || session.exp > session.deadline || session.deadline - session.started !== config.sessionMaxSeconds
            || session.exp - session.iat > config.tokenTtlSeconds) throw authError('WINDOWS_SESSION_INVALID');
        if (current >= session.deadline || (!allowRefresh && current >= session.exp)) {
            throw authError('WINDOWS_SESSION_EXPIRED');
        }
        const auth = sessionIdentity(identity, session, token);
        await assertAccessSessionCurrent(auth);
        return { session, auth };
    }
    return {
        async checkBoundary(request) {
            if (config.trustBoundaryVerified) throw new AppError({
                statusCode: 404, code: 'NOT_FOUND', message: 'The endpoint is unavailable'
            });
            await identityService.fromHttp(request);
        },
        async fromHttp(request, { allowRefresh = false } = {}) {
            assertBoundary();
            const identity = await identityService.fromHttp(request);
            const token = tokenFrom(request);
            if (!token) throw authError('WINDOWS_SESSION_REQUIRED');
            return (await verify(token, identity, allowRefresh)).auth;
        },
        async exchange(request, response, getState) {
            assertBoundary();
            const identity = await identityService.fromHttp(request);
            const current = clock();
            const token = tokenFrom(request);
            const existing = token && await verify(token, identity, true);
            const data = await getState(existing?.auth || identity);
            if (data.reason === 'USER_NOT_PROVISIONED') return data;
            if (!existing || existing.session.exp - current <= Math.min(60, config.tokenTtlSeconds / 4)) {
                const started = existing?.session.started ?? current;
                const jti = existing?.session.jti ?? randomUUID();
                const deadline = started + config.sessionMaxSeconds;
                const exp = Math.min(current + config.tokenTtlSeconds, deadline);
                if (exp <= clock()) throw authError('WINDOWS_SESSION_EXPIRED');
                const { SignJWT } = await loadJose();
                const jwt = await new SignJWT({ started, deadline, number: identity.personalNumber })
                    .setProtectedHeader({ alg: 'HS256', typ: type }).setIssuer(issuer).setAudience(audience)
                    .setSubject(identity.sid).setJti(jti).setIssuedAt(current).setExpirationTime(exp).sign(key);
                await assertAccessSessionCurrent(sessionIdentity(identity, { jti, exp, deadline }, jwt));
                response.cookie(name, jwt, { ...options, maxAge: (deadline - clock()) * 1000 });
            }
            return data;
        },
        clearCookie(response) { response.clearCookie(name, options); }
    };
}

module.exports = createWindowsSessionService;
