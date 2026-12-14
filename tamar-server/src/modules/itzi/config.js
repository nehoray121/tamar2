const path = require('node:path');
const { fail } = require('./validation.js');
function readItziConfig(source = process.env, nodeEnv = 'production') {
    const enabled = source.ITZI_ENABLED === 'true';
    let identity = null;
    if (['ISSUER', 'AUDIENCE', 'JWKS_URI', 'PROVIDER'].some(key => source[`ITZI_IDENTITY_${key}`])) {
        const issuer = source.ITZI_IDENTITY_ISSUER, audience = source.ITZI_IDENTITY_AUDIENCE, jwksUri = source.ITZI_IDENTITY_JWKS_URI, providerKey = source.ITZI_IDENTITY_PROVIDER;
        if (!issuer || !audience || !jwksUri || !providerKey) throw new Error('ITZI_IDENTITY_ISSUER, ITZI_IDENTITY_AUDIENCE, ITZI_IDENTITY_JWKS_URI and ITZI_IDENTITY_PROVIDER must be configured together');
        if (!/^[a-z0-9][a-z0-9._-]{1,63}$/.test(providerKey)) throw new Error('ITZI_IDENTITY_PROVIDER must be a stable normalized provider key');
        for (const raw of [issuer, jwksUri]) {
            let url;
            try { url = new URL(raw); } catch { throw new Error('Invalid ITZI_IDENTITY_ISSUER or ITZI_IDENTITY_JWKS_URI'); }
            if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.hash || (nodeEnv === 'production' && (url.protocol !== 'https:' || ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)))) throw new Error('IT-Zi identity endpoints must use managed HTTPS in production');
        }
        if (nodeEnv === 'production' && providerKey === 'local-development') throw new Error('Test identity provider is not allowed in production');
        identity = { issuer, audience, jwksUri, providerKey, allowedAlgorithms: ['RS256', 'PS256', 'ES256'], clockToleranceSeconds: 15 };
    }
    const rateLimitPerMinute = Number(source.ITZI_RATE_LIMIT_PER_MINUTE || 120);
    if (!Number.isInteger(rateLimitPerMinute) || rateLimitPerMinute < 1 || rateLimitPerMinute > 10000) throw new Error('Invalid ITZI_RATE_LIMIT_PER_MINUTE');
    const integer = (name, fallback, minimum, maximum) => {
        const value = Number(source[name] ?? fallback);
        if (!Number.isInteger(value) || value < minimum || value > maximum) throw new Error(`Invalid ${name}`);
        return value;
    };
    const heartbeatSeconds = integer('ITZI_PRESENCE_HEARTBEAT_SECONDS', 15, 5, 60);
    const ttlSeconds = integer('ITZI_PRESENCE_TTL_SECONDS', 60, 15, 300);
    if (ttlSeconds < heartbeatSeconds * 2) throw new Error('ITZI_PRESENCE_TTL_SECONDS must be at least twice heartbeat interval');
    const activity = Object.freeze({ heartbeatSeconds, ttlSeconds, sweepSeconds: integer('ITZI_PRESENCE_SWEEP_SECONDS', 5, 1, 15) });
    const reports = Object.freeze({ maxOriginalBytes: integer('ITZI_REPORT_MAX_BYTES', 5 * 1024 * 1024, 1024, 8 * 1024 * 1024) });
    const supportV22Enabled = source.ITZI_SUPPORT_V22_ENABLED === 'true';
    const windowsOperations = source.ITZI_WINDOWS_OPERATIONS === 'true';
    const windowsRequester = source.ITZI_WINDOWS_REQUESTER === 'true';
    const windowsReports = source.ITZI_WINDOWS_REPORTS === 'true';
    const defaultNonceDirectory = process.platform === 'win32' && source.ProgramData
        ? path.join(source.ProgramData, 'Tamar', 'ITZi-Authentication', 'replay') : undefined;
    const windowsNonceDirectory = source.ITZI_WINDOWS_NONCE_DIRECTORY ?? defaultNonceDirectory;
    const iisNativeProfile = source.ITZI_IIS_NATIVE_PROFILE;
    return Object.freeze({ enabled, supportV22Enabled, windowsOperations, windowsRequester, windowsReports, windowsNonceDirectory,
        iisNativeProfile, identity, rateLimitPerMinute, activity, reports });
}

function loadItziConfig(source, nodeEnv) {
    const disabled = readItziConfig({}, nodeEnv);
    if (source.ITZI_ENABLED === undefined || source.ITZI_ENABLED === '' || source.ITZI_ENABLED === 'false') return disabled;
    try {
        for (const key of ['ITZI_ENABLED', 'ITZI_SUPPORT_V22_ENABLED', 'ITZI_WINDOWS_OPERATIONS', 'ITZI_WINDOWS_REQUESTER', 'ITZI_WINDOWS_REPORTS']) {
            if (source[key] !== undefined && !['true', 'false', ''].includes(source[key])) throw new Error(`Invalid ${key}`);
        }
        const noncePath = source.ITZI_WINDOWS_NONCE_DIRECTORY;
        if (noncePath !== undefined && (!path.isAbsolute(noncePath)
            || (process.platform === 'win32' && !/^[a-z]:[\\/]/i.test(noncePath)))) {
            throw new Error('Invalid ITZI_WINDOWS_NONCE_DIRECTORY');
        }
        const directoryPath = source.ITZI_WINDOWS_DIRECTORY_PATH;
        if ((source.ITZI_WINDOWS_OPERATIONS === 'true' || source.ITZI_WINDOWS_REQUESTER === 'true')
            && directoryPath !== undefined && !path.isAbsolute(directoryPath)) {
            throw new Error('Invalid ITZI_WINDOWS_DIRECTORY_PATH');
        }
        return readItziConfig(source, nodeEnv);
    } catch (error) {
        return Object.freeze({ ...disabled, configurationError: error.message });
    }
}

function assertEnabled(config) { if (config?.enabled !== true) fail(503, 'ITZI_DISABLED', 'The IT-Zi integration is disabled'); }
module.exports = { readItziConfig, loadItziConfig, assertEnabled };
