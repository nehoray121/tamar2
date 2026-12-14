const { createPublicKey } = require('node:crypto');
const { readFileSync } = require('node:fs');
const AccessTokenVerifier = require('./AccessTokenVerifier.js');
const IdentityClaimsMapper = require('./IdentityClaimsMapper.js');
const AppError = require('../errors/AppError.js');

const invalid = (message) => new AppError({ statusCode: 401, code: 'SHAREPOINT_PROOF_INVALID', message });

// Formats are selected by server configuration. The browser cannot select
// a verifier or nominate the bytes used as the subject or personal number.
function createSharePointProofService({ config, personalNumberService, tokenMaxLength }) {
    if (config.format !== 'jwt') throw new Error('Unsupported SharePoint proof format');
    const pem = readFileSync(config.publicKeyPath, 'utf8');
    if (/PRIVATE KEY/u.test(pem)) throw new Error('SharePoint verification requires a public key');
    const key = createPublicKey(pem);
    if (key.asymmetricKeyType !== 'rsa' || key.asymmetricKeyDetails.modulusLength < 2048) {
        throw new Error('SharePoint RS256 requires an RSA public key of at least 2048 bits');
    }
    const verifier = new AccessTokenVerifier({
        authConfig: { ...config, clockToleranceSeconds: 0, tokenMaxLength },
        keyResolver: header => {
            if (header.kid !== config.keyId) throw invalid('Unrecognized SharePoint signing key');
            return key;
        }
    });
    const mapper = new IdentityClaimsMapper({ authConfig: config, personalNumberService });

    return {
        async verify(proof) {
            if (typeof proof !== 'string' || !proof || proof.length > tokenMaxLength || /\s/u.test(proof)) {
                throw invalid('A compact SharePoint proof is required');
            }
            const { claims } = await verifier.verify(proof);
            const now = Math.floor(Date.now() / 1000);
            if (!Number.isSafeInteger(claims.iat) || !Number.isSafeInteger(claims.exp)
                || claims.exp - claims.iat > config.maxLifetimeSeconds || now - claims.iat > config.maxLifetimeSeconds
                || typeof claims.jti !== 'string' || !/^[A-Za-z0-9._~-]{1,200}$/u.test(claims.jti)) {
                throw invalid('SharePoint proof requires a short lifetime and a unique signed jti');
            }
            return { identity: mapper.mapVerifiedClaims(claims), id: claims.jti, expiresAt: new Date(claims.exp * 1000 + 60000) };
        }
    };
}

module.exports = createSharePointProofService;
