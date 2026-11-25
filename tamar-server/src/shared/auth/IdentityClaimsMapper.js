const { identityError } = require('./authenticationErrors.js');
const { readVerifiedClaim: readClaim } = require('./verifiedClaims.js');

const normalizeOptionalText = (value, maxLength) => {
    if (typeof value !== 'string') return undefined;
    const normalized = value.normalize('NFKC').trim();
    if (!normalized || normalized.length > maxLength || /[\u0000-\u001F\u007F]/u.test(normalized)) return undefined;
    return normalized;
};

class IdentityClaimsMapper {
    constructor({ authConfig, personalNumberService }) {
        this.config = authConfig;
        this.personalNumberService = personalNumberService;
    }

    mapVerifiedClaims(claims, token) {
        // Provider subject identifiers are opaque and case sensitive. Do not
        // coerce or Unicode-normalize distinct identities into one binding.
        const subject = readClaim(claims, this.config.subjectClaim);
        if (typeof subject !== 'string' || !subject || subject.length > 256
            || subject !== subject.trim() || /[\u0000-\u001F\u007F]/u.test(subject)) {
            throw identityError('IDENTITY_CLAIMS_INVALID', 'The verified identity is missing a valid stable subject', 401);
        }
        const rawPersonalNumber = readClaim(claims, this.config.personalNumberClaim);
        if (rawPersonalNumber === undefined || rawPersonalNumber === null || rawPersonalNumber === '') {
            throw identityError('PERSONAL_NUMBER_CLAIM_MISSING', 'The verified identity is missing the configured personal-number claim', 401);
        }
        const personalNumber = this.personalNumberService.normalize(rawPersonalNumber);
        const displayName = normalizeOptionalText(readClaim(claims, this.config.displayNameClaim), 200);
        if (!displayName) throw identityError('IDENTITY_CLAIMS_INVALID', 'The verified identity is missing the configured display-name claim', 401);
        const email = this.config.emailClaim ? normalizeOptionalText(readClaim(claims, this.config.emailClaim), 320)?.toLowerCase() : undefined;
        const issuedAt = Number(claims.iat);
        const expiresAt = Number(claims.exp);
        const sessionStartedAt = this.config.runtimeMode === 'local-personal-number' && Number.isFinite(claims.auth_time)
            ? new Date(claims.auth_time * 1000) : undefined;
        if (sessionStartedAt && !Number.isFinite(sessionStartedAt.getTime())) throw identityError('IDENTITY_CLAIMS_INVALID', 'Invalid session start', 401);
        const sessionId = this.config.runtimeMode === 'local-personal-number' && typeof claims.sid === 'string' && /^[a-f0-9]{64}$/.test(claims.sid) ? claims.sid : undefined;
        return Object.freeze({
            issuer: String(claims.iss),
            provider: this.config.providerKey,
            subject,
            personalNumber,
            displayName,
            email,
            tokenIssuedAt: Number.isFinite(issuedAt) ? new Date(issuedAt * 1000) : undefined,
            sessionStartedAt,
            ...(token ? { sessionRevocationKey: require('./AccessSessionRevocation.js').accessSessionKey({ provider: this.config.providerKey, subject, sessionStartedAt, sessionId }, token) } : {}),
            tokenExpiresAt: Number.isFinite(expiresAt) ? new Date(expiresAt * 1000) : undefined
        });
    }
}

module.exports = IdentityClaimsMapper;
