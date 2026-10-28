const { createHash } = require('node:crypto');
const { fail, fingerprint } = require('./validation.js');
const User = require('../users/models/User.js');
const DeletedUserIdentity = require('../users/models/DeletedUserIdentity.js');
const identityKey = (issuer, subject) => createHash('sha256').update(JSON.stringify([issuer, subject])).digest('hex');
const authorityFingerprint = config => fingerprint({ issuer: config?.issuer, audience: config?.audience,
    providerKey: config?.providerKey, allowedAlgorithms: config?.allowedAlgorithms || ['RS256', 'PS256', 'ES256'],
    jwksUri: config?.jwksUri || null, jwks: config?.jwks || null });
class ExternalUserIdentityVerifier {
    constructor(config) { this.config = config; }
    async verify(token, client, { session, professional = false, includeDisplayName = false } = {}) {
        const config = this.config;
        if (!config) fail(503, 'ITZI_IDENTITY_NOT_CONFIGURED', 'External user identity is not configured');
        if (typeof token !== 'string' || !token || token.length > 16384 || /\s/.test(token)) fail(401, 'ITZI_USER_IDENTITY_REQUIRED', 'A verified person access token is required');
        let claims;
        try {
            const jose = await import('jose');
            const header = jose.decodeProtectedHeader(token);
            const algorithms = config.allowedAlgorithms || ['RS256', 'PS256', 'ES256'];
            if (!algorithms.includes(header.alg) || !['RS256', 'RS384', 'RS512', 'PS256', 'PS384', 'PS512', 'ES256', 'ES384', 'ES512'].includes(header.alg)) throw new Error('algorithm');
            this.keys ||= config.jwks ? jose.createLocalJWKSet(config.jwks) : jose.createRemoteJWKSet(new URL(config.jwksUri), { timeoutDuration: 5000, cacheMaxAge: 60000 });
            ({ payload: claims } = await jose.jwtVerify(token, this.keys, {
                issuer: config.issuer, audience: config.audience, algorithms,
                clockTolerance: config.clockToleranceSeconds ?? 0, requiredClaims: ['iss', 'aud', 'exp', 'iat', 'sub']
            }));
            if (typeof claims.sub !== 'string' || !claims.sub.trim() || claims.sub.length > 256 || typeof claims.scope !== 'string' || !claims.scope.split(' ').includes(professional ? 'itzi:professional' : 'itzi:self') || !Number.isFinite(claims.iat) || claims.iat > Date.now() / 1000 + (config.clockToleranceSeconds ?? 0) || claims.exp <= claims.iat) throw new Error('claims');
            if (professional && (typeof claims.name !== 'string' || !claims.name.trim() || claims.name.length > 200 || /[\u0000-\u001f\u007f]/.test(claims.name)
                || !Array.isArray(claims.itzi_environment_ids) || !claims.itzi_environment_ids.length || claims.itzi_environment_ids.length > 100
                || claims.itzi_environment_ids.some(value => typeof value !== 'string' || !/^[a-fA-F0-9]{24}$/.test(value)))) throw new Error('professional claims');
            if (professional && claims.name.normalize('NFKC').trim().length > 200) throw new Error('professional name');
        } catch { fail(401, 'INVALID_ITZI_USER_TOKEN', 'The person access token is invalid or expired'); }
        const key = identityKey(claims.iss, claims.sub);
        const provider = config.providerKey;
        const identity = { key, issuer: claims.iss, subject: claims.sub, provider, issuedAt: new Date(claims.iat * 1000), expiresAt: new Date(claims.exp * 1000) };
        const user = await this.assertCurrent(identity, client, { session });
        return { key, issuer: claims.iss, subject: claims.sub, provider, ...(user ? { userId: user._id } : {}),
            ...(!professional && includeDisplayName && typeof claims.name === 'string' && claims.name.trim() && claims.name.length <= 200 && !/[\u0000-\u001f\u007f]/.test(claims.name) ? { displayName: claims.name.normalize('NFKC').trim() } : {}),
            ...(professional ? { professional: true, authorityFingerprint: authorityFingerprint(config), displayName: claims.name.normalize('NFKC').trim(), environmentIds: [...new Set(claims.itzi_environment_ids.map(value => value.toLowerCase()))], issuedAt: identity.issuedAt, expiresAt: identity.expiresAt } : {}) };
    }
    async assertCurrent(identity, client, { session } = {}) {
        const { key, provider, subject } = identity;
        const issuedAt = new Date(identity.issuedAt).getTime();
        const expiresAt = new Date(identity.expiresAt).getTime();
        if (!Number.isFinite(issuedAt) || !Number.isFinite(expiresAt) || expiresAt <= Date.now()
            || client.revokedIdentityKeys?.includes(key) || (client.identityNotBefore && issuedAt <= new Date(client.identityNotBefore).getTime())) fail(403, 'ITZI_IDENTITY_REVOKED', 'The person no longer has access');
        const user = await User.findOne({ 'externalIdentity.provider': provider, 'externalIdentity.subject': subject }).select('_id isActive').session(session || null).lean();
        if (user && !user.isActive) fail(403, 'ITZI_IDENTITY_REVOKED', 'The person no longer has access');
        // Deletion cutoff uses the same provider+subject tombstone as Tamar authentication.
        const revocationKey = require('../../shared/auth/DeletedIdentityRevocation.js').externalRevocationKey;
        if (revocationKey) {
            const tombstone = await DeletedUserIdentity.findById(revocationKey({ provider, subject })).session(session || null).lean();
            if (tombstone && issuedAt <= new Date(tombstone.revokedBefore).getTime()) fail(403, 'ITZI_IDENTITY_REVOKED', 'The person no longer has access');
        }
        return user;
    }
}
module.exports = ExternalUserIdentityVerifier;
module.exports.identityKey = identityKey;
module.exports.authorityFingerprint = authorityFingerprint;
