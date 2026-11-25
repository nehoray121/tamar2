import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { transformSync } from 'esbuild';
import * as ou from '../services/environmentOu.js';
import { createOrganizationHierarchyApi } from '../services/organizationHierarchyApi.js';
import { createRuntimeOrganizationApi } from '../services/runtimeOrganizationApi.js';
import { createAuthenticatedHttpClient } from '../../tickets/boards/api/authenticatedHttpClient.js';

const deferred = () => { let resolve, reject; const promise = new Promise((yes, no) => { resolve = yes; reject = no; }); return { promise, resolve, reject }; };
const elements = node => Array.isArray(node) ? node.flatMap(elements) : node && typeof node === 'object' && node.type ? [node, ...elements(node.props.children)] : [];
function hooks() {
    const slots = []; let index = 0, pending = [], dirty = false, renderFn, output;
    const same = (a, b) => a && b && a.length === b.length && a.every((v, i) => Object.is(v, b[i]));
    const React = {
        Fragment: 'Fragment',
        createElement: (type, props, ...children) => ({ type, props: { ...props, children } }),
        useState(initial) { const i = index++; if (!slots[i]) slots[i] = { value: typeof initial === 'function' ? initial() : initial }; return [slots[i].value, next => { slots[i].value = typeof next === 'function' ? next(slots[i].value) : next; dirty = true; }]; },
        useRef(initial) { const i = index++; return slots[i] ||= { current: initial }; },
        useMemo(fn, deps) { const i = index++; if (!slots[i] || !same(slots[i].deps, deps)) slots[i] = { deps, value: fn() }; return slots[i].value; },
        useEffect(fn, deps) { const i = index++; if (!slots[i] || !same(slots[i].deps, deps)) { const old = slots[i]; slots[i] = { deps }; pending.push(() => { old?.cleanup?.(); slots[i].cleanup = fn(); }); } }
    };
    return { React, get output() { return output; }, render(fn = renderFn) { renderFn = fn; index = 0; dirty = false; output = fn(); const work = pending; pending = []; work.forEach(run => run()); return output; },
        async settle() { for (let i = 0; i < 15; i++) { await Promise.resolve(); if (dirty) this.render(); } }, unmount() { slots.forEach(slot => slot?.cleanup?.()); } };
}
function source(relative, mocks) {
    const code = transformSync(readFileSync(new URL(relative, import.meta.url), 'utf8'), { loader: 'jsx', format: 'cjs', target: 'es2022' }).code;
    const module = { exports: {} };
    new Function('require', 'module', 'exports', code)(name => { assert(Object.hasOwn(mocks, name), `Unexpected dependency ${name}`); return mocks[name]; }, module, module.exports);
    return module.exports.default;
}
async function editor({ initialOu = '00123', canUpdate = true, get, put } = {}) {
    const h = hooks(), calls = [], saved = []; let environmentId = 'A';
    const api = { getEnvironmentOu: get || (async ({ environmentId }) => ({ data: { environmentId, ou: initialOu, version: 0, canUpdate } })),
        updateEnvironmentOu: async input => { calls.push(input); return put ? put(input) : { data: { environmentId: input.environmentId, ou: input.ou, version: input.version + 1, canUpdate } }; } };
    const Component = source('../components/EnvironmentOuSettings.jsx', { react: h.React, '../services/organizationHierarchyApi.js': { organizationHierarchyApi: api }, '../services/environmentOu.js': ou });
    h.render(() => Component({ environmentId, onSaved: data => saved.push(data) })); await h.settle();
    return { h, calls, saved, api,
        input: () => elements(h.output).find(el => el.props['data-testid'] === 'environment-ou-input'),
        button: () => elements(h.output).find(el => el.props['data-testid'] === 'environment-ou-save'),
        alerts: () => elements(h.output).filter(el => el.props.role === 'alert').map(el => JSON.stringify(el.props.children)).join(''),
        change: async value => { elements(h.output).find(el => el.props['data-testid'] === 'environment-ou-input').props.onChange({ target: { value } }); await h.settle(); },
        submit: () => h.output.props.onSubmit({ preventDefault() {} }),
        environment: async next => { environmentId = next; h.render(); await h.settle(); }
    };
}

test('OU accepts only an exact ASCII digit string of length 1–10', () => {
    for (const value of ['0', '0001', '1234567890']) assert.equal(ou.isValidEnvironmentOu(value), true, value);
    for (const value of [null, undefined, 123, [], {}, '', ' 1', '1 ', '1\n', '1\r', '1\r\n', '١٢٣', '12a', '1e3', '+1', '-1', '1.2', '12345678901']) assert.equal(ou.isValidEnvironmentOu(value), false, JSON.stringify(value));
    assert.equal(ou.environmentOuError('', { allowMissing: true }), '');
});

test('OU API updates only exact ou and explicit version on the selected environment route', async () => {
    const calls = [], api = createOrganizationHierarchyApi(async (...args) => { calls.push(args); return { data: {} }; }), signal = new AbortController().signal;
    await api.createEnvironment({ systemId: 'system/A', input: { name: 'Name', description: 'Existing', ou: '00123', emailSettings: { defaultEmailDomain: 'army.idf.il' } }, signal });
    await api.getEnvironmentOu({ environmentId: 'environment/A', signal });
    await api.updateEnvironmentOu({ environmentId: 'environment/A', ou: '000123', version: 0, signal, name: 'must not send', description: 'must not send' });
    assert.equal(calls[0][0], '/api/systems/system%2FA/environments'); assert.equal(calls[0][1].body.ou, '00123');
    assert.equal(calls[1][0], '/api/environments/environment%2FA/ou');
    assert.deepEqual(calls[2], ['/api/environments/environment%2FA/ou', { method: 'PUT', body: { ou: '000123' }, headers: { 'If-Match': '"0"' }, signal, notifyOnError: false }]);
});

test('OU duplicate and invalid responses retain status, code and field errors with a clear message', async () => {
    for (const [status, code, message] of [[409, 'ENVIRONMENT_OU_CONFLICT', ou.ENVIRONMENT_OU_CONFLICT_MESSAGE], [400, 'ENVIRONMENT_OU_INVALID', ou.ENVIRONMENT_OU_INVALID_MESSAGE]]) {
        const client = createAuthenticatedHttpClient({ tokenProvider: async () => 'synthetic', fetchImpl: async () => new Response(JSON.stringify({ success: false, error: { code, fieldErrors: { ou: 'invalid' } } }), { status }) });
        await assert.rejects(createOrganizationHierarchyApi(client).updateEnvironmentOu({ environmentId: 'A', ou: '0001', version: 0 }), error => {
            assert.equal(error.status, status); assert.equal(error.code, code); assert.equal(error.message, message); assert.deepEqual(error.fieldErrors, { ou: 'invalid' }); return true;
        });
    }
});

test('runtime hierarchy reload preserves OU leading zeros and represents legacy missing values as null', async () => {
    const result = await createRuntimeOrganizationApi(async path => {
        if (path === '/api/auth/me') return { data: { status: 'AUTHORIZED', effectiveAccess: { global: true, systemIds: ['S'] } } };
        if (path === '/api/access-request-options') return { data: { systems: [{ id: 'S', name: 'System' }] } };
        if (path === '/api/access-request-options?systemId=S') return { data: { environments: [{ id: 'A', name: 'A', ou: '000123' }, { id: 'B', name: 'Legacy' }] } };
        return { data: {} };
    })();
    assert.deepEqual(result.hierarchy.environments.map(row => ({ id: row.id, ou: row.ou })), [{ id: 'A', ou: '000123' }, { id: 'B', ou: null }]);
});

test('legacy OU editor loads explicitly unconfigured and opening or saving unchanged creates no update', async () => {
    const f = await editor({ initialOu: null });
    assert.equal(f.input().props.value, ''); assert.equal(f.input().props.required, false); assert.equal(f.input().props.placeholder, 'טרם הוגדר'); assert.equal(f.button().props.disabled, true);
    await f.submit(); assert.equal(f.calls.length, 0);
    await f.change('001230'); await f.submit(); await f.h.settle();
    assert.equal(f.calls.length, 1); assert.equal(f.calls[0].ou, '001230'); assert.equal(f.calls[0].version, 0);
    assert.equal(f.input().props.value, '001230'); assert.equal(f.input().props.required, true); assert.equal(f.saved[0].ou, '001230'); f.h.unmount();
    const reloaded = await editor({ initialOu: '001230' }); assert.equal(reloaded.input().props.value, '001230'); reloaded.h.unmount();
});

test('existing OU cannot be removed or normalized; validation preserves exact invalid input', async () => {
    const f = await editor();
    for (const value of ['', ' 123', '123 ', '1e3', '12345678901', '123\n']) {
        await f.change(value); await f.submit(); await f.h.settle();
        assert.equal(f.calls.length, 0); assert.equal(f.input().props.value, value); assert.match(f.alerts(), /1–10 ספרות בלבד/);
    }
    f.h.unmount();
});

test('duplicate OU save keeps draft and retries with a corrected exact value', async () => {
    let conflict = true;
    const f = await editor({ put: async input => {
        if (conflict) throw Object.assign(new Error('raw backend conflict'), { code: 'ENVIRONMENT_OU_CONFLICT', status: 409 });
        return { data: { environmentId: 'A', ou: input.ou, version: 1, canUpdate: true } };
    } });
    await f.change('00111'); await f.submit(); await f.h.settle();
    assert.match(f.alerts(), /כבר משויך לסביבה אחרת/); assert.equal(f.input().props.value, '00111'); assert.equal(f.saved.length, 0);
    conflict = false; await f.change('00112'); await f.submit(); await f.h.settle();
    assert.equal(f.calls[1].ou, '00112'); assert.equal(f.calls[1].version, 0); assert.equal(f.input().props.value, '00112'); assert.equal(f.saved.length, 1); f.h.unmount();
});

test('OU editor respects server canUpdate and never submits a read-only loaded value', async () => {
    const f = await editor({ canUpdate: false });
    assert.equal(f.input().props.disabled, true); assert.equal(f.button(), undefined);
    await f.change('1234'); await f.submit(); assert.equal(f.calls.length, 0); f.h.unmount();
});

test('OU version conflict retains draft until an explicit reload and refreshes the next precondition', async () => {
    let server = { environmentId: 'A', ou: '00123', version: 0, canUpdate: true };
    const f = await editor({ get: async () => ({ data: server }), put: async input => {
        if (input.version !== server.version) throw Object.assign(new Error('raw conflict'), { status: 409, code: 'VERSION_CONFLICT' });
        server = { ...server, ou: input.ou, version: server.version + 1 }; return { data: server };
    } });
    server = { ...server, ou: '00456', version: 1 };
    await f.change('000789'); await f.submit(); await f.h.settle();
    assert.equal(f.input().props.value, '000789'); assert.match(f.alerts(), /השתנה בינתיים/); assert.equal(f.saved.length, 0);
    elements(f.h.output).find(el => el.type === 'button' && el.props.children.includes('טעינה מחדש')).props.onClick(); await f.h.settle();
    assert.equal(f.input().props.value, '00456'); await f.change('000789'); await f.submit(); await f.h.settle();
    assert.equal(f.calls[1].version, 1); assert.equal(f.saved[0].ou, '000789'); f.h.unmount();
});

test('OU update permission loss removes the submit control without claiming a successful save', async () => {
    const f = await editor({ put: async () => { throw Object.assign(new Error('raw denial'), { status: 403, code: 'ENVIRONMENT_OU_FORBIDDEN' }); } });
    await f.change('0009'); await f.submit(); await f.h.settle();
    assert.equal(f.input().props.disabled, true); assert.equal(f.button(), undefined); assert.match(f.alerts(), /אין הרשאה/); assert.equal(f.saved.length, 0);
    await f.submit(); assert.equal(f.calls.length, 1); f.h.unmount();
});

test('OU editor blocks duplicate submits and ignores loads and saves from a retired environment', async () => {
    const loads = new Map(), pending = deferred();
    const f = await editor({ get: ({ environmentId }) => { const request = deferred(); loads.set(environmentId, request); return request.promise; }, put: () => pending.promise });
    await f.environment('B');
    loads.get('B').resolve({ data: { environmentId: 'B', ou: '0002', version: 3, canUpdate: true } }); await f.h.settle();
    loads.get('A').resolve({ data: { environmentId: 'A', ou: '0001', version: 1, canUpdate: true } }); await f.h.settle();
    assert.equal(f.input().props.value, '0002'); await f.change('0003');
    const saving = f.submit(); await f.submit(); assert.equal(f.calls.length, 1); await f.h.settle();
    assert.equal(f.calls[0].environmentId, 'B'); assert.equal(f.calls[0].version, 3);
    await f.environment('C'); assert.equal(f.calls[0].signal.aborted, true);
    loads.get('C').resolve({ data: { environmentId: 'C', ou: null, version: 0, canUpdate: true } }); await f.h.settle();
    pending.resolve({ data: { environmentId: 'B', ou: '0003', version: 4, canUpdate: true } }); await saving; await f.h.settle();
    assert.equal(f.input().props.value, ''); assert.equal(f.saved.length, 0); f.h.unmount();
});

test('OU loader does not turn malformed responses into an editable empty legacy state', async () => {
    for (const data of [{ environmentId: 'A', ou: 123, version: 0, canUpdate: true }, { environmentId: 'B', ou: '123', version: 0, canUpdate: true }, { environmentId: 'A', ou: null, canUpdate: true }]) {
        const f = await editor({ get: async () => ({ data }) }); assert.equal(f.input(), undefined); assert.match(f.alerts(), /נתוני OU לא תקינים/); assert.equal(f.calls.length, 0); f.h.unmount();
    }
});

test('SuperAdmin passes creation OU unchanged and exposes the shared editor for the selected environment', async () => {
    const h = hooks(), calls = [];
    const Component = source('../../superAdmin/components/OrganizationTab.jsx', {
        react: h.React, '../../../components/common/Icon.jsx': 'Icon', '../../../pages/HierarchyPage/CreateItemModal.jsx': { CreateItemFormPanel: 'CreatePanel' },
        '../../rooms/services/organizationHierarchyApi.js': { organizationHierarchyApi: { createEnvironment: async input => { calls.push(input); return { data: { id: 'created', ...input.input } }; } } },
        '../../rooms/components/EnvironmentEmailSettings.jsx': 'EmailSettings', '../../rooms/components/EnvironmentOuSettings.jsx': 'OuSettings', './ItziEnvironmentSettings.jsx': 'ItziSettings',
        './SuperAdminPrimitives.jsx': { Drawer: 'Drawer', MetricCard: 'MetricCard', StatusBadge: 'StatusBadge', SuperAdminCard: 'SuperAdminCard' }
    });
    const data = { organization: { systems: [{ id: 'S' }], environments: [{ id: 'A', name: 'Existing', ou: '00123' }], selected: { id: 'A' } }, users: { rows: [] }, overview: { kpis: [] } };
    h.render(() => Component({ data })); await h.settle();
    assert.equal(elements(h.output).find(el => el.type === 'OuSettings').props.environmentId, 'A');
    const opener = { focus() {} };
    elements(h.output).find(el => el.props['data-testid'] === 'super-admin-create-environment').props.onClick({ currentTarget: opener }); await h.settle();
    assert.equal(elements(h.output).find(el => el.type === 'Drawer').props.returnFocusRef.current, opener);
    elements(h.output).find(el => el.type === 'CreatePanel').props.onBusyChange(true); await h.settle();
    let drawer = elements(h.output).find(el => el.type === 'Drawer');
    assert.equal(drawer.props.closeDisabled, true); drawer.props.onClose(); await h.settle();
    assert.equal(elements(h.output).find(el => el.type === 'Drawer').props.item.mode, 'environment');
    elements(h.output).find(el => el.type === 'CreatePanel').props.onBusyChange(false); await h.settle();
    const input = { name: 'Synthetic', description: 'Description unchanged', ou: '000123', emailSettings: { defaultEmailDomain: 'army.idf.il' } };
    await elements(h.output).find(el => el.type === 'CreatePanel').props.onCreateEnvironment(input); await h.settle();
    const { emailSettings: retiredEmailSettings, ...currentInput } = input;
    assert.deepEqual(calls, [{ systemId: 'S', input: currentInput }]); h.unmount();
});
