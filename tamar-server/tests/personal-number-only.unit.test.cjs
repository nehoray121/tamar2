'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const PersonalNumberIdentityService = require('../src/shared/auth/PersonalNumberIdentityService.js');
const PersonalNumberService = require('../src/shared/auth/PersonalNumberService.js');
const AuthenticatedIdentityService = require('../src/shared/auth/AuthenticatedIdentityService.js');
const { loadEnvironment } = require('../src/config/env.js');
const personalNumberService = new PersonalNumberService({ signingKey: 'unit-only-privacy-key-32-bytes-long', pattern: /^[A-Za-z0-9]{1,10}$/u });
const asserted = new PersonalNumberIdentityService({ personalNumberService });
const env = overrides => ({ NODE_ENV: 'production', TAMAR_EMAIL_DOMAIN: '@example.test', PORT: '4000', CLIENT_ORIGINS: 'https://tamar.example.test',
    MONGODB_URI: 'mongodb://127.0.0.1:27017/?replicaSet=not-used', MONGODB_DATABASE: 'tamar_management',
    LOG_LEVEL: 'error', IDENTITY_SIGNING_KEY: 'unit-only-privacy-key-32-bytes-long', ...overrides });

test('authentication mode must be explicit; personal-number mode needs no token claims or issuer', () => {
    assert.throws(() => loadEnvironment({ source: env({}), loadDotenv: false }), /Missing required environment variable: AUTH_MODE/);
    assert.throws(() => loadEnvironment({ source: env({ AUTH_MODE: 'personal_number' }), loadDotenv: false }), /requires AUTH_MODE=windows/);
    const config = loadEnvironment({ source: env({ NODE_ENV: 'development', AUTH_MODE: 'personal_number' }), loadDotenv: false });
    assert.equal(config.auth.mode, 'personal_number');
    assert.equal(config.auth.identityAssurance, 'client-asserted');
    for (const key of ['issuer', 'jwksUri', 'audience', 'subjectClaim', 'personalNumberClaim']) assert.equal(config.auth[key], undefined);
    const sharePoint = loadEnvironment({ source: env({ NODE_ENV: 'test', AUTH_MODE: 'sharepoint' }), loadDotenv: false });
    assert.equal(sharePoint.auth.mode, 'sharepoint');
    assert.equal(sharePoint.auth.issuer, undefined);
});
test('explicit token mode still requires its own configuration and never falls back to a number', () => {
    assert.throws(() => loadEnvironment({ source: env({ NODE_ENV: 'test', AUTH_MODE: 'access_token' }), loadDotenv: false }), /SSO_ISSUER/);
    assert.throws(() => loadEnvironment({ source: env({ NODE_ENV: 'development', TAMAR_AUTH_MODE: 'local-personal-number', AUTH_MODE: 'personal_number' }), loadDotenv: false }), /Remove obsolete TAMAR_AUTH_MODE/);
});
test('explicit SharePoint compatibility reuses client assertions without a signed identity source', () => {
    const source = env({
        NODE_ENV: 'test', AUTH_MODE: 'sharepoint_personal_number', CLIENT_ORIGINS: 'http://127.0.0.1:5173',
        MONGODB_URI: 'mongodb://127.0.0.1:27017/?replicaSet=not-used&directConnection=true'
    });
    for (const override of [
        { CLIENT_ORIGINS: 'https://tamar.example.test' },
        { MONGODB_URI: 'mongodb://127.0.0.1:27017/' }, { MONGODB_URI: 'mongodb://db.example.test:27017/?directConnection=true' }
    ]) assert.throws(() => loadEnvironment({ source: { ...source, ...override }, loadDotenv: false }), /SharePoint compatibility requires/);
    assert.throws(() => loadEnvironment({ source: { ...source, NODE_ENV: 'production' }, loadDotenv: false }), /requires AUTH_MODE=windows/);
    const { auth } = loadEnvironment({ source, loadDotenv: false });
    assert.equal(auth.mode, 'personal_number');
    assert.equal(auth.sharePointCompatibility, true);
    assert.equal(auth.identityAssurance, 'client-asserted');
    assert.equal(auth.issuer, undefined);
});
test('SharePoint gateway explicitly opts into the existing signed identity contract', () => {
    const load = overrides => loadEnvironment({
        source: env({ NODE_ENV: 'test', AUTH_MODE: 'sharepoint', ...overrides }),
        loadDotenv: false
    });
    assert.equal(load({ SSO_ISSUER: 'https://sso.example.test/' }).auth.issuer, undefined);
    assert.throws(() => load({ SHAREPOINT_IDENTITY_SOURCE: 'personal_number' }), /SHAREPOINT_IDENTITY_SOURCE/);
    assert.throws(() => load({ SHAREPOINT_IDENTITY_SOURCE: 'gateway' }), /SSO_ISSUER/);
    const config = load({
        SHAREPOINT_IDENTITY_SOURCE: 'gateway',
        SSO_ISSUER: 'https://sso.example.test/', SSO_JWKS_URI: 'https://sso.example.test/jwks',
        SSO_PROVIDER_KEY: 'org-sso', SSO_AUDIENCE: 'api://tamar',
        SSO_ALLOWED_ALGORITHMS: 'RS256', SSO_PERSONAL_NUMBER_CLAIM: 'personal_number'
    }).auth;
    assert.equal(config.sharePointIdentitySource, 'gateway');
    assert.equal(config.personalNumberClaim, 'personal_number');
    assert.equal(config.identityAssurance, undefined);
});
test('number assertions preserve exact case/zeros and contain no signed-token or session claims', () => {
    for (const number of ['A', '1', '0012345', 'A1b2', 'AB12CD3456']) {
        const auth = asserted.fromValue(number);
        assert.equal(auth.personalNumber, number); assert.equal(auth.subject, number);
        assert.equal(auth.identityAssurance, 'client-asserted');
        for (const key of ['issuer', 'tokenIssuedAt', 'tokenExpiresAt', 'sessionRevocationKey', 'roles']) assert.equal(auth[key], undefined);
    }
});
test('missing, empty and non-string identifiers fail without coercion', () => {
    assert.throws(() => asserted.fromValue(undefined), { code: 'PERSONAL_NUMBER_REQUIRED' });
    for (const value of ['', '   ', 123, {}, ['0012345']]) {
        assert.throws(() => asserted.fromValue(value), { code: 'PERSONAL_NUMBER_INVALID' });
    }
});
test('HTTP accepts exactly one number header, never names, cookies or Authorization as a substitute', () => {
    const request = { headers: { 'x-tamar-personal-number': '0012345' }, rawHeaders: ['X-Tamar-Personal-Number', '0012345'] };
    assert.equal(asserted.fromHttp(request).personalNumber, '0012345');
    assert.throws(() => asserted.fromHttp({ ...request, rawHeaders: [...request.rawHeaders, 'x-tamar-personal-number', 'A1b2'] }), { code: 'PERSONAL_NUMBER_INVALID' });
    assert.throws(() => asserted.fromHttp({ headers: { authorization: 'Bearer abc', username: '0012345', cookie: 'personalNumber=0012345' } }), { code: 'PERSONAL_NUMBER_REQUIRED' });
    assert.throws(() => asserted.fromSocket({ handshake: { auth: { accessToken: 'abc', UserName: '0012345' } } }), { code: 'PERSONAL_NUMBER_REQUIRED' });
});
test('HTTP accepts the original safe ASCII field and rejects credentials combined by an intermediary', () => {
    const plain = 'x-tamar-personal-number';
    const encoded = `${plain}-encoded`;
    assert.equal(asserted.fromHttp({ headers: { [plain]: '000User-01.test' } }).personalNumber, '000User-01.test');
    const identifier = ' שם, % ';
    assert.equal(asserted.fromHttp({ headers: { [encoded]: encodeURIComponent(identifier) } }).personalNumber, identifier);
    assert.equal(asserted.fromHttp({ headers: { [plain]: 'id-one, id-two' } }).personalNumber, 'id-one, id-two');
    assert.throws(() => asserted.fromHttp({ headers: { [encoded]: 'id-one, id-two' } }), { code: 'PERSONAL_NUMBER_INVALID' });
});
test('body/header equality is transport consistency only; changing both deliberately changes selected account', () => {
    const service = new AuthenticatedIdentityService({ personalNumberService });
    service.assertClaimedPersonalNumber(asserted.fromValue('A1b2'), 'A1b2');
    assert.throws(() => service.assertClaimedPersonalNumber(asserted.fromValue('A1b2'), '0012345'), { code: 'PERSONAL_NUMBER_ASSERTION_MISMATCH' });
    service.assertClaimedPersonalNumber(asserted.fromValue('0012345'), '0012345');
});
test('lookup never rewrites external binding or consults credential revocation in number-only mode', async () => {
    const user = { _id: 'actor', personalNumber: '0012345', externalIdentity: { provider: 'legacy', subject: 'opaque-subject' } };
    const service = new AuthenticatedIdentityService({ personalNumberService, userRepository: {
        findByPersonalNumber: async value => { assert.equal(value, '0012345'); return user; },
        assertIdentitySessionCurrent: () => assert.fail('No credential in this mode'),
        findByExternalIdentity: () => assert.fail('No external mapping in this mode'),
        bindExternalIdentity: () => assert.fail('Must not alter existing provider binding')
    } });
    assert.equal(await service.resolveUser(asserted.fromValue('0012345')), user);
    assert.deepEqual(user.externalIdentity, { provider: 'legacy', subject: 'opaque-subject' });
    assert.deepEqual(await service.logout(asserted.fromValue('0012345')), { loggedOut: true, serverSessionEnded: false, identityAssurance: 'client-asserted' });
});
