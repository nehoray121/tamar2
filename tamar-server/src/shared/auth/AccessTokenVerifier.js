const { authenticationError } = require('./authenticationErrors.js');
const { readVerifiedClaim } = require('./verifiedClaims.js');

let josePromise = null;
const loadJose = () => {
    josePromise ||= import('jose');
    return josePromise;
};

const extractBearerToken = ({ headers = {}, rawHeaders = [] }, maxLength) => {
    const authorizationCount = rawHeaders.reduce((count, value, index) => (
        index % 2 === 0 && String(value).toLowerCase() === 'authorization' ? count + 1 : count
    ), 0);
    if (authorizationCount > 1 || Array.isArray(headers.authorization)) throw authenticationError('INVALID_ACCESS_TOKEN', null, 'multiple_authorization_headers');
    const header = headers.authorization;
    if (!header) throw authenticationError('AUTHENTICATION_REQUIRED', null, 'missing_authorization');
    if (typeof header !== 'string' || !/^Bearer [^\s]+$/.test(header)) throw authenticationError('INVALID_ACCESS_TOKEN', null, 'malformed_authorization');
    const token = header.slice(7);
    if (!token || token.length > maxLength) throw authenticationError('INVALID_ACCESS_TOKEN', null, token ? 'oversized_token' : 'empty_token');
    return token;
};

class AccessTokenVerifier {
    constructor({
        authConfig,
        keyResolver,
        jwtVerifyImplementation,
        decodeProtectedHeaderImplementation,
        createRemoteJWKSetImplementation,
        joseLoader = loadJose
    }) {
        this.config = authConfig;
        this.keyResolver = keyResolver || null;
        this.jwtVerify = jwtVerifyImplementation || null;
        this.decodeProtectedHeader = decodeProtectedHeaderImplementation || null;
        this.createRemoteJWKSet = createRemoteJWKSetImplementation || null;
        this.joseLoader = joseLoader;
        this.initializationPromise = null;
    }

    async ensureJose() {
        if (this.keyResolver && this.jwtVerify && this.decodeProtectedHeader) return;

        this.initializationPromise ||= (async () => {
            const jose = await this.joseLoader();
            this.jwtVerify ||= jose.jwtVerify;
            this.decodeProtectedHeader ||= jose.decodeProtectedHeader;
            this.createRemoteJWKSet ||= jose.createRemoteJWKSet;
            this.keyResolver ||= this.createRemoteJWKSet(new URL(this.config.jwksUri), {
                timeoutDuration: 5000,
                cooldownDuration: 30000,
                cacheMaxAge: 600000
            });
        })();

        await this.initializationPromise;
    }

    extractFromHttpRequest(request) {
        return extractBearerToken(request, this.config.tokenMaxLength);
    }

    extractFromSocket(socket) {
        if (socket.handshake?.query?.token || socket.handshake?.query?.accessToken) throw authenticationError('INVALID_ACCESS_TOKEN', null, 'socket_query_token');
        if (this.config.mode === 'sharepoint') {
            // The gateway applies the REST credential contract to the Engine.IO HTTP handshake.
            return this.extractFromHttpRequest(socket.request);
        }
        const token = socket.handshake?.auth?.accessToken;
        if (typeof token !== 'string' || !token || /\s/.test(token) || token.length > this.config.tokenMaxLength) {
            throw authenticationError('AUTHENTICATION_REQUIRED', null, 'socket_token_missing_or_invalid');
        }
        return token;
    }

    async verify(token) {
        try {
            await this.ensureJose();
            const header = this.decodeProtectedHeader(token);
            if (!header.alg || !this.config.allowedAlgorithms.includes(header.alg) || header.alg === 'none' || header.alg.startsWith('HS')) {
                throw authenticationError('INVALID_ACCESS_TOKEN', null, 'disallowed_algorithm');
            }
            if (typeof header.kid !== 'string' || !header.kid || header.kid.length > 256) {
                throw authenticationError('INVALID_ACCESS_TOKEN', null, 'missing_or_invalid_key_id');
            }
            const result = await this.jwtVerify(token, this.keyResolver, {
                issuer: this.config.issuer,
                audience: this.config.audience,
                algorithms: this.config.allowedAlgorithms,
                clockTolerance: this.config.clockToleranceSeconds,
                requiredClaims: ['iss', 'aud', 'exp', 'iat'],
                ...(this.config.tokenType ? { typ: this.config.tokenType } : {})
            });
            // These timestamps also drive deletion revocation and socket
            // expiry. Reject NumericDates that cannot be represented there.
            const issuedAt = result.payload.iat;
            const expiresAt = result.payload.exp;
            if (!Number.isFinite(new Date(issuedAt * 1000).getTime())
                || !Number.isFinite(new Date(expiresAt * 1000).getTime())
                || expiresAt <= issuedAt
                || issuedAt > Date.now() / 1000 + this.config.clockToleranceSeconds) {
                throw authenticationError('INVALID_ACCESS_TOKEN', null, 'invalid_token_time');
            }
            // A signed token must also satisfy the approved API access-token
            // contract. Scope claims never grant Tamar roles or memberships.
            const requiredScopes = this.config.requiredScopes || [];
            if (requiredScopes.length) {
                const value = readVerifiedClaim(result.payload, this.config.scopeClaim);
                if (typeof value !== 'string' || !value
                    || !/^[\x21\x23-\x5B\x5D-\x7E]+(?: [\x21\x23-\x5B\x5D-\x7E]+)*$/.test(value)
                    || requiredScopes.some(scope => !value.split(' ').includes(scope))) {
                    throw authenticationError('INVALID_ACCESS_TOKEN', null, 'required_api_scope_missing');
                }
            }
            return { claims: result.payload, protectedHeader: result.protectedHeader };
        } catch (error) {
            if (error?.statusCode === 401) throw error;
            const safeReason = error?.code === 'ERR_JWT_EXPIRED' ? 'expired' : (error?.code || 'verification_failed');
            throw authenticationError('INVALID_ACCESS_TOKEN', error, safeReason);
        }
    }
}

module.exports = AccessTokenVerifier;
module.exports.extractBearerToken = extractBearerToken;
module.exports.loadJose = loadJose;
