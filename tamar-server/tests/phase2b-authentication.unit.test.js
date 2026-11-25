const assert = require('node:assert/strict');
const { before, test } = require('node:test');
const IdentityClaimsMapper = require('../src/shared/auth/IdentityClaimsMapper.js');
const PersonalNumberService = require('../src/shared/auth/PersonalNumberService.js');
const User = require('../src/modules/users/models/User.js');
const AccessRequest = require('../src/modules/accessRequests/models/AccessRequest.js');
const { createAuthConfig, createPersonalNumberService, createVerifier, getAuthKeys, initializeAuthKeys, signToken } = require('./helpers/authFixture.js');

let config;
let verifier;
let mapper;
before(async () => {
    await initializeAuthKeys();
    config = createAuthConfig();
    verifier = createVerifier(config);
    mapper = new IdentityClaimsMapper({ authConfig: config, personalNumberService: createPersonalNumberService(config) });
});
const expectAuthFailure = async (operation) => assert.rejects(operation, (error) => error.statusCode === 401);
const request = (authorization, rawHeaders = authorization === undefined ? [] : ['Authorization', authorization]) => ({ headers: authorization === undefined ? {} : { authorization }, rawHeaders });

test('missing Authorization header is rejected', () => assert.throws(() => verifier.extractFromHttpRequest(request()), (error) => error.code === 'AUTHENTICATION_REQUIRED'));
test('non-Bearer Authorization scheme is rejected', () => assert.throws(() => verifier.extractFromHttpRequest(request('Basic abc')), (error) => error.code === 'INVALID_ACCESS_TOKEN'));
test('empty Bearer token is rejected', () => assert.throws(() => verifier.extractFromHttpRequest(request('Bearer ')), (error) => error.code === 'INVALID_ACCESS_TOKEN'));
test('oversized Bearer token is rejected', () => assert.throws(() => verifier.extractFromHttpRequest(request(`Bearer ${'a'.repeat(config.tokenMaxLength + 1)}`)), (error) => error.code === 'INVALID_ACCESS_TOKEN'));
test('multiple Authorization values are rejected', () => assert.throws(() => verifier.extractFromHttpRequest(request('Bearer abc', ['Authorization', 'Bearer abc', 'Authorization', 'Bearer def'])), (error) => error.code === 'INVALID_ACCESS_TOKEN'));
test('malformed JWT is rejected', () => expectAuthFailure(() => verifier.verify('not-a-jwt')));
test('invalid JWT signature is rejected', async () => { const token = await signToken({ privateKey: getAuthKeys().alternate.privateKey }); await expectAuthFailure(() => verifier.verify(token)); });
test('unknown JWKS key ID is rejected', async () => { const token = await signToken({ kid: 'missing-key' }); await expectAuthFailure(() => verifier.verify(token)); });
test('wrong token issuer is rejected', async () => { const token = await signToken({ issuer: 'https://other.example/' }); await expectAuthFailure(() => verifier.verify(token)); });
test('wrong token audience is rejected', async () => { const token = await signToken({ audience: 'api://other' }); await expectAuthFailure(() => verifier.verify(token)); });
test('expired token is rejected', async () => { const token = await signToken({ expiresIn: Math.floor(Date.now() / 1000) - 30 }); await expectAuthFailure(() => verifier.verify(token)); });
test('future not-before outside tolerance is rejected', async () => { const token = await signToken({ notBefore: Math.floor(Date.now() / 1000) + 120 }); await expectAuthFailure(() => verifier.verify(token)); });
test('alg none token is rejected', async () => {
    const encode = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');
    await expectAuthFailure(() => verifier.verify(`${encode({ alg: 'none', kid: 'none' })}.${encode({ iss: config.issuer, aud: config.audience, exp: 9999999999 })}.`));
});
test('disallowed asymmetric algorithm is rejected', async () => {
    const token = await signToken();
    const parts = token.split('.');
    parts[0] = Buffer.from(JSON.stringify({ alg: 'ES256', kid: 'primary-test-key' })).toString('base64url');
    await expectAuthFailure(() => verifier.verify(parts.join('.')));
});
test('missing subject claim is rejected by claim mapping', async () => {
    const { claims } = await verifier.verify(await signToken({ omitSubject: true }));
    assert.throws(() => mapper.mapVerifiedClaims(claims), (error) => error.code === 'IDENTITY_CLAIMS_INVALID');
});
test('missing personal-number claim is rejected', async () => {
    const { claims } = await verifier.verify(await signToken({ omitPersonalNumber: true }));
    assert.throws(() => mapper.mapVerifiedClaims(claims), (error) => error.code === 'PERSONAL_NUMBER_CLAIM_MISSING');
});
test('missing display-name claim is rejected', async () => {
    const { claims } = await verifier.verify(await signToken({ omitDisplayName: true }));
    assert.throws(() => mapper.mapVerifiedClaims(claims), (error) => error.code === 'IDENTITY_CLAIMS_INVALID');
});
test('verified personal-number claims preserve punctuation instead of imposing an account format', async () => {
    const { claims } = await verifier.verify(await signToken({ personalNumber: 'ABC-123' }));
    assert.equal(mapper.mapVerifiedClaims(claims).personalNumber, 'ABC-123');
});
test('valid signed Access Token maps to server-only canonical string context', async () => {
    const token = await signToken();
    const { claims } = await verifier.verify(token);
    const auth = mapper.mapVerifiedClaims(claims);
    assert.equal(auth.subject, 'subject-1');
    assert.equal(auth.personalNumber, '1000001');
    assert.equal('personalNumberLookupHash' in auth, false);
    assert.equal('accessToken' in auth, false);
});
test('token role claim grants no Tamar role in auth context', async () => {
    const { claims } = await verifier.verify(await signToken({ extraClaims: { role: 'SUPER_ADMIN', groups: ['admins'] } }));
    const auth = mapper.mapVerifiedClaims(claims);
    assert.equal('role' in auth, false);
    assert.equal('groups' in auth, false);
});
test('authoritative identity preserves leading zeros and surrounding spaces exactly', () => {
    const service = createPersonalNumberService();
    assert.equal(service.normalize('0010001'), '0010001');
    assert.equal(service.normalize(' 0010001 '), ' 0010001 ');
});
test('account identifiers are exact nonempty strings independent of legacy patterns', () => {
    const service = new PersonalNumberService({ signingKey: 'synthetic-contract', pattern: /^[A-Za-z0-9]{1,10}$/ });
    for (const value of ['A', '1', '1234567', '0012345', 'A1b2', 'AB12CD34', 'A1b2C3d4E5', 'a1b2']) {
        assert.equal(service.normalize(value), value);
    }
    for (const value of ['', '   ', 12345, null, {}, ['0012345']]) {
        assert.throws(() => service.normalize(value), { code: 'IDENTITY_CLAIMS_INVALID' });
    }
    const permissive = new PersonalNumberService({ signingKey: 'synthetic-contract', pattern: /.*/ });
    for (const value of ['12345678901', 'a b', 'a-b', ' A1b2', 'A1b2 ', 'A1b2\n', 'Ａ1b2', 'משתמש/א']) assert.equal(permissive.normalize(value), value);
});
test('presentation masking derives from full canonical string', () => {
    const service = createPersonalNumberService();
    assert.equal(service.mask('0010001'), '***0001');
});
test('unrelated socket room HMAC remains isolated from canonical number', () => {
    const left = createPersonalNumberService();
    const right = new PersonalNumberService({ signingKey: 'a-different-test-hmac-key-with-32-bytes', pattern: /^[0-9]+$/u });
    const identity = { provider: 'test', subject: 'same-subject' };
    assert.notEqual(left.identityRoom(identity), right.identityRoom(identity));
});
test('numeric personal-number claims are rejected instead of losing leading zeros', () => assert.throws(() => createPersonalNumberService().normalize(123456), { code: 'IDENTITY_CLAIMS_INVALID' }));
test('unsafe numeric personal-number claim is rejected', () => assert.throws(() => createPersonalNumberService().normalize(Number.MAX_VALUE)));
test('account identity normalization does not silently rewrite embedded characters', () => assert.equal(createPersonalNumberService().normalize('123\n456'), '123\n456'));
test('User schema stores canonical personal number as String and has no password', () => {
    assert.equal(User.schema.path('personalNumber').instance, 'String');
    for (const field of ['identityNumber', 'password', 'passwordHash', 'personalNumberLookupHash', 'personalNumberLast4', 'personalNumberMigrationState']) assert.equal(User.schema.path(field), undefined);
});
test('AccessRequest pending provision identity stores a hidden String', () => {
    assert.equal(AccessRequest.schema.path('requesterIdentitySnapshot.identityNumber'), undefined);
    assert.equal(AccessRequest.schema.path('requesterIdentitySnapshot.personalNumber').instance, 'String');
});
test('canonical personal number is excluded by normal User projection', () => {
    assert.equal(User.schema.path('personalNumber').options.select, false);
});
test('pending personal number is excluded by normal AccessRequest projection', () => {
    assert.equal(AccessRequest.schema.path('requesterIdentitySnapshot.personalNumber').options.select, false);
});
