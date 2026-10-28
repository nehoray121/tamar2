import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import vm from 'node:vm';
import { build } from 'esbuild';
import React from 'react';
import { beginTicketMessageEdit } from '../domain/ticketMessageEdit.js';
import { adaptTicketMessage } from '../domain/ticketMessageModel.js';

const require = createRequire(import.meta.url);
const bundle = async (file, mocks) => {
    const output = await build({ entryPoints: [new URL(file, import.meta.url).pathname.replace(/^\/(?=[A-Z]:)/, '')], bundle: true, write: false, format: 'cjs', platform: 'node', loader: { '.css': 'empty' }, external: ['react'], plugins: [{
        name: 'chat-test-boundaries', setup(builder) {
            builder.onResolve({ filter: /ticketMessagesApi\.js$|boardSocket\.js$|useTicketMessages\.js$/ }, (args) => {
                if (args.kind === 'entry-point') return undefined;
                const key = Object.keys(mocks).find((name) => args.path.endsWith(name));
                return key ? { path: key, external: true } : undefined;
            });
        }
    }] });
    return (hooks) => {
        const module = { exports: {} };
        vm.runInNewContext(output.outputFiles[0].text, { module, exports: module.exports, require: (id) => id === 'react' ? { ...React, ...hooks, default: React } : mocks[id] || require(id), AbortController, TextEncoder, URLSearchParams, window: { addEventListener() {}, removeEventListener() {}, setTimeout }, setTimeout });
        return module.exports;
    };
};

// Executes the production hook/component closures without a DOM. Browser and
// real-backend acceptance remains in chat-edit.spec.cjs; these are unit tests.
const stateHarness = (load, invoke) => {
    const slots = []; let index = 0; let dirty = true; let effects = []; let current;
    const hooks = {
        useState(initial) {
            const at = index++;
            if (!slots[at]) slots[at] = { value: typeof initial === 'function' ? initial() : initial };
            return [slots[at].value, (value) => { slots[at].value = typeof value === 'function' ? value(slots[at].value) : value; dirty = true; }];
        },
        useRef(initial) { const at = index++; return slots[at] ||= { current: initial }; },
        useEffect(effect, deps) {
            const at = index++; const previous = slots[at];
            if (!previous || !deps || deps.some((value, i) => value !== previous.deps[i])) {
                slots[at] = { deps, cleanup: previous?.cleanup };
                effects.push(() => { previous?.cleanup?.(); slots[at].cleanup = effect(); });
            }
        }
    };
    hooks.useLayoutEffect = hooks.useEffect;
    const module = load(hooks);
    const render = () => {
        dirty = true; let count = 0;
        while (dirty) {
            assert.ok(count++ < 25, 'state settles'); dirty = false; index = 0;
            current = invoke(module);
            const queued = effects; effects = []; queued.forEach((effect) => effect());
        }
        return current;
    };
    return { render, get current() { return current; }, async settle() { await new Promise(setImmediate); return render(); }, unmount() { slots.forEach((slot) => slot?.cleanup?.()); } };
};

const dto = (version = 1, content = 'original', extra = {}) => ({ id: 'm1', ticketId: 't1', author: { id: 'u1', displayName: 'Author' }, content, version, capabilities: { canEdit: true, canDelete: true }, ...extra });
const requestError = (code, status) => Object.assign(new Error(code), { code, status });
const deferred = () => { let resolve, reject; const promise = new Promise((yes, no) => { resolve = yes; reject = no; }); return { promise, resolve, reject }; };

async function hookHarness() {
    let server = dto(); let realtime; const writes = [];
    const api = {
        getTicketDetails: async () => ({ data: { capabilities: { canWriteChat: true } } }),
        getTicketMessages: async () => ({ data: { items: [server], pageInfo: { hasMoreBefore: false } } }),
        updateTicketMessage: async (request) => {
            writes.push(request);
            if (request.ifMatch !== `"${server.version}"`) throw requestError('MESSAGE_VERSION_CONFLICT', 409);
            server = { ...server, version: server.version + 1, content: request.content };
            return { data: { message: server } };
        },
        deleteTicketMessage: async () => { throw requestError('CHAT_REQUEST_FAILED', 503); }
    };
    let props = { ticketId: 't1', enabled: true };
    const load = await bundle('../hooks/useTicketMessages.js', { 'ticketMessagesApi.js': { ticketMessagesApi: api }, 'boardSocket.js': { subscribeTicketChatRealtime: (handlers) => { realtime = handlers; return () => {}; } } });
    const harness = stateHarness(load, (module) => module.useTicketMessages(props));
    harness.render(); await harness.settle();
    return { harness, api, writes, setServer(value) { server = value; }, get server() { return server; }, get realtime() { return realtime; }, setProps(value) { props = value; harness.render(); } };
}

test('edit base is a detached immutable snapshot of the original revision', () => {
    const message = adaptTicketMessage(dto());
    const base = beginTicketMessageEdit(message);
    message.messageVersion = 2; message.messageEtag = '"2"'; message.content = 'remote';
    assert.equal(base.messageVersion, 1); assert.equal(base.messageEtag, '"1"'); assert.equal(base.content, 'original');
    assert.equal(Object.isFrozen(base), true);
});

test('realtime refresh preserves the submitted base; conflict never retries and explicit reload returns current revision', async () => {
    const h = await hookHarness(); const base = beginTicketMessageEdit(h.harness.current.messages[0]);
    h.setServer(dto(2, 'first author edit'));
    await h.realtime.onInvalidate({ messageId: 'm1' }); h.harness.render();
    const draft = '  stale author draft  ';
    const result = await h.harness.current.updateMessage(base, draft); h.harness.render();
    assert.equal(result.error.code, 'MESSAGE_VERSION_CONFLICT'); assert.equal(h.writes.length, 1);
    assert.equal(h.writes[0].ifMatch, '"1"'); assert.equal(h.server.content, 'first author edit'); assert.equal(h.server.version, 2);
    assert.equal(h.harness.current.conflict.draft, draft); assert.equal(h.harness.current.messageMutation.pending, false);
    const latest = await h.harness.current.reloadMessageForEdit('m1');
    assert.equal(latest.messageVersion, 2); assert.equal(h.writes.length, 1);
    assert.equal((await h.harness.current.updateMessage(beginTicketMessageEdit(latest), 'explicitly re-edited')).ok, true);
    assert.equal(h.writes[1].ifMatch, '"2"'); assert.equal(h.server.version, 3); h.harness.unmount();
});

test('explicit edit reload finds an old target beyond the four-page realtime cap using only fresh paginated responses', async () => {
    const h = await hookHarness(); const base = beginTicketMessageEdit(h.harness.current.messages[0]);
    const filler = Array.from({ length: 250 }, (_, index) => dto(1, `newer ${index}`, { id: `newer-${index}` }));
    const cursors = [];
    h.api.getTicketMessages = async ({ before, limit }) => {
        assert.equal(limit, 50); cursors.push(before);
        const offset = before ? Number(before.slice(1)) : 0;
        const all = [...filler, h.server];
        return { data: { items: all.slice(offset, offset + limit), pageInfo: { hasMoreBefore: offset + limit < all.length, nextBeforeCursor: offset + limit < all.length ? `c${offset + limit}` : null } } };
    };
    await h.harness.current.refresh(); h.harness.render();
    while (h.harness.current.pageInfo.hasMoreBefore) { await h.harness.current.loadOlder(); h.harness.render(); }
    assert.equal(h.harness.current.messages.length, 251);
    h.setServer(dto(2, 'fresh old message')); cursors.length = 0;
    await h.harness.current.updateMessage(base, 'retained old-message draft'); h.harness.render();
    assert.deepEqual(cursors, [null, 'c50', 'c100', 'c150']);
    assert.equal(h.harness.current.messages.find((message) => message.id === 'm1').messageVersion, 1);
    assert.equal(h.harness.current.conflict.draft, 'retained old-message draft');
    cursors.length = 0;
    const fresh = await h.harness.current.reloadMessageForEdit('m1'); h.harness.render();
    assert.deepEqual(cursors, [null, 'c50', 'c100', 'c150', 'c200', 'c250']);
    assert.equal(fresh.messageVersion, 2); assert.equal(fresh.content, 'fresh old message');
    assert.equal(h.harness.current.messages.find((message) => message.id === 'm1').messageVersion, 2);
    assert.equal(h.writes.length, 1); assert.equal(h.harness.current.conflict.draft, 'retained old-message draft'); h.harness.unmount();
});

test('explicit reload never falls back to cached content when exhausted, deleted, uneditable or pagination repeats', async () => {
    for (const scenario of ['missing', 'deleted', 'uneditable', 'repeated-cursor']) {
        const h = await hookHarness(); let calls = 0;
        h.api.getTicketMessages = async () => {
            calls += 1;
            return { data: {
                items: scenario === 'deleted' ? [dto(2, null, { isDeleted: true })] : scenario === 'uneditable' ? [dto(1, 'original', { capabilities: { canEdit: false } })] : [],
                pageInfo: { hasMoreBefore: scenario === 'repeated-cursor', nextBeforeCursor: 'same-cursor' }
            } };
        };
        assert.equal(await h.harness.current.reloadMessageForEdit('m1'), null, scenario); h.harness.render();
        assert.ok(h.harness.current.error, scenario); assert.equal(h.writes.length, 0);
        assert.equal(calls, scenario === 'repeated-cursor' ? 2 : 1);
        if (scenario === 'deleted') assert.equal(h.harness.current.messages[0].isDeleted, true);
        if (scenario === 'uneditable') assert.equal(h.harness.current.messages[0].capabilities.canEdit, false);
        h.harness.unmount();
    }
});

test('explicit reload stops on denied access, ticket switch and drawer closure, discarding late successful pages', async () => {
    for (const scenario of ['denied', 'ticket-switch', 'closed']) {
        const h = await hookHarness(); const pending = deferred(); let signal;
        h.api.getTicketMessages = async (request) => { signal = request.signal; return pending.promise; };
        const reload = h.harness.current.reloadMessageForEdit('m1');
        if (scenario === 'denied') pending.reject(requestError('CHAT_ACCESS_FORBIDDEN', 403));
        else {
            h.api.getTicketMessages = async () => ({ data: { items: [dto(1, 'new ticket', { id: 'm2', ticketId: 't2' })] } });
            h.setProps(scenario === 'closed' ? { ticketId: 't1', enabled: false } : { ticketId: 't2', enabled: true });
            await h.harness.settle(); assert.equal(signal.aborted, true);
            pending.resolve({ data: { items: [dto(2, 'late old target')] } });
        }
        assert.equal(await reload, null, scenario); h.harness.render();
        if (scenario === 'denied') assert.equal(h.harness.current.status, 'inaccessible');
        assert.equal(h.harness.current.messages.some((message) => message.id === 'm1'), false);
        assert.equal(h.writes.length, 0); h.harness.unmount();
    }
});

test('explicit reload cannot resolve from a page older than a realtime deletion observed while the request was pending', async () => {
    const h = await hookHarness(); const pending = deferred();
    h.api.getTicketMessages = () => pending.promise;
    const reload = h.harness.current.reloadMessageForEdit('m1');
    h.api.getTicketMessages = async () => ({ data: { items: [dto(3, null, { isDeleted: true })], pageInfo: { hasMoreBefore: false } } });
    await h.realtime.onInvalidate({ messageId: 'm1' }); h.harness.render();
    pending.resolve({ data: { items: [dto(2, 'stale response during deletion')] } });
    assert.equal(await reload, null); h.harness.render();
    assert.equal(h.harness.current.messages[0].isDeleted, true);
    assert.equal(h.harness.current.error.code, 'MESSAGE_EDIT_RELOAD_CHANGED'); h.harness.unmount();
});

test('failed edit and delete release pending state; retries retain the same precondition and duplicate submission is blocked', async () => {
    const h = await hookHarness(); const base = beginTicketMessageEdit(h.harness.current.messages[0]); const pending = deferred();
    h.api.updateTicketMessage = async (request) => { h.writes.push(request); return pending.promise; };
    const attempt = h.harness.current.updateMessage(base, 'draft'); h.harness.render();
    assert.equal(h.harness.current.messageMutation.pending, true);
    assert.equal((await h.harness.current.updateMessage(base, 'draft')).pending, true); assert.equal(h.writes.length, 1);
    pending.reject(requestError('TEMPORARY', 503)); await attempt; h.harness.render();
    assert.equal(h.harness.current.messageMutation.pending, false);
    h.api.updateTicketMessage = async (request) => { h.writes.push(request); return { data: { message: dto(2, request.content) } }; };
    assert.equal((await h.harness.current.updateMessage(base, 'draft')).ok, true);
    assert.equal(h.writes[1].ifMatch, '"1"');
    await h.harness.current.deleteMessage(base); h.harness.render(); assert.equal(h.harness.current.messageMutation.pending, false);
    assert.equal(h.harness.current.messageMutation.error.retryable, true); h.harness.unmount();
});

test('access loss wins over an in-flight successful refresh and clears server content', async () => {
    const h = await hookHarness(); const base = beginTicketMessageEdit(h.harness.current.messages[0]); const refreshing = deferred();
    h.api.getTicketMessages = () => refreshing.promise;
    const refresh = h.harness.current.refresh();
    h.api.updateTicketMessage = async () => { throw requestError('CHAT_ACCESS_FORBIDDEN', 403); };
    await h.harness.current.updateMessage(base, 'private local draft'); h.harness.render();
    refreshing.resolve({ data: { items: [dto(2, 'must stay hidden')] } }); await refresh; h.harness.render();
    assert.equal(h.harness.current.status, 'inaccessible'); assert.equal(h.harness.current.messages.length, 0);
    assert.equal(h.harness.current.conflict, null); h.harness.unmount();
});

test('a conflict refresh from an old ticket cannot alter a newly opened ticket', async () => {
    const h = await hookHarness(); const base = beginTicketMessageEdit(h.harness.current.messages[0]); const refreshing = deferred();
    h.api.updateTicketMessage = async () => { throw requestError('MESSAGE_VERSION_CONFLICT', 409); };
    h.api.getTicketMessages = () => refreshing.promise;
    const save = h.harness.current.updateMessage(base, 'old draft'); await h.harness.settle();
    h.api.getTicketMessages = async () => ({ data: { items: [dto(1, 'new ticket', { ticketId: 't2' })] } });
    h.setProps({ ticketId: 't2', enabled: true }); await h.harness.settle();
    refreshing.resolve({ data: { items: [dto(2, 'old ticket')] } }); await save; h.harness.render();
    assert.equal(h.harness.current.conflict, null); assert.equal(h.harness.current.messages[0].content, 'new ticket'); h.harness.unmount();
});

const findElement = (node, predicate) => {
    if (!node || typeof node !== 'object') return null;
    if (predicate(node)) return node;
    for (const child of React.Children.toArray(node.props?.children)) { const found = findElement(child, predicate); if (found) return found; }
    return null;
};

test('drawer component handlers retain draft/base through realtime, conflict, deletion and access loss; explicit reload and cancel resolve it', async () => {
    const original = adaptTicketMessage(dto()); const submissions = [];
    const chat = { messages: [original], status: 'ready', pageInfo: {}, change: { revision: 1 }, createState: {}, messageMutation: {}, canWriteChat: true,
        clearMessageError() {}, clearConflict() { chat.conflict = null; }, updateMessage: async (base, text) => { submissions.push({ base, text }); return { ok: false }; }, reloadMessageForEdit: async () => chat.messages[0] };
    const load = await bundle('../components/TicketChatDrawer.jsx', { 'useTicketMessages.js': { useTicketMessages: () => chat } });
    const harness = stateHarness(load, (module) => module.default({ open: true, ticketId: 't1', currentUser: { id: 'u1' }, onClose() {} }));
    const messageProps = () => findElement(harness.current, (node) => node.type?.name === 'TicketChatMessage').props;
    harness.render(); messageProps().onBeginEdit(original); harness.render(); messageProps().onEditDraft('retained draft'); harness.render();
    chat.messages = [adaptTicketMessage(dto(2, 'remote'))]; harness.render();
    assert.equal(messageProps().editDraft, 'retained draft'); assert.equal(messageProps().editBaseVersion, 1);
    await messageProps().onSaveEdit(); assert.equal(submissions[0].base.messageEtag, '"1"');
    chat.conflict = { type: 'edit', messageId: 'm1', message: 'conflict', serverContent: 'remote' }; harness.render();
    assert.equal(messageProps().editBlocked, true); await messageProps().onSaveEdit(); assert.equal(submissions.length, 1);
    messageProps().onEditDraft('retained after typing'); harness.render(); assert.equal(messageProps().editBlocked, true);
    const reload = findElement(harness.current, (node) => node.props?.['data-testid'] === 'ticket-chat-edit-reload');
    chat.reloadMessageForEdit = async () => null;
    await reload.props.onClick(); harness.render(); assert.equal(messageProps().editBaseVersion, 1); assert.equal(messageProps().editDraft, 'retained after typing');
    chat.reloadMessageForEdit = async () => chat.messages[0];
    await reload.props.onClick(); harness.render(); assert.equal(messageProps().editBaseVersion, 2); assert.equal(messageProps().editDraft, 'remote');
    messageProps().onEditDraft('draft before deletion'); harness.render();
    chat.messages = [adaptTicketMessage(dto(2, 'remote', { capabilities: { canEdit: false, canDelete: false } }))]; harness.render();
    assert.equal(messageProps().editDraft, 'draft before deletion'); assert.equal(messageProps().editBlocked, true);
    chat.messages = [adaptTicketMessage(dto(3, null, { isDeleted: true }))]; harness.render();
    assert.equal(messageProps().editDraft, 'draft before deletion'); assert.equal(messageProps().editBlocked, true);
    chat.status = 'inaccessible'; chat.messages = []; chat.error = { message: 'Access denied' }; harness.render();
    assert.equal(findElement(harness.current, (node) => node.props?.['data-testid'] === 'ticket-chat-retained-edit').props.value, 'draft before deletion');
    findElement(harness.current, (node) => node.type === 'button' && node.props.children === 'ביטול עריכה').props.onClick(); harness.render();
    assert.equal(findElement(harness.current, (node) => node.props?.['data-testid'] === 'ticket-chat-retained-edit'), null); harness.unmount();
});
