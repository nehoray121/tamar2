'use strict';
const assert = require('node:assert/strict');
const { before, test } = require('node:test');
const { loadEnvironment } = require('../src/config/env.js');
const IdentityClaimsMapper = require('../src/shared/auth/IdentityClaimsMapper.js');
const { readVerifiedClaim } = require('../src/shared/auth/verifiedClaims.js');
const fixture = require('./helpers/authFixture.js');

let SignJWT;
before(async () => {
    await fixture.initializeAuthKeys();
    ({ SignJWT } = await import('jose'));
});
const claims = overrides => ({ sub: 'subject-1', personal_number: '0012345', name: 'Test User',
    iss: fixture.ISSUER, iat: Math.floor(Date.now() / 1000), exp: Math.floor(Date.now() / 1000) + 60, ...overrides });
const mapper = (overrides = {}) => {
    const authConfig = fixture.createAuthConfig(overrides);
    return new IdentityClaimsMapper({ authConfig, personalNumberService: fixture.createPersonalNumberService(authConfig) });
};
const signed = ({ typ = 'at+jwt', payload = {}, audience = fixture.AUDIENCE } = {}) => new SignJWT(claims(payload))
    .setProtectedHeader({ alg: 'RS256', kid: 'primary-test-key', ...(typ ? { typ } : {}) })
    .setAudience(audience).sign(fixture.getAuthKeys().primary.privateKey);
const env = overrides => ({ NODE_ENV: 'test', TAMAR_EMAIL_DOMAIN: '@example.test', PORT: '4000', CLIENT_ORIGINS: 'https://frontend.example.test',
    MONGODB_URI: 'mongodb://unreachable.example.test/?replicaSet=fixture', MONGODB_DATABASE: 'tamar_management',
    LOG_LEVEL: 'error', AUTH_MODE: 'access_token', TAMAR_AUTH_MODE: 'organizational-sso',
    SSO_ISSUER: fixture.ISSUER, SSO_AUDIENCE: fixture.AUDIENCE, SSO_JWKS_URI: 'https://sso.test.example/jwks',
    SSO_PROVIDER_KEY: 'test-sso', SSO_ALLOWED_ALGORITHMS: 'RS256', SSO_PERSONAL_NUMBER_CLAIM: 'personal_number',
    IDENTITY_SIGNING_KEY: 'isolated-sso-tests-signing-key-32-bytes-minimum', ...overrides });
const load = overrides => loadEnvironment({ source: env(overrides), loadDotenv: false });

test('SSO backend only maps the signed approved personal-number String, preserving zeros', () => {
    const auth = mapper().mapVerifiedClaims(claims({ LoginName: 'different', Id: 90, Email: 'not-a-number@example.test' }));
    assert.equal(auth.personalNumber, '0012345');
    for (const key of ['LoginName', 'Id', 'roles', 'IsSiteAdmin']) assert.equal(key in auth, false);
});
test('SharePoint profile fields cannot replace a missing approved personal-number claim', () => {
    assert.throws(() => mapper().mapVerifiedClaims(claims({ personal_number: undefined,
        LoginName: '0012345', Email: '0012345', Id: '0012345' })), { code: 'PERSONAL_NUMBER_CLAIM_MISSING' });
});
test('signed SharePoint administrator and provider role fields never grant Tamar privileges', () => {
    const auth = mapper().mapVerifiedClaims(claims({ IsSiteAdmin: true, roles: ['SUPER_ADMIN'], globalAdminGrant: true }));
    assert.equal('IsSiteAdmin' in auth, false); assert.equal('roles' in auth, false); assert.equal('globalAdminGrant' in auth, false);
});
for (const [label, value] of [['number', 123], ['object', {}], ['array', ['subject-1']], ['blank', ''], ['padded', ' subject-1 '], ['control', 'subject\n1']]) {
    test(`opaque subject rejects ${label} instead of coercing identities`, () => {
        assert.throws(() => mapper().mapVerifiedClaims(claims({ sub: value })), { code: 'IDENTITY_CLAIMS_INVALID' });
    });
}
test('opaque subject preserves case and Unicode identity distinctions', () => {
    const a = mapper().mapVerifiedClaims(claims({ sub: 'Ａbc' }));
    const b = mapper().mapVerifiedClaims(claims({ sub: 'Abc' }));
    assert.equal(a.subject, 'Ａbc'); assert.notEqual(a.subject, b.subject);
});
test('optional missing email is supported without inventing a user attribute', () => {
    assert.equal(mapper().mapVerifiedClaims(claims()).email, undefined);
    assert.equal(mapper().mapVerifiedClaims(claims({ email: { text: 'forged' } })).email, undefined);
});
test('display name rejects object coercion', () => {
    assert.throws(() => mapper().mapVerifiedClaims(claims({ name: {} })), { code: 'IDENTITY_CLAIMS_INVALID' });
});
test('verified claim paths never read prototype values', () => {
    assert.equal(readVerifiedClaim(Object.create({ sub: 'inherited' }), 'sub'), undefined);
    assert.equal(readVerifiedClaim({ trusted: Object.create({ sub: 'inherited' }) }, 'trusted.sub'), undefined);
});
test('literal URI or dotted claim names and approved nested paths are supported', () => {
    assert.equal(readVerifiedClaim({ 'https://identity.example.test/number': '0012345' }, 'https://identity.example.test/number'), '0012345');
    assert.equal(readVerifiedClaim({ 'identity.number': '0012345' }, 'identity.number'), '0012345');
    assert.equal(readVerifiedClaim({ identity: { number: '0012345' } }, 'identity.number'), '0012345');
});
test('configured API token type and exact scopes accept a valid signed access token', async () => {
    const verifier = fixture.createVerifier(fixture.createAuthConfig({ tokenType: 'at+jwt', scopeClaim: 'scp', requiredScopes: ['tamar.access', 'tamar.user'] }));
    const result = await verifier.verify(await signed({ payload: { scp: 'tamar.user tamar.access extra.scope' } }));
    assert.equal(result.claims.personal_number, '0012345');
});
for (const [label, typ] of [['ID token', 'JWT'], ['missing token type', null]]) {
    test(`configured API token type rejects ${label}`, async () => {
        const verifier = fixture.createVerifier(fixture.createAuthConfig({ tokenType: 'at+jwt' }));
        await assert.rejects(verifier.verify(await signed({ typ })), { code: 'INVALID_ACCESS_TOKEN' });
    });
}
for (const [label, scope] of [['missing', undefined], ['wrong', 'other'], ['substring', 'tamar.access.more'], ['array', ['tamar.access']], ['object', {}], ['malformed', 'tamar.access\nother']]) {
    test(`configured delegated scope rejects ${label} value`, async () => {
        const verifier = fixture.createVerifier(fixture.createAuthConfig({ scopeClaim: 'scp', requiredScopes: ['tamar.access'] }));
        await assert.rejects(verifier.verify(await signed({ payload: { scp: scope } })), { code: 'INVALID_ACCESS_TOKEN' });
    });
}
test('API audience rejects a valid signed token intended for the SharePoint resource', async () => {
    const verifier = fixture.createVerifier();
    await assert.rejects(verifier.verify(await signed({ audience: 'https://sharepoint.example.test' })), { code: 'INVALID_ACCESS_TOKEN' });
});
test('optional token policy preserves the existing local JWT verifier contract', async () => {
    const verifier = fixture.createVerifier();
    assert.equal((await verifier.verify(await fixture.signToken())).claims.sub, 'subject-1');
});
for (const [label, payload] of [
    ['future issue time', { iat: Math.floor(Date.now() / 1000) + 120 }],
    ['unrepresentable issue time', { iat: -1e100 }],
    ['unrepresentable expiration', { exp: 1e100 }],
    ['expiration preceding issuance', { iat: Math.floor(Date.now() / 1000) + 60, exp: Math.floor(Date.now() / 1000) + 30 }]
]) {
    test(`token times reject ${label} before identity and socket scheduling`, async () => {
        await assert.rejects(fixture.createVerifier().verify(await signed({ payload })), { code: 'INVALID_ACCESS_TOKEN' });
    });
}
test('explicit token policy loads only explicit configured type and scopes', () => {
    const auth = load({ SSO_TOKEN_TYPE: 'at+jwt', SSO_SCOPE_CLAIM: 'scp', SSO_REQUIRED_SCOPES: 'tamar.access tamar.user' }).auth;
    assert.equal(auth.tokenType, 'at+jwt'); assert.equal(auth.scopeClaim, 'scp');
    assert.deepEqual(auth.requiredScopes, ['tamar.access', 'tamar.user']);
    assert.equal(Object.isFrozen(auth.requiredScopes), true);
});
test('unconfigured optional token policy invents no provider type or scope claim', () => {
    const auth = load().auth;
    assert.equal(auth.tokenType, null); assert.equal(auth.scopeClaim, null); assert.deepEqual(auth.requiredScopes, []);
});
for (const [label, overrides] of [
    ['scope name only', { SSO_SCOPE_CLAIM: 'scp' }],
    ['scope values only', { SSO_REQUIRED_SCOPES: 'tamar.access' }],
    ['duplicate scopes', { SSO_SCOPE_CLAIM: 'scp', SSO_REQUIRED_SCOPES: 'tamar.access tamar.access' }],
    ['invalid scope separator', { SSO_SCOPE_CLAIM: 'scp', SSO_REQUIRED_SCOPES: 'tamar.access\nother' }],
    ['invalid token type', { SSO_TOKEN_TYPE: 'text/html\nJWT' }],
    ['prototype claim path', { SSO_PERSONAL_NUMBER_CLAIM: 'identity.constructor.name' }],
    ['missing mapping', { SSO_PERSONAL_NUMBER_CLAIM: '' }],
    ['local provider in production', { NODE_ENV: 'production', SSO_PROVIDER_KEY: 'local-development' }],
    ['loopback issuer in production', { NODE_ENV: 'production', SSO_ISSUER: 'https://localhost/' }],
    ['loopback keys in production', { NODE_ENV: 'production', SSO_JWKS_URI: 'https://127.0.0.1/jwks' }],
    ['development fallback in production', { NODE_ENV: 'production', TAMAR_AUTH_MODE: 'local-personal-number' }]
]) {
    test(`SSO configuration fails closed for ${label}`, () => assert.throws(() => load(overrides)));
}
