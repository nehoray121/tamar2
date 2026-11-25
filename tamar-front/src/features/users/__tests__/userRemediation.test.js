import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { transform } from 'esbuild';
import { normalizePersonalNumberSearch } from '../../../utils/personalNumberSearch.js';
import { createAccessRequestsApi } from '../../accessRequests/api/accessRequestsApi.js';
import { createAuthenticatedHttpClient } from '../../tickets/boards/api/authenticatedHttpClient.js';
import { getCreationEmailDraft, resolveCreationEmail, updateCreationEmailDraft } from '../services/userEmailDefaults.js';
import { personalNumberHint, validateUserCreation } from '../services/userCreationValidation.js';
import { ROLE_KEYS } from '../constants/userRoles.js';
import { formatCalendarDate, israelToday } from '../../superAdmin/services/metricPresentation.js';

// Run the production hook/component with deterministic effects and deferred
// transports. This intentionally delivers old responses even after abort.
function harness() {
    const slots = []; let index = 0; let pending = []; let dirty = false; let renderFn; let value;
    const same = (a, b) => a && b && a.length === b.length && a.every((v, i) => Object.is(v, b[i]));
    const hooks = {
        useState(initial) { const i = index++; if (!slots[i]) slots[i] = { value: typeof initial === 'function' ? initial() : initial }; return [slots[i].value, next => { slots[i].value = typeof next === 'function' ? next(slots[i].value) : next; dirty = true; }]; },
        useRef(initial) { const i = index++; return slots[i] ||= { current: initial }; },
        useMemo(fn, deps) { const i = index++; if (!slots[i] || !same(slots[i].deps, deps)) slots[i] = { deps, value: fn() }; return slots[i].value; },
        useCallback(fn, deps) { return hooks.useMemo(() => fn, deps); },
        useEffect(fn, deps) { const i = index++; if (!slots[i] || !same(slots[i].deps, deps)) { const previous = slots[i]; slots[i] = { deps }; pending.push(() => { previous?.cleanup?.(); slots[i].cleanup = fn(); }); } }
    };
    return { hooks, get value() { return value; }, render(fn = renderFn) { renderFn = fn; index = 0; dirty = false; value = fn(); const work = pending; pending = []; work.forEach(run => run()); return value; }, async flush() { for (let i = 0; i < 12; i++) { await Promise.resolve(); if (dirty) this.render(); } }, unmount() { slots.forEach(slot => slot?.cleanup?.()); } };
}
const deferred = () => { let resolve, reject; const promise = new Promise((yes, no) => { resolve = yes; reject = no; }); return { promise, resolve, reject }; };
const React = { createElement: (type, props, ...children) => ({ type, props: { ...props, children } }) };
const elements = root => !root || typeof root !== 'object' ? [] : [root, ...(root.props?.children || []).flat(Infinity).flatMap(elements)];
const button = (root, text) => elements(root).find(el => el.type === 'button' && el.props.children.flat(Infinity).includes(text));
async function sourceModule(relative, exports, injected) {
    const source = (await readFile(new URL(relative, import.meta.url), 'utf8')).replace(/^import[\s\S]*?;\s*/gm, '').replace(/export default /g, '').replace(/export (?=const|function|class)/g, '');
    const transformed = await transform(source, { loader: 'jsx', format: 'cjs' });
    return new Function(...Object.keys(injected), `${transformed.code}\nreturn { ${exports.join(',')} };`)(...Object.values(injected));
}
const record = (overrides = {}) => ({ id: 'u1', name: 'שם מקורי', email: 'old@example.test', version: 1, memberships: [], primaryRole: '', permissions: { canEditUserProfile: true }, ...overrides });

test('permission hierarchy displays scope labels from IDs and preserves slashes in entity names', async () => {
    const { PermissionHierarchy } = await sourceModule('../../../pages/UserManagementPage/UserManagementPage.jsx',
        ['PermissionHierarchy'], { React, ROLE_KEYS, roleLabels: {} });
    const options = {
        systems: [{ id: 'sys', name: 'מערכת א' }],
        environments: [{ id: 'env', name: 'תמר' }],
        subEnvironments: [{ id: 'sub', environmentId: 'env', name: 'ראשית' }],
        rooms: [{ id: 'room', subEnvironmentId: 'sub', environmentId: 'env', name: 'חדר / Service Desk' }]
    };
    const fields = (scope) => PermissionHierarchy({ scope: { scopeLabel: 'legacy / department', ...scope }, options })
        .props.children.flat(Infinity).map(({ props }) => props.children.map((child) => child.props.children[0]));
    assert.deepEqual(fields({ scopeType: 'SYSTEM', scopeId: 'sys' }), [['מערכת', 'מערכת א']]);
    assert.deepEqual(fields({ scopeType: 'ENVIRONMENT', scopeId: 'env', systemId: 'sys' }), [['סביבה', 'תמר']]);
    assert.deepEqual(fields({ scopeType: 'SUB_ENVIRONMENT', scopeId: 'sub' }), [['סביבה', 'תמר'], ['תת־סביבה', 'ראשית']]);
    assert.deepEqual(fields({ scopeType: 'ROOM', scopeId: 'room' }), [['סביבה', 'תמר'], ['תת־סביבה', 'ראשית'], ['חדר', 'חדר / Service Desk']]);
    options.rooms[0].name = ' ';
    assert.deepEqual(fields({ scopeType: 'ROOM', scopeId: 'room', environmentId: 'deleted-env' }),
        [['סביבה', 'שם לא זמין'], ['תת־סביבה', 'ראשית'], ['חדר', 'שם לא זמין']]);
    assert.deepEqual(fields({ scopeType: 'ROOM', scopeId: '0123456789abcdef01234567', subEnvironmentId: 'sub' }),
        [['סביבה', 'תמר'], ['תת־סביבה', 'ראשית'], ['חדר', 'שם לא זמין']]);
    assert.deepEqual(fields({ scopeType: 'UNRECOGNIZED' }), [['תחום ארגוני', 'שם לא זמין']]);
});

async function creationHarness() {
    const h = harness(), loads = new Map(), created = [];
    const { useUserCreationEmail } = await sourceModule('../hooks/useUserCreationEmail.js', ['useUserCreationEmail'], {
        ...h.hooks, getCreationEmailDraft, resolveCreationEmail, updateCreationEmailDraft
    });
    const options = { systems: [{ id: 'S' }], environments: ['A', 'B'].map((id) => ({ id, systemId: 'S' })),
        subEnvironments: ['A', 'B'].map((id) => ({ id: 'sub-' + id, environmentId: id, systemId: 'S' })),
        rooms: ['A', 'B'].map((id) => ({ id: 'room-' + id, environmentId: id, subEnvironmentId: 'sub-' + id, systemId: 'S' })),
        identity: { personalNumberPattern: '^[0-9]{9}$' } };
    const { CreateUserForm } = await sourceModule('../../../pages/UserManagementPage/UserManagementPage.jsx', ['CreateUserForm'], {
        React, ...h.hooks, ROLE_KEYS, roleLabels: {}, useUserCreationEmail, personalNumberHint, validateUserCreation,
        PersonalNumberSearchInput: 'PersonalNumberSearchInput', CustomerContactLookup: 'CustomerContactLookup',
        USER_EMAIL_DOMAINS: [{ value: 'IAF.idf.il' }, { value: 'army.idf.il' }],
        useUserManagementCapabilities: () => ({ allowedRoles: [{ id: 'ROOM_USER' }], canCreateUsers: true }),
        organizationHierarchyApi: { getEmailSettings({ environmentId }) { const pending = deferred(); loads.set(environmentId, pending); return pending.promise; } }
    });
    h.render(() => CreateUserForm({ initialId: '001234567', managementApi: { options, createUser: async (value) => { created.push(value); return { id: 'created' }; } } }));
    await h.flush();
    return { h, loads, created, email: () => elements(h.value).find((el) => el.type === 'input' && el.props.type === 'email') };
}

test('user creation submits identity and authorized scope without a manual email field', async () => {
    const form = await creationHarness();
    assert.equal(form.loads.size, 0); assert.equal(form.email(), undefined);
    elements(form.h.value).find(el => el.type === 'input').props.onChange({ target: { value: 'Synthetic User' } });
    await form.h.flush(); await form.h.value.props.onSubmit({ preventDefault() {} });
    assert.equal(form.created.length, 1); assert.equal(Object.hasOwn(form.created[0], 'email'), false);
    assert.equal(form.created[0].personalNumber, '001234567'); form.h.unmount();
});

test('user creation uses the newly selected scope without depending on retired email settings', async () => {
    const form = await creationHarness();
    elements(form.h.value).find(el => el.type === 'input').props.onChange({ target: { value: 'Synthetic User' } });
    elements(form.h.value).find(el => el.props?.organizationOptions).props.setScope({ environmentId: 'B', subEnvironmentId: 'sub-B', roomId: 'room-B' });
    await form.h.flush(); await form.h.value.props.onSubmit({ preventDefault() {} });
    assert.equal(form.created.length, 1); assert.equal(form.created[0].scope.environmentId, 'B');
    assert.equal(Object.hasOwn(form.created[0], 'email'), false); assert.equal(form.loads.size, 0); form.h.unmount();
});

test('environment email settings ignore stale load/save responses after changing environment', async () => {
    const h = harness(), loads = new Map(), save = deferred(), saved = [], calls = [];
    const api = {
        getEmailSettings({ environmentId }) { const pending = deferred(); loads.set(environmentId, pending); return pending.promise; },
        updateEmailSettings(input) { calls.push(input); return save.promise; }
    };
    const { EnvironmentEmailSettings } = await sourceModule('../../rooms/components/EnvironmentEmailSettings.jsx', ['EnvironmentEmailSettings'], {
        React, ...h.hooks, organizationHierarchyApi: api,
        USER_EMAIL_DOMAINS: [{ value: 'IAF.idf.il', label: 'IAF' }, { value: 'army.idf.il', label: 'army' }]
    });
    let environmentId = 'A';
    h.render(() => EnvironmentEmailSettings({ environmentId, onSaved: (value) => saved.push(value) })); await h.flush();
    environmentId = 'B'; h.render(); await h.flush();
    loads.get('B').resolve({ data: { defaultEmailDomain: 'army.idf.il', version: 3, canUpdate: true } }); await h.flush();
    loads.get('A').resolve({ data: { defaultEmailDomain: 'IAF.idf.il', version: 1, canUpdate: true } }); await h.flush();
    assert.equal(elements(h.value).find((el) => el.type === 'select').props.value, 'army.idf.il');
    const saving = h.value.props.onSubmit({ preventDefault() {} });
    await h.value.props.onSubmit({ preventDefault() {} });
    await h.flush();
    assert.deepEqual(calls, [{ environmentId: 'B', defaultEmailDomain: 'army.idf.il', version: 3, fromAddress: null, replyTo: null }]);
    environmentId = 'C'; h.render(); await h.flush();
    loads.get('C').resolve({ data: { defaultEmailDomain: 'IAF.idf.il', version: 0, canUpdate: true } }); await h.flush();
    save.resolve({ data: { defaultEmailDomain: 'army.idf.il', version: 4, canUpdate: true } }); await saving; await h.flush();
    assert.equal(elements(h.value).find((el) => el.type === 'select').props.value, 'IAF.idf.il');
    assert.equal(saved.length, 0);
    h.unmount();
});
async function detailHarness(apiOverrides = {}) {
    const h = harness(); let user = record();
    const api = { options: { permissions: {} }, ...apiOverrides };
    const { UserDetailPanel } = await sourceModule('../../../pages/UserManagementPage/UserManagementPage.jsx', ['UserDetailPanel'], {
        React, ...h.hooks, Icon: 'Icon', DeleteUserDialog: 'DeleteUserDialog', roleLabels: {}, ROLE_KEYS: {},
        useAppDialog: () => async () => true,
        useLocalFormDraft: () => ({ write: () => true, clear() {}, token() {}, blocked: false }), DraftRecoveryNotice: 'DraftRecoveryNotice',
        notifySuccess() {}, registerSettingsNavigationGuard: () => () => {}, window: { addEventListener() {}, removeEventListener() {} }
    });
    h.render(() => UserDetailPanel({ user, api, roleOptions: [] })); await h.flush();
    return { h, api, setUser: async next => { user = next; h.render(); await h.flush(); }, input: i => elements(h.value).filter(el => el.type === 'input')[i] };
}

test('profile controls wait for target permission and stay locked for an unrelated elevated grant', async () => {
    const calls = [];
    const panel = await detailHarness({ options: { permissions: { canEditUserProfile: true } }, updateUserProfile: (...args) => calls.push(args) });
    for (const permissions of [undefined, { canEditUserProfile: false }]) {
        await panel.setUser(record({ permissions }));
        assert.equal(panel.input(0).props.disabled, true);
        assert.equal(button(panel.h.value, 'שמור פרטי משתמש').props.disabled, true);
        button(panel.h.value, 'שמור פרטי משתמש').props.onClick(); await panel.h.flush();
        assert.equal(calls.length, 0);
    }
    await panel.setUser(record({ permissions: { canEditUserProfile: true } }));
    assert.equal(panel.input(0).props.disabled, false);
    panel.h.unmount();
});

test('UL-F03 dirty inputs and captured version survive a background server refresh', async () => {
    let submission;
    const panel = await detailHarness({ updateUserProfile: async (...args) => { submission = args; throw new Error('conflict'); } });
    panel.input(0).props.onChange({ target: { value: 'טיוטה מקומית' } }); await panel.h.flush();
    await panel.setUser(record({ name: 'נשמר בידי מנהל אחר', version: 2 }));
    assert.equal(panel.input(0).props.value, 'טיוטה מקומית');
    button(panel.h.value, 'שמור פרטי משתמש').props.onClick(); await panel.h.flush();
    assert.equal(submission[1].displayName, 'טיוטה מקומית');
    assert.equal(submission[2], 1);
    assert.equal(panel.input(0).props.value, 'טיוטה מקומית');
});

test('ACCESS-F01 duplicate uses access-specific explanation; other failures remain distinct', async () => {
    const messages = [];
    for (const [status, code] of [[409, 'ACCESS_REQUEST_DUPLICATE'], [409, 'OTHER_CONFLICT'], [401, 'AUTHENTICATION_REQUIRED'], [403, 'FORBIDDEN'], [400, 'VALIDATION_ERROR'], [503, 'UNAVAILABLE']]) {
        const transport = createAuthenticatedHttpClient({ tokenProvider: async () => 'synthetic', fetchImpl: async () => new Response(JSON.stringify({ error: { code } }), { status }) });
        await assert.rejects(createAccessRequestsApi(transport).create({ reason: 'draft' }), error => { messages.push(error.message); assert.equal(error.code, code); return true; });
    }
    assert.match(messages[0], /בקשת גישה.*(?:כבר|קיימת|ממתינ)/);
    assert.equal(new Set(messages).size, messages.length);
    messages.forEach(message => assert.doesNotMatch(message, /בלוח/));
});

test('UL-F03 saves one snapshot, retains edits during the request, retries against committed version', async () => {
    const pending = deferred(); const calls = [];
    const panel = await detailHarness({ updateUserProfile: (...args) => { calls.push(args); return calls.length === 1 ? pending.promise : Promise.resolve(record({ name: 'עריכה נוספת', version: 3 })); } });
    panel.input(0).props.onChange({ target: { value: 'נשלח לשמירה' } }); await panel.h.flush();
    button(panel.h.value, 'שמור פרטי משתמש').props.onClick();
    button(panel.h.value, 'שמור פרטי משתמש').props.onClick(); await panel.h.flush();
    assert.equal(calls.length, 1);
    panel.input(0).props.onChange({ target: { value: 'עריכה נוספת' } }); await panel.h.flush();
    await panel.setUser(record({ name: 'נשלח לשמירה', version: 2 }));
    pending.resolve(record({ name: 'נשלח לשמירה', version: 2 })); await panel.h.flush();
    assert.equal(panel.input(0).props.value, 'עריכה נוספת');
    button(panel.h.value, 'שמור פרטי משתמש').props.onClick(); await panel.h.flush();
    assert.equal(calls[1][2], 2);
    assert.deepEqual(calls[1][1], { displayName: 'עריכה נוספת' });
});

test('UL-F03 failure keeps the editable name and precondition; discard and genuine selection change reset them', async () => {
    const calls = [];
    const panel = await detailHarness({ updateUserProfile: async (...args) => { calls.push(args); throw new Error('offline'); }, refreshUser: async () => record({ name: 'גרסה חדשה', version: 3 }) });
    panel.input(0).props.onChange({ target: { value: 'טיוטה מקומית' } }); await panel.h.flush();
    button(panel.h.value, 'שמור פרטי משתמש').props.onClick(); await panel.h.flush();
    await panel.setUser(record({ name: 'שרת אחר', version: 2 }));
    button(panel.h.value, 'שמור פרטי משתמש').props.onClick(); await panel.h.flush();
    assert.deepEqual(calls.map(call => [call[1], call[2]]), [[{ displayName: 'טיוטה מקומית' }, 1], [{ displayName: 'טיוטה מקומית' }, 1]]);
    assert.equal(panel.input(0).props.value, 'טיוטה מקומית');
    button(panel.h.value, 'בטל שינויים ורענן פרטים').props.onClick(); await panel.h.flush();
    assert.equal(panel.input(0).props.value, 'גרסה חדשה');
    panel.input(0).props.onChange({ target: { value: 'עוד טיוטה' } }); await panel.h.flush();
    await panel.setUser(record({ id: 'u2', name: 'משתמש שני', email: '', version: 8 }));
    assert.equal(panel.input(0).props.value, 'משתמש שני');
    assert.equal(elements(panel.h.value).filter(el => el.type === 'input' && el.props.type === 'email').length, 0);
});

async function managementHarness(serviceOverrides = {}, config = {}) {
    const h = harness();
    let session = { authStatus: 'authenticated', currentUser: { id: 'admin-a' }, selectedEnvironment: { id: 'env-a' }, memberships: [], capabilities: {} };
    let invalidate;
    const service = { options: async () => ({ permissions: {}, roles: [] }), list: async () => ({ items: [], pagination: { page: 1, totalItems: 0, totalPages: 0 } }), getManagedUser: async id => record({ id }), ...serviceOverrides };
    const { useUserManagement } = await sourceModule('../hooks/useUserManagement.js', ['useUserManagement'], {
        ...h.hooks, userManagementService: service, normalizePersonalNumberSearch,
        useSessionStore: selector => selector(session),
        subscribeUserManagementRealtime: ({ onInvalidate }) => { invalidate = onInvalidate; return () => {}; }
    });
    h.render(() => useUserManagement(config)); await h.flush();
    return { h, service, invalidate: async () => { invalidate(); await h.flush(); }, setContext: async changes => { session = { ...session, ...changes }; h.render(); await h.flush(); }, setFilters: async changes => { Object.assign(config, changes); h.render(); await h.flush(); } };
}

test('UL-F02 query/page/filter changes use server results and totals across 376 records', async () => {
    const dataset = Array.from({ length: 376 }, (_, i) => record({ id: `u${i}`, name: i >= 300 && i < 307 ? `תמר ${i}` : `משתמש ${i}`, primaryRole: i % 2 ? 'ROOM_USER' : 'ROOM_MANAGER', status: i % 3 ? 'active' : 'inactive' }));
    const calls = [];
    const manager = await managementHarness({ list: async args => {
        calls.push(args);
        const rows = dataset.filter(user => (!args.search || user.name.includes(args.search)) && (args.primaryRole === 'all' || user.primaryRole === args.primaryRole) && (args.status === 'ALL' || user.status.toUpperCase() === args.status));
        return { items: rows.slice((args.page - 1) * args.limit, args.page * args.limit), pagination: { page: args.page, limit: args.limit, totalItems: rows.length, totalPages: Math.ceil(rows.length / args.limit) } };
    } }, { limit: 5 });
    assert.equal(manager.h.value.pagination.totalItems, 376);
    await manager.h.value.search('תמר'); await manager.h.flush();
    assert.equal(calls.at(-1).search, 'תמר');
    assert.equal(manager.h.value.users.length, 5); assert.equal(manager.h.value.pagination.totalItems, 7);
    manager.h.value.goToPage(2); await manager.h.flush();
    assert.deepEqual(manager.h.value.users.map(user => user.id), ['u305', 'u306']);
    await manager.setFilters({ primaryRole: 'ROOM_USER', status: 'ACTIVE' });
    assert.equal(manager.h.value.pagination.page, 1);
    assert.equal(manager.h.value.pagination.totalItems, 2);
    await manager.h.value.search('אין כזה'); await manager.h.flush();
    assert.equal(manager.h.value.users.length, 0); assert.equal(manager.h.value.pagination.totalItems, 0);
    await manager.h.value.search(''); await manager.h.flush();
    assert.equal(manager.h.value.pagination.totalItems, 125);
    assert.ok(calls.every(call => call.limit === 5));
});

test('UL-F02 old responses actually delivered after new query/context responses never replace rows or totals', async () => {
    const calls = [];
    const manager = await managementHarness({ list: args => { const request = deferred(); calls.push({ ...request, args }); return request.promise; } });
    const response = (name, count) => ({ items: [record({ name })], pagination: { page: 1, totalItems: count, totalPages: 1 } });
    calls[0].resolve(response('initial', 1)); await manager.h.flush();
    await manager.h.value.search('ישן'); await manager.h.flush(); const old = calls.at(-1);
    await manager.h.value.search('חדש'); await manager.h.flush(); const fresh = calls.at(-1);
    fresh.resolve(response('new query', 3)); await manager.h.flush();
    old.resolve(response('stale query delivered', 90)); await manager.h.flush();
    assert.equal(manager.h.value.users[0].name, 'new query'); assert.equal(manager.h.value.pagination.totalItems, 3);
    void manager.h.value.refresh(); await manager.h.flush(); const formerActor = calls.at(-1);
    await manager.setContext({ currentUser: { id: 'admin-b' }, selectedEnvironment: { id: 'env-b' } });
    calls.at(-1).resolve(response('new actor and scope', 4)); await manager.h.flush();
    formerActor.resolve(response('stale actor delivered', 88)); await manager.h.flush();
    assert.equal(manager.h.value.users[0].name, 'new actor and scope'); assert.equal(manager.h.value.pagination.totalItems, 4);
});

test('UL-F05 creation details survive unrelated pages; confirmed access loss removes editable detail', async () => {
    let denied = false; const created = record({ id: 'canonical-created', name: 'תמר מחוץ לעמוד' });
    const manager = await managementHarness({
        list: async () => ({ items: [record({ id: 'first-page' })], pagination: { page: 1, limit: 100, totalItems: 377, totalPages: 4 } }),
        createManagedUser: async () => created,
        getManagedUser: async id => { if (denied) throw Object.assign(new Error('access lost'), { status: 404 }); return { ...created, id }; }
    });
    await manager.h.value.createUser({}); await manager.h.flush();
    assert.equal(manager.h.value.selectedUser.id, created.id);
    assert.deepEqual(manager.h.value.users.map(user => user.id), ['first-page']);
    await manager.h.value.refresh(); await manager.h.flush();
    assert.equal(manager.h.value.selectedUser.id, created.id);
    denied = true; await manager.invalidate();
    assert.equal(manager.h.value.selectedUser, null); assert.equal(manager.h.value.detailError, 'access lost');
});

test('UL-F05 delayed mutation and detail responses cannot repopulate a new identity/scope', async () => {
    for (const action of ['create', 'profile', 'refresh', 'delete', 'remove']) {
        const pending = deferred();
        const manager = await managementHarness({
            list: async () => ({ items: [record()], pagination: { page: 1, totalItems: 1, totalPages: 1 } }),
            createManagedUser: () => pending.promise, updateUser: () => pending.promise,
            getManagedUser: () => pending.promise, deleteManagedUser: () => pending.promise,
            removeManagementAssignment: () => pending.promise
        });
        const promise = action === 'create' ? manager.h.value.createUser({})
            : action === 'profile' ? manager.h.value.updateUserProfile('u1', { displayName: 'old actor' }, 1)
                : action === 'refresh' ? manager.h.value.refreshUser('u1')
                    : action === 'delete' ? manager.h.value.deleteUser('u1', 'confirmation')
                        : manager.h.value.removeAssignment('u1', 'membership');
        const rejected = assert.rejects(promise, { code: 'USER_CONTEXT_CHANGED' });
        await manager.setContext({ currentUser: { id: 'admin-new' }, selectedEnvironment: { id: 'env-new' } });
        pending.resolve(action === 'delete' ? { deleted: true, userId: 'u1' } : action === 'remove' ? { noLongerVisible: true } : record({ name: 'old actor result' }));
        await rejected; await manager.h.flush();
        assert.equal(manager.h.value.selectedUser, null);
        assert.equal(manager.h.value.users[0].name, 'שם מקורי');
    }
    const pending = deferred();
    const manager = await managementHarness({ getManagedUser: () => pending.promise });
    manager.h.value.selectUser('u1', record()); await manager.h.flush();
    await manager.setContext({ currentUser: { id: 'admin-new' } });
    pending.resolve(record({ name: 'stale authorized detail' })); await manager.h.flush();
    assert.equal(manager.h.value.selectedUser, null);
    assert.equal(manager.h.value.selectedUserId, null);
});

test('UL-F05 authorization denial of management list removes editable detail even if detail refresh stalls', async () => {
    let denied = false;
    const manager = await managementHarness({ list: async () => { if (denied) throw Object.assign(new Error('denied'), { status: 403 }); return { items: [record()], pagination: { page: 1, totalItems: 1, totalPages: 1 } }; }, getManagedUser: () => new Promise(() => {}) });
    manager.h.value.selectUser('u1', record()); await manager.h.flush();
    assert.equal(manager.h.value.selectedUser.id, 'u1');
    denied = true; await manager.invalidate();
    assert.equal(manager.h.value.selectedUser, null);
    assert.equal(manager.h.value.options.permissions.canEditUserProfile, false);
});

test('UL-F02 Control Center sends Hebrew and personal-number searches plus role/status to server paging', async () => {
    const h = harness(); const searches = []; const configs = []; const pages = []; const timers = new Map(); let timerId = 0;
    const api = { options: {}, users: [record()], loadedSearch: '', pagination: { page: 2, totalItems: 376, totalPages: 76 }, page: 2, status: 'ready', search: query => searches.push(query), goToPage: page => pages.push(page) };
    const { UsersPermissionsTab } = await sourceModule('../../superAdmin/components/UsersPermissionsTab.jsx', ['UsersPermissionsTab'], {
        React, ...h.hooks, normalizePersonalNumberSearch,
        useUserManagement: config => { configs.push(config); return api; }, useUserManagementCapabilities: () => ({ allowedRoles: [], canCreateUsers: false }),
        AdminDate: 'Date', CompactTable: 'Table', Drawer: 'Drawer', KpiStrip: 'Kpis', StatusBadge: 'Badge', SuperAdminCard: 'Card', CreateUserPanel: 'Create', PermissionHierarchy: 'Hierarchy', UserDetailPanel: 'Detail', runSettingsGuardedTransition: action => action(),
        window: { setTimeout: fn => { timers.set(++timerId, fn); return timerId; }, clearTimeout: id => timers.delete(id) }
    });
    const searchInput = () => elements(h.value).find(el => el.type === 'input' && el.props.placeholder === 'חיפוש משתמש...');
    h.render(() => UsersPermissionsTab({ data: { users: { kpis: [] } }, scope: { environmentId: 'env-a', subEnvironmentId: 'sub-a', roomId: 'room-a' } })); await h.flush();
    searchInput().props.onChange({ target: { value: 'תמר' } }); await h.flush(); timers.forEach(fn => fn()); timers.clear();
    assert.equal(searches.at(-1), 'תמר');
    searchInput().props.onChange({ target: { value: 'א00123' } }); await h.flush(); timers.forEach(fn => fn()); timers.clear();
    assert.equal(searches.at(-1), 'א00123');
    const selects = elements(h.value).filter(el => el.type === 'select');
    selects[0].props.onChange({ target: { value: 'ROOM_USER' } });
    selects[1].props.onChange({ target: { value: 'inactive' } }); await h.flush();
    assert.deepEqual(configs.at(-1), { limit: 5, primaryRole: 'ROOM_USER', status: 'INACTIVE', environmentId: 'env-a', subEnvironmentId: 'sub-a', roomId: 'room-a' });
    button(h.value, 'הבא').props.onClick(); assert.equal(pages.at(-1), 3);
});

test('selected organization scope resets paging/details and rejects old list responses delivered after room changes', async () => {
    const calls = [];
    const manager = await managementHarness({ list: args => { const pending = deferred(); calls.push({ ...pending, args }); return pending.promise; } }, { limit: 5, environmentId: 'env-a' });
    const response = (name, count, page = 1) => ({ items: [record({ name })], pagination: { page, totalItems: count, totalPages: 30 } });
    calls[0].resolve(response('environment A', 125)); await manager.h.flush();
    manager.h.value.selectUser('u1', record()); await manager.h.flush();
    manager.h.value.goToPage(3); await manager.h.flush(); const oldPage = calls.at(-1);
    await manager.setFilters({ environmentId: 'env-b', subEnvironmentId: 'sub-b', roomId: 'room-b1' });
    assert.deepEqual(manager.h.value.users, []); assert.equal(manager.h.value.pagination.totalItems, 0); assert.equal(manager.h.value.selectedUser, null);
    const oldRoom = calls.at(-1); assert.equal(oldRoom.args.page, 1); assert.equal(oldRoom.args.environmentId, 'env-b');
    await manager.setFilters({ roomId: 'room-b2' }); const newRoom = calls.at(-1);
    assert.equal(newRoom.args.roomId, 'room-b2'); newRoom.resolve(response('latest room', 7)); await manager.h.flush();
    oldRoom.resolve(response('stale room', 88)); oldPage.resolve(response('stale page', 125, 3)); await manager.h.flush();
    assert.equal(manager.h.value.users[0].name, 'latest room'); assert.equal(manager.h.value.pagination.totalItems, 7); assert.equal(manager.h.value.pagination.page, 1);
    await manager.setFilters({ environmentId: undefined, subEnvironmentId: undefined, roomId: undefined });
    calls.at(-1).resolve(response('global restored', 130)); await manager.h.flush();
    assert.equal(calls.at(-1).args.environmentId, undefined); assert.equal(manager.h.value.pagination.totalItems, 130);
});

test('Control Center late analytics response cannot overwrite a newer organizational scope', async () => {
    const h = harness(), requests = []; let scope = { environmentId: 'A' };
    const selections = []; let allowTransition = false;
    const { SuperAdminPage } = await sourceModule('../../../pages/SuperAdminPage/SuperAdminPage.jsx', ['SuperAdminPage'], {
        React, ...h.hooks, formatCalendarDate, israelToday,
        useSuperAdminScope: () => ({ activeTab: 'users', scope, setScope: value => selections.push(value), setActiveTab: tab => selections.push(tab) }),
        runSettingsGuardedTransition: action => allowTransition ? action() : false,
        superAdminService: { getScopeOptions: () => ({}), getAnalytics: selected => { const pending = deferred(); requests.push({ ...pending, scope: selected }); return pending.promise; } },
        subscribeSystemRealtime: () => () => {}, SuperAdminHeader: 'Header', SuperAdminTabs: 'Tabs', OrganizationalScopeSelector: 'Scope',
        OverviewTab: 'Overview', PerformanceTab: 'Performance', OrganizationTab: 'Organization', UsersPermissionsTab: 'Users', SystemControlTab: 'Control', ChangeLogTab: 'Audit'
    });
    h.render(() => SuperAdminPage()); requests[0].resolve({ scopeLabel: 'A', organization: {} }); await h.flush();
    const selector = elements(h.value).find(el => el.type === 'Scope');
    const tabs = elements(h.value).find(el => el.type === 'Tabs');
    selector.props.setScope({ environmentId: 'B' }); tabs.props.onTabChange('organization');
    assert.deepEqual(selections, [], 'explicit scope changes respect the existing dirty/pending profile guard');
    allowTransition = true; selector.props.setScope({ environmentId: 'B' }); tabs.props.onTabChange('organization');
    assert.deepEqual(selections, [{ environmentId: 'B' }, 'organization']);
    scope = { environmentId: 'B' }; h.render(); const stale = requests.at(-1);
    assert.equal(elements(h.value).some(el => el.type === 'Users'), false, 'old scope KPIs and drawer are not rendered under the new selection');
    assert.equal(elements(h.value).find(el => el.type === 'Header').props.scopeLabel, 'טוען את הטווח שנבחר…');
    scope = { environmentId: 'C', subEnvironmentId: 'C1', roomId: 'C2' }; h.render(); requests.at(-1).resolve({ scopeLabel: 'C', organization: {} }); await h.flush();
    stale.resolve({ scopeLabel: 'B stale', organization: {} }); await h.flush();
    const users = elements(h.value).find(el => el.type === 'Users'); assert.equal(users.props.data.scopeLabel, 'C'); assert.deepEqual(users.props.scope, scope);
});

test('filtered mutation DTO stays in the editor while the server reapplies selected scope, search and role to the list', async () => {
    const refreshed = deferred(), calls = []; let changed = false;
    const before = record({ primaryRole: 'ROOM_USER', name: 'שם מקורי' });
    const fullDetail = record({ primaryRole: 'ROOM_MANAGER', name: 'שם חדש', version: 2, memberships: [{ roomId: 'other-room', role: 'ROOM_MANAGER' }] });
    const manager = await managementHarness({
        list: args => { calls.push(args); return changed ? refreshed.promise : Promise.resolve({ items: [before], pagination: { page: 1, totalItems: 1, totalPages: 1 } }); },
        getManagedUser: async () => changed ? fullDetail : before,
        updateUser: async () => { changed = true; return fullDetail; }
    }, { environmentId: 'env-a', roomId: 'room-a', primaryRole: 'ROOM_USER', limit: 5 });
    await manager.h.value.search('שם מקורי'); await manager.h.flush();
    manager.h.value.selectUser('u1', before); await manager.h.flush();
    await manager.h.value.updateUserProfile('u1', { displayName: 'שם חדש' }, 1); await manager.h.flush();
    assert.equal(manager.h.value.selectedUser.name, 'שם חדש', 'full management detail remains editable');
    assert.deepEqual(manager.h.value.users, [], 'full outside-room primary membership must never be merged into selected-scope rows');
    assert.deepEqual({ roomId: calls.at(-1).roomId, search: calls.at(-1).search, role: calls.at(-1).primaryRole }, { roomId: 'room-a', search: 'שם מקורי', role: 'ROOM_USER' });
    refreshed.resolve({ items: [], pagination: { page: 1, totalItems: 0, totalPages: 0 } }); await manager.h.flush();
    assert.equal(manager.h.value.pagination.totalItems, 0); assert.deepEqual(manager.h.value.users, []);
    assert.equal(manager.h.value.selectedUser.version, 2, 'an empty filtered page does not discard the separate management editor');
});

export { harness, sourceModule, deferred, record, detailHarness, elements, button, normalizePersonalNumberSearch };
