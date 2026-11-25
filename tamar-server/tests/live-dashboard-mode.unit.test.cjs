const { test } = require('node:test');
const assert = require('node:assert/strict');
const { loadEnvironment } = require('../src/config/env.js');
const createAnalyticsController = require('../src/api/controllers/AnalyticsController.js');
const source = overrides => ({ NODE_ENV: 'test', PORT: '4000', CLIENT_ORIGINS: 'http://127.0.0.1:5197',
    MONGODB_URI: 'mongodb://unreachable.example.test/?replicaSet=fixture', MONGODB_DATABASE: 'tamar_management',
    LOG_LEVEL: 'error', AUTH_MODE: 'access_token', SSO_ISSUER: 'https://sso.example.test/',
    SSO_AUDIENCE: 'tamar', SSO_JWKS_URI: 'https://sso.example.test/jwks', SSO_PROVIDER_KEY: 'fixture',
    SSO_ALLOWED_ALGORITHMS: 'RS256', SSO_PERSONAL_NUMBER_CLAIM: 'personal_number',
    IDENTITY_SIGNING_KEY: 'isolated-live-mode-unit-test-key-at-least-32-bytes', ...overrides });

test('live content defaults to OPEN_ONLY through the ordinary environment loader', () => {
    assert.equal(loadEnvironment({ source: source(), loadDotenv: false }).liveDashboardMode, 'OPEN_ONLY');
});
for (const mode of ['OPEN_ONLY', 'PENDING_APPROVALS']) test(`validated ${mode} reaches the authorized dashboard response`, async () => {
    const config = loadEnvironment({ source: source({ LIVE_DASHBOARD_MODE: mode }), loadDotenv: false });
    const calls = [], controller = createAnalyticsController({ liveDashboardMode: config.liveDashboardMode,
        analyticsService: { aggregate: async (...args) => { calls.push(args); return { metrics: { open: 7 } }; } } });
    let response;
    await controller.dashboard({ user: { _id: 'authorized-user' }, query: { roomId: '111111111111111111111111' } },
        { setHeader() {}, json(value) { response = value; } });
    assert.equal(response.data.liveDashboardMode, mode);
    assert.equal(response.data.metrics.open, 7);
    assert.equal(calls[0][0], 'authorized-user');
    assert.equal(calls[0][1].roomId, '111111111111111111111111');
});
for (const mode of ['', 'open_only', 'ALL', 'OPEN_ONLY,PENDING_APPROVALS']) test(`invalid live mode ${JSON.stringify(mode)} fails startup`, () => {
    assert.throws(() => loadEnvironment({ source: source({ LIVE_DASHBOARD_MODE: mode }), loadDotenv: false }), /LIVE_DASHBOARD_MODE/);
});
test('the client cannot override server content mode through dashboard query parameters', () => {
    assert.throws(() => createAnalyticsController.parseQuery({ liveDashboardMode: 'PENDING_APPROVALS' }));
});
