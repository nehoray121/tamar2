import test from 'node:test';
import assert from 'node:assert/strict';
import { createSharePointCurrentUserAdapter, resolveSharePointCurrentUserUrl, resolveSharePointRequest, normalizeSharePointCurrentUser } from '../sharepoint/sharePointCurrentUser.js';

const browser = (site = 'https://portal.example/sites/team') => {
    const windowObject = { location: new URL('https://portal.example/sites/team/app.aspx'), _spPageContextInfo: { webAbsoluteUrl: site } };
    windowObject.parent = windowObject;
    return windowObject;
};
const user = { Id: 17, LoginName: 'i:0#.w|EXAMPLE\\user', Title: 'Synthetic profile', Email: 'synthetic@example.invalid', IsSiteAdmin: true, personalNumber: '0000001' };
const response = (payload = { d: user }, overrides = {}) => ({ status: 200, ok: true, headers: new Headers({ 'content-type': 'application/json;odata=verbose' }), json: async () => payload, ...overrides });
const deferred = () => { let resolve; const promise = new Promise((r) => { resolve = r; }); return { promise, resolve }; };

test('discovers different SharePoint sites dynamically without a hardcoded path', () => {
    for (const site of ['https://portal.example', 'https://portal.example/sites/one/', 'https://portal.example/teams/other/subsite']) {
        assert.equal(resolveSharePointCurrentUserUrl({ windowObject: browser(site) }), `${site.replace(/\/$/u, '')}/_api/web/currentuser?$select=Id,LoginName,Title,Email`);
    }
});
test('server-relative page context and same-origin iframe parent are supported', () => {
    const windowObject = browser();
    delete windowObject._spPageContextInfo;
    windowObject.parent = browser('/sites/another');
    assert.match(resolveSharePointCurrentUserUrl({ windowObject }), /\/sites\/another\/_api\/web\/currentuser/u);
});
test('missing page context fails without a network request', async () => {
    const windowObject = browser(); delete windowObject._spPageContextInfo;
    const adapter = createSharePointCurrentUserAdapter({ windowObject, fetchImpl() { assert.fail('No request allowed'); } });
    await assert.rejects(adapter.load(), { code: 'SP_CONTEXT_MISSING' });
    assert.equal(adapter.getState().profile, null);
});
test('explicit same-origin deployment site works without SharePoint page context', () => {
    const windowObject = browser(); delete windowObject._spPageContextInfo;
    assert.match(resolveSharePointCurrentUserUrl({ windowObject, siteUrl: '/sites/configured' }), /\/sites\/configured\/_api/u);
});
test('organizational HTTP is rejected while loopback development HTTP is supported', () => {
    const windowObject = browser(); windowObject.location = new URL('http://portal.example/app');
    assert.throws(() => resolveSharePointCurrentUserUrl({ windowObject, siteUrl: 'http://portal.example/sites/a' }), { code: 'SP_SITE_INVALID' });
    windowObject.location = new URL('http://127.0.0.1:5187/');
    assert.match(resolveSharePointCurrentUserUrl({ windowObject, siteUrl: 'http://127.0.0.1:5187/sites/a' }), /^http:\/\/127\.0\.0\.1:5187\//u);
});
test('cross-origin parent access fails closed without reading its context', () => {
    const windowObject = browser();
    windowObject.parent = { get location() { throw new DOMException('Blocked', 'SecurityError'); } };
    assert.throws(() => resolveSharePointCurrentUserUrl({ windowObject }), { code: 'SP_CROSS_ORIGIN_CONTEXT' });
    assert.match(resolveSharePointCurrentUserUrl({ windowObject, siteUrl: '/sites/configured' }), /\/sites\/configured\/_api/u);
});
for (const siteUrl of ['https://user:secret@portal.example/sites/a', 'https://portal.example/sites/a?x=1', 'https://portal.example/sites/a#x', 'javascript:alert(1)', 'file:///sites/a', '//evil.example/a', 'https://portal.example/a/../b', 'https://portal.example/a/%2e%2e/b', 'https://portal.example/a%2fb', 'https://portal.example/a%5cb', 'https://portal.example/a%252fb', 'https://portal.example\\evil', ' https://portal.example/a', 'not-a-url']) {
    test(`rejects malformed or ambiguous site URL ${siteUrl}`, () => {
        assert.throws(() => resolveSharePointCurrentUserUrl({ windowObject: browser(), siteUrl }), { code: 'SP_SITE_INVALID' });
    });
}
test('page context cannot grant permission for an external SharePoint origin', () => {
    assert.throws(() => resolveSharePointCurrentUserUrl({ windowObject: browser('https://elsewhere.example/sites/a'), allowedOrigins: ['https://elsewhere.example'], allowCrossOriginCredentials: true }), { code: 'SP_ORIGIN_NOT_ALLOWED' });
});
test('external deployment URL requires both approved exact origin and credentials opt-in', () => {
    const options = { windowObject: browser(), siteUrl: 'https://sharepoint.example/sites/a' };
    for (const extra of [{}, { allowedOrigins: ['https://sharepoint.example'] }, { allowCrossOriginCredentials: true }, { allowCrossOriginCredentials: true, allowedOrigins: ['https://sharepoint.example.evil'] }]) {
        assert.throws(() => resolveSharePointRequest({ ...options, ...extra }), { code: 'SP_ORIGIN_NOT_ALLOWED' });
    }
    assert.deepEqual(resolveSharePointRequest({ ...options, allowedOrigins: ['https://sharepoint.example'], allowCrossOriginCredentials: true }), { url: 'https://sharepoint.example/sites/a/_api/web/currentuser?$select=Id,LoginName,Title,Email', mode: 'cors', credentials: 'include' });
});
for (const allowedOrigins of [['https://sharepoint.example/sites/a'], ['http://sharepoint.example'], ['https://user:pw@sharepoint.example'], ['https://sharepoint.example?x=1'], ['*'], 'https://sharepoint.example']) {
    test(`rejects invalid trusted origin configuration ${JSON.stringify(allowedOrigins)}`, () => assert.throws(() => resolveSharePointRequest({ windowObject: browser(), allowedOrigins }), { code: 'SP_CONFIG_INVALID' }));
}
test('normalizes supported profile fields only, with missing email and title allowed', () => {
    assert.deepEqual(normalizeSharePointCurrentUser({ d: user }), { id: 17, loginName: user.LoginName, displayName: user.Title, email: user.Email });
    assert.deepEqual(normalizeSharePointCurrentUser({ Id: 17, LoginName: user.LoginName }), { id: 17, loginName: user.LoginName, displayName: null, email: null });
});
test('invalid profile responses cannot establish a profile', () => {
    for (const payload of [null, {}, [], { Id: 0, LoginName: 'a' }, { Id: '17', LoginName: 'a' }, { Id: 17, LoginName: '' }, { Id: 17, LoginName: 123 }]) assert.throws(() => normalizeSharePointCurrentUser(payload), { code: 'SP_USER_INVALID' });
});
test('authenticated same-origin GET uses cookies only on SharePoint request, never a Tamar bearer', async () => {
    const adapter = createSharePointCurrentUserAdapter({ windowObject: browser(), fetchImpl: async (url, options) => {
        assert.match(url, /\/sites\/team\/_api\/web\/currentuser/u);
        assert.equal(options.credentials, 'same-origin'); assert.equal(options.mode, 'same-origin');
        assert.equal(options.redirect, 'manual'); assert.equal(options.cache, 'no-store'); assert.equal(options.method, 'GET');
        assert.deepEqual(Object.keys(options.headers), ['Accept']);
        return response();
    } });
    assert.equal((await adapter.load()).id, 17); assert.equal(adapter.getState().status, 'ready');
});
test('configured CORS request uses browser credentials and cannot bypass a CORS failure', async () => {
    const adapter = createSharePointCurrentUserAdapter({ windowObject: browser(), siteUrl: 'https://sharepoint.example/sites/team', allowedOrigins: ['https://sharepoint.example'], allowCrossOriginCredentials: true,
        fetchImpl: async (_url, options) => { assert.equal(options.mode, 'cors'); assert.equal(options.credentials, 'include'); throw new TypeError('CORS blocked'); } });
    await assert.rejects(adapter.load(), { code: 'SP_NETWORK_FAILURE' }); assert.equal(adapter.getState().profile, null);
});
for (const [name, options, code] of [
    ['missing or expired session', { status: 401, ok: false }, 'SP_SESSION_MISSING'],
    ['forbidden session', { status: 403, ok: false }, 'SP_FORBIDDEN'],
    ['unavailable service', { status: 503, ok: false }, 'SP_UNAVAILABLE'],
    ['manual login redirect', { status: 302, ok: false }, 'SP_AUTH_REDIRECT'],
    ['opaque login redirect', { status: 0, type: 'opaqueredirect' }, 'SP_AUTH_REDIRECT'],
    ['followed redirect', { redirected: true }, 'SP_AUTH_REDIRECT'],
    ['unexpected response URL', { url: 'https://portal.example/login' }, 'SP_AUTH_REDIRECT'],
    ['HTML login page', { headers: new Headers({ 'content-type': 'text/html' }) }, 'SP_RESPONSE_INVALID'],
    ['invalid JSON', { json: async () => { throw new SyntaxError(); } }, 'SP_RESPONSE_INVALID']
]) test(`handles ${name} without retaining stale identity`, async () => {
    let next = response();
    const adapter = createSharePointCurrentUserAdapter({ windowObject: browser(), fetchImpl: async () => next });
    await adapter.load(); next = response(undefined, options);
    await assert.rejects(adapter.load(), { code }); assert.equal(adapter.getState().profile, null);
});
test('handles network failure and bounded request timeout', async () => {
    const failed = createSharePointCurrentUserAdapter({ windowObject: browser(), fetchImpl: async () => { throw new TypeError('offline'); } });
    await assert.rejects(failed.load(), { code: 'SP_NETWORK_FAILURE' });
    const timed = createSharePointCurrentUserAdapter({ windowObject: browser(), timeoutMs: 1, fetchImpl: (_url, { signal }) => new Promise((_resolve, reject) => signal.addEventListener('abort', () => reject(new DOMException('Abort', 'AbortError')))) });
    await assert.rejects(timed.load(), { code: 'SP_REQUEST_TIMEOUT' });
});
test('identity switching rejects older asynchronous profile responses', async () => {
    const old = deferred(); let calls = 0;
    const adapter = createSharePointCurrentUserAdapter({ windowObject: browser(), fetchImpl: () => ++calls === 1 ? old.promise : Promise.resolve(response({ ...user, Id: 29, LoginName: 'second' })) });
    const first = adapter.load(); const rejected = assert.rejects(first, { code: 'SP_REQUEST_SUPERSEDED' });
    await adapter.load(); old.resolve(response()); await rejected;
    assert.equal(adapter.getState().profile.loginName, 'second');
});
test('logout clearing invalidates a response even while its JSON body is pending', async () => {
    const body = deferred();
    const adapter = createSharePointCurrentUserAdapter({ windowObject: browser(), fetchImpl: async () => response(undefined, { json: () => body.promise }) });
    const loading = adapter.load(); const rejected = assert.rejects(loading, { code: 'SP_REQUEST_SUPERSEDED' });
    await Promise.resolve(); adapter.clear(); body.resolve({ d: user }); await rejected;
    assert.deepEqual(adapter.getState(), { status: 'idle', profile: null, errorCode: null });
});

test('rejects a profile when its trusted web changes while fetch is pending', async () => {
    const pending = deferred(); const windowObject = browser(); let bodyRead = false;
    const adapter = createSharePointCurrentUserAdapter({ windowObject, fetchImpl: () => pending.promise });
    const loading = adapter.load(); const rejected = assert.rejects(loading, { code: 'SP_CONTEXT_CHANGED' });
    windowObject._spPageContextInfo.webAbsoluteUrl = 'https://portal.example/sites/second';
    pending.resolve(response(undefined, { json: async () => { bodyRead = true; return { d: user }; } }));
    await rejected; assert.equal(bodyRead, false);
    assert.deepEqual(adapter.getState(), { status: 'unavailable', profile: null, errorCode: 'SP_CONTEXT_CHANGED' });
});

for (const change of ['different-web', 'missing-context', 'untrusted-origin', 'different-parent-web']) {
    test(`rejects delayed profile JSON after trusted context becomes ${change}`, async () => {
        const body = deferred(); const entered = deferred(); const windowObject = browser();
        if (change === 'different-parent-web') {
            windowObject.parent = browser(); delete windowObject._spPageContextInfo;
        }
        const adapter = createSharePointCurrentUserAdapter({ windowObject, fetchImpl: async () => response(undefined, {
            json: () => { entered.resolve(); return body.promise; }
        }) });
        const loading = adapter.load(); const rejected = assert.rejects(loading, { code: 'SP_CONTEXT_CHANGED' });
        await entered.promise;
        if (change === 'missing-context') delete windowObject._spPageContextInfo;
        else if (change === 'different-parent-web') windowObject.parent._spPageContextInfo.webAbsoluteUrl = 'https://portal.example/sites/second';
        else windowObject._spPageContextInfo.webAbsoluteUrl = change === 'untrusted-origin' ? 'https://untrusted.example/sites/second' : 'https://portal.example/sites/second';
        body.resolve({ d: user }); await rejected;
        assert.equal(adapter.getState().profile, null);
    });
}

test('accepts canonical-equivalent web context and explicit deployment context despite unrelated page navigation', async () => {
    for (const explicit of [false, true]) {
        const body = deferred(); const entered = deferred(); const windowObject = browser();
        const adapter = createSharePointCurrentUserAdapter({ windowObject, ...(explicit ? {siteUrl:'/sites/configured'} : {}),
            fetchImpl: async () => response(undefined, {json:()=>{entered.resolve(); return body.promise;}}) });
        const loading=adapter.load(); await entered.promise;
        windowObject._spPageContextInfo.webAbsoluteUrl=explicit ? 'https://portal.example/sites/other' : 'https://portal.example/sites/team/';
        body.resolve({d:user}); assert.equal((await loading).id,user.Id);
    }
});

test('a new explicit load recovers on the new trusted web after a rejected stale profile', async () => {
    const pending=deferred(); const windowObject=browser(); let calls=0;
    const adapter=createSharePointCurrentUserAdapter({windowObject,fetchImpl:async url=>{
        if(++calls===1)return pending.promise;
        assert.match(url,/\/sites\/second\/_api\/web\/currentuser/u);return response({d:{...user,Id:29}});
    }});
    const loading=adapter.load(); const rejected=assert.rejects(loading,{code:'SP_CONTEXT_CHANGED'});
    windowObject._spPageContextInfo.webAbsoluteUrl='https://portal.example/sites/second';pending.resolve(response());await rejected;
    assert.equal((await adapter.load()).id,29);assert.equal(adapter.getState().status,'ready');
});
