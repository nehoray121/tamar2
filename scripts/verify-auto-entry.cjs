'use strict';
/* Offline regression suite. Executes only the reviewed navigation helper and
 * session store with controlled authentication, storage and Zustand adapters.
 * It never imports the application, contacts a server or opens a database.
 */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const POLICY = 'tamar-front/src/features/rooms/services/hierarchyAutoEntry.js';
const STORE = 'tamar-front/src/store/session.store.js';
const HOOK = 'tamar-front/src/features/rooms/hooks/useRoomHierarchy.js';
const PAGE = 'tamar-front/src/pages/HierarchyPage/HierarchyPage.jsx';
const MODAL = 'tamar-front/src/pages/HierarchyPage/EnvironmentSelectionModal.jsx';
const plain = (value) => JSON.parse(JSON.stringify(value));
const tick = async () => { for (let i = 0; i < 8; i += 1) await Promise.resolve(); };
const deferred = () => { let resolve, reject; const promise = new Promise((a, b) => { resolve = a; reject = b; }); return { promise, resolve, reject }; };

function evaluate(source, bindings, names, filename) {
    const body = source.replace(/^\uFEFF/u, '').replace(/\r\n/gu, '\n').replace(/^import\s+[\s\S]*?;\s*$/gmu, '').replace(/\bexport\s+(?=(?:const|function|class)\b)/gu, '');
    const context = vm.createContext({ ...bindings });
    return new vm.Script(body + '\n;({ ' + names.join(', ') + ' });', { filename }).runInContext(context, { timeout: 1500 });
}
function fixture({ environments = 1, subs = 1, rooms = 1 } = {}) {
    const h = { systems: [{ id: 'system-1' }], environments: [], subEnvironments: [], rooms: [] };
    for (let e = 1; e <= environments; e += 1) {
        const environmentId = 'env-' + e;
        h.environments.push({ id: environmentId, systemId: 'system-1', name: 'Environment ' + e, isActive: true });
        for (let s = 1; s <= subs; s += 1) {
            const subEnvironmentId = environmentId + '-sub-' + s;
            h.subEnvironments.push({ id: subEnvironmentId, environmentId, systemId: 'system-1', name: 'Sub ' + s, isActive: true });
            for (let r = 1; r <= rooms; r += 1) h.rooms.push({ id: subEnvironmentId + '-room-' + r, environmentId, subEnvironmentId, systemId: 'system-1', name: 'Room ' + r, isActive: true });
        }
    }
    return h;
}
const ids = (s) => [s.environment?.id || null, s.subEnvironment?.id || null, s.room?.id || null];
const sessionIds = (s) => [s.selectedEnvironment?.id || null, s.hierarchySubEnvironmentId, s.selectedRoom?.id || null];
function harness(source, policy, options = {}) {
    const memory = new Map();
    const storageKey = 'tamar:canonical-room-context:v1';
    if (options.stored !== undefined) memory.set(storageKey, typeof options.stored === 'string' ? options.stored : JSON.stringify(options.stored));
    const controls = {
        loadCalls: 0, authCalls: 0, closeCalls: 0, loginCalls: 0, logoutCalls: 0,
        response: { authState: { status: 'AUTHORIZED', user: { id: 'user-1' }, memberships: [{ role: 'ROOM_USER' }], capabilities: {} }, hierarchy: options.hierarchy || fixture() },
        runtime: {
            mode: options.mode || 'local-personal-number', hasAccessToken: () => options.hasToken !== false,
            login: async () => { controls.loginCalls += 1; },
            logout: async () => { controls.logoutCalls += 1; }, clear: () => { controls.clearCalled = true; }
        }
    };
    const win = { location: { pathname: options.pathname || '/', search: '' } };
    win.history = { pushState: (_state, _title, url) => { win.location.pathname = url.split('?')[0]; } };
    Object.defineProperty(win, 'sessionStorage', { get() {
        if (options.storageBlocked) throw new Error('Storage unavailable');
        return { getItem: (key) => memory.get(key) || null, setItem: (key, value) => memory.set(key, value), removeItem: (key) => memory.delete(key) };
    } });
    const create = (initializer) => {
        let state;
        const listeners = new Set();
        const get = () => state;
        const set = (partial) => {
            const next = typeof partial === 'function' ? partial(state) : partial;
            const previous = state;
            state = Object.assign({}, state, next);
            listeners.forEach((listener) => listener(state, previous));
        };
        state = initializer(set, get);
        const api = (selector) => selector(state);
        api.getState = get; api.setState = set;
        api.subscribe = (listener) => { listeners.add(listener); return () => listeners.delete(listener); };
        return api;
    };
    const module = evaluate(source, {
        create, ...policy, window: win,
        getRuntimeAuthentication: () => { controls.authCalls += 1; return controls.getRuntime ? controls.getRuntime() : Promise.resolve(controls.runtime); },
        loadRuntimeOrganizationContext: () => { controls.loadCalls += 1; return controls.load ? controls.load() : Promise.resolve(controls.response); },
        closeBoardSocket: () => { controls.closeCalls += 1; }
    }, ['useSessionStore'], STORE);
    const store = module.useSessionStore;
    return { store, controls, window: win, memory, storageKey, state: () => store.getState(), init: (args) => store.getState().initializeRuntimeContext(args) };
}

async function verify(root, { read = (relative) => fs.readFileSync(path.join(root, ...relative.split('/')), 'utf8'), log = console.log } = {}) {
    const policyText = read(POLICY), storeText = read(STORE), hook = read(HOOK), page = read(PAGE), modal = read(MODAL);
    const p = evaluate(policyText, {}, ['getEntryHierarchy', 'findValidatedSelection', 'resolveSingleChoiceEntry'], POLICY);
    const cases = [];
    const check = (name, fn) => cases.push({ name, fn });
    const single = ['env-1', 'env-1-sub-1', 'env-1-sub-1-room-1'];
    const make = (options) => harness(storeText, p, options);
    const initialized = async (options) => { const h = make(options); await h.init(); return h; };

    check('POLICY-01 empty hierarchy offers no artificial choice', () => assert.deepEqual(ids(p.resolveSingleChoiceEntry(fixture({ environments: 0 }))), [null, null, null]));
    check('POLICY-02 one complete chain resolves directly to its room', () => assert.deepEqual(ids(p.resolveSingleChoiceEntry(fixture())), single));
    check('POLICY-03 multiple environments stop before any environment', () => assert.deepEqual(ids(p.resolveSingleChoiceEntry(fixture({ environments: 2 }))), [null, null, null]));
    check('POLICY-04 multiple sub-environments stop inside the sole environment', () => assert.deepEqual(ids(p.resolveSingleChoiceEntry(fixture({ subs: 2 }))), ['env-1', null, null]));
    check('POLICY-05 multiple rooms stop inside the sole sub-environment', () => assert.deepEqual(ids(p.resolveSingleChoiceEntry(fixture({ rooms: 2 }))), ['env-1', 'env-1-sub-1', null]));
    check('POLICY-06 empty environment is selectable without fabricating descendants', () => assert.deepEqual(ids(p.resolveSingleChoiceEntry(fixture({ subs: 0 }))), ['env-1', null, null]));
    check('POLICY-07 empty sub-environment remains a room chooser', () => assert.deepEqual(ids(p.resolveSingleChoiceEntry(fixture({ rooms: 0 }))), ['env-1', 'env-1-sub-1', null]));
    check('POLICY-08 manual environment resumes lower single-choice chain', () => assert.deepEqual(ids(p.resolveSingleChoiceEntry(fixture({ environments: 2 }), { environmentId: 'env-2' })), ['env-2', 'env-2-sub-1', 'env-2-sub-1-room-1']));
    check('POLICY-09 manual sub-environment resumes its sole room only', () => assert.deepEqual(ids(p.resolveSingleChoiceEntry(fixture({ subs: 2 }), { environmentId: 'env-1', subEnvironmentId: 'env-1-sub-2' })), ['env-1', 'env-1-sub-2', 'env-1-sub-2-room-1']));
    check('POLICY-10 an empty sibling prevents automatic parent selection', () => {
        const h = fixture({ subs: 2 }); h.rooms = h.rooms.slice(0, 1);
        assert.deepEqual(ids(p.resolveSingleChoiceEntry(h)), ['env-1', null, null]);
    });
    check('POLICY-11 canonical IDs replace untrusted saved names', () => {
        const h = fixture(); const s = p.findValidatedSelection(h, { roomId: h.rooms[0].id, roomName: 'wrong', environmentName: 'wrong' });
        assert.equal(s.room, h.rooms[0]); assert.equal(s.environment, h.environments[0]);
    });
    check('POLICY-12 valid previously selected room is retained among several choices', () => {
        const h = fixture({ environments: 2, subs: 2, rooms: 2 }); const room = h.rooms.at(-1);
        assert.equal(p.resolveSingleChoiceEntry(h, { roomId: room.id }).room, room);
    });
    check('POLICY-13 unknown room never becomes authorized through storage', () => assert.equal(p.findValidatedSelection(fixture(), { roomId: 'not-authorized' }).room, null));
    check('POLICY-14 conflicting environment and room drop the room', () => {
        const h = fixture({ environments: 2 });
        assert.deepEqual(ids(p.findValidatedSelection(h, { environmentId: 'env-1', roomId: 'env-2-sub-1-room-1' })), ['env-1', null, null]);
    });
    check('POLICY-15 conflicting sub-environment and room drop the room', () => {
        const h = fixture({ subs: 2 });
        assert.deepEqual(ids(p.findValidatedSelection(h, { environmentId: 'env-1', subEnvironmentId: 'env-1-sub-2', roomId: 'env-1-sub-1-room-1' })), ['env-1', 'env-1-sub-2', null]);
    });
    check('POLICY-16 inactive room is not a choice', () => {
        const h = fixture(); h.rooms[0].isActive = false;
        assert.deepEqual(ids(p.resolveSingleChoiceEntry(h)), ['env-1', 'env-1-sub-1', null]);
    });
    check('POLICY-17 inactive parent removes its descendant choices', () => {
        const h = fixture(); h.subEnvironments[0].isActive = false;
        assert.deepEqual(ids(p.resolveSingleChoiceEntry(h)), ['env-1', null, null]);
        h.environments[0].isActive = false;
        assert.deepEqual(ids(p.resolveSingleChoiceEntry(h)), [null, null, null]);
    });
    check('POLICY-18 orphan rooms do not bypass a missing sub-environment', () => {
        const h = fixture(); h.subEnvironments = [];
        assert.deepEqual(ids(p.resolveSingleChoiceEntry(h)), ['env-1', null, null]);
    });
    check('POLICY-19 inconsistent room lineage is excluded', () => {
        const h = fixture(); h.rooms[0].environmentId = 'env-other';
        assert.equal(p.resolveSingleChoiceEntry(h).room, null);
    });
    check('POLICY-20 inconsistent system lineage is excluded', () => {
        const h = fixture(); h.rooms[0].systemId = 'system-other';
        assert.equal(p.resolveSingleChoiceEntry(h).room, null);
        h.subEnvironments[0].systemId = 'system-other';
        assert.equal(p.resolveSingleChoiceEntry(h).subEnvironment, null);
    });
    check('POLICY-21 input objects and arrays remain unmodified', () => {
        const h = fixture(); const before = JSON.stringify(h);
        for (const collection of Object.values(h)) { collection.forEach(Object.freeze); Object.freeze(collection); } Object.freeze(h);
        p.resolveSingleChoiceEntry(h); p.findValidatedSelection(h, { roomId: h.rooms[0].id });
        assert.equal(JSON.stringify(h), before);
    });
    check('POLICY-22 partial legacy saved environment resumes only unique descendants', () => assert.deepEqual(ids(p.resolveSingleChoiceEntry(fixture({ rooms: 2 }), { environmentId: 'env-1' })), ['env-1', 'env-1-sub-1', null]));
    check('POLICY-23 a null saved selection is accepted', () => assert.deepEqual(ids(p.resolveSingleChoiceEntry(fixture(), null)), single));
    check('POLICY-24 multiple choices are never reduced by the number of memberships', () => assert.deepEqual(ids(p.resolveSingleChoiceEntry(fixture({ rooms: 3 }))), ['env-1', 'env-1-sub-1', null]));

    check('STORE-01 cold authorized single chain opens dashboard atomically', async () => {
        const h = await initialized(); assert.deepEqual(sessionIds(h.state()), single);
        assert.equal(h.state().currentView, 'dashboard'); assert.equal(h.state().showEnvModal, false);
        assert.equal(h.state().hasSelectedRoom, true); assert.equal(h.controls.loadCalls, 1);
        assert.deepEqual(Object.keys(plain(h.state().capabilities)), []); assert.equal(h.state().isAdmin, false);
    });
    check('STORE-02 two environments show the environment modal', async () => {
        const h = await initialized({ hierarchy: fixture({ environments: 2 }) });
        assert.deepEqual(sessionIds(h.state()), [null, null, null]); assert.equal(h.state().showEnvModal, true); assert.equal(h.state().currentView, 'hierarchy');
    });
    check('STORE-03 two sub-environments show sub-environment selection', async () => {
        const h = await initialized({ hierarchy: fixture({ subs: 2 }) });
        assert.deepEqual(sessionIds(h.state()), ['env-1', null, null]); assert.equal(h.state().showEnvModal, false); assert.equal(h.state().currentView, 'hierarchy');
    });
    check('STORE-04 two rooms show the room chooser without entering a room', async () => {
        const h = await initialized({ hierarchy: fixture({ rooms: 2 }) });
        assert.deepEqual(sessionIds(h.state()), ['env-1', 'env-1-sub-1', null]); assert.equal(h.state().currentView, 'hierarchy');
    });
    check('STORE-05 manual environment selection resumes unique lower levels', async () => {
        const h = await initialized({ hierarchy: fixture({ environments: 2 }) });
        h.state().confirmEnvironment({ id: 'env-2', name: 'untrusted name' });
        assert.deepEqual(sessionIds(h.state()), ['env-2', 'env-2-sub-1', 'env-2-sub-1-room-1']);
        assert.equal(h.state().selectedEnvironment.name, 'Environment 2'); assert.equal(h.state().currentView, 'dashboard');
    });
    check('STORE-06 manual sub-environment enters only its sole authorized room', async () => {
        const h = await initialized({ hierarchy: fixture({ subs: 2 }) });
        h.state().openSubEnvironment({ id: 'env-1-sub-2' });
        assert.deepEqual(sessionIds(h.state()), ['env-1', 'env-1-sub-2', 'env-1-sub-2-room-1']); assert.equal(h.state().currentView, 'dashboard');
    });
    check('STORE-07 manual sub-environment with several rooms still requires room choice', async () => {
        const h = await initialized({ hierarchy: fixture({ subs: 2, rooms: 2 }) });
        h.state().openSubEnvironment({ id: 'env-1-sub-2' });
        assert.deepEqual(sessionIds(h.state()), ['env-1', 'env-1-sub-2', null]); assert.equal(h.state().currentView, 'hierarchy');
    });
    check('STORE-08 explicit room choice uses the canonical authorized object', async () => {
        const h = await initialized({ hierarchy: fixture({ rooms: 2 }) });
        h.state().selectRoom({ id: 'env-1-sub-1-room-2', name: 'not canonical' });
        assert.equal(h.state().selectedRoom.name, 'Room 2'); assert.equal(h.state().currentView, 'dashboard');
    });
    check('STORE-09 fabricated environment/sub-environment/room IDs do nothing', async () => {
        const h = await initialized(); const before = sessionIds(h.state());
        h.state().confirmEnvironment({ id: 'other' }); h.state().openSubEnvironment({ id: 'other' }); h.state().selectRoom({ id: 'other' });
        assert.deepEqual(sessionIds(h.state()), before);
    });
    check('STORE-10 a sub-environment from another authorized environment cannot cross the selected parent', async () => {
        const h = await initialized({ hierarchy: fixture({ environments: 2 }) });
        h.state().confirmEnvironment({ id: 'env-1' });
        h.state().openSubEnvironment({ id: 'env-2-sub-1' });
        assert.equal(h.state().selectedEnvironment.id, 'env-1');
    });
    check('STORE-11 choice actions wait for successful authentication and complete loading', async () => {
        const h = make(); const d = deferred(); h.controls.load = () => d.promise; const running = h.init(); await tick();
        h.state().confirmEnvironment({ id: 'env-1' }); h.state().selectRoom({ id: 'env-1-sub-1-room-1' });
        assert.equal(h.state().selectedRoom, null); assert.equal(h.state().authStatus, 'initializing');
        d.resolve(h.controls.response); await running; assert.equal(h.state().currentView, 'dashboard');
    });
    check('STORE-12 error or loading state blocks all explicit hierarchy choices', async () => {
        const h = await initialized({ hierarchy: fixture({ rooms: 2 }) }); const before = sessionIds(h.state());
        for (const state of [{ hierarchyStatus: 'loading' }, { hierarchyStatus: 'ready', hierarchyError: 'error' }, { hierarchyError: '', authStatus: 'forbidden' }]) {
            h.store.setState(state); h.state().selectRoom({ id: 'env-1-sub-1-room-2' }); h.state().confirmEnvironment({ id: 'env-1' });
            assert.deepEqual(sessionIds(h.state()), before);
        }
    });
    check('STORE-13 Back to rooms does not auto-enter again on refresh', async () => {
        const h = await initialized(); h.state().navigate('hierarchy');
        assert.equal(h.state().hierarchySubEnvironmentId, 'env-1-sub-1'); assert.equal(h.state().hierarchyAutoEntryPaused, true);
        await h.init({ force: true, preserveAuthenticatedView: true });
        assert.equal(h.state().currentView, 'hierarchy'); assert.equal(h.state().showEnvModal, false);
    });
    check('STORE-14 explicit back to sub-environments survives a background refresh', async () => {
        const h = await initialized(); h.state().navigate('hierarchy'); h.state().browseSubEnvironments();
        await h.init({ force: true, preserveAuthenticatedView: true });
        assert.equal(h.state().hierarchySubEnvironmentId, null); assert.equal(h.state().currentView, 'hierarchy');
    });
    check('STORE-15 a manual Back also survives a non-preserving retry', async () => {
        const h = await initialized(); h.state().navigate('hierarchy'); h.state().browseSubEnvironments(); await h.init({ force: true });
        assert.equal(h.state().currentView, 'hierarchy'); assert.equal(h.state().hierarchySubEnvironmentId, null);
    });
    check('STORE-16 Change environment stays open even with one environment', async () => {
        const h = await initialized(); h.state().openEnvironmentModal();
        await h.init({ force: true, preserveAuthenticatedView: true });
        assert.equal(h.state().showEnvModal, true); h.state().closeEnvironmentModal(); assert.equal(h.state().showEnvModal, false);
        h.state().navigate('hierarchy'); assert.equal(h.state().currentView, 'hierarchy');
    });
    check('STORE-17 initial environment chooser cannot be dismissed without a selection', async () => {
        const h = await initialized({ hierarchy: fixture({ environments: 2 }) });
        h.state().closeEnvironmentModal(); assert.equal(h.state().showEnvModal, true);
    });
    check('STORE-18 selecting an environment explicitly resumes navigation after a Back', async () => {
        const h = await initialized(); h.state().navigate('hierarchy'); h.state().browseSubEnvironments(); h.state().openEnvironmentModal(); h.state().confirmEnvironment({ id: 'env-1' });
        assert.equal(h.state().currentView, 'dashboard'); assert.equal(h.state().hierarchyAutoEntryPaused, false);
    });
    check('STORE-19 background refresh preserves an active form view', async () => {
        const h = await initialized(); h.state().navigate('new_complaint'); await h.init({ force: true, preserveAuthenticatedView: true });
        assert.equal(h.state().currentView, 'new_complaint'); assert.equal(h.state().selectedRoom.id, single[2]);
    });
    check('STORE-20 adding the first room during a background refresh does not navigate', async () => {
        const h = await initialized({ hierarchy: fixture({ rooms: 0 }) }); h.controls.response.hierarchy = fixture();
        await h.init({ force: true, preserveAuthenticatedView: true });
        assert.equal(h.state().currentView, 'hierarchy'); assert.equal(h.state().selectedRoom, null); assert.equal(h.state().hierarchySubEnvironmentId, single[1]);
    });
    check('STORE-21 removing the selected room invalidates context without choosing a replacement', async () => {
        const h = await initialized(); h.state().navigate('new_complaint');
        const next = fixture({ rooms: 2 }); next.rooms.shift(); h.controls.response.hierarchy = next;
        await h.init({ force: true, preserveAuthenticatedView: true });
        assert.equal(h.state().selectedRoom, null); assert.equal(h.state().hasSelectedRoom, false); assert.equal(h.state().currentView, 'hierarchy');
    });
    check('STORE-22 removing the last sub-environment clears browsing context and requires access', async () => {
        const h = await initialized(); h.controls.response.hierarchy = fixture({ subs: 0 });
        await h.init({ force: true, preserveAuthenticatedView: true });
        assert.equal(h.state().hierarchySubEnvironmentId, null); assert.equal(h.state().selectedRoom, null);
        assert.equal(h.state().currentView, 'access_requests'); assert.equal(h.state().showEnvModal, false);
    });
    check('STORE-23 removing the selected environment asks for a new choice', async () => {
        const h = await initialized(); const next = fixture({ environments: 2 }); next.environments.shift();
        h.controls.response.hierarchy = next; await h.init({ force: true, preserveAuthenticatedView: true });
        assert.equal(h.state().selectedEnvironment, null); assert.equal(h.state().selectedRoom, null); assert.equal(h.state().showEnvModal, true);
    });
    check('STORE-24 stale saved room cannot restore unauthorized access', async () => {
        const h = await initialized({ hierarchy: fixture({ environments: 2 }), stored: { environmentId: 'removed', roomId: 'removed-room' } });
        assert.equal(h.state().selectedRoom, null); assert.equal(h.state().showEnvModal, true);
    });
    check('STORE-25 valid saved room is restored among multiple choices', async () => {
        const h = await initialized({ hierarchy: fixture({ rooms: 2 }), stored: { environmentId: 'env-1', roomId: 'env-1-sub-1-room-2' } });
        assert.equal(h.state().selectedRoom.id, 'env-1-sub-1-room-2'); assert.equal(h.state().currentView, 'dashboard');
    });
    check('STORE-26 saved sub-environment without a room preserves manual scope', async () => {
        const h = await initialized({ hierarchy: fixture({ subs: 2, rooms: 2 }), stored: { environmentId: 'env-1', subEnvironmentId: 'env-1-sub-2', roomId: null } });
        assert.deepEqual(sessionIds(h.state()), ['env-1', 'env-1-sub-2', null]);
    });
    check('STORE-27 corrupted storage does not prevent a valid login', async () => {
        const h = await initialized({ stored: '{bad json' }); assert.equal(h.state().currentView, 'dashboard');
    });
    check('STORE-28 disabled browser storage does not prevent a valid login', async () => {
        const h = await initialized({ storageBlocked: true }); assert.equal(h.state().authStatus, 'authenticated'); assert.equal(h.state().currentView, 'dashboard');
    });
    check('STORE-29 storage contains context IDs only, not tokens or names', async () => {
        const h = await initialized(); const record = JSON.parse(h.memory.get(h.storageKey));
        assert.deepEqual(Object.keys(record).sort(), ['environmentId', 'roomId', 'subEnvironmentId']);
    });
    check('STORE-30 access-request users remain in the access-request flow', async () => {
        const h = make(); h.controls.response.authState = { status: 'ACCESS_REQUIRED', reason: 'NO_ACTIVE_MEMBERSHIPS' };
        await h.init(); assert.equal(h.state().currentView, 'access_requests'); assert.equal(h.state().selectedRoom, null); assert.equal(h.state().showEnvModal, false);
    });
    check('STORE-31 pending access does not enter any environment', async () => {
        const h = make(); h.controls.response.authState = { status: 'ACCESS_REQUEST_PENDING' };
        await h.init(); assert.equal(h.state().currentView, 'access_requests'); assert.equal(h.state().selectedEnvironment, null);
    });
    check('STORE-32 forbidden identities cannot use the navigation policy', async () => {
        const h = make(); h.controls.response.authState = { status: 'DENIED', reason: 'DISABLED' };
        await h.init(); assert.equal(h.state().authStatus, 'forbidden'); assert.equal(h.state().selectedRoom, null);
    });
    check('STORE-33 absent local token does not load organizational data', async () => {
        const h = await initialized({ hasToken: false }); assert.equal(h.state().authStatus, 'local-login-required'); assert.equal(h.controls.loadCalls, 0);
    });
    check('STORE-34 direct administrative entry is not replaced by automatic room entry', async () => {
        const h = await initialized({ pathname: '/super-admin/overview' }); assert.equal(h.state().currentView, 'super_admin'); assert.equal(h.state().selectedRoom, null); assert.equal(h.state().showEnvModal, false);
    });
    check('STORE-35 returning from direct administrative entry follows the unique chain', async () => {
        const h = await initialized({ pathname: '/super-admin/overview' }); h.state().returnFromSuperAdmin();
        assert.equal(h.state().currentView, 'dashboard'); assert.deepEqual(sessionIds(h.state()), single); assert.equal(h.window.location.pathname, '/');
    });
    check('STORE-36 returning from direct administrative entry with several rooms opens the chooser', async () => {
        const h = await initialized({ pathname: '/super-admin/overview', hierarchy: fixture({ rooms: 2 }) }); h.state().returnFromSuperAdmin();
        assert.equal(h.state().currentView, 'hierarchy'); assert.equal(h.state().hasSelectedRoom, false); assert.equal(h.state().hierarchySubEnvironmentId, single[1]);
    });
    check('STORE-37 returning from direct administrative entry with several environments opens the modal', async () => {
        const h = await initialized({ pathname: '/super-admin/overview', hierarchy: fixture({ environments: 2 }) }); h.state().returnFromSuperAdmin();
        assert.equal(h.state().currentView, 'hierarchy'); assert.equal(h.state().showEnvModal, true); assert.equal(h.state().hasSelectedRoom, false);
    });
    check('STORE-38 administrative return preserves an explicitly requested hierarchy view', async () => {
        const h = await initialized(); h.state().navigate('hierarchy'); h.state().browseSubEnvironments(); h.state().navigate('super_admin');
        await h.init({ force: true, preserveAuthenticatedView: true }); h.state().returnFromSuperAdmin();
        assert.equal(h.state().currentView, 'hierarchy'); assert.equal(h.state().hierarchySubEnvironmentId, null);
    });
    check('STORE-39 repeated initialization shares one pending promise', async () => {
        const h = make(); const d = deferred(); h.controls.load = () => d.promise;
        const first = h.init(), second = h.init(); assert.equal(first, second); await tick();
        assert.equal(h.controls.loadCalls, 1); d.resolve(h.controls.response); await first;
        assert.equal(h.state().currentView, 'dashboard');
    });
    check('STORE-40 late older successful requests cannot replace newer context', async () => {
        const h = make(); const d = deferred(); h.controls.load = () => d.promise;
        const first = h.init(); await tick(); h.controls.load = null; h.controls.response.hierarchy = fixture({ environments: 2 });
        await h.init({ force: true }); d.resolve({ ...h.controls.response, hierarchy: fixture() }); await first;
        assert.equal(h.state().showEnvModal, true); assert.equal(h.state().selectedRoom, null);
    });
    check('STORE-41 late older request failures do not invalidate a newer login', async () => {
        const h = make(); const d = deferred(); h.controls.load = () => d.promise;
        const first = h.init(); await tick(); h.controls.load = null; await h.init({ force: true });
        d.reject(Object.assign(new Error('old'), { status: 401 })); await first;
        assert.equal(h.state().authStatus, 'authenticated'); assert.equal(h.state().selectedRoom.id, single[2]);
    });
    check('STORE-42 failed authentication clears selected hierarchy context', async () => {
        const h = await initialized(); h.controls.load = async () => { throw Object.assign(new Error('expired'), { status: 401 }); };
        await h.init({ force: true, preserveAuthenticatedView: true });
        assert.equal(h.state().authStatus, 'expired'); assert.equal(h.state().selectedRoom, null); assert.equal(h.state().hierarchySubEnvironmentId, null);
    });
    check('STORE-43 local session reset clears context and the pause flag', async () => {
        const h = await initialized(); h.state().navigate('hierarchy'); await h.state().resetLocalSession();
        assert.equal(h.state().authStatus, 'local-login-required'); assert.deepEqual(sessionIds(h.state()), [null, null, null]);
        assert.equal(h.state().hierarchyAutoEntryPaused, false); assert.equal(h.memory.has(h.storageKey), false); assert.equal(h.controls.closeCalls, 1);
    });
    check('STORE-44 a new local login restarts single-choice navigation', async () => {
        const h = await initialized(); h.state().navigate('hierarchy'); await h.state().resetLocalSession();
        assert.equal(await h.state().loginLocally('1000001'), true); assert.equal(h.state().currentView, 'dashboard'); assert.equal(h.controls.loginCalls, 1);
    });
    check('STORE-45 switching environments clears a previously selected different room', async () => {
        const h = await initialized({ hierarchy: fixture({ environments: 2, subs: 2 }) });
        h.state().confirmEnvironment({ id: 'env-1' }); h.state().openSubEnvironment({ id: 'env-1-sub-1' });
        h.state().openEnvironmentModal(); h.state().confirmEnvironment({ id: 'env-2' });
        assert.deepEqual(sessionIds(h.state()), ['env-2', null, null]); assert.equal(h.state().currentView, 'hierarchy');
    });
    check('STORE-46 users can explicitly reselect an environment to choose among its rooms', async () => {
        const h = await initialized({ hierarchy: fixture({ rooms: 2 }), stored: { roomId: 'env-1-sub-1-room-2' } });
        h.state().openEnvironmentModal(); h.state().confirmEnvironment({ id: 'env-1' });
        assert.equal(h.state().selectedRoom, null); assert.equal(h.state().currentView, 'hierarchy');
    });
    check('STORE-47 empty hierarchy without creation authority requires access', async () => {
        const h = await initialized({ hierarchy: fixture({ environments: 0 }) });
        assert.equal(h.state().authStatus, 'authenticated'); assert.equal(h.state().currentView, 'access_requests'); assert.equal(h.state().showEnvModal, false);
        assert.equal(h.state().selectedRoom, null);
    });
    check('STORE-47B creation authority preserves the empty hierarchy chooser', async () => {
        const h = make({ hierarchy: fixture({ environments: 0 }) });
        h.controls.response.authState.capabilities = { organizationHierarchy: { canCreateEnvironment: true } };
        await h.init();
        assert.equal(h.state().authStatus, 'authenticated'); assert.equal(h.state().currentView, 'hierarchy');
        assert.equal(h.state().showEnvModal, true); assert.equal(h.state().selectedRoom, null);
    });
    check('STORE-48 room selection cannot occur behind the environment modal', async () => {
        const h = await initialized({ hierarchy: fixture({ rooms: 2 }) }); h.state().openEnvironmentModal();
        h.state().selectRoom({ id: 'env-1-sub-1-room-2' }); h.state().openSubEnvironment({ id: 'env-1-sub-1' });
        assert.equal(h.state().selectedRoom, null); assert.equal(h.state().showEnvModal, true);
    });
    check('STORE-49 production authentication uses the same authorized hierarchy policy', async () => {
        const h = await initialized({ mode: 'sso' }); assert.equal(h.state().authStatus, 'authenticated'); assert.deepEqual(sessionIds(h.state()), single);
    });

    check('WIRING-01 hierarchy browsing state comes from the central session store', () => {
        assert.match(hook, /state\.hierarchySubEnvironmentId/); assert.match(hook, /const level = selectedSubEnvironment \? 'rooms' : 'sub_envs'/);
        assert.doesNotMatch(page, /setSelectedSubEnvironment|setLevel\(/); assert.doesNotMatch(hook, /setLevel\(/);
    });
    check('WIRING-02 manual sub-environment opening calls the canonical store action', () => {
        assert.match(page, /if \(level === 'sub_envs'\)\s*\{\s*openSubEnvironment\(item\)/);
        assert.match(page, /onRoomSelect\(item\)/); assert.match(page, /const backToSubEnvs = \(\) => \{\s*browseSubEnvironments\(\)/);
    });
    check('WIRING-03 search filtering is display-only and never invokes automatic entry', () => {
        assert.match(page, /filteredCollection = useMemo/); assert.match(modal, /visibleEnvironments = useMemo/);
        assert.doesNotMatch(policyText + storeText, /filteredCollection|visibleEnvironments|query\.trim|statusFilter/);
        assert.doesNotMatch(page + hook + modal, /resolveSingleChoiceEntry|length === 1/);
    });
    check('WIRING-04 automatic entry adds no recurring timer or network request', () => {
        assert.doesNotMatch(policyText + storeText, /setInterval|setTimeout|\bfetch\s*\(|XMLHttpRequest/);
        assert.match(storeText, /await loadRuntimeOrganizationContext\(\)/);
    });
    check('WIRING-05 hierarchy creation retains cancellation and background-refresh protection', () => {
        assert.match(hook, /activeSubEnvironmentId\.current !== subEnvironmentId/); assert.match(hook, /AbortController/);
        assert.match(hook, /preserveAuthenticatedView: true/); assert.match(hook, /canCreateSubEnvironmentFor/); assert.match(hook, /organizationHierarchyApi\.createRoom/);
    });
    check('WIRING-06 switching environments still requires explicit confirmation in the modal', () => {
        assert.match(modal, /onDoubleClick=\{\(\) => onConfirm\(environment\)\}/);
        assert.match(modal, /selectedEnvironment && onConfirm\(selectedEnvironment\)/);
        assert.match(storeText, /openEnvironmentModal: \(\) => set\(\{ showEnvModal: true, hierarchyAutoEntryPaused: true \}\)/);
    });
    check('WIRING-07 no frontend role condition grants additional hierarchy access', () => {
        assert.doesNotMatch(policyText, /memberships|capabilities|role|SUPER_ADMIN/);
        assert.match(read('tamar-front/src/features/rooms/services/runtimeOrganizationApi.js'), /isAllowed\(access, allowedRooms, room\)/);
        assert.match(read('tamar-front/src/app/AppRoutes.jsx'), /case 'super_admin':[\s\S]*return isSuperAdmin/);
    });
    check('WIRING-08 failed async requests recheck sequence after resolving the runtime', () => assert.match(storeText, /const runtime = await getRuntimeAuthentication\(\);\s*if \(sequence !== initializationSequence\) return;\s*const failure/));

    let passed = 0;
    for (const item of cases) {
        try { await item.fn(); passed += 1; log('[PASS] ' + item.name); }
        catch (error) { log('[FAIL] ' + item.name + ': ' + error.message); throw new Error(item.name + ': ' + error.message, { cause: error }); }
    }
    return { passed, total: cases.length, scope: 'isolated navigation policy/session actions + source wiring; no live browser/database/full build' };
}
module.exports = { verify };
if (require.main === module) {
    const rootIndex = process.argv.indexOf('--root');
    const root = path.resolve(rootIndex >= 0 ? process.argv[rootIndex + 1] : process.cwd());
    verify(root).then((r) => console.log(`AUTO-ENTRY CHECKS: ${r.passed}/${r.total} PASS`)).catch((error) => { console.error(error.stack || error.message); process.exitCode = 1; });
}
