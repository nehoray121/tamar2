const ALLOWED_NODE_ENVIRONMENTS = new Set(['development', 'test', 'production']);
const ALLOWED_LOG_LEVELS = new Set(['error', 'warn', 'info', 'debug']);
const LIVE_DASHBOARD_MODES = Object.freeze(['OPEN_ONLY', 'PENDING_APPROVALS']);
const SAFE_ASYMMETRIC_ALGORITHMS = new Set(['RS256', 'RS384', 'RS512', 'PS256', 'PS384', 'PS512', 'ES256', 'ES384', 'ES512']);
const AUTH_RUNTIME_MODES = Object.freeze({
    ORGANIZATIONAL_SSO: 'organizational-sso',
    LOCAL_PERSONAL_NUMBER: 'local-personal-number'
});
const DATABASE_BY_ENVIRONMENT = Object.freeze({
    development: 'tamar_management',
    test: 'tamar_management',
    production: 'tamar_management'
});

const requireValue = (source, name) => {
    const value = String(source[name] ?? '').trim();
    if (!value) throw new Error(`Missing required environment variable: ${name}`);
    return value;
};
const optionalValue = (source, name, fallback = '') => String(source[name] ?? fallback).trim();
const parseInteger = (value, name, min, max) => {
    const parsed = Number(value);
    if (!Number.isInteger(parsed) || parsed < min || parsed > max) throw new Error(`${name} must be an integer between ${min} and ${max}`);
    return parsed;
};
const parsePort = (value, mode) => {
    if (['windows', 'verified_personal_number'].includes(mode) && value.startsWith('\\')) {
        return require('../shared/auth/windowsTransport.js').requireIisPipe(value);
    }
    return parseInteger(value, 'PORT', 1, 65535);
};
const absolutePath = (source, name) => {
    const value = requireValue(source, name);
    if (!require('node:path').isAbsolute(value)) throw new Error(`${name} must be an absolute path`);
    return value;
};
const parseOrigins = (value) => {
    const rawOrigins = value.split(',');
    if (rawOrigins.some((origin) => !origin.trim())) throw new Error('CLIENT_ORIGINS must not contain empty entries');
    const origins = rawOrigins.map((origin) => {
        const trimmed = origin.trim();
        if (trimmed === '*') throw new Error('CLIENT_ORIGINS must not contain a wildcard');
        let parsed;
        try { parsed = new URL(trimmed); } catch { throw new Error('CLIENT_ORIGINS contains an invalid origin'); }
        if (!['http:', 'https:'].includes(parsed.protocol) || parsed.username || parsed.password || parsed.pathname !== '/' || parsed.search || parsed.hash) {
            throw new Error('CLIENT_ORIGINS contains an invalid origin');
        }
        return parsed.origin;
    });
    return [...new Set(origins)];
};
const validateMongoUri = (value) => {
    if (!/^mongodb(?:\+srv)?:\/\//i.test(value)) throw new Error('MONGODB_URI must use mongodb:// or mongodb+srv://');
    return value;
};
const validateDatabaseName = (value, nodeEnv) => {
    const expected = DATABASE_BY_ENVIRONMENT[nodeEnv];
    if (value !== expected) throw new Error(`MONGODB_DATABASE must be ${expected} when NODE_ENV=${nodeEnv}`);
    return value;
};
const validateNodeEnvironment = (value) => {
    if (!ALLOWED_NODE_ENVIRONMENTS.has(value)) throw new Error('NODE_ENV must be development, test, or production');
    return value;
};
const validateLogLevel = (value) => {
    if (!ALLOWED_LOG_LEVELS.has(value)) throw new Error('LOG_LEVEL must be error, warn, info, or debug');
    return value;
};
const parseUrl = (value, name, nodeEnv) => {
    let parsed;
    try { parsed = new URL(value); } catch { throw new Error(`${name} must be a valid URL`); }
    if (!['http:', 'https:'].includes(parsed.protocol) || (nodeEnv === 'production' && parsed.protocol !== 'https:')) throw new Error(`${name} must use HTTPS in production`);
    if (nodeEnv === 'production' && isLoopbackHostname(parsed.hostname)) throw new Error(`${name} must not use a loopback host in production`);
    if (parsed.username || parsed.password || parsed.hash) throw new Error(`${name} must not contain credentials or a fragment`);
    return parsed.toString();
};
const isLoopbackHostname = (hostname) => ['127.0.0.1', 'localhost', '::1', '[::1]'].includes(String(hostname).toLowerCase());
const assertLocalAuthUrl = (value, name) => {
    const parsed = new URL(value);
    if (parsed.protocol !== 'http:' || !isLoopbackHostname(parsed.hostname)) {
        throw new Error(`${name} must use an HTTP loopback URL in local-personal-number mode`);
    }
};
const parseAlgorithms = (value) => {
    const algorithms = value.split(',').map((item) => item.trim()).filter(Boolean);
    if (!algorithms.length || new Set(algorithms).size !== algorithms.length) throw new Error('SSO_ALLOWED_ALGORITHMS must be a non-empty unique allowlist');
    const unsupported = algorithms.find((algorithm) => !SAFE_ASYMMETRIC_ALGORITHMS.has(algorithm));
    if (unsupported) throw new Error(`SSO_ALLOWED_ALGORITHMS contains an unsafe or unsupported algorithm: ${unsupported}`);
    return Object.freeze(algorithms);
};
const parseProviderKey = (value) => {
    const normalized = value.normalize('NFKC').trim().toLowerCase();
    if (!/^[a-z0-9][a-z0-9._-]{1,63}$/.test(normalized)) throw new Error('SSO_PROVIDER_KEY must be a stable normalized key');
    return normalized;
};
const parseClaimName = (value, name) => {
    if (!/^[A-Za-z0-9_.:/-]{1,128}$/.test(value)
        || value.split('.').some(part => !part || ['__proto__', 'prototype', 'constructor'].includes(part))) {
        throw new Error(`${name} contains an invalid claim name`);
    }
    return value;
};
const parseTokenContract = (source) => {
    const tokenType = optionalValue(source, 'SSO_TOKEN_TYPE');
    if (tokenType && !/^(?:application\/)?[A-Za-z0-9][A-Za-z0-9.+-]{0,127}$/.test(tokenType)) {
        throw new Error('SSO_TOKEN_TYPE must be an explicit JWT media type');
    }
    const scopeClaim = optionalValue(source, 'SSO_SCOPE_CLAIM');
    const scopeValue = optionalValue(source, 'SSO_REQUIRED_SCOPES');
    if (Boolean(scopeClaim) !== Boolean(scopeValue)) {
        throw new Error('SSO_SCOPE_CLAIM and SSO_REQUIRED_SCOPES must be configured together');
    }
    if (scopeValue && !/^[\x21\x23-\x5B\x5D-\x7E]+(?: [\x21\x23-\x5B\x5D-\x7E]+)*$/.test(scopeValue)) {
        throw new Error('SSO_REQUIRED_SCOPES must contain space-separated OAuth scope names');
    }
    const requiredScopes = scopeValue ? scopeValue.split(' ') : [];
    if (new Set(requiredScopes).size !== requiredScopes.length) throw new Error('SSO_REQUIRED_SCOPES must be unique');
    return {
        tokenType: tokenType || null,
        scopeClaim: scopeClaim ? parseClaimName(scopeClaim, 'SSO_SCOPE_CLAIM') : null,
        requiredScopes: Object.freeze(requiredScopes)
    };
};
const parsePattern = (value) => {
    try { return new RegExp(value, 'u'); } catch { throw new Error('SSO_PERSONAL_NUMBER_PATTERN must be a valid JavaScript regular expression'); }
};
const parseHmacKey = (value) => {
    if (Buffer.byteLength(value, 'utf8') < 32) throw new Error('IDENTITY_SIGNING_KEY must contain at least 32 UTF-8 bytes');
    return value;
};
const parseRuntimeMode = (source, nodeEnv) => {
    const fallback = AUTH_RUNTIME_MODES.ORGANIZATIONAL_SSO;
    const mode = optionalValue(source, 'TAMAR_AUTH_MODE', fallback);
    if (!Object.values(AUTH_RUNTIME_MODES).includes(mode)) {
        throw new Error('TAMAR_AUTH_MODE must be organizational-sso or local-personal-number');
    }
    if (mode === AUTH_RUNTIME_MODES.LOCAL_PERSONAL_NUMBER && nodeEnv !== 'development') {
        throw new Error('local-personal-number authentication is allowed only when NODE_ENV=development');
    }
    return mode;
};

const loadEnvironment = ({ source = process.env, loadDotenv = true } = {}) => {
    if (loadDotenv) require('./loadActiveEnv.js');
    const nodeEnv = validateNodeEnvironment(requireValue(source, 'NODE_ENV'));
    const configuredAuthMode = requireValue(source, 'AUTH_MODE');
    const sharePointCompatibility = configuredAuthMode === 'sharepoint_personal_number';
    const authMode = sharePointCompatibility ? 'personal_number' : configuredAuthMode;
    if (nodeEnv === 'production' && !['windows', 'verified_personal_number'].includes(authMode)) {
        throw new Error('NODE_ENV=production requires AUTH_MODE=windows or verified_personal_number');
    }
    if (authMode === 'personal_number' && optionalValue(source, 'TAMAR_AUTH_MODE')) {
        throw new Error('Remove obsolete TAMAR_AUTH_MODE from tamar-server/.env when AUTH_MODE=personal_number; LOCAL/PROD is selected only in tamar-front/.env');
    }
    const runtimeMode = authMode === 'personal_number' ? AUTH_RUNTIME_MODES.ORGANIZATIONAL_SSO : parseRuntimeMode(source, nodeEnv);
    if (!['windows', 'verified_personal_number', 'personal_number', 'sharepoint', 'access_token'].includes(authMode)) throw new Error('Invalid AUTH_MODE');
    if (runtimeMode === AUTH_RUNTIME_MODES.LOCAL_PERSONAL_NUMBER && authMode !== 'access_token') {
        throw new Error('local-personal-number development runtime requires AUTH_MODE=access_token');
    }
    const sharePointIdentitySource = authMode === 'sharepoint' ? optionalValue(source, 'SHAREPOINT_IDENTITY_SOURCE') : '';
    if (sharePointIdentitySource && !['gateway', 'proof'].includes(sharePointIdentitySource)) {
        throw new Error('SHAREPOINT_IDENTITY_SOURCE must be gateway or proof when specified');
    }
    const liveDashboardMode = optionalValue(source, 'LIVE_DASHBOARD_MODE', 'OPEN_ONLY');
    if (!LIVE_DASHBOARD_MODES.includes(liveDashboardMode)) {
        throw new Error('LIVE_DASHBOARD_MODE must be OPEN_ONLY or PENDING_APPROVALS');
    }
    const clientOrigins = parseOrigins(requireValue(source, 'CLIENT_ORIGINS'));
    const mongodbUri = validateMongoUri(requireValue(source, 'MONGODB_URI'));
    if (sharePointCompatibility) {
        let mongo;
        try { mongo = new URL(mongodbUri); } catch { throw new Error('SharePoint compatibility requires a single loopback MongoDB URL'); }
        if (nodeEnv !== 'test' || clientOrigins.some(origin => !isLoopbackHostname(new URL(origin).hostname))
            || mongo.protocol !== 'mongodb:' || !isLoopbackHostname(mongo.hostname)
            || mongo.searchParams.getAll('directConnection').join(',') !== 'true') {
            throw new Error('SharePoint compatibility requires NODE_ENV=test, loopback CLIENT_ORIGINS and a loopback MongoDB URL with directConnection=true');
        }
    }
    if (nodeEnv === 'production' && clientOrigins.some(origin => {
        const url = new URL(origin);
        return url.protocol !== 'https:' || isLoopbackHostname(url.hostname);
    })) throw new Error('CLIENT_ORIGINS must use non-loopback HTTPS origins in production');
    let sharePointProof;
    if (sharePointIdentitySource === 'proof') {
        const origin = parseOrigins(requireValue(source, 'SHAREPOINT_SESSION_ORIGIN'));
        if (origin.length !== 1 || !origin[0].startsWith('https://') || !clientOrigins.includes(origin[0])) {
            throw new Error('SHAREPOINT_SESSION_ORIGIN must be a single HTTPS origin in CLIENT_ORIGINS');
        }
        const format = requireValue(source, 'SHAREPOINT_PROOF_FORMAT');
        if (format !== 'jwt') throw new Error('Unsupported SHAREPOINT_PROOF_FORMAT');
        const algorithm = requireValue(source, 'SHAREPOINT_PROOF_ALGORITHM');
        if (algorithm !== 'RS256') throw new Error('Unsupported SHAREPOINT_PROOF_ALGORITHM');
        const tokenType = requireValue(source, 'SHAREPOINT_PROOF_TOKEN_TYPE');
        if (!/^(?:application\/)?[A-Za-z0-9][A-Za-z0-9.+-]{0,127}$/.test(tokenType)) {
            throw new Error('SHAREPOINT_PROOF_TOKEN_TYPE must be a JWT media type');
        }
        sharePointProof = Object.freeze({
            format, origin: origin[0], tokenType, allowedAlgorithms: Object.freeze([algorithm]),
            publicKeyPath: requireValue(source, 'SHAREPOINT_PROOF_PUBLIC_KEY_PATH'),
            keyId: requireValue(source, 'SHAREPOINT_PROOF_KEY_ID'),
            issuer: requireValue(source, 'SHAREPOINT_PROOF_ISSUER'),
            audience: requireValue(source, 'SHAREPOINT_PROOF_AUDIENCE'),
            providerKey: parseProviderKey(requireValue(source, 'SHAREPOINT_PROOF_PROVIDER_KEY')),
            subjectClaim: parseClaimName(optionalValue(source, 'SHAREPOINT_PROOF_SUBJECT_CLAIM', 'sub'), 'SHAREPOINT_PROOF_SUBJECT_CLAIM'),
            personalNumberClaim: parseClaimName(requireValue(source, 'SHAREPOINT_PROOF_PERSONAL_NUMBER_CLAIM'), 'SHAREPOINT_PROOF_PERSONAL_NUMBER_CLAIM'),
            displayNameClaim: parseClaimName(optionalValue(source, 'SHAREPOINT_PROOF_DISPLAY_NAME_CLAIM', 'name'), 'SHAREPOINT_PROOF_DISPLAY_NAME_CLAIM'),
            emailClaim: null,
            maxLifetimeSeconds: parseInteger(optionalValue(source, 'SHAREPOINT_PROOF_MAX_AGE_SECONDS', '120'), 'SHAREPOINT_PROOF_MAX_AGE_SECONDS', 10, 300),
            sessionTtlSeconds: parseInteger(optionalValue(source, 'SHAREPOINT_SESSION_TTL_SECONDS', '3600'), 'SHAREPOINT_SESSION_TTL_SECONDS', 60, 28800)
        });
    }
    let tokenConfiguration = {};
    if (authMode === 'access_token' || sharePointIdentitySource === 'gateway') {
        const emailClaim = optionalValue(source, 'SSO_EMAIL_CLAIM', 'email');
        const issuer = parseUrl(requireValue(source, 'SSO_ISSUER'), 'SSO_ISSUER', nodeEnv);
        const jwksUri = parseUrl(requireValue(source, 'SSO_JWKS_URI'), 'SSO_JWKS_URI', nodeEnv);
        const providerKey = parseProviderKey(requireValue(source, 'SSO_PROVIDER_KEY'));
        if (nodeEnv === 'production' && providerKey === 'local-development') {
            throw new Error('SSO_PROVIDER_KEY must not select the local development provider in production');
        }
        if (runtimeMode === AUTH_RUNTIME_MODES.LOCAL_PERSONAL_NUMBER) {
            assertLocalAuthUrl(issuer, 'SSO_ISSUER');
            assertLocalAuthUrl(jwksUri, 'SSO_JWKS_URI');
        }
        tokenConfiguration = {
            issuer, audience: requireValue(source, 'SSO_AUDIENCE'), jwksUri, providerKey,
            ...parseTokenContract(source),
            allowedAlgorithms: parseAlgorithms(requireValue(source, 'SSO_ALLOWED_ALGORITHMS')),
            subjectClaim: parseClaimName(optionalValue(source, 'SSO_SUBJECT_CLAIM', 'sub'), 'SSO_SUBJECT_CLAIM'),
            personalNumberClaim: parseClaimName(requireValue(source, 'SSO_PERSONAL_NUMBER_CLAIM'), 'SSO_PERSONAL_NUMBER_CLAIM'),
            displayNameClaim: parseClaimName(optionalValue(source, 'SSO_DISPLAY_NAME_CLAIM', 'name'), 'SSO_DISPLAY_NAME_CLAIM'),
            emailClaim: emailClaim ? parseClaimName(emailClaim, 'SSO_EMAIL_CLAIM') : null
        };
    }
    if (authMode === 'verified_personal_number') {
        const signingKey = requireValue(source, 'TAMAR_SESSION_SIGNING_KEY');
        const decoded = Buffer.from(signingKey, 'base64');
        if (decoded.length !== 32 || decoded.toString('base64') !== signingKey) {
            throw new Error('TAMAR_SESSION_SIGNING_KEY must be a base64-encoded 32-byte key');
        }
        const ttlSeconds = parseInteger(optionalValue(source, 'TAMAR_SESSION_TTL_SECONDS', '300'), 'TAMAR_SESSION_TTL_SECONDS', 60, 900);
        const maxSeconds = parseInteger(optionalValue(source, 'TAMAR_SESSION_MAX_SECONDS', '28800'), 'TAMAR_SESSION_MAX_SECONDS', ttlSeconds, 86400);
        tokenConfiguration = { personalNumberSession: Object.freeze({ signingKey, ttlSeconds, maxSeconds }) };
    }
    const personalNumberPattern = parsePattern(optionalValue(source, authMode === 'personal_number' ? 'PERSONAL_NUMBER_PATTERN' : 'SSO_PERSONAL_NUMBER_PATTERN', '^[A-Za-z0-9]{1,10}$'));
    let windows;
    if (authMode === 'windows') {
        const domain = requireValue(source, 'AD_DOMAIN').toUpperCase();
        if (!/^[A-Z0-9][A-Z0-9-]{0,14}$/.test(domain)) throw new Error('AD_DOMAIN must be the approved NetBIOS domain');
        const trust = optionalValue(source, 'WINDOWS_AUTH_TRUST_BOUNDARY_VERIFIED', 'false');
        if (!['true', 'false'].includes(trust)) throw new Error('Invalid WINDOWS_AUTH_TRUST_BOUNDARY_VERIFIED');
        const tokenTtlSeconds = parseInteger(optionalValue(source, 'WINDOWS_AUTH_TOKEN_TTL_SECONDS', '900'), 'WINDOWS_AUTH_TOKEN_TTL_SECONDS', 60, 3600);
        const sessionMaxSeconds = parseInteger(optionalValue(source, 'WINDOWS_AUTH_SESSION_MAX_SECONDS', '28800'), 'WINDOWS_AUTH_SESSION_MAX_SECONDS', tokenTtlSeconds, 86400);
        windows = Object.freeze({
            domain, tokenTtlSeconds, sessionMaxSeconds, trustBoundaryVerified: trust === 'true',
            keyPath: absolutePath(source, 'WINDOWS_AUTH_KEY_PATH'),
            replayDirectory: absolutePath(source, 'WINDOWS_AUTH_REPLAY_DIRECTORY')
        });
    }
    return Object.freeze({
        nodeEnv,
        liveDashboardMode,
        port: parsePort(requireValue(source, 'PORT'), authMode),
        clientOrigins: Object.freeze(clientOrigins),
        mongodbUri,
        mongodbDatabase: validateDatabaseName(requireValue(source, 'MONGODB_DATABASE'), nodeEnv),
        logLevel: validateLogLevel(requireValue(source, 'LOG_LEVEL')),
        jsonBodyLimit: '256kb',
        shutdownTimeoutMs: 10000,
        itzi: require('../modules/itzi/config.js').loadItziConfig(source, nodeEnv),
        userProfileEmailDomain: source.TAMAR_EMAIL_DOMAIN
            ? require('../modules/customerNotifications/emailAddress.js').validateEmailDomain(optionalValue(source, 'TAMAR_EMAIL_DOMAIN'))
            : undefined,
        auth: Object.freeze({
            mode: authMode,
            ...(windows ? { windows } : {}),
            runtimeMode,
            ...(sharePointCompatibility ? { sharePointCompatibility } : {}),
            ...(sharePointIdentitySource ? { sharePointIdentitySource } : {}),
            ...(sharePointProof ? { sharePointProof } : {}),
            ...(authMode === 'personal_number' ? { providerKey: 'personal-number', identityAssurance: 'client-asserted' } : tokenConfiguration),
            clockToleranceSeconds: parseInteger(optionalValue(source, 'AUTH_CLOCK_TOLERANCE_SECONDS', '30'), 'AUTH_CLOCK_TOLERANCE_SECONDS', 0, 300),
            tokenMaxLength: parseInteger(optionalValue(source, 'AUTH_TOKEN_MAX_LENGTH', '16384'), 'AUTH_TOKEN_MAX_LENGTH', 512, 65536),
            personalNumberPattern,
            identitySigningKey: parseHmacKey(requireValue(source, 'IDENTITY_SIGNING_KEY'))
        })
    });
};

module.exports = { AUTH_RUNTIME_MODES, DATABASE_BY_ENVIRONMENT, LIVE_DASHBOARD_MODES, isLoopbackHostname, loadEnvironment, parseOrigins };
