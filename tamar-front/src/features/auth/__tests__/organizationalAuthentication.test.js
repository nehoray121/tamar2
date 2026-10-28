import test from 'node:test';
import assert from 'node:assert/strict';
import { createOrganizationalAuthentication } from '../organizationalAuthentication.js';
import { configureAccessTokenProvider, getAccessToken, createAuthenticatedHttpClient } from '../../tickets/boards/api/authenticatedHttpClient.js';

const deferred = () => { let resolve; const promise = new Promise((r) => { resolve = r; }); return { promise, resolve }; };
const reset = () => { delete globalThis.__TAMAR_AUTH__; configureAccessTokenProvider(null); };

test('host getAccessToken keeps its receiver and is acquired on every request for refresh', async () => {
    reset(); let calls = 0;
    globalThis.__TAMAR_AUTH__ = { marker: 'host', getAccessToken() { assert.equal(this.marker, 'host'); return `token-${++calls}`; } };
    assert.equal(await getAccessToken(), 'token-1'); assert.equal(await getAccessToken(), 'token-2'); reset();
});
test('configured token provider retains precedence over the host contract', async () => {
    reset(); globalThis.__TAMAR_AUTH__ = { getAccessToken: () => 'host' }; configureAccessTokenProvider(() => 'configured');
    assert.equal(await getAccessToken(), 'configured'); reset();
});
test('profile success cannot authenticate a Tamar HTTP request without an API token', async () => {
    reset(); let profileReads = 0;
    const runtime = createOrganizationalAuthentication({ sharePoint: { load: async () => { profileReads++; }, getState: () => ({ status: 'ready', profile: { id: 1, loginName: 'admin' } }), clear() {} } });
    await runtime.refreshProfile(); assert.equal(profileReads, 1);
    await assert.rejects(createAuthenticatedHttpClient({ fetchImpl() { assert.fail('No API request may be sent'); } })('/api/auth/me'), { code: 'AUTH_TOKEN_UNAVAILABLE' }); reset();
});
test('profile failure does not replace a valid approved token bridge or create local fallback', async () => {
    reset(); globalThis.__TAMAR_AUTH__ = { getAccessToken: () => 'approved-api-token' };
    const runtime = createOrganizationalAuthentication({ sharePoint: { load: async () => { throw new Error('missing SP'); }, getState: () => ({ status: 'unavailable' }), clear() {} } });
    assert.equal((await runtime.refreshProfile()).status, 'unavailable'); assert.equal(await getAccessToken(), 'approved-api-token'); reset();
});
for (const replace of ['configured', 'host-object', 'host-method']) test(`rejects in-flight token after ${replace} provider changes`, async () => {
    reset(); const pending = deferred();
    if (replace === 'configured') configureAccessTokenProvider(() => pending.promise);
    else globalThis.__TAMAR_AUTH__ = { getAccessToken: () => pending.promise };
    const token = getAccessToken(); const rejected = assert.rejects(token, { code: 'AUTH_TOKEN_UNAVAILABLE' });
    if (replace === 'configured') configureAccessTokenProvider(() => 'new-token');
    else if (replace === 'host-object') globalThis.__TAMAR_AUTH__ = { getAccessToken: () => 'new-token' };
    else globalThis.__TAMAR_AUTH__.getAccessToken = () => 'new-token';
    pending.resolve('stale-token'); await rejected; assert.equal(await getAccessToken(), 'new-token'); reset();
});
test('logout invalidates pending tokens, blocks host fallback, clears profiles, and requires explicit restore', async () => {
    reset(); const pending = deferred(); let cleared = 0; let logout = 0;
    globalThis.__TAMAR_AUTH__ = { getAccessToken: () => pending.promise, logout() { logout++; } };
    const runtime = createOrganizationalAuthentication({ sharePoint: { load: async () => {}, getState: () => ({ status: 'idle', profile: null }), clear() { cleared++; } } });
    const token = getAccessToken(); const rejected = assert.rejects(token, { code: 'AUTH_TOKEN_UNAVAILABLE' });
    assert.deepEqual(await runtime.logout(), { hostSessionEnded: true });
    pending.resolve('stale'); await rejected; await assert.rejects(getAccessToken(), { code: 'AUTH_TOKEN_UNAVAILABLE' });
    assert.equal(cleared, 1); assert.equal(logout, 1); assert.equal(runtime.hasAccessToken(), false);
    globalThis.__TAMAR_AUTH__.getAccessToken = () => 'fresh'; await runtime.restore(); assert.equal(await getAccessToken(), 'fresh'); reset();
});
test('missing host logout is reported honestly and rejected host logout keeps Tamar blocked', async () => {
    reset(); globalThis.__TAMAR_AUTH__ = { getAccessToken: () => 'api-token' };
    const runtime = createOrganizationalAuthentication(); assert.deepEqual(await runtime.logout(), { hostSessionEnded: false });
    await assert.rejects(getAccessToken(), { code: 'AUTH_TOKEN_UNAVAILABLE' });
    globalThis.__TAMAR_AUTH__.logout = () => { throw new Error('provider unavailable'); };
    await assert.rejects(runtime.logout(), /provider unavailable/u); await assert.rejects(getAccessToken(), { code: 'AUTH_TOKEN_UNAVAILABLE' }); reset();
});
test('Tamar API request carries only the API bearer and never SharePoint cookies/profile headers', async () => {
    reset(); globalThis.__TAMAR_AUTH__ = { getAccessToken: () => 'api-token' };
    const request = createAuthenticatedHttpClient({ fetchImpl: async (_path, options) => {
        assert.deepEqual(options.headers, { Accept: 'application/json', Authorization: 'Bearer api-token' });
        assert.equal(options.credentials, undefined); assert.equal(options.body, undefined);
        return { ok: true, status: 200, text: async () => '{"success":true,"data":{}}', headers: new Headers() };
    } });
    await request('/api/auth/me'); reset();
});

test('identity switch while HTTP is pending cannot restore the old backend user', async () => {
    reset(); const pending = deferred(); globalThis.__TAMAR_AUTH__ = { getAccessToken: () => 'old-api-token' };
    const request = createAuthenticatedHttpClient({ fetchImpl: () => pending.promise });
    const result = request('/api/auth/me'); const rejected = assert.rejects(result, { code: 'AUTH_TOKEN_UNAVAILABLE' });
    await Promise.resolve(); globalThis.__TAMAR_AUTH__ = { getAccessToken: () => 'new-api-token' };
    pending.resolve({ ok: true, status: 200, text: async () => '{"success":true,"data":{"user":"old"}}', headers: new Headers() });
    await rejected; reset();
});
test('logout between token fulfillment and HTTP continuation prevents the request', async () => {
    reset(); globalThis.__TAMAR_AUTH__ = { getAccessToken: () => 'old-api-token' };
    let requests = 0;
    const request = createAuthenticatedHttpClient({ fetchImpl: () => { requests++; assert.fail('Old identity must not reach transport'); } });
    const pending = request('/api/example', { method: 'POST', body: { synthetic: true } });
    const rejected = assert.rejects(pending, { code: 'AUTH_TOKEN_UNAVAILABLE' });
    await Promise.resolve(); createOrganizationalAuthentication().clear(); await rejected;
    assert.equal(requests, 0); reset();
});
