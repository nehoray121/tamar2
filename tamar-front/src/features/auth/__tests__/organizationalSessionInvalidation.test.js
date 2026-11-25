import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { EventEmitter } from 'node:events';
import { create } from 'zustand';
import { runAuthenticationRetry } from '../startupRetry.js';
import { createNavigationRuntime, routeView, routeUrl, viewUrl, parseRoute } from '../../../app/routing/tamarNavigation.js';
import { hasApplicationAccess } from '../applicationAccess.js';
import { createOrganizationalAuthentication } from '../organizationalAuthentication.js';
import { createSharePointCurrentUserAdapter } from '../sharepoint/sharePointProfile.js';
import { configureAccessTokenProvider, configurePersonalNumberContext, getAccessToken, getSocketAuthentication, suspendAccessTokenProvider, createAuthenticatedHttpClient } from '../../tickets/boards/api/authenticatedHttpClient.js';
import { registerSettingsNavigationGuard, runSettingsGuardedTransition } from '../../settings/services/settingsNavigationGuard.js';
import { findValidatedSelection, resolveSingleChoiceEntry } from '../../rooms/services/hierarchyAutoEntry.js';
import { createRuntimeOrganizationApi } from '../../rooms/services/runtimeOrganizationApi.js';

const deferred = () => { let resolve, reject; const promise = new Promise((r, j) => { resolve = r; reject = j; }); return { promise, resolve, reject }; };

// Execute production function bodies unchanged, substituting only ESM wiring
// and the browser/transport dependencies. No browser or database is contacted.
const execute = (url, scope, expectedImports) => {
    const original = fs.readFileSync(url, 'utf8');
    assert.equal((original.match(/^import /gm) || []).length, expectedImports);
    const names = [...original.matchAll(/export const (\w+)/g)].map(m => m[1]);
    const source = original.replace(/^import .*;\r?\n/gm, '').replaceAll('import.meta.env', '({})').replaceAll('export const ', 'const ');
    const context = { ...scope, module: { exports: {} } };
    vm.runInNewContext(source + `\nmodule.exports = {${names.join(',')}};`, context);
    return context.module.exports;
};

function harness({ runtimeGate } = {}) {
    configurePersonalNumberContext(null);
    let principal = 'old-token', profileLoad = async () => ({ personalNumber: '0012345' }), contextLoad;
    const adapter = createSharePointCurrentUserAdapter({ getCurrentUser: () => profileLoad() });
    const runtime = createOrganizationalAuthentication({ sharePoint: adapter });
    const sockets = [], socketEvents = [];
    class FakeSocket extends EventEmitter {
        constructor(options) { super(); this.options = options; this.connected = false; this.active = false; }
        connect() { this.active = true; this.connected = true; this.emit('connect'); return this; }
        disconnect() { this.active = false; this.connected = false; return this; }
    }
    const socket = execute(new URL('../../tickets/boards/realtime/boardSocket.js', import.meta.url), {
        getApiBaseUrl: () => 'https://api.tamar.invalid',
        io: (_url, options) => { const s = new FakeSocket(options); sockets.push(s); return s; },
        getSocketAuthentication, BOARD_TYPES: { OPEN: 'OPEN', CLOSED: 'CLOSED', EXTERNAL_SENT: 'EXTERNAL_SENT', EXTERNAL_RECEIVED: 'EXTERNAL_RECEIVED' },
        setTimeout, clearTimeout, queueMicrotask,
        LOCAL_TRANSFER_RESOLVED_EVENT: 'tamar:transfer-resolved',
        window: { dispatchEvent: event => socketEvents.push(event), addEventListener() {}, removeEventListener() {} },
        CustomEvent: class { constructor(type, { detail }) { this.type = type; this.detail = detail; } }
    }, 5);
    contextLoad = async () => ({ authState: { status: 'ACCESS_REQUEST_PENDING', user: { id: principal } }, hierarchy: {} });
    const storage = new Map();
    const store = execute(new URL('../../../store/session.store.js', import.meta.url), {
        create, AbortController, runAuthenticationRetry, tamarNavigation: createNavigationRuntime(null), routeView, routeUrl, viewUrl, parseRoute, getRuntimeAuthentication: () => runtimeGate?.promise ?? Promise.resolve(runtime),
        loadRuntimeOrganizationContext: options => contextLoad(options), runSettingsGuardedTransition,
        closeBoardSocket: socket.closeBoardSocket, refreshSubscribedData: socket.refreshSubscribedData, suspendAccessTokenProvider, revokeCurrentAccessSession: async () => ({serverSessionEnded:true}),
        findValidatedSelection, resolveSingleChoiceEntry, hasApplicationAccess,
        window: { location: { pathname: '/', search: '' }, history: { pushState() {} }, sessionStorage: { getItem: key => storage.get(key) ?? null, setItem: (key, value) => storage.set(key, value), removeItem: key => storage.delete(key) } }
    }, 10).useSessionStore;
    const h = { store, runtime, adapter, socket, sockets, socketEvents, hostLogouts: 0,
        principal: value => { principal = value; }, profileLoad: value => { profileLoad = value; }, contextLoad: value => { contextLoad = value; },
        authority() { store.setState({ authRuntimeMode: 'organizational-sso', authStatus: 'authenticated', currentUser: { id: 'old' }, memberships: [{ id: 'old-membership' }], capabilities: { manageSystem: true }, isAdmin: true, selectedRoom: { id: 'old-room' }, organizationHierarchy: { rooms: [{ id: 'old-room' }] } }); },
        cleanup() { store.getState().markBrowserSessionStale(); runtime.clear(); socket.closeBoardSocket(); configurePersonalNumberContext(null); }
    };
    return h;
}

test('external identity loss clears authority, profile and Socket synchronously while a draft guard refuses logout', async () => {
    const h = harness(); let guards = 0;
    const unregister = registerSettingsNavigationGuard(() => { guards++; return false; });
    try {
        await h.store.getState().initializeRuntimeContext(); h.authority();
        await h.runtime.refreshProfile();
        assert.equal(h.adapter.getState().profile.personalNumber, '0012345');
        h.socket.subscribeSystemRealtime({}); const oldSocket = h.sockets[0];
        assert.equal(h.store.getState().logoutOrganizationalSession(), false);
        assert.equal(h.store.getState().currentUser.id, 'old');
        const done = h.store.getState().invalidateOrganizationalSession();
        const state = h.store.getState();
        assert.equal(state.currentUser, null); assert.equal(state.isAdmin, false);
        assert.equal(state.memberships.length, 0); assert.equal(Object.keys(state.capabilities).length, 0);
        assert.equal(state.organizationHierarchy.rooms.length, 0); assert.equal(state.selectedRoom, null);
        assert.equal(state.authStatus, 'unavailable'); assert.equal(h.adapter.getState().profile, null);
        assert.equal(oldSocket.connected, false); assert.equal(oldSocket.eventNames().length, 0);
        assert.equal(h.runtime.hasAccessToken(), false); assert.equal(guards, 1); assert.equal(h.hostLogouts, 0);
        await assert.rejects(getSocketAuthentication(), { code: 'AUTH_TOKEN_UNAVAILABLE' });
        assert.equal((await done).invalidated, true);
    } finally { unregister(); h.cleanup(); }
});

test('external invalidation fences a pending authenticated HTTP reply and Socket handshake', async () => {
    const h = harness(), pending = deferred(), started = deferred();
    try {
        await h.store.getState().initializeRuntimeContext(); h.authority();
        let requests = 0, handshakes = 0;
        const request = createAuthenticatedHttpClient({ fetchImpl: () => { requests++; started.resolve(); return pending.promise; } })('/api/example');
        const rejected = assert.rejects(request, { code: 'AUTH_TOKEN_UNAVAILABLE' });
        await started.promise;
        h.socket.subscribeSystemRealtime({}); const handshake = h.sockets[0].options.auth(() => { handshakes++; });
        const invalidation = h.store.getState().invalidateOrganizationalSession();
        pending.resolve({ ok: true, status: 200, headers: new Headers(), text: async () => '{"success":true,"data":{}}' });
        await Promise.all([rejected, handshake, invalidation]);
        assert.equal(requests, 1); assert.equal(handshakes, 0);
        h.principal('new-user'); await assert.rejects(getSocketAuthentication(), { code: 'AUTH_TOKEN_UNAVAILABLE' });
        await h.store.getState().restoreOrganizationalSession();
        assert.deepEqual(await getSocketAuthentication(), {}); assert.equal(h.store.getState().currentUser.id, 'new-user');
    } finally { h.cleanup(); }
});

test('an old HTTP body and initialization cannot restore authority after external invalidation', async () => {
    const h = harness(), body = deferred();
    try {
        await h.store.getState().initializeRuntimeContext(); h.authority();
        const request = createAuthenticatedHttpClient({ fetchImpl: async () => ({ ok: true, status: 200, headers: new Headers(), text: () => body.promise }) });
        h.contextLoad(async () => { await request('/api/auth/me'); return { authState: { status: 'ACCESS_REQUEST_PENDING', user: { id: 'old' } }, hierarchy: {} }; });
        const load = h.store.getState().initializeRuntimeContext({ force: true });
        await Promise.resolve(); await Promise.resolve();
        await h.store.getState().invalidateOrganizationalSession();
        body.resolve('{"success":true,"data":{"user":"old"}}'); await load;
        assert.equal(h.store.getState().currentUser, null); assert.equal(h.store.getState().authStatus, 'unavailable');
    } finally { h.cleanup(); }
});

test('invalidation before runtime resolution cancels an already requested restore', async () => {
    const gate = deferred(), h = harness({ runtimeGate: gate });
    try {
        h.authority(); const restore = h.store.getState().restoreOrganizationalSession();
        const invalidation = h.store.getState().invalidateOrganizationalSession();
        await assert.rejects(getSocketAuthentication(), { code: 'AUTH_TOKEN_UNAVAILABLE' });
        gate.resolve(h.runtime); assert.equal(await restore, false); await invalidation;
        assert.equal(h.runtime.hasAccessToken(), false); assert.equal(h.store.getState().currentUser, null);
    } finally { h.cleanup(); }
});

test('delayed profile during restore cannot report success or resurrect a cleared profile', async () => {
    const h = harness(), pending = deferred();
    try {
        await h.store.getState().initializeRuntimeContext(); h.authority();
        await h.runtime.refreshProfile();
        assert.equal(h.adapter.getState().profile.personalNumber, '0012345');
        h.profileLoad(() => pending.promise);
        const restore = h.store.getState().restoreOrganizationalSession(); await Promise.resolve();
        await h.store.getState().invalidateOrganizationalSession();
        pending.resolve({ personalNumber: '0012345' });
        assert.equal(await restore, false); assert.equal(h.adapter.getState().profile, null);
        assert.equal(h.runtime.hasAccessToken(), false); assert.equal(h.store.getState().currentUser, null);
    } finally { h.cleanup(); }
});

test('a pending draft decision from the previous identity cannot log out the explicitly restored identity', async () => {
    const h = harness(); let decision;
    const unregister = registerSettingsNavigationGuard(action => new Promise(resolve => { decision = () => resolve(action()); }));
    try {
        await h.store.getState().initializeRuntimeContext(); h.authority();
        const logout = h.store.getState().logoutOrganizationalSession();
        await h.store.getState().invalidateOrganizationalSession(); h.principal('new-token');
        await h.store.getState().restoreOrganizationalSession(); decision();
        assert.equal(await logout, false); assert.equal(h.hostLogouts, 0);
        assert.equal(h.store.getState().currentUser.id, 'new-token'); assert.deepEqual(await getSocketAuthentication(), {});
    } finally { unregister(); h.cleanup(); }
});

test('ordinary user logout honors the draft guard and closes the Tamar session', async () => {
    const h = harness(); let decision;
    const unregister = registerSettingsNavigationGuard(action => new Promise(resolve => { decision = () => resolve(action()); }));
    try {
        await h.store.getState().initializeRuntimeContext(); h.authority();
        const logout = h.store.getState().logoutOrganizationalSession();
        assert.equal(h.store.getState().currentUser.id, 'old');
        await h.store.getState().initializeRuntimeContext({ force: true, preserveAuthenticatedView: true });
        decision();
        assert.deepEqual(await logout, { localSessionEnded: true, serverSessionEnded: false });
        assert.equal(h.store.getState().currentUser, null); await assert.rejects(getSocketAuthentication(), { code: 'AUTH_TOKEN_UNAVAILABLE' });
    } finally { unregister(); h.cleanup(); }
});

test('organizational invalidation does not reset an established local development session', async () => {
    const h = harness();
    try {
        configureAccessTokenProvider(() => 'old-token');
        h.store.setState({ authRuntimeMode: 'local-personal-number', currentUser: { id: 'local' }, authStatus: 'authenticated' });
        assert.equal(h.store.getState().invalidateOrganizationalSession(), false);
        assert.equal(h.store.getState().currentUser.id, 'local'); assert.equal(await getAccessToken(), 'old-token');
    } finally { h.cleanup(); }
});

test('a throwing store subscriber cannot postpone actor denial, Socket disposal or pending runtime cleanup', async () => {
    const gate = deferred(), h = harness({ runtimeGate: gate }); let unsubscribe;
    try {
        h.authority(); h.socket.subscribeSystemRealtime({});
        unsubscribe = h.store.subscribe(() => { throw new Error('Synthetic subscriber failure'); });
        assert.throws(() => h.store.getState().invalidateOrganizationalSession(), /Synthetic subscriber failure/);
        assert.equal(h.store.getState().currentUser, null); assert.equal(h.sockets[0].connected, false);
        await assert.rejects(getSocketAuthentication(), { code: 'AUTH_TOKEN_UNAVAILABLE' });
        gate.resolve(h.runtime); await Promise.resolve();
        assert.equal(h.runtime.hasAccessToken(), false); assert.equal(h.adapter.getState().profile, null);
    } finally { unsubscribe?.(); h.cleanup(); }
});

test('bootstrap waits for the SharePoint lookup, sends only the number and denies an unknown account', async () => {
    const h = harness(), pending = deferred(), requests = [];
    try {
        h.profileLoad(() => pending.promise);
        h.contextLoad(createRuntimeOrganizationApi(createAuthenticatedHttpClient({ fetchImpl: async (path, options) => {
            requests.push({ path, options });
            return { ok: true, status: 200, headers: new Headers(), text: async () => JSON.stringify({ success: true, data: { status: 'ACCESS_REQUIRED', reason: 'USER_NOT_PROVISIONED', identity: { personalNumber: '0012345' } } }) };
        } })));
        const load = h.store.getState().initializeRuntimeContext();
        await Promise.resolve(); await Promise.resolve();
        assert.equal(requests.length, 0); assert.equal(hasApplicationAccess(h.store.getState()), false);
        pending.resolve({ personalNumber: '0012345', displayName: 'Changed name' }); await load;
        assert.equal(requests.length, 1); assert.equal(requests[0].path, 'https://api.tamar.invalid/api/auth/me');
        assert.equal(requests[0].options.method, 'POST');
        assert.deepEqual(JSON.parse(requests[0].options.body), { personalNumber: '0012345' });
        assert.equal(requests[0].options.headers['X-Tamar-Personal-Number'], undefined);
        assert.equal(requests[0].options.headers.Authorization, undefined); assert.equal(requests[0].options.credentials, undefined);
        assert.equal(h.store.getState().authorizationStatus, 'DENIED');
        assert.match(h.store.getState().authError, /אינו רשום בתמר/);
        assert.equal(hasApplicationAccess(h.store.getState()), false);
        assert.equal(h.store.getState().currentUser, null);
    } finally { h.cleanup(); }
});

test('missing, malformed or failed SharePoint profile ends loading without a Tamar login request', async () => {
    for (const profile of [undefined, {}, { personalNumber: 12345 }, { personalNumber: '   ' }, { personalNumber: {} }]) {
        const h = harness(); let requests = 0;
        try {
            h.profileLoad(async () => { if (profile === null) throw new Error('private SharePoint failure'); return profile; });
            h.contextLoad(async () => { requests++; assert.fail('Invalid profile reached Tamar API'); });
            await h.store.getState().initializeRuntimeContext();
            assert.equal(requests, 0); assert.equal(h.store.getState().authStatus, 'unavailable');
            assert.equal(h.store.getState().authorizationStatus, 'DENIED');
            assert.equal(h.store.getState().currentUser, null); assert.equal(h.store.getState().selectedRoom, null);
            assert.equal(hasApplicationAccess(h.store.getState()), false);
            assert.ok(h.store.getState().authError.length > 10);
        } finally { h.cleanup(); }
    }
});

test('account restore clears prior shell authority before a delayed new profile completes', async () => {
    const h = harness(), pending = deferred();
    try {
        await h.store.getState().initializeRuntimeContext(); h.authority();
        h.store.setState({ authorizationStatus: 'AUTHORIZED' });
        h.profileLoad(() => pending.promise);
        const restore = h.store.getState().restoreOrganizationalSession();
        assert.equal(h.store.getState().currentUser, null);
        assert.equal(h.store.getState().selectedRoom, null);
        assert.equal(hasApplicationAccess(h.store.getState()), false);
        pending.resolve({ personalNumber: '0012345' }); await restore;
        assert.equal(h.store.getState().authorizationStatus, 'ACCESS_REQUEST_PENDING');
    } finally { h.cleanup(); }
});

test('root cleanup cancels a pending profile and a fresh StrictMode-style setup can initialize', async () => {
    const h = harness(), oldProfile = deferred(); let requests = 0;
    try {
        h.profileLoad(() => oldProfile.promise);
        h.contextLoad(async options => {
            requests++; assert.equal(options.personalNumber, 'New0002');
            return { authState: { status: 'ACCESS_REQUEST_PENDING', user: { id: 'new' } }, hierarchy: {} };
        });
        const oldLoad = h.store.getState().initializeRuntimeContext();
        await Promise.resolve(); await Promise.resolve();
        h.store.getState().markBrowserSessionStale();
        assert.equal(h.adapter.getState().profile, null); assert.equal(h.runtime.hasAccessToken(), true);
        h.profileLoad(async () => ({ personalNumber: 'New0002' }));
        await h.store.getState().initializeRuntimeContext();
        oldProfile.resolve({ personalNumber: '0012345' }); await oldLoad;
        assert.equal(requests, 1); assert.equal(h.store.getState().currentUser.id, 'new');
        assert.equal(h.adapter.getState().profile.personalNumber, 'New0002');
        const shellSource = fs.readFileSync(new URL('../../../components/layout/AppShell.jsx', import.meta.url), 'utf8');
        assert.match(shellSource, /return \(\) => useSessionStore\.getState\(\)\.markBrowserSessionStale\(\)/);
    } finally { h.cleanup(); }
});

test('failed runtime initialization leaves a closed error gate instead of rejected loading', async () => {
    const gate = deferred(), h = harness({ runtimeGate: gate });
    try {
        const load = h.store.getState().initializeRuntimeContext();
        gate.reject(new Error('Synthetic runtime setup failed')); await load;
        assert.equal(h.store.getState().authStatus, 'failed');
        assert.equal(h.store.getState().authorizationStatus, 'DENIED');
        assert.equal(h.store.getState().currentUser, null);
        assert.equal(hasApplicationAccess(h.store.getState()), false);
    } finally { h.cleanup(); }
});

test('explicit legacy token transport retains its deadline and cannot send a cancelled late request', async () => {
    const h = harness(), token = deferred(); let requests = 0, legacyToken = token.promise;
    try {
        h.contextLoad(createRuntimeOrganizationApi(createAuthenticatedHttpClient({ tokenProvider: () => legacyToken, fetchImpl: async () => {
            requests++;
            return { ok: true, status: 200, headers: new Headers(), text: async () => JSON.stringify({ success: true, data: { status: 'ACCESS_REQUEST_PENDING', user: { id: 'fresh' } } }) };
        } }), { timeoutMs: 10 }));
        const firstAttempt = h.store.getState().initializeRuntimeContext();
        await new Promise(resolve => setTimeout(resolve, 30));
        assert.equal(h.store.getState().authStatus, 'initializing');
        assert.equal(h.store.getState().authorizationStatus, 'CHECKING');
        assert.equal(requests, 0); assert.equal(h.store.getState().currentUser, null);
        token.resolve('late-old-token'); await Promise.resolve(); await Promise.resolve();
        assert.equal(requests, 0);
        legacyToken = 'fresh-local-token'; await h.store.getState().restoreOrganizationalSession();
        await firstAttempt;
        assert.equal(requests, 1); assert.equal(h.store.getState().currentUser.id, 'fresh');
    } finally { h.cleanup(); }
});

test('hung API body is aborted on deadline and late success cannot replace the retried identity', async () => {
    const h = harness(), body = deferred(); let requests = 0, firstSignal;
    try {
        h.contextLoad(createRuntimeOrganizationApi(createAuthenticatedHttpClient({ fetchImpl: async (_path, options) => {
            requests++;
            if (requests === 1) {
                firstSignal = options.signal;
                return { ok: true, status: 200, headers: new Headers(), text: () => body.promise };
            }
            return { ok: true, status: 200, headers: new Headers(), text: async () => JSON.stringify({ success: true, data: { status: 'ACCESS_REQUEST_PENDING', user: { id: 'fresh' } } }) };
        } }), { timeoutMs: 10 }));
        await h.store.getState().initializeRuntimeContext();
        assert.equal(firstSignal.aborted, true); assert.equal(h.store.getState().currentUser.id, 'fresh');
        body.resolve(JSON.stringify({ success: true, data: { status: 'AUTHORIZED', user: { id: 'old' } } }));
        await Promise.resolve(); await Promise.resolve();
        assert.equal(h.store.getState().currentUser.id, 'fresh'); assert.equal(requests, 2);
        assert.equal(h.store.getState().authorizationStatus, 'ACCESS_REQUEST_PENDING');
    } finally { h.cleanup(); }
});

test('server-forced Socket disconnect rechecks authorization once and fences a pending handshake', async () => {
    const h = harness(); let delivered = 0;
    try {
        await h.runtime.refreshProfile();
        h.socket.subscribeSystemRealtime({}); const active = h.sockets[0];
        const handshake = active.options.auth(() => delivered++);
        active.emit('disconnect', 'io server disconnect');
        active.emit('disconnect', 'io server disconnect');
        assert.equal(h.socketEvents.length, 1);
        assert.equal(h.socketEvents[0].type, 'tamar:socket-auth-expired');
        assert.equal(h.socketEvents[0].detail.reason, 'server-disconnected');
        await handshake; assert.equal(delivered, 0);
    } finally { h.cleanup(); }
});

test('intentional disconnect and retained old socket callbacks cannot expire a newer session', () => {
    const h = harness();
    try {
        h.socket.subscribeSystemRealtime({}); const old = h.sockets[0];
        const retained = old.listeners('disconnect')[0];
        old.emit('disconnect', 'io client disconnect'); old.emit('disconnect', 'transport close');
        assert.equal(h.socketEvents.length, 0);
        h.socket.closeBoardSocket(); h.socket.subscribeSystemRealtime({}); const fresh = h.sockets[1];
        retained('io server disconnect');
        assert.equal(h.socketEvents.length, 0); assert.equal(fresh.connected, true);
    } finally { h.cleanup(); }
});
