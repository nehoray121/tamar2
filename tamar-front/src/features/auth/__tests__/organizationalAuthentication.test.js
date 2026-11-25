import test from 'node:test';
import assert from 'node:assert/strict';
import { createOrganizationalAuthentication } from '../organizationalAuthentication.js';
import { configureAccessTokenProvider, configurePersonalNumberContext, getAccessToken, getSocketAuthentication, createAuthenticatedHttpClient, revokeCurrentAccessSession } from '../../tickets/boards/api/authenticatedHttpClient.js';

const deferred = () => { let resolve; const promise = new Promise(r => { resolve = r; }); return { promise, resolve }; };
const response = data => ({ ok: true, status: 200, text: async () => JSON.stringify({ success: true, data }), headers: new Headers() });
const reset = () => { delete globalThis.__TAMAR_AUTH__; configurePersonalNumberContext(null); };
const profileAdapter = (personalNumber = '0012345') => ({ load: async () => ({ personalNumber }), getState: () => ({ status: 'ready', profile: { personalNumber } }), clear() {} });

test('the organizational request sends only the profile number in the body', async () => {
    reset(); let externalCalls = 0;
    globalThis.__TAMAR_AUTH__ = { getAccessToken() { externalCalls++; throw new Error('Unexpected host call'); } };
    const runtime = createOrganizationalAuthentication({ sharePoint: profileAdapter() });
    await runtime.refreshProfile();
    const request = createAuthenticatedHttpClient({ fetchImpl: async (_path, options) => {
        assert.equal(options.headers['X-Tamar-Personal-Number'], undefined);
        assert.equal(options.headers.Authorization, undefined); assert.equal(options.credentials, undefined);
        assert.deepEqual(JSON.parse(options.body), { personalNumber: '0012345' });
        return response({ status: 'ACCESS_REQUIRED' });
    } });
    assert.equal((await request('/api/auth/me', { method: 'POST', body: { personalNumber: '0012345' } })).data.status, 'ACCESS_REQUIRED');
    assert.equal(externalCalls, 0); assert.deepEqual(await getSocketAuthentication(), {});
    reset();
});

test('a number-only production request can receive server denial and grants no access', async () => {
    reset();
    const runtime = createOrganizationalAuthentication({ sharePoint: profileAdapter() });
    await runtime.refreshProfile();
    const request = createAuthenticatedHttpClient({ fetchImpl: async () => Response.json({
        success: false, error: { code: 'AUTHENTICATION_REQUIRED' }
    }, { status: 401 }) });
    await assert.rejects(request('/api/auth/me', { method: 'POST', body: { personalNumber: '0012345' }, notifyOnError: false }),
        { code: 'AUTHENTICATION_REQUIRED', status: 401 });
    reset();
});

test('local requests still require a local actor and have no host fallback', async () => {
    reset(); globalThis.__TAMAR_AUTH__ = { getAccessToken: () => 'ignored-token' };
    await assert.rejects(createAuthenticatedHttpClient({ fetchImpl() { assert.fail('No request without actor'); } })('/api/auth/me'), { code: 'PERSONAL_NUMBER_REQUIRED' });
    await assert.rejects(getSocketAuthentication(), { code: 'PERSONAL_NUMBER_REQUIRED' }); reset();
});

test('profile failure clears the prior actor and never activates local login', async () => {
    reset();
    const runtime = createOrganizationalAuthentication({ sharePoint: { load: async () => { throw new Error('missing SP'); }, getState: () => ({ status: 'unavailable' }), clear() {} } });
    configurePersonalNumberContext('0012345');
    await assert.rejects(runtime.refreshProfile(), /missing SP/);
    await assert.rejects(getSocketAuthentication(), { code: 'AUTH_TOKEN_UNAVAILABLE' }); reset();
});

test('local user creation keeps the current actor distinct from the target user', async () => {
    reset(); configurePersonalNumberContext('0012345');
    const request = createAuthenticatedHttpClient({ fetchImpl: async (_path, options) => {
        const headers = new Headers(options.headers);
        assert.equal(headers.get('X-Tamar-Personal-Number'), '0012345');
        assert.equal(headers.has('X-Tamar-Personal-Number-Encoded'), false);
        assert.equal(headers.has('Authorization'), false);
        assert.equal(headers.get('If-Match'), '"3"');
        assert.deepEqual(JSON.parse(options.body), { personalNumber: 'A1b2', displayName: 'Target user' });
        return response({ id: 'target' });
    } });
    await request('/api/users', {
        method: 'POST', body: { personalNumber: 'A1b2', displayName: 'Target user' },
        headers: { 'x-TAMAR-personal-number': 'A1b2', 'X-Tamar-Personal-Number-Encoded': 'A1b2', authorization: 'Bearer invalid', 'If-Match': '"3"' }
    });
    assert.deepEqual(await getSocketAuthentication(), { personalNumber: '0012345' }); reset();
});

test('every write verb sends the exact active identifier over compatible headers', async (t) => {
    reset(); t.after(reset);
    const samples = [
        ['00a01', 'X-Tamar-Personal-Number'], ['User-01.test', 'X-Tamar-Personal-Number'],
        [' שם, % ', 'X-Tamar-Personal-Number-Encoded'], ['a,b', 'X-Tamar-Personal-Number-Encoded']
    ];
    for (const [number, header] of samples) {
        configurePersonalNumberContext(number);
        const request = createAuthenticatedHttpClient({ baseUrl: 'http://localhost', fetchImpl: async (_path, options) => {
            const headers = new Headers(options.headers);
            const value = headers.get(header);
            assert.equal(header.endsWith('Encoded') ? decodeURIComponent(value) : value, number);
            assert.equal([...headers.keys()].filter(key => key.startsWith('x-tamar-personal-number')).length, 1);
            return response({});
        } });
        for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) await request('/api/tickets', { method, body: {} });
    }
});

test('identity error codes take precedence over a conflicting HTTP status and preserve request ID', async (t) => {
    reset(); t.after(reset); configurePersonalNumberContext('0012345');
    for (const [status, code, conflict, message] of [
        [401, 'PERSONAL_NUMBER_REQUIRED', false, /זיהוי המשתמש חסר/],
        [409, 'PERSONAL_NUMBER_REQUIRED', false, /זיהוי המשתמש חסר/],
        [409, 'SETTINGS_VERSION_CONFLICT', true, /הגדרות החדר השתנו/]
    ]) {
        let calls = 0;
        const request = createAuthenticatedHttpClient({ baseUrl: 'http://localhost', fetchImpl: async () => {
            calls += 1;
            return Response.json({ success: false, error: { code, requestId: 'fixture-id' } }, { status });
        } });
        await assert.rejects(request('/api/settings/rooms/example', { method: 'PUT', body: {}, notifyOnError: false }), {
            status, code, conflict, requestId: 'fixture-id', message
        });
        assert.equal(calls, 1);
    }
});

test('personal number context rejects empty and non-string identifiers without coercion', () => {
    reset();
    for (const value of [12345, '', '   ', {}, ['id']]) assert.throws(() => configurePersonalNumberContext(value), { code: 'PERSONAL_NUMBER_INVALID' });
    reset();
});

test('logout clears the organizational credential until explicit restore', async () => {
    reset();
    const runtime = createOrganizationalAuthentication({ sharePoint: profileAdapter() });
    await runtime.refreshProfile();
    assert.deepEqual(await runtime.logout(), { localSessionEnded: true, serverSessionEnded: false });
    await assert.rejects(getSocketAuthentication(), { code: 'AUTH_TOKEN_UNAVAILABLE' });
    await runtime.restore(); await runtime.refreshProfile();
    assert.deepEqual(await getSocketAuthentication(), {}); reset();
});

test('actor switch fences a pending HTTP body before it can return the previous user', async () => {
    reset(); configurePersonalNumberContext('0012345'); const pending = deferred();
    const request = createAuthenticatedHttpClient({ fetchImpl: async () => ({ ...response({}), text: () => pending.promise }) });
    const result = request('/api/auth/me'); const rejected = assert.rejects(result, { code: 'AUTH_TOKEN_UNAVAILABLE' });
    configurePersonalNumberContext('A1b2');
    pending.resolve(JSON.stringify({ success: true, data: { user: 'old' } })); await rejected;
    assert.deepEqual(await getSocketAuthentication(), { personalNumber: 'A1b2' }); reset();
});

test('explicit legacy provider still supplies refreshed bearer credentials and never uses SharePoint actor', async () => {
    reset(); let calls = 0; configureAccessTokenProvider(() => `local-token-${++calls}`);
    assert.equal(await getAccessToken(), 'local-token-1');
    assert.deepEqual(await getSocketAuthentication(), { accessToken: 'local-token-2' });
    const request = createAuthenticatedHttpClient({ fetchImpl: async (_path, options) => {
        assert.equal(options.headers.Authorization, 'Bearer local-token-3');
        assert.equal(options.headers['X-Tamar-Personal-Number'], undefined); return response({});
    } });
    await request('/api/auth/me'); reset();
});

test('explicit legacy provider change rejects a pending older token', async () => {
    reset(); const pending = deferred(); configureAccessTokenProvider(() => pending.promise);
    const token = getAccessToken(); const rejected = assert.rejects(token, { code: 'AUTH_TOKEN_UNAVAILABLE' });
    configureAccessTokenProvider(() => 'new-local-token'); pending.resolve('stale-local-token'); await rejected;
    assert.equal(await getAccessToken(), 'new-local-token'); reset();
});
