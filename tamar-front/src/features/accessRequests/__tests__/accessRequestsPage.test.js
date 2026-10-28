import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { transform } from 'esbuild';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { ROLE_KEYS, roleLabels } from '../../users/constants/userRoles.js';
import { createAccessRequestsApi } from '../api/accessRequestsApi.js';
import { toAccessRequestApiError } from '../api/accessRequestErrors.js';

// Executes the actual page's component, callbacks and effects. React lifecycle,
// API and Socket transport are explicit deterministic doubles: no DOM, MongoDB
// or live Socket acceptance is claimed by these tests.
const pageSource = await readFile(new URL('../../../pages/AccessRequestsPage/AccessRequestsPage.jsx', import.meta.url), 'utf8');
const compiled = await transform(pageSource, { loader: 'jsx', format: 'cjs' });
const deferred = () => { let resolve, reject; const promise = new Promise((yes, no) => { resolve = yes; reject = no; }); return { promise, resolve, reject }; };
const row = (id = 'request-A') => ({ id, requestedRole: 'ROOM_USER', requestedScopeType: 'ROOM', requestedScopeId: 'room-A', systemId: 'system-A', environmentId: 'environment-A', subEnvironmentId: 'sub-A', roomId: 'room-A', status: 'PENDING', createdAt: '2026-10-12T00:00:00Z', requester: { displayName: id } });
const response = (items = [], total = items.length, page = 1) => ({ data: { items, total, page, limit: 50 } });

function harness({ reviewAccessRequests = true, items = [row()], total = items.length, hasRoomAccess = true, apiOverrides = {} } = {}) {
    const slots = [], effects = [], subscriptions = [], calls = [];
    let cursor = 0, dirty = false, mounted = true, writesAfterUnmount = 0, tree;
    const state = { currentUser: { id: 'reviewer-A' }, organizationHierarchy: { rooms: hasRoomAccess ? [{ id: 'room-A' }] : [] }, memberships: hasRoomAccess ? [{ role: 'ENVIRONMENT_ADMIN' }] : [], capabilities: { reviewAccessRequests }, navigate() {}, initializeRuntimeContext: async () => {} };
    const api = {
        options: async () => ({ data: { systems: [], environments: [], subEnvironments: [], rooms: [] } }),
        listMine: async () => ({ data: [] }),
        listReviewable: async (params) => response(items, total, params.page),
        approve: async () => { items = []; total = 0; },
        reject: async () => { items = []; total = 0; },
        create: async () => {}, cancel: async () => {}, ...apiOverrides
    };
    const changed = (old, next) => !old || !next || old.length !== next.length || next.some((value, index) => !Object.is(value, old[index]));
    const hooks = {
        ...React,
        useState(initial) {
            const index = cursor++;
            if (!slots[index]) slots[index] = { value: typeof initial === 'function' ? initial() : initial };
            return [slots[index].value, next => {
                if (!mounted) { writesAfterUnmount++; return; }
                const value = typeof next === 'function' ? next(slots[index].value) : next;
                if (!Object.is(value, slots[index].value)) { slots[index].value = value; dirty = true; }
            }];
        },
        useRef(value) { const index = cursor++; return (slots[index] ||= { current: value }); },
        useMemo(fn, deps) { const index = cursor++; if (!slots[index] || changed(slots[index].deps, deps)) slots[index] = { value: fn(), deps }; return slots[index].value; },
        useCallback(fn, deps) { return hooks.useMemo(() => fn, deps); },
        useEffect(fn, deps) {
            const index = cursor++;
            if (!slots[index] || changed(slots[index].deps, deps)) {
                effects.push(() => { slots[index]?.cleanup?.(); slots[index] = { deps, cleanup: fn() }; });
            }
        }
    };
    const useSessionStore = selector => selector(state);
    useSessionStore.getState = () => state;
    const dependencies = {
        react: hooks,
        '../../components/common/Icon.jsx': () => null,
        '../../features/accessRequests/api/accessRequestsApi.js': { accessRequestsApi: new Proxy(api, { get(target, name) { return (...args) => { calls.push({ name, args }); return target[name](...args); }; } }) },
        '../../features/users/constants/userRoles.js': { ROLE_KEYS, roleLabels },
        '../../features/tickets/boards/realtime/boardSocket.js': { subscribeAccessRequestRealtime(options) { const subscription = { ...options, disposed: false }; subscriptions.push(subscription); return () => { subscription.disposed = true; }; } },
        '../../store/session.store.js': { useSessionStore }
    };
    const module = { exports: {} };
    Function('require', 'module', 'exports', compiled.code)(id => { assert.ok(dependencies[id], `Unreviewed import ${id}`); return dependencies[id]; }, module, module.exports);
    const render = () => { cursor = 0; dirty = false; tree = module.exports.default(); effects.splice(0).forEach(effect => effect()); return tree; };
    const elements = () => {
        const values = [];
        const visit = element => {
            if (Array.isArray(element)) return element.forEach(visit);
            if (!React.isValidElement(element)) return;
            if (typeof element.type === 'function') return visit(element.type(element.props));
            values.push(element); visit(element.props.children);
        };
        visit(tree); return values;
    };
    render();
    return {
        api, state, calls, subscriptions, render,
        async settle() { for (let i = 0; i < 30; i++) { await Promise.resolve(); if (dirty) render(); } },
        html: () => renderToStaticMarkup(tree),
        button: label => elements().find(element => element.type === 'button' && renderToStaticMarkup(element).includes(label)),
        control: (type, index = 0) => elements().filter(element => element.type === type)[index],
        invalidate: () => subscriptions.findLast(item => !item.disposed).onInvalidate({ eventType: 'access-request:updated' }),
        unmount() { slots.forEach(slot => slot?.cleanup?.()); mounted = false; },
        get writesAfterUnmount() { return writesAfterUnmount; }
    };
}

test('Environment reviewer renders canonical returned rows and pending status; denied capability never loads review queue', async () => {
    const h = harness();
    assert.match(h.html(), /טוען בקשות גישה/);
    await h.settle();
    assert.match(h.html(), /request-A/);
    assert.match(h.html(), /ממתינה לאישור/);
    assert.deepEqual(h.calls.find(call => call.name === 'listReviewable').args[0], { status: 'PENDING', page: 1, limit: 50 });
    h.unmount();
    const denied = harness({ reviewAccessRequests: false }); await denied.settle();
    assert.equal(denied.calls.filter(call => call.name === 'listReviewable').length, 0);
    assert.doesNotMatch(denied.html(), /request-A/); denied.unmount();
});

const hierarchyOptions = async ({systemId,environmentId,subEnvironmentId} = {}) => ({ data:
    !systemId ? {systems:['A','B','C'].map(id=>({id,name:id}))}
        : !environmentId ? {environments:[{id:`${systemId}-env`,name:`${systemId}-env`}]}
            : !subEnvironmentId ? {subEnvironments:[{id:`${environmentId}-sub`,name:`${environmentId}-sub`}]}
                : {rooms:[{id:`${subEnvironmentId}-room`,name:`${subEnvironmentId}-room`}]} });

for (const [label,index,key] of [['system',1,'systemId'],['environment',2,'environmentId'],['sub-environment',3,'subEnvironmentId']]) {
    test(`access form: latest ${label} selection wins over delayed prior selection and keeps reason`, async () => {
        const h = harness({hasRoomAccess:false,reviewAccessRequests:false,apiOverrides:{options:hierarchyOptions}}); await h.settle();
        h.control('textarea').props.onChange({target:{value:'הסיבה נשמרת'}}); await h.settle();
        const pending=deferred();
        h.api.options = params => params[key]==='older' ? pending.promise : hierarchyOptions(params);
        const old=h.control('select',index).props.onChange({target:{value:'older'}});
        const recent=h.control('select',index).props.onChange({target:{value:'newer'}});
        await recent; await h.settle();
        pending.resolve((await hierarchyOptions({systemId:'A',environmentId:'A-env',subEnvironmentId:'A-env-sub',[key]:'older',...(index===1?{environmentId:undefined,subEnvironmentId:undefined}:index===2?{subEnvironmentId:undefined}:{})}))); await old; await h.settle();
        assert.equal(h.control('select',index).props.value,'newer');
        assert.equal(h.control('textarea').props.value,'הסיבה נשמרת'); h.unmount();
    });
}

test('access form: pending hierarchy selection prevents submission of the previous scope even through a captured handler', async () => {
    const h=harness({hasRoomAccess:false,reviewAccessRequests:false,apiOverrides:{options:hierarchyOptions}});await h.settle();
    const pending=deferred(), capturedSubmit=h.control('form').props.onSubmit;
    h.api.options=()=>pending.promise;
    const change=h.control('select',1).props.onChange({target:{value:'B'}});
    await capturedSubmit({preventDefault(){}});await h.settle();
    assert.equal(h.calls.filter(call=>call.name==='create').length,0);
    assert.equal(h.button('שליחת בקשה').props.disabled,true);
    pending.resolve({data:{environments:[]}});await change;await h.settle();h.unmount();
});

test('access form: initial hierarchy failure offers a functional retry and retains typed reason', async () => {
    const h=harness({hasRoomAccess:false,reviewAccessRequests:false,apiOverrides:{options:async()=>{throw new Error('טעינת המבנה נכשלה');}}});await h.settle();
    assert.match(h.html(),/טעינת המבנה נכשלה/);
    h.control('textarea').props.onChange({target:{value:'טיוטה'}});await h.settle();
    const retry=h.button('ניסיון נוסף');assert.ok(retry,'Hierarchy error must expose retry');
    h.api.options=hierarchyOptions;await retry.props.onClick();await h.settle();
    assert.equal(h.control('select',4).props.value,'A-env-sub-room');
    assert.equal(h.control('textarea').props.value,'טיוטה');assert.equal(h.button('שליחת בקשה').props.disabled,false);h.unmount();
});

test('access form: unmount fences pending hierarchy responses and aborts their transport', async () => {
    const h=harness({hasRoomAccess:false,reviewAccessRequests:false,apiOverrides:{options:hierarchyOptions}});await h.settle();
    const pending=deferred();h.api.options=()=>pending.promise;
    const change=h.control('select',3).props.onChange({target:{value:'late-sub'}});
    const options=h.calls.filter(call=>call.name==='options').at(-1).args[1];h.unmount();
    pending.resolve({data:{rooms:[{id:'late-room',name:'late-room'}]}});await change;await h.settle();
    assert.equal(h.writesAfterUnmount,0);assert.equal(options?.signal?.aborted,true);
});

test('access form: failed parent change clears prior child IDs and retries the selected parent', async () => {
    const h=harness({hasRoomAccess:false,reviewAccessRequests:false,apiOverrides:{options:hierarchyOptions}});await h.settle();
    h.control('textarea').props.onChange({target:{value:'טיוטה לשמירה'}});await h.settle();
    h.api.options=async()=>{throw new Error('טעינת הסביבה נכשלה');};
    await h.control('select',1).props.onChange({target:{value:'B'}});await h.settle();
    assert.equal(h.control('select',1).props.value,'B');assert.equal(h.control('select',4).props.value,'');
    assert.equal(h.button('שליחת בקשה').props.disabled,true);
    await h.control('form').props.onSubmit({preventDefault(){}});
    assert.equal(h.calls.filter(call=>call.name==='create').length,0);
    h.api.options=hierarchyOptions;await h.button('ניסיון נוסף').props.onClick();await h.settle();
    assert.equal(h.control('select',4).props.value,'B-env-sub-room');assert.equal(h.control('textarea').props.value,'טיוטה לשמירה');h.unmount();
});

test('access form: old selection errors cannot replace the newly ready hierarchy', async () => {
    const h=harness({hasRoomAccess:false,reviewAccessRequests:false,apiOverrides:{options:hierarchyOptions}});await h.settle();
    const pending=deferred();h.api.options=params=>params.systemId==='B'?pending.promise:hierarchyOptions(params);
    const older=h.control('select',1).props.onChange({target:{value:'B'}});
    await h.control('select',1).props.onChange({target:{value:'C'}});await h.settle();
    pending.reject(new Error('שגיאה ישנה'));await older;await h.settle();
    assert.equal(h.control('select',4).props.value,'C-env-sub-room');assert.doesNotMatch(h.html(),/שגיאה ישנה/);
    assert.equal(h.button('שליחת בקשה').props.disabled,false);h.unmount();
});

test('access form: submission uses the newly selected exact scope and retains the draft on API failure', async () => {
    const h=harness({hasRoomAccess:false,reviewAccessRequests:false,apiOverrides:{options:hierarchyOptions}});await h.settle();
    await h.control('select',1).props.onChange({target:{value:'B'}});await h.settle();
    h.control('textarea').props.onChange({target:{value:'הסיבה שלי'}});await h.settle();
    h.api.create=async()=>{throw toAccessRequestApiError({response:{status:409},body:{error:{code:'ACCESS_REQUEST_DUPLICATE'}}});};
    await h.control('form').props.onSubmit({preventDefault(){}});await h.settle();
    const payload=h.calls.find(call=>call.name==='create').args[0];
    assert.deepEqual(payload,{requestType:'INITIAL_ACCESS',requestedRole:'ROOM_USER',requestedScopeType:'ROOM',requestedScopeId:'B-env-sub-room',systemId:'B',environmentId:'B-env',subEnvironmentId:'B-env-sub',roomId:'B-env-sub-room',reason:'הסיבה שלי'});
    assert.equal(h.control('textarea').props.value,'הסיבה שלי');assert.match(h.html(),/בקשת גישה לאותו תפקיד/);h.unmount();
});

test('access form: requester unmount during submission cannot clear state or refresh the replacement identity', async () => {
    const h=harness({hasRoomAccess:false,reviewAccessRequests:false,apiOverrides:{options:hierarchyOptions}});await h.settle();
    let refreshes=0;h.state.initializeRuntimeContext=async()=>{refreshes++;};h.render();
    const pending=deferred();h.api.create=()=>pending.promise;
    const submitted=h.control('form').props.onSubmit({preventDefault(){}});h.unmount();
    pending.resolve({data:row()});await submitted;await h.settle();
    assert.equal(h.writesAfterUnmount,0);assert.equal(refreshes,0);
});

test('review approval sends exact request scope and reload removes the completed row', async () => {
    const h = harness(); await h.settle();
    await h.button('>אישור<').props.onClick(); await h.settle();
    const call = h.calls.find(call => call.name === 'approve');
    assert.equal(call.args[0], 'request-A');
    assert.deepEqual(call.args[1], { approvedRole: 'ROOM_USER', approvedScopeType: 'ROOM', approvedScopeId: 'room-A', systemId: 'system-A', environmentId: 'environment-A', subEnvironmentId: 'sub-A', roomId: 'room-A', reviewComment: '' });
    assert.doesNotMatch(h.html(), /request-A/); h.unmount();
});

test('review rejection reloads canonical pending queue without approving anything', async () => {
    const h = harness(); await h.settle();
    await h.button('>דחייה<').props.onClick(); await h.settle();
    assert.deepEqual(h.calls.find(call => call.name === 'reject').args, ['request-A', '']);
    assert.equal(h.calls.filter(call => call.name === 'approve').length, 0);
    assert.doesNotMatch(h.html(), /request-A/); h.unmount();
});

test('latest completed queue refresh wins over an older delayed response', async () => {
    const h = harness(); await h.settle();
    const older = deferred(), newer = deferred(); let count = 0;
    h.api.listReviewable = () => (++count === 1 ? older : newer).promise;
    const first = h.invalidate(); const second = h.invalidate();
    newer.resolve(response([])); await second; await h.settle();
    older.resolve(response([row('obsolete-reviewed-row')])); await first; await h.settle();
    assert.doesNotMatch(h.html(), /obsolete-reviewed-row/); h.unmount();
});

test('reviewer queue exposes total and allows navigating beyond the first fifty authorized rows', async () => {
    const h = harness({ total: 51 }); await h.settle();
    assert.match(h.html(), /51/);
    const next = h.button('הבא'); assert.ok(next, 'Next page control must exist when total is greater than page size');
    h.api.listReviewable = async params => response([row('page-two-row')], 51, params.page);
    next.props.onClick(); await h.settle();
    assert.equal(h.calls.filter(call => call.name === 'listReviewable').at(-1).args[0].page, 2);
    assert.match(h.html(), /page-two-row/); h.unmount();
});

test('realtime refresh failure is handled and exposes a Hebrew retry action', async () => {
    const h = harness(); await h.settle();
    h.api.listReviewable = async () => { throw toAccessRequestApiError({ response: { status: 503 } }); };
    await assert.doesNotReject(async () => h.invalidate()); await h.settle();
    assert.match(h.html(), /שירות בקשות הגישה אינו זמין/);
    assert.ok(h.button('ניסיון נוסף')); h.unmount();
});

test('unmount cancels pending refreshes and disposed callbacks cannot write state', async () => {
    const h = harness(); await h.settle(); const pending = deferred();
    h.api.listReviewable = () => pending.promise;
    const result = h.invalidate(); h.unmount();
    pending.resolve(response([row('old-identity')])); await result; await h.settle();
    assert.equal(h.writesAfterUnmount, 0);
    assert.ok(h.subscriptions.every(subscription => subscription.disposed));
});

test('denied refresh removes former protected rows and retry reloads current authority', async () => {
    const h = harness(); await h.settle();
    assert.match(h.html(), /request-A/);
    h.api.listReviewable = async () => { throw toAccessRequestApiError({ response: { status: 403 } }); };
    await h.invalidate(); await h.settle();
    assert.doesNotMatch(h.html(), /request-A/);
    assert.match(h.html(), /אין לך הרשאה/);
    h.api.listReviewable = async () => response([row('new-authorized-request')]);
    await h.button('ניסיון נוסף').props.onClick(); await h.settle();
    assert.match(h.html(), /new-authorized-request/);
    assert.doesNotMatch(h.html(), /אין לך הרשאה/); h.unmount();
});

test('same-identity membership revocation refreshes even while reviewer capability remains true', async () => {
    const h = harness(); await h.settle();
    const pending = deferred(); h.api.listReviewable = () => pending.promise;
    const obsolete = h.invalidate();
    h.api.listReviewable = async () => response([]);
    h.state.memberships = [{ role: 'ENVIRONMENT_ADMIN', environmentId: 'environment-B' }];
    h.render(); await h.settle();
    pending.resolve(response([row('revoked-environment-row')])); await obsolete; await h.settle();
    assert.doesNotMatch(h.html(), /revoked-environment-row|request-A/);
    assert.equal(h.calls.filter(call => call.name === 'listReviewable').length, 3);
    assert.ok(h.subscriptions.slice(0, -1).every(subscription => subscription.disposed)); h.unmount();
});

test('removing reviewer capability hides the queue and fences an in-flight former reviewer response', async () => {
    const h = harness(); await h.settle(); const pending = deferred();
    h.api.listReviewable = () => pending.promise; const obsolete = h.invalidate();
    h.state.capabilities = { reviewAccessRequests: false }; h.render(); await h.settle();
    pending.resolve(response([row('revoked-row')])); await obsolete; await h.settle();
    assert.doesNotMatch(h.html(), /revoked-row|בקשות הממתינות לבדיקתי/);
    assert.equal(h.calls.filter(call => call.name === 'listReviewable').length, 2); h.unmount();
});

test('approving the only last-page request returns to the last valid page and its accurate count', async () => {
    const h = harness({ total: 51 }); await h.settle(); let approved = false;
    h.api.listReviewable = async params => response(params.page === 2 ? (approved ? [] : [row('last-row')]) : [row('first-page-row')], approved ? 50 : 51, params.page);
    h.api.approve = async () => { approved = true; };
    h.button('הבא').props.onClick(); await h.settle();
    assert.match(h.html(), /last-row/);
    await h.button('>אישור<').props.onClick(); await h.settle();
    assert.equal(h.calls.filter(call => call.name === 'listReviewable').at(-1).args[0].page, 1);
    assert.match(h.html(), /first-page-row/); assert.match(h.html(), /\(50\)/);
    assert.doesNotMatch(h.html(), /last-row/); h.unmount();
});

test('stale refresh errors cannot replace newer successful rows or their ready state', async () => {
    const h = harness(); await h.settle(); const pending = deferred();
    h.api.listReviewable = () => pending.promise; const obsolete = h.invalidate();
    h.api.listReviewable = async () => response([row('newer-row')]); await h.invalidate(); await h.settle();
    pending.reject(new Error('obsolete network error')); await obsolete; await h.settle();
    assert.match(h.html(), /newer-row/); assert.doesNotMatch(h.html(), /obsolete network error/); h.unmount();
});

test('duplicate invalidation refreshes do not duplicate review actions', async () => {
    const h = harness(); await h.settle();
    await Promise.all([h.invalidate(), h.invalidate()]); await h.settle();
    assert.equal(h.calls.filter(call => ['approve', 'reject'].includes(call.name)).length, 0);
    await h.button('>אישור<').props.onClick(); await h.settle();
    assert.equal(h.calls.filter(call => call.name === 'approve').length, 1); h.unmount();
});

test('pending refresh is visibly loading and never misreported as an empty ready queue', async () => {
    const h = harness(); await h.settle(); const pending = deferred();
    h.api.listReviewable = () => pending.promise; const result = h.invalidate(); await h.settle();
    assert.match(h.html(), /טוען בקשות לבדיקה/);
    assert.doesNotMatch(h.html(), /אין בקשות הממתינות לאישור|request-A/);
    pending.resolve(response([])); await result; await h.settle();
    assert.match(h.html(), /אין בקשות הממתינות לאישור/); h.unmount();
});

test('API preserves server pagination/status, encodes IDs and uses access-request error adapter', async () => {
    const calls = [], signal = new AbortController().signal;
    const api = createAccessRequestsApi(async (...args) => { calls.push(args); return response([row()], 65, 2); });
    assert.equal((await api.listReviewable({ page: 2, limit: 50, status: 'PENDING' }, { signal })).data.total, 65);
    assert.equal(calls[0][0], '/api/access-requests?page=2&limit=50&status=PENDING');
    assert.equal(calls[0][1].signal, signal); assert.equal(calls[0][1].errorAdapter, toAccessRequestApiError);
    await api.reject('id/with space', 'הערה', { signal });
    assert.equal(calls[1][0], '/api/access-requests/id%2Fwith%20space/reject');
    assert.deepEqual(calls[1][1].body, { reviewComment: 'הערה' });
});

test('HTTP contract errors are Hebrew and distinguish authorization, missing requests and conflicts', () => {
    for (const [status, code, text] of [[400, 'VALIDATION_ERROR', 'פרטי בקשת הגישה'], [401, undefined, 'ההתחברות אינה תקפה'], [403, undefined, 'אין לך הרשאה'], [404, 'ACCESS_REQUEST_NOT_FOUND', 'בקשת הגישה אינה קיימת'], [409, 'ACCESS_REQUEST_NOT_PENDING', 'בקשת הגישה כבר טופלה']]) {
        const error = toAccessRequestApiError({ response: { status }, body: { error: { code } } });
        assert.ok(error.message.includes(text)); assert.equal(error.status, status);
        assert.equal(error.authorization, status === 403); assert.equal(error.conflict, status === 409);
    }
});

test('cancellation failure is handled in Hebrew, keeps the pending row and allows a successful retry', async () => {
    const h = harness({ hasRoomAccess: false, reviewAccessRequests: false }); let cancelled = false;
    h.api.listMine = async () => ({ data: [{ ...row('own-pending-request'), status: cancelled ? 'CANCELLED' : 'PENDING' }] });
    await h.invalidate(); await h.settle();
    h.api.cancel = async () => { throw toAccessRequestApiError({ response: { status: 409 }, body: { error: { code: 'ACCESS_REQUEST_NOT_PENDING' } } }); };
    await assert.doesNotReject(async () => h.button('ביטול בקשה').props.onClick()); await h.settle();
    assert.match(h.html(), /בקשת הגישה כבר טופלה/);
    assert.match(h.html(), /own-pending-request/);
    assert.equal(h.button('ביטול בקשה').props.disabled, false);
    h.api.cancel = async () => { cancelled = true; };
    await h.button('ביטול בקשה').props.onClick(); await h.settle();
    assert.match(h.html(), /בוטלה/); assert.equal(h.button('ביטול בקשה'), undefined);
    h.unmount();
});

test('permission refresh failure removes protected reviewer data and is handled locally', async () => {
    const h = harness(); await h.settle();
    h.state.initializeRuntimeContext = async () => { throw new Error('לא ניתן לרענן את ההרשאות.'); };
    h.render(); await h.settle();
    await assert.doesNotReject(async () => h.subscriptions.findLast(subscription => !subscription.disposed).onPermissionsUpdated());
    await h.settle();
    assert.doesNotMatch(h.html(), /request-A/); assert.match(h.html(), /לא ניתן לרענן את ההרשאות/); h.unmount();
});
