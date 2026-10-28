import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { EventEmitter } from 'node:events';
import { create } from 'zustand';
import { createOrganizationalAuthentication } from '../organizationalAuthentication.js';
import { createSharePointCurrentUserAdapter } from '../sharepoint/sharePointCurrentUser.js';
import { configureAccessTokenProvider, getAccessToken, suspendAccessTokenProvider, createAuthenticatedHttpClient } from '../../tickets/boards/api/authenticatedHttpClient.js';
import { registerSettingsNavigationGuard, runSettingsGuardedTransition } from '../../settings/services/settingsNavigationGuard.js';
import { findValidatedSelection, resolveSingleChoiceEntry } from '../../rooms/services/hierarchyAutoEntry.js';

const deferred = () => { let resolve; const promise = new Promise(r => { resolve = r; }); return { promise, resolve }; };
const response = (value = { Id: 1, LoginName: 'synthetic' }) => ({ ok: true, status: 200, headers: new Headers({ 'content-type': 'application/json' }), json: async () => value });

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
    configureAccessTokenProvider(null);
    let principal = 'old-token', profileFetch = async () => response(), contextLoad;
    globalThis.__TAMAR_AUTH__ = { getAccessToken: () => principal, logout() { h.hostLogouts++; } };
    const adapter = createSharePointCurrentUserAdapter({ windowObject: { location: { origin: 'https://synthetic.invalid' }, _spPageContextInfo: { webAbsoluteUrl: 'https://synthetic.invalid/site' } }, fetchImpl: (...args) => profileFetch(...args) });
    const runtime = createOrganizationalAuthentication({ sharePoint: adapter });
    const sockets = [];
    class FakeSocket extends EventEmitter {
        constructor(options) { super(); this.options = options; this.connected = false; this.active = false; }
        connect() { this.active = true; this.connected = true; this.emit('connect'); return this; }
        disconnect() { this.active = false; this.connected = false; return this; }
    }
    const socket = execute(new URL('../../tickets/boards/realtime/boardSocket.js', import.meta.url), {
        io: (_url, options) => { const s = new FakeSocket(options); sockets.push(s); return s; },
        getAccessToken, BOARD_TYPES: { OPEN: 'OPEN', CLOSED: 'CLOSED', EXTERNAL_SENT: 'EXTERNAL_SENT', EXTERNAL_RECEIVED: 'EXTERNAL_RECEIVED' },
        setTimeout, clearTimeout, queueMicrotask
    }, 3);
    contextLoad = async () => ({ authState: { status: 'ACCESS_REQUEST_PENDING', user: { id: principal } }, hierarchy: {} });
    const storage = new Map();
    const store = execute(new URL('../../../store/session.store.js', import.meta.url), {
        create, getRuntimeAuthentication: () => runtimeGate?.promise ?? Promise.resolve(runtime),
        loadRuntimeOrganizationContext: () => contextLoad(), runSettingsGuardedTransition,
        closeBoardSocket: socket.closeBoardSocket, suspendAccessTokenProvider,
        findValidatedSelection, resolveSingleChoiceEntry,
        window: { location: { pathname: '/', search: '' }, history: { pushState() {} }, sessionStorage: { getItem: key => storage.get(key) ?? null, setItem: (key, value) => storage.set(key, value), removeItem: key => storage.delete(key) } }
    }, 7).useSessionStore;
    const h = { store, runtime, adapter, socket, sockets, hostLogouts: 0,
        principal: value => { principal = value; }, profileFetch: value => { profileFetch = value; }, contextLoad: value => { contextLoad = value; },
        authority() { store.setState({ authRuntimeMode: 'organizational-sso', authStatus: 'authenticated', currentUser: { id: 'old' }, memberships: [{ id: 'old-membership' }], capabilities: { manageSystem: true }, isAdmin: true, selectedRoom: { id: 'old-room' }, organizationHierarchy: { rooms: [{ id: 'old-room' }] } }); },
        cleanup() { runtime.clear(); socket.closeBoardSocket(); configureAccessTokenProvider(null); delete globalThis.__TAMAR_AUTH__; }
    };
    return h;
}

test('external identity loss clears authority, profile and Socket synchronously while a draft guard refuses logout', async () => {
    const h = harness(); let guards = 0;
    const unregister = registerSettingsNavigationGuard(() => { guards++; return false; });
    try {
        await h.store.getState().initializeRuntimeContext(); h.authority();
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
        await assert.rejects(getAccessToken(), { code: 'AUTH_TOKEN_UNAVAILABLE' });
        assert.equal((await done).invalidated, true);
    } finally { unregister(); h.cleanup(); }
});

test('external invalidation fences delayed token and Socket handshakes even when the host callback is unchanged', async () => {
    const h = harness(), pending = deferred();
    try {
        h.authority(); h.principal(pending.promise);
        let requests = 0, handshakes = 0;
        const request = createAuthenticatedHttpClient({ fetchImpl: () => { requests++; assert.fail('Stale request'); } })('/api/example');
        const rejected = assert.rejects(request, { code: 'AUTH_TOKEN_UNAVAILABLE' });
        h.socket.subscribeSystemRealtime({}); const handshake = h.sockets[0].options.auth(() => { handshakes++; });
        const invalidation = h.store.getState().invalidateOrganizationalSession();
        pending.resolve('old-token'); await Promise.all([rejected, handshake, invalidation]);
        assert.equal(requests, 0); assert.equal(handshakes, 0);
        h.principal('new-token'); await assert.rejects(getAccessToken(), { code: 'AUTH_TOKEN_UNAVAILABLE' });
        await h.store.getState().restoreOrganizationalSession();
        assert.equal(await getAccessToken(), 'new-token'); assert.equal(h.store.getState().currentUser.id, 'new-token');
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
        await assert.rejects(getAccessToken(), { code: 'AUTH_TOKEN_UNAVAILABLE' });
        gate.resolve(h.runtime); assert.equal(await restore, false); await invalidation;
        assert.equal(h.runtime.hasAccessToken(), false); assert.equal(h.store.getState().currentUser, null);
    } finally { h.cleanup(); }
});

test('delayed profile during restore cannot report success or resurrect a cleared profile', async () => {
    const h = harness(), pending = deferred();
    try {
        await h.store.getState().initializeRuntimeContext(); h.authority();
        h.profileFetch(() => pending.promise);
        const restore = h.store.getState().restoreOrganizationalSession(); await Promise.resolve();
        await h.store.getState().invalidateOrganizationalSession();
        pending.resolve(response({ Id: 9, LoginName: 'old-profile' }));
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
        assert.equal(h.store.getState().currentUser.id, 'new-token'); assert.equal(await getAccessToken(), 'new-token');
    } finally { unregister(); h.cleanup(); }
});

test('ordinary user logout still honors approval and invokes the provider logout once', async () => {
    const h = harness(); let decision;
    const unregister = registerSettingsNavigationGuard(action => new Promise(resolve => { decision = () => resolve(action()); }));
    try {
        await h.store.getState().initializeRuntimeContext(); h.authority();
        const logout = h.store.getState().logoutOrganizationalSession();
        assert.equal(h.store.getState().currentUser.id, 'old');
        await h.store.getState().initializeRuntimeContext({ force: true, preserveAuthenticatedView: true });
        decision();
        assert.equal((await logout).hostSessionEnded, true); assert.equal(h.hostLogouts, 1);
        assert.equal(h.store.getState().currentUser, null); await assert.rejects(getAccessToken(), { code: 'AUTH_TOKEN_UNAVAILABLE' });
    } finally { unregister(); h.cleanup(); }
});

test('organizational invalidation does not reset an established local development session', async () => {
    const h = harness();
    try {
        h.store.setState({ authRuntimeMode: 'local-personal-number', currentUser: { id: 'local' }, authStatus: 'authenticated' });
        assert.equal(h.store.getState().invalidateOrganizationalSession(), false);
        assert.equal(h.store.getState().currentUser.id, 'local'); assert.equal(await getAccessToken(), 'old-token');
    } finally { h.cleanup(); }
});

test('a throwing store subscriber cannot postpone token denial, Socket disposal or pending runtime cleanup', async () => {
    const gate = deferred(), h = harness({ runtimeGate: gate }); let unsubscribe;
    try {
        h.authority(); h.socket.subscribeSystemRealtime({});
        unsubscribe = h.store.subscribe(() => { throw new Error('Synthetic subscriber failure'); });
        assert.throws(() => h.store.getState().invalidateOrganizationalSession(), /Synthetic subscriber failure/);
        assert.equal(h.store.getState().currentUser, null); assert.equal(h.sockets[0].connected, false);
        await assert.rejects(getAccessToken(), { code: 'AUTH_TOKEN_UNAVAILABLE' });
        gate.resolve(h.runtime); await Promise.resolve();
        assert.equal(h.runtime.hasAccessToken(), false); assert.equal(h.adapter.getState().profile, null);
    } finally { unsubscribe?.(); h.cleanup(); }
});
