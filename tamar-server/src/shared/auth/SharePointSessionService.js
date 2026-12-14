const { createHmac, randomBytes, timingSafeEqual } = require('node:crypto');
const { accessSessionKey, consumeSharePointProof } = require('./AccessSessionRevocation.js');
const AppError = require('../errors/AppError.js');

const cookieName = '__Host-tamar-sharepoint';
const cookieOptions = { httpOnly: true, secure: true, sameSite: 'strict', path: '/' };
const sessionRequired = () => new AppError({
    statusCode: 401, code: 'SHAREPOINT_SESSION_REQUIRED', message: 'A valid Tamar SharePoint session is required'
});

function createSharePointSessionService({ config, signingKey, proofService, authenticatedIdentityService }) {
    const key = createHmac('sha256', signingKey)
        .update(JSON.stringify(['tamar-sharepoint-session-v1', config.origin, config.issuer, config.audience, config.providerKey]))
        .digest();
    const sign = payload => createHmac('sha256', key).update(payload).digest();
    const assertOrigin = (request, required) => {
        const origin = request.headers?.origin;
        if (origin !== config.origin && (required || origin !== undefined)) {
            throw new AppError({ statusCode: 403, code: 'SHAREPOINT_ORIGIN_DENIED', message: 'SharePoint session origin is not allowed' });
        }
    };
    const readSession = request => {
        const values = (request.headers?.cookie || '').split(';').map(part => part.trim())
            .filter(part => part.startsWith(cookieName + '='));
        if (values.length !== 1) throw sessionRequired();
        const token = values[0].slice(cookieName.length + 1);
        if (token.length > 3800 || !/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{43}$/u.test(token)) throw sessionRequired();
        const [encoded, signature] = token.split('.');
        if (!timingSafeEqual(sign(encoded), Buffer.from(signature, 'base64url'))) throw sessionRequired();
        const session = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8'));
        if (session.exp <= Date.now()) throw sessionRequired();
        const { id, exp, iat, ...identity } = session;
        return Object.freeze({
            ...identity,
            authenticationMode: 'sharepoint_session',
            tokenIssuedAt: new Date(iat),
            tokenExpiresAt: new Date(exp),
            sessionRevocationKey: accessSessionKey({ ...identity, sessionId: id }, token)
        });
    };
    return {
        fromHttp(request) {
            assertOrigin(request, !['GET', 'HEAD'].includes(request.method));
            return readSession(request);
        },
        fromSocket(socket) {
            assertOrigin(socket.request, socket.request.headers?.upgrade?.toLowerCase() === 'websocket');
            return readSession(socket.request);
        },
        async exchange(request, response) {
            assertOrigin(request, true);
            const { identity, id, expiresAt } = await proofService.verify(request.body?.proof);
            authenticatedIdentityService.assertClaimedPersonalNumber(identity, request.body?.personalNumber);
            const iat = Date.now();
            const maxAge = config.sessionTtlSeconds * 1000;
            const encoded = Buffer.from(JSON.stringify({
                provider: identity.provider, subject: identity.subject, issuer: identity.issuer,
                personalNumber: identity.personalNumber, displayName: identity.displayName,
                id: randomBytes(32).toString('hex'), iat, exp: iat + maxAge
            })).toString('base64url');
            const token = encoded + '.' + sign(encoded).toString('base64url');
            if (token.length > 3800) throw sessionRequired();
            await consumeSharePointProof({ issuer: identity.issuer, id, expiresAt });
            // Use the assertion's original time to enforce deleted-user policy.
            const state = await authenticatedIdentityService.getAuthenticationState(identity);
            let previous;
            try { previous = readSession(request); } catch (error) {
                if (error.code !== 'SHAREPOINT_SESSION_REQUIRED') throw error;
            }
            if (previous) await authenticatedIdentityService.logout(previous);
            response.cookie(cookieName, token, { ...cookieOptions, maxAge });
            return { ...state, authenticationMode: 'sharepoint_session' };
        },
        clearCookie(response) { response.clearCookie(cookieName, cookieOptions); }
    };
}

module.exports = createSharePointSessionService;
