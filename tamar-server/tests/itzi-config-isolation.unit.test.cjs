const assert = require('node:assert/strict');
const test = require('node:test');
const { loadEnvironment } = require('../src/config/env.js');

const core = { NODE_ENV: 'test', PORT: '19089', CLIENT_ORIGINS: 'http://localhost:19090',
    MONGODB_URI: 'mongodb://127.0.0.1:27019', MONGODB_DATABASE: 'tamar_management',
    LOG_LEVEL: 'error', AUTH_MODE: 'personal_number', IDENTITY_SIGNING_KEY: 'isolated-test-signing-key-0123456789' };
const load = source => loadEnvironment({ loadDotenv: false, source: { ...core, ...source } });

test('malformed ITZ settings are ignored while disabled and fail closed while enabled', () => {
    const invalid = {
        ITZI_RATE_LIMIT_PER_MINUTE: '-1', ITZI_PRESENCE_HEARTBEAT_SECONDS: '999',
        ITZI_PRESENCE_TTL_SECONDS: '16', ITZI_PRESENCE_SWEEP_SECONDS: '0', ITZI_REPORT_MAX_BYTES: 'garbage',
        ITZI_IDENTITY_ISSUER: 'bad', ITZI_IDENTITY_AUDIENCE: 'left-over',
        ITZI_IDENTITY_JWKS_URI: 'bad', ITZI_IDENTITY_PROVIDER: 'bad?',
        ITZI_SUPPORT_V22_ENABLED: 'perhaps', ITZI_WINDOWS_OPERATIONS: 'perhaps',
        ITZI_WINDOWS_REQUESTER: 'perhaps', ITZI_WINDOWS_REPORTS: 'perhaps',
        ITZI_WINDOWS_NONCE_DIRECTORY: 'relative'
    };
    for (const [key, value] of Object.entries(invalid)) {
        const disabled = load({ [key]: value, ITZI_ENABLED: 'false' });
        assert.equal(disabled.itzi.enabled, false, key);
        assert.equal(disabled.itzi.configurationError, undefined, key);
        const rejected = load({ [key]: value, ITZI_ENABLED: 'true' });
        assert.equal(rejected.itzi.enabled, false, key);
        assert.match(rejected.itzi.configurationError, new RegExp(key), key);
        assert.equal(rejected.port, Number(core.PORT));
    }
});

test('valid ITZ options are retained while unknown switch values and invalid core options are rejected independently', () => {
    const active = load({ ITZI_ENABLED: 'true', ITZI_WINDOWS_REPORTS: 'true', ITZI_RATE_LIMIT_PER_MINUTE: '50' });
    assert.equal(active.itzi.enabled, true);
    assert.equal(active.itzi.windowsReports, true);
    assert.equal(active.itzi.rateLimitPerMinute, 50);
    assert.match(load({ ITZI_ENABLED: 'typo' }).itzi.configurationError, /ITZI_ENABLED/);
    assert.throws(() => load({ PORT: 'bad', ITZI_ENABLED: 'true', ITZI_RATE_LIMIT_PER_MINUTE: 'bad' }), /PORT/);
});
