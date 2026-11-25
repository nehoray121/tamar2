import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const root = process.env.TAMAR_UI_COMPONENT_ROOT || fileURLToPath(new URL('../', import.meta.url));
const require = createRequire(path.join(root, 'package.json'));
const React = require('react');
const { build } = require('esbuild');
test.after(() => require('esbuild').stop());
const walk = (node, predicate) => {
    if (node == null || typeof node !== 'object') return [];
    if (Array.isArray(node)) return node.flatMap(item => walk(item, predicate));
    return [...(predicate(node) ? [node] : []), ...walk(node.props?.children, predicate)];
};
const byTest = (tree, id) => walk(tree, node => node.props?.['data-testid'] === id)[0];
const button = (tree, label) => walk(tree, node => node.type === 'button' && node.props?.['aria-label'] === label)[0];
const text = node => typeof node === 'string' ? node : Array.isArray(node) ? node.map(text).join('') : text(node?.props?.children || '');
async function compile(relative, { mocks = {}, extraExport = '' } = {}) {
    for (const value of Object.values(mocks)) if (value.default) value.__esModule = true;
    const file = path.join(root, relative);
    // React DOM belongs to the host runtime just like React. Bundling it inside
    // the component-only VM incorrectly requires Node globals in that sandbox.
    const output = await build({ entryPoints: [file], bundle: true, write: false, platform: 'node', format: 'cjs', loader: { '.css': 'empty' }, external: ['react', 'react-dom'], plugins: [{
        name: 'manual-ui-component-boundaries', setup(builder) {
            builder.onResolve({ filter: /\.jsx?$|\.cjs$/ }, args => {
                const key = Object.keys(mocks).find(item => args.path.endsWith(item));
                return key && args.kind !== 'entry-point' ? { path: key, external: true } : undefined;
            });
            if (extraExport) builder.onLoad({ filter: /InquiryLayoutBuilder\.jsx$/ }, args => ({ contents: fs.readFileSync(args.path, 'utf8') + '\n' + extraExport, loader: 'jsx' }));
        }
    }] });
    return (hooks, globals = {}) => {
        const module = { exports: {} };
        vm.runInNewContext(output.outputFiles[0].text, { module, exports: module.exports, require: id => id === 'react' ? { ...React, ...hooks, default: React } : mocks[id] || require(id), ...globals });
        return module.exports;
    };
}
function stateHarness(load, invoke, globals = {}, attach = () => {}) {
    const slots = []; let index = 0, dirty = false, effects = [], current;
    const hooks = {
        useState(initial) { const at = index++; if (!slots[at]) slots[at] = { value: typeof initial === 'function' ? initial() : initial }; return [slots[at].value, value => { slots[at].value = typeof value === 'function' ? value(slots[at].value) : value; dirty = true; }]; },
        useRef(initial) { return slots[index++] ||= { current: initial }; },
        useMemo(compute, deps) { const at = index++, old = slots[at]; if (!old || deps.some((value, i) => value !== old.deps[i])) slots[at] = { value: compute(), deps }; return slots[at].value; },
        useEffect(effect, deps) { const at = index++, old = slots[at]; if (!old || !deps || deps.some((value, i) => value !== old.deps?.[i])) { slots[at] = { deps, cleanup: old?.cleanup }; effects.push(() => { old?.cleanup?.(); slots[at].cleanup = effect(); }); } }
    };
    hooks.useLayoutEffect = hooks.useEffect;
    const module = load(hooks, globals);
    const render = () => { let iterations = 0; do { assert.ok(iterations++ < 20); dirty = false; index = 0; current = invoke(module); attach(current); const queued = effects; effects = []; queued.forEach(run => run()); } while (dirty); return current; };
    return { render, get current() { return current; }, unmount() { slots.forEach(slot => slot?.cleanup?.()); } };
}
async function chatHarness({ reducedMotion = false } = {}) {
    const timers = new Map(), listeners = new Map(), sent = []; let timerId = 0, closed = 0;
    const document = { body: {}, activeElement: null };
    const trigger = { isConnected: true, focus() { document.activeElement = this; } };
    const closeButton = { focus() { document.activeElement = this; } };
    const panel = { contains: node => node === closeButton };
    document.activeElement = trigger;
    const window = { matchMedia: () => ({ matches: reducedMotion }), setTimeout(fn, ms) { const id = ++timerId; timers.set(id, { fn, ms }); return id; }, clearTimeout: id => timers.delete(id), addEventListener: (kind, listener) => listeners.set(kind, listener), removeEventListener: (kind, listener) => { if (listeners.get(kind) === listener) listeners.delete(kind); } };
    const chat = { status: 'ready', change: { revision: 0 }, messages: [], ticketDetails: { ticketNumber: 'TEST' }, realtimeConnected: true, canWriteChat: true, pageInfo: { hasMoreBefore: false }, createState: { pending: false }, messageMutation: {}, clearCreateError() {}, async sendMessage(value) { sent.push(value); return { ok: true }; } };
    const load = await compile('src/features/tickets/chat/components/TicketChatDrawer.jsx', { mocks: { 'useTicketMessages.js': { useTicketMessages: () => chat } } });
    const props = { open: true, ticketId: 'ticket', currentUser: { id: 'actor' }, onClose: () => closed++ };
    const harness = stateHarness(load, module => module.default(props), { window, document, setTimeout: window.setTimeout }, tree => {
        const aside = byTest(tree, 'ticket-chat-drawer'); if (aside?.ref) aside.ref.current = panel;
        const close = byTest(tree, 'ticket-chat-close'); if (close?.ref) close.ref.current = closeButton;
    });
    harness.render();
    return { ...harness, get current() { return harness.current; }, timers, listeners, sent, document, trigger, closeButton, get closed() { return closed; }, runTimers() { for (const [id, timer] of [...timers]) { timers.delete(id); timer.fn(); } harness.render(); } };
}

test('chat close button waits for its own exit animation and ignores duplicate or bubbled completion', async () => {
    const h = await chatHarness();
    byTest(h.current, 'ticket-chat-close').props.onClick(); h.render();
    assert.equal(h.closed, 0, 'Content remains mounted for the exit transition');
    assert.equal(h.timers.size, 1); assert.equal([...h.timers.values()][0].ms, 220);
    byTest(h.current, 'ticket-chat-close').props.onClick(); h.render(); assert.equal(h.timers.size, 1);
    const aside = byTest(h.current, 'ticket-chat-drawer'), target = {};
    assert.equal(aside.props['data-closing'], 'true'); assert.equal(aside.props.inert, '');
    aside.props.onAnimationEnd({ target: {}, currentTarget: target }); assert.equal(h.closed, 0);
    aside.props.onAnimationEnd({ target, currentTarget: target }); assert.equal(h.closed, 1); assert.equal(h.timers.size, 0);
    aside.props.onAnimationEnd({ target, currentTarget: target }); assert.equal(h.closed, 1); h.unmount();
});
test('chat Escape and backdrop use the same bounded close fallback, while reduced motion closes immediately', async () => {
    for (const cause of ['escape', 'backdrop']) {
        const h = await chatHarness();
        if (cause === 'escape') h.listeners.get('keydown')({ key: 'Escape' });
        else walk(h.current, node => node.props?.className?.includes('inquiry-backdrop'))[0].props.onClick();
        h.render(); assert.equal(h.closed, 0); h.runTimers(); assert.equal(h.closed, 1); h.unmount();
    }
    const h = await chatHarness({ reducedMotion: true });
    byTest(h.current, 'ticket-chat-close').props.onClick(); byTest(h.current, 'ticket-chat-close').props.onClick();
    assert.equal(h.closed, 1); assert.equal(h.timers.size, 0); h.unmount();
});
test('chat teardown cancels pending closure and restores keyboard focus without closing a reopened drawer', async () => {
    const old = await chatHarness(); assert.equal(old.document.activeElement, old.closeButton);
    byTest(old.current, 'ticket-chat-close').props.onClick(); old.render(); old.unmount();
    assert.equal(old.timers.size, 0); assert.equal(old.listeners.size, 0); assert.equal(old.document.activeElement, old.trigger);
    const reopened = await chatHarness(); old.runTimers(); assert.equal(old.closed, 0); assert.equal(reopened.closed, 0);
    assert.equal(byTest(reopened.current, 'ticket-chat-drawer').props['data-closing'], 'false'); reopened.unmount();
});
test('chat send keeps the existing draft payload and success clearing behavior', async () => {
    const h = await chatHarness();
    byTest(h.current, 'ticket-chat-composer').props.onChange({ target: { value: 'הודעה לבדיקה' } }); h.render();
    await byTest(h.current, 'ticket-chat-send').props.onClick(); h.render();
    assert.deepEqual(h.sent, ['הודעה לבדיקה']); assert.equal(byTest(h.current, 'ticket-chat-composer').props.value, ''); h.unmount();
});

test('table preview is expanded on narrow viewports and exposes a table-only layout boundary', async () => {
    const load = await compile('src/features/settings/components/LiveDisplayPreview.jsx', { mocks: {
        'InquiryDetailReadView.jsx': { InquiryDetailHeading() {}, InquiryDetailCard() {} }, 'InquiryFormCanvas.jsx': { default() {} }, 'InquiryListRow.jsx': { InquiryListRow() {} }
    } });
    for (const surface of ['table', 'details']) {
        const h = stateHarness(load, module => module.default({ surface, fields: [], sections: [], tableFields: [], values: {} }), { window: { matchMedia: () => ({ matches: true }) } });
        const tree = h.render();
        const toggle = walk(tree, node => node.type === 'button')[0]; assert.equal(toggle.props['aria-expanded'], surface === 'table', 'The table preview starts readable without an extra expansion action');
        assert.equal(tree.props['data-surface'], surface);
        if (surface === 'table') {
            assert.equal(walk(tree, node => node.props?.className === 'tamar-live-table')[0].props.inert, '');
            const row = walk(tree, node => node.props?.preview && node.props?.ticket)[0];
            assert.equal(row.props.ticket.phone, 'טלפון לדוגמה', 'The inert preview labels sample data without a realistic hardcoded customer phone');
        }
        h.unmount();
    }
});
test('table column removal and keyboard reorder preserve field definitions and unrelated settings', async () => {
    const load = await compile('src/features/settings/components/InquiryLayoutBuilder.jsx', { extraExport: 'export { TableLayoutEditor };', mocks: {
        'LiveDisplayPreview.jsx': { default() {} }, 'InquiryFormCanvas.jsx': { default() {} }, 'InquiryFormField.jsx': { default() {} }
    } });
    const fields = [{ id: 'a', name: 'ראשון' }, { id: 'b', name: 'שני' }, { id: 'c', name: 'שלישי' }];
    let settings = { fields, tableFields: ['a', 'b', 'c'], general: { preserved: true } };
    const h = stateHarness(load, module => module.TableLayoutEditor({ catalog: fields, tableFields: settings.tableFields, setSettings: update => { settings = update(settings); } }));
    h.render(); button(h.current, 'העבר את העמודה ראשון למיקום הבא').props.onClick(); h.render();
    assert.deepEqual([...settings.tableFields], ['b', 'a', 'c']); assert.equal(settings.fields, fields);
    button(h.current, 'הסר את העמודה ראשון מהטבלה').props.onClick(); h.render();
    assert.deepEqual([...settings.tableFields], ['b', 'c']); assert.equal(settings.fields, fields); assert.equal(settings.general.preserved, true);
    assert.equal(fields.length, 3);
    const addMenu = walk(h.current, node => typeof node.props?.onAdd === 'function' && Array.isArray(node.props?.fields))[0];
    assert.ok(addMenu.props.fields.some(field => field.id === 'a' && field.name === 'ראשון'), 'Removed columns remain available in the current column menu');
    addMenu.props.onAdd('a'); h.render();
    assert.deepEqual([...settings.tableFields], ['b', 'c', 'a']); assert.equal(settings.fields, fields);
    h.unmount();
});
test('table column drag reorder keeps the complete selection and exact underlying definitions', async () => {
    const load = await compile('src/features/settings/components/InquiryLayoutBuilder.jsx', { extraExport: 'export { TableLayoutEditor };', mocks: {
        'LiveDisplayPreview.jsx': { default() {} }, 'InquiryFormCanvas.jsx': { default() {} }, 'InquiryFormField.jsx': { default() {} }
    } });
    const fields = [{ id: 'a', name: 'ראשון' }, { id: 'b', name: 'שני' }, { id: 'c', name: 'שלישי' }]; let settings = { fields, tableFields: ['a', 'b', 'c'] };
    const h = stateHarness(load, module => module.TableLayoutEditor({ catalog: fields, tableFields: settings.tableFields, setSettings: update => { settings = update(settings); } }));
    const transferred = new Map();
    h.render(); walk(h.current, node => node.props?.draggable)[0].props.onDragStart({ dataTransfer: { setData: (type, value) => transferred.set(type, value) } }); h.render();
    assert.equal(transferred.get('text/plain'), 'a');
    walk(h.current, node => node.props?.draggable)[2].props.onDrop({ preventDefault() {} }); h.render();
    assert.deepEqual([...settings.tableFields], ['b', 'c', 'a']); assert.equal(settings.fields, fields); h.unmount();
});
