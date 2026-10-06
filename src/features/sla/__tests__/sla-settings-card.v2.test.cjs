'use strict';
// Render the real JSX with isolated hooks/API fault injection. Live endpoint and
// persistence coverage is in e2e/system-e2e-remediation/sla-activation.spec.cjs.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
const { transformSync } = require('esbuild');
const root = path.resolve(__dirname, '../../../..');
function load(file, dependencies = {}) {
    const source = fs.readFileSync(path.join(root, file), 'utf8');
    const code = transformSync(source, { loader: file.endsWith('.jsx') ? 'jsx' : 'js', format: 'cjs', target: 'es2022' }).code;
    const module = { exports: {} };
    new vm.Script('(function(require,module,exports){' + code + '\n})', { filename: file }).runInThisContext()(id => {
        if (id.endsWith('.css')) return {};
        if (!(id in dependencies)) throw new Error('Unexpected dependency: ' + id);
        return dependencies[id];
    }, module, module.exports);
    return module.exports;
}
const presentation = load('src/features/sla/slaPresentation.js');
const metadata = () => ({ canManage: true, policy: { mode: 'disabled', version: 4 }, settingsVersion: 8,
    fields: [{ id: 'received', name: 'תאריך קבלה', type: 'date', options: [] },
        { id: 'kind', name: 'סוג', type: 'select', options: ['א', 'ב'] }], worker: null });
const previewResult = () => ({ affectedOpen: 2, within: 1, near: 0, breached: 1, missing: 0, none: 0,
    expectedVersion: 4, settingsVersion: 8, previewToken: 'a'.repeat(64) });
const deferred = () => { let resolve, reject; const promise = new Promise((yes, no) => { resolve = yes; reject = no; }); return { promise, resolve, reject }; };
const children = node => React.isValidElement(node) ? React.Children.toArray(node.props.children) : [];
const flatten = node => React.isValidElement(node) ? [node, ...children(node).flatMap(flatten)] : [];
const text = node => React.isValidElement(node) ? children(node).map(text).join('') : String(node ?? '');
async function card(overrides = {}, props = {}) {
    const calls = [];
    const api = {
        get: async room => { calls.push(['get', room]); return { data: metadata() }; },
        preview: async (room, policy) => { calls.push(['preview', room, policy]); return { data: previewResult() }; },
        activate: async (room, input) => { calls.push(['activate', room, input]); return { data: { affectedOpen: 2, policy: { ...input.policy, version: input.expectedVersion + 1 } } }; },
        ...overrides
    };
    const states = [], deps = [], cleanups = []; let index = 0, effects = [], dirty = false, tree;
    let currentProps = { roomId: 'room-a', saveStatus: 'saved', api, ...props };
    const hooks = { ...React,
        createElement(type, props, ...values) {
            return typeof type === 'function' ? type({ ...props, children: values }) : React.createElement(type, props, ...values);
        },
        useState(initial) { const i = index++; if (!(i in states)) states[i] = typeof initial === 'function' ? initial() : initial;
            return [states[i], value => { const next = typeof value === 'function' ? value(states[i]) : value;
                if (!Object.is(next, states[i])) { states[i] = next; dirty = true; } }]; },
        useRef(initial) { const i = index++; return states[i] ||= { current: initial }; },
        useEffect(effect, next) { const i = index++; if (!deps[i] || next.some((value, j) => !Object.is(value, deps[i][j]))) {
            deps[i] = next; effects.push(() => { cleanups[i]?.(); cleanups[i] = effect(); }); } }
    };
    const Component = load('src/features/sla/SlaSettingsCard.jsx', { react: hooks, './slaApi.js': { slaApi: api }, './slaPresentation.js': presentation }).default;
    const render = () => { let count = 0; do { dirty = false; index = 0; effects = []; tree = Component(currentProps); effects.forEach(effect => effect());
        if (++count > 20) throw Error('Render loop'); } while (dirty); return tree; };
    const settle = async () => { await new Promise(resolve => setImmediate(resolve)); render(); };
    const find = predicate => flatten(render()).find(predicate);
    const button = label => { const node = find(node => node.type === 'button' && text(node) === label); assert.ok(node, 'Rendered button: ' + label); return node; };
    render(); await settle();
    return { api, calls, render, settle, find, button,
        html: () => renderToStaticMarkup(render()),
        update: async next => { currentProps = { ...currentProps, ...next }; render(); await settle(); },
        choose: value => { find(node => node.props['data-testid'] === 'sla-field-choice').props.onChange({ target: { value } }); render(); },
        confirm: () => { find(node => node.type === 'input' && node.props.type === 'checkbox').props.onChange({ target: { checked: true } }); render(); },
        click: async label => { await button(label).props.onClick(); await settle(); },
        unmount: () => cleanups.forEach(cleanup => cleanup?.())
    };
}
const PREVIEW = 'תצוגה מקדימה', ACTIVATE = 'הפעלת מדיניות', RELOAD = 'טעינת ההגדרות השמורות';

test('manager gets rendered actions; editing and preview never activate; explicit confirmation submits exact version/token', async () => {
    const ui = await card();
    assert.match(ui.html(), /<button[^>]*>תצוגה מקדימה<\/button>/);
    assert.equal(ui.button(PREVIEW).props.disabled, false);
    assert.equal(ui.button(ACTIVATE).props.disabled, true);
    ui.choose('received');
    assert.equal(ui.calls.filter(call => call[0] !== 'get').length, 0);
    await ui.click(PREVIEW);
    assert.equal(ui.button(ACTIVATE).props.disabled, true);
    assert.match(ui.html(), /תצוגה מקדימה — 2 פניות פתוחות/);
    ui.confirm(); await ui.click(ACTIVATE);
    const activation = ui.calls.find(call => call[0] === 'activate');
    assert.deepEqual(activation, ['activate', 'room-a', { policy: { mode: 'date', fieldId: 'received', duration: { value: 7, unit: 'days' } }, expectedVersion: 4, settingsVersion: 8, previewToken: 'a'.repeat(64) }]);
    assert.match(ui.html(), /גרסה 5/); assert.match(ui.html(), /עודכנו 2 פניות פתוחות/);
    assert.equal(ui.button(ACTIVATE).props.disabled, true);
});

test('date/select controls retain supported units, and editing invalidates preview and confirmation', async () => {
    const ui = await card(); ui.choose('received');
    const units = ui.find(node => node.type === 'select' && node.props['aria-label'] === 'יחידת זמן — תאריך');
    assert.deepEqual(children(units).map(node => node.props.value), ['days', 'weeks']);
    assert.match(ui.html(), /08:00/); assert.match(ui.html(), /5 דקות/);
    await ui.click(PREVIEW); ui.confirm();
    ui.find(node => node.props['aria-label'] === 'משך SLA — תאריך').props.onChange({ target: { value: '3' } });
    assert.equal(ui.button(ACTIVATE).props.disabled, true);
    assert.equal(ui.find(node => node.props['data-testid'] === 'sla-policy-preview'), undefined);
    ui.choose('kind');
    assert.equal(flatten(ui.render()).filter(node => node.type === 'input' && node.props.type === 'number').length, 2);
    assert.deepEqual(children(ui.find(node => node.props['aria-label'] === 'יחידת זמן — א')).map(node => node.props.value), ['minutes', 'hours', 'days', 'weeks']);
    assert.equal(ui.calls.some(call => call[0] === 'activate'), false);
});

test('read-only user cannot preview or activate even if handlers are invoked', async () => {
    const ui = await card({ get: async () => ({ data: { ...metadata(), canManage: false } }) });
    assert.equal(ui.button(PREVIEW).props.disabled, true); assert.equal(ui.button(ACTIVATE).props.disabled, true);
    await ui.click(PREVIEW); await ui.click(ACTIVATE);
    assert.equal(ui.calls.length, 0);
    assert.equal(ui.button(RELOAD).props.disabled, false);
});

test('server validation failure keeps draft editable and successful retry still needs confirmation', async () => {
    let attempts = 0;
    const ui = await card({ preview: async () => { if (++attempts === 1) throw Object.assign(Error('משך הזמן אינו תקין'), { status: 400 }); return { data: previewResult() }; } });
    ui.choose('kind'); await ui.click(PREVIEW);
    assert.match(ui.html(), /role="alert"[^>]*>משך הזמן אינו תקין/);
    assert.equal(ui.find(node => node.props['data-testid'] === 'sla-field-choice').props.value, 'kind');
    assert.equal(ui.button(PREVIEW).props.disabled, false);
    await ui.click(PREVIEW); assert.equal(ui.button(ACTIVATE).props.disabled, true);
    assert.equal(ui.calls.some(call => call[0] === 'activate'), false);
});

for (const status of [409, 503]) test(`activation ${status} preserves draft and requires new preview and confirmation`, async () => {
    let attempts = 0;
    const ui = await card({ activate: async (_room, input) => { if (++attempts === 1) throw Object.assign(Error('יש לבצע תצוגה מקדימה חדשה'), { status });
        return { data: { affectedOpen: 2, policy: { ...input.policy, version: 5 } } }; } });
    ui.choose('received'); await ui.click(PREVIEW); ui.confirm(); await ui.click(ACTIVATE);
    assert.match(ui.html(), /יש לבצע תצוגה מקדימה חדשה/); assert.equal(ui.button(ACTIVATE).props.disabled, true);
    assert.equal(ui.find(node => node.props['data-testid'] === 'sla-field-choice').props.value, 'received');
    await ui.click(ACTIVATE); assert.equal(attempts, 1);
    await ui.click(PREVIEW); assert.equal(ui.button(ACTIVATE).props.disabled, true);
    ui.confirm(); await ui.click(ACTIVATE); assert.equal(attempts, 2); assert.match(ui.html(), /גרסה 5/);
});

test('duplicate clicks cannot send duplicate requests and saving room settings invalidates an in-flight preview', async () => {
    const pending = deferred(); let previews = 0;
    const ui = await card({ preview: async () => { previews++; return pending.promise; } });
    const handler = ui.button(PREVIEW).props.onClick;
    const first = handler(); await handler(); assert.equal(previews, 1);
    await ui.update({ saveStatus: 'saving' }); pending.resolve({ data: previewResult() }); await first; await ui.settle();
    assert.equal(ui.find(node => node.props['data-testid'] === 'sla-policy-preview'), undefined);
    assert.equal(ui.button(PREVIEW).props.disabled, true);
    await ui.update({ saveStatus: 'saved' }); assert.equal(ui.button(PREVIEW).props.disabled, false);
    assert.equal(ui.button(ACTIVATE).props.disabled, true);
});

test('late old-room preview cannot populate new room or unlock its outstanding request', async () => {
    const oldPreview = deferred(), newPreview = deferred();
    const ui = await card({ preview: room => room === 'room-a' ? oldPreview.promise : newPreview.promise });
    const old = ui.button(PREVIEW).props.onClick();
    await ui.update({ roomId: 'room-b' });
    const next = ui.button(PREVIEW).props.onClick();
    oldPreview.resolve({ data: previewResult() }); await old; await ui.settle();
    assert.equal(ui.button(PREVIEW).props.disabled, true);
    assert.equal(ui.find(node => node.props['data-testid'] === 'sla-policy-preview'), undefined);
    newPreview.resolve({ data: { ...previewResult(), expectedVersion: 9 } }); await next; await ui.settle();
    ui.confirm(); await ui.click(ACTIVATE);
    const activation = ui.calls.find(call => call[0] === 'activate');
    assert.equal(activation[1], 'room-b'); assert.equal(activation[2].expectedVersion, 9);
});

test('permission loss disables mutation and reload restores current authorization', async () => {
    const ui = await card({ preview: async () => { throw Object.assign(Error('אין הרשאה'), { status: 403 }); } });
    await ui.click(PREVIEW); assert.equal(ui.button(PREVIEW).props.disabled, true);
    assert.match(ui.html(), /אין הרשאה/); await ui.click(RELOAD);
    assert.equal(ui.button(PREVIEW).props.disabled, false);
});

test('loading failure exposes a rendered retry and obsolete activation success does not leak into another room', async () => {
    let gets = 0; const activation = deferred();
    const ui = await card({ get: async () => { if (++gets === 1) throw Error('טעינה נכשלה'); return { data: metadata() }; }, activate: () => activation.promise });
    await ui.click('נסה שוב'); await ui.click(PREVIEW); ui.confirm();
    const request = ui.button(ACTIVATE).props.onClick();
    await ui.update({ roomId: 'room-b' });
    activation.resolve({ data: { affectedOpen: 900, policy: { mode: 'disabled', version: 88 } } }); await request; await ui.settle();
    assert.doesNotMatch(ui.html(), /גרסה 88|עודכנו 900/); assert.match(ui.html(), /גרסה 4/);
});
