import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { transformSync } from 'esbuild';
import { createDraftAutosaver } from '../services/draftAutosaver.js';
import { managedFieldFixture } from '../../itzi/__tests__/managedFieldFixtures.js';

const root = fileURLToPath(new URL('../../../../', import.meta.url));
const require = createRequire(import.meta.url);
const deferred = () => { let resolve, reject; const promise = new Promise((yes, no) => { resolve = yes; reject = no; }); return { promise, resolve, reject }; };
const flatten = node => Array.isArray(node) ? node.flatMap(flatten) : node && typeof node === 'object' && node.type ? [node, ...flatten(node.props.children)] : [];
const text = node => typeof node === 'boolean' ? '' : Array.isArray(node) ? node.map(text).join('') : node && typeof node === 'object' ? text(node.props?.children) : String(node ?? '');

// Deterministic hook/reconciliation fixture, executing the actual transformed
// components. Services are synthetic; there is no DOM, HTTP, storage or database.
function renderer() {
    const instances = new Map(); let current, dirty, component, props, output;
    const same = (a, b) => a && b && a.length === b.length && a.every((v, i) => Object.is(v, b[i]));
    const React = {
        Fragment: props => props.children,
        createElement(type, values, ...children) { return { type, key: values?.key, props: { ...values, children: children.length === 1 ? children[0] : children } }; },
        useState(initial) {
            const owner = current, index = owner.index++;
            if (!(index in owner.hooks)) owner.hooks[index] = { value: typeof initial === 'function' ? initial() : initial };
            const entry = owner.hooks[index];
            return [entry.value, update => { if (!owner.mounted) return; const next = typeof update === 'function' ? update(entry.value) : update; if (!Object.is(next, entry.value)) { entry.value = next; dirty = true; } }];
        },
        useRef(value) { return React.useState(() => ({ current: value }))[0]; },
        useMemo(fn, deps) { const index = current.index++, old = current.hooks[index]; if (!old || !same(old.deps, deps)) current.hooks[index] = { deps, value: fn() }; return current.hooks[index].value; },
        useCallback(fn, deps) { return React.useMemo(() => fn, deps); },
        useEffect(fn, deps) { const owner = current, index = owner.index++, old = owner.hooks[index]; if (!old || !same(old.deps, deps)) { const entry = { deps, cleanup: old?.cleanup }; owner.hooks[index] = entry; owner.effects.push(() => { entry.cleanup?.(); entry.cleanup = fn(); }); } }
    };
    const retire = instance => { instance.mounted = false; for (const hook of instance.hooks) hook?.cleanup?.(); };
    function visit(node, location) {
        if (Array.isArray(node)) return node.map((n, i) => visit(n, location + '/' + i));
        if (!node || typeof node !== 'object' || !node.type) return node;
        if (typeof node.type !== 'function') return { ...node, props: { ...node.props, children: visit(node.props.children, location + '/children') } };
        const key = location + ':' + (node.key ?? '');
        let instance = instances.get(key);
        if (instance && instance.type !== node.type) { retire(instance); instances.delete(key); instance = null; }
        if (!instance) { instance = { type: node.type, hooks: [], mounted: true }; instances.set(key, instance); }
        instance.used = true; instance.index = 0; instance.effects = []; current = instance;
        const child = node.type(node.props); current = null;
        return visit(child, key + '/result');
    }
    return {
        React,
        mount(fn, values = {}) { component = fn; props = values; return this.render(); },
        render(next) {
            if (next) props = next;
            for (let pass = 0; pass < 50; pass++) {
                dirty = false; for (const instance of instances.values()) instance.used = false;
                output = visit(React.createElement(component, props), 'root');
                for (const [key, instance] of instances) if (!instance.used) { retire(instance); instances.delete(key); }
                for (const instance of [...instances.values()]) for (const effect of instance.effects) effect();
                if (!dirty) return output;
            }
            throw Error('Hook fixture did not settle');
        },
        async settle() { for (let i = 0; i < 10; i++) { await Promise.resolve(); this.render(); } return output; },
        get output() { return output; },
        unmount() { for (const instance of instances.values()) retire(instance); instances.clear(); }
    };
}

function modules(overrides, ui) {
    const cache = new Map();
    // The optional path is only used by the evidence-only negative replay of
    // preserved originals; the ordinary test run always loads repository bytes.
    const baseline = process.env.TAMAR_INQUIRY_NAV_BASELINE;
    const window = { addEventListener() {}, removeEventListener() {}, setTimeout: () => 1, clearTimeout() {}, confirm: () => true, prompt: () => 'synthetic reason' };
    function load(relative) {
        relative = relative.replaceAll('\\', '/');
        if (overrides[relative]) return overrides[relative];
        if (cache.has(relative)) return cache.get(relative).exports;
        const saved = baseline && path.join(baseline, relative), file = saved && fs.existsSync(saved) ? saved : path.join(root, relative);
        const source = fs.readFileSync(file, 'utf8'), compiled = transformSync(source, { loader: file.endsWith('.jsx') ? 'jsx' : 'js', format: 'cjs', target: 'es2022' }).code;
        const module = { exports: {} }; cache.set(relative, module);
        const scopedRequire = name => {
            if (name === 'react') return ui.React;
            if (name === 'react-dom') return { createPortal: child => child };
            if (name.endsWith('.css')) return {};
            if (!name.startsWith('.')) throw Error('Unexpected external fixture import: ' + name);
            return load(path.posix.normalize(path.posix.join(path.posix.dirname(relative), name)));
        };
        Function('require', 'module', 'exports', 'window', 'document', compiled)(scopedRequire, module, module.exports, window, { body: {} });
        return module.exports;
    }
    return load;
}

async function formFixture(options = {}) {
    const ui = renderer(), calls = { created: [], errors: [], success: [], navigation: [], messages: [], assignment: [] };
    const draftStore = options.draftStore || new Map();
    const room = { id: 'room-A', name: 'A', systemId: 'system', environmentId: 'env', subEnvironmentId: 'sub' }, otherRoom = { ...room, id: 'room-B', name: 'B' };
    const session = { currentUser: { id: 'user', displayName: 'Synthetic' }, selectedRoom: room, selectedEnvironment: { id: 'env' }, organizationHierarchy: { environments: [{ id: 'env' }], subEnvironments: [{ id: 'sub', environmentId: 'env' }], rooms: [room, otherRoom] }, memberships: [], capabilities: { globalAdministration: false }, navigate: page => calls.navigation.push(page) };
    let reservation = 0;
    const loadSettings = options.settingsLoad || (async roomId => ({ settings: { fields: options.fieldsByRoom?.[roomId] || options.fields || [], general: { userAssignmentEnabled: options.assignmentEnabled !== false, incidentDescription: { required: false } } } }));
    const load = modules({
        'src/store/session.store.js': { useSessionStore: select => select(session) },
        'src/features/settings/services/settingsRepository.js': { settingsRepository: {
            load: loadSettings, loadForTicketCreation: (_roomId, destinationId) => loadSettings(destinationId)
        } },
        'src/features/tickets/api/ticketsApi.js': { ticketsApi: {
            getCreationTargets: async () => ({ data: session.organizationHierarchy }),
            reserveNumber: async () => ({ data: { id: 'reservation-' + ++reservation, ticketNumber: 'NEW-' + reservation } }),
            list: async () => ({ data: { items: [] } }),
            create: async input => { calls.created.push(input); return options.create ? options.create(input) : { data: { id: 'created-A', ticketNumber: 'DONE-A' } }; }
        } },
        'src/features/inquiries/services/inquiryDraftRepository.js': { buildInquiryDraftKey: values => JSON.stringify(values), inquiryDraftRepository: { load: async key => draftStore.get(key) || options.draft || null, saveSync: (key, payload) => draftStore.set(key, { payload: structuredClone(payload) }), clear: async key => draftStore.delete(key) } },
        'src/features/inquiries/services/draftAutosaver.js': { createDraftAutosaver: options.persistDrafts
            ? save => createDraftAutosaver(save, { setTimeout: () => 1, clearTimeout() {} })
            : () => ({ schedule() {}, discard() {}, flush() {} }) },
        'src/features/tickets/services/personalAssignmentService.js': { personalAssignmentService: { getAssignment: async id => { calls.assignment.push(id); return { assignedUsers: [] }; } } },
        'src/features/tickets/chat/api/ticketMessagesApi.js': { ticketMessagesApi: { createTicketMessage: async message => { calls.messages.push(message); } } },
        'src/features/inquiries/services/customerContactService.js': { customerContactService: { rememberPhone: async () => ({ saved: true }) } },
        'src/features/notifications/notificationBus.js': { notifyError: value => calls.errors.push(value), notifySuccess: (...value) => calls.success.push(value) }
    }, ui);
    const { useInquiryForm } = load('src/features/inquiries/hooks/useInquiryForm.js'); ui.mount(useInquiryForm); await ui.settle();
    const fill = () => { for (const [key, value] of Object.entries({ personalId: '1234567', customerName: 'Synthetic', phone: '0500000000' })) ui.output.setField(key, value); ui.render(); };
    const chooseDestination = async (id) => {
        ui.output.openDestination(); await ui.settle();
        ui.output.destinationSelection.setRoomId(id); ui.render();
        const change = ui.output.destinationSelection.confirm();
        ui.render();
        return change;
    };
    return { ui, calls, fill, session, draftStore, chooseDestination };
}

const ticket = (id, patch = {}) => ({ id, ticketId: id, ticketNumber: id, roomId: 'room', boardType: 'OPEN', version: 1,
    fieldValues: { customerId: '123', customerName: 'Synthetic customer',
        phone: '050', customerEmail: 'existing@example.test' },
    capabilities: { canEdit: true, canWriteChat: true, canTransfer: true, canAcceptTransfer: true }, ...patch });
async function modalFixture(options = {}) {
    const ui = renderer(), calls = { history: [], get: [], update: [], transferred: [], updated: [], subscriptions: [], sla: [] };
    const api = {
        get: async (id, opts) => { calls.get.push({ id, opts }); return options.get ? options.get(id, opts) : { data: ticket(id) }; },
        history: async (...args) => { calls.history.push(args); return { data: { items: [] } }; },
        getTransferTargets: async () => ({ data: { items: [{ id: 'dest', environment: { id: 'env' }, subEnvironment: { id: 'sub' }, name: 'room' }] } }),
        getTransferTargetSettings: async (_id, roomId) => ({ data: { value: { roomId, fields: [] } } }),
        initiateTransfer: async (...args) => options.transfer ? options.transfer(...args) : { data: { transferId: 'transfer' } },
        acceptTransfer: async (...args) => options.accept ? options.accept(...args) : { data: { ticket: ticket('A') } },
        cancelTransfer: async () => ({ data: { ticket: ticket('A') } }),
        update: async (...args) => { calls.update.push(args); return options.update ? options.update(...args) : { data: ticket(args[0]) }; }
    };
    const stub = name => ({ __esModule: true, default: name });
    const load = modules({
        'src/store/session.store.js': { useSessionStore: select => select({ currentUser: { id: 'user' } }) },
        'src/features/itzi/operations/OperationsActivity.jsx': { OperationsActivityProvider: props => props.children, OperationsActivityIndicator: () => null },
        'src/features/itzi/operations/OperationsReports.jsx': { useOperationsReports: () => ({ renderFieldFooter: () => null, renderKind: () => null, renderUploader: () => null, items: [], metadata: null, viewer: null }) },
        'src/features/itzi/components/ItziRequestContext.jsx': { InquiryRequestContext: () => null },
        'src/features/tickets/api/ticketsApi.js': { ticketsApi: api },
        'src/features/tickets/boards/realtime/boardSocket.js': { subscribeBoardRealtime: props => { calls.subscriptions.push(props); return () => {}; } },
        'src/features/settings/hooks/useRoomSettings.js': { useRoomSettings: () => ({ settings: options.layoutSettings || {} }) },
        'src/features/sla/useSlaRefresh.js': { useSlaRefresh: (callback, enabled) => { if (enabled) calls.sla.push(callback); } },
        'src/features/sla/SlaDetails.jsx': stub('sla'),
        'src/features/tickets/notifications/CustomerNotifications.jsx': stub('notifications'),
        'src/components/common/Icon.jsx': stub('icon'),
        'src/features/tickets/components/InquiryListRow.jsx': { InquiryUrgencyBadge: 'urgency', LightBlueIcon: props => props.children },
        'src/pages/TicketListPage/InquiryDetailReadView.jsx': { InquiryDetailCard: 'detail-card', InquiryDetailHeading: 'detail-heading' },
        'src/features/tickets/chat/components/TicketChatDrawer.jsx': stub('chat'),
        'src/features/tickets/components/PersonalAssignmentDrawer.jsx': stub('assignment'),
        'src/features/inquiries/layout/inquiryDetailLayout.js': options.realLayout ? undefined : {
            inquiryDetailFields: () => [],
            inquiryDetailLayout: () => ({ fields: [], sections: [] })
        },
        'src/features/inquiries/layout/InquiryFormCanvas.jsx': stub('canvas'),
        'src/features/inquiries/components/RoomFieldsCard.jsx': { DynamicField: 'dynamic-field' },
        'src/features/inquiries/components/InquiryDestinationFields.jsx': stub('destination-fields')
    }, ui);
    const Component = load('src/pages/TicketListPage/TicketModal.jsx').default;
    let props = { ticket: ticket('A', { transferId: 'transfer-A' }), viewType: 'open', onClose() {}, onCloseInquiry() {}, onTransferred: value => calls.transferred.push(value), onUpdated: value => calls.updated.push(value) };
    ui.mount(Component, props); await ui.settle();
    const button = label => { const found = flatten(ui.output).find(node => node.type === 'button' && text(node) === label); assert.ok(found, 'Button missing: ' + label); return found; };
    const click = label => { const promise = button(label).props.onClick(); ui.render(); return promise; };
    const change = values => { props = { ...props, ...values }; ui.render(props); return ui.output; };
    return { ui, calls, button, click, change, props: () => props, Component, load };
}

test('new form starts on Form; assignment and chat open only through explicit actions', async () => {
    const f = await formFixture(); assert.equal(f.ui.output.activeTab, 'form');
    f.ui.output.openAssignment(); f.ui.render(); assert.equal(f.ui.output.activeTab, 'assignment');
    f.ui.output.closeAssignment(); f.ui.render(); assert.equal(f.ui.output.activeTab, 'form');
    f.ui.output.openChat(); f.ui.render(); assert.equal(f.ui.output.activeTab, 'chat');
    f.ui.output.closeChat(); f.ui.render(); assert.equal(f.ui.output.activeTab, 'form'); f.ui.unmount();
});

test('publish stays on fresh Form and retains the created ticket for explicit later assignment', async () => {
    const f = await formFixture(); f.fill(); await f.ui.output.publishInquiry(); await f.ui.settle();
    assert.equal(f.calls.created.length, 1); assert.equal(f.ui.output.activeTab, 'form'); assert.equal(f.ui.output.ticketId, 'created-A');
    assert.equal(f.ui.output.fields.customerName, ''); assert.equal(Object.hasOwn(f.calls.created[0].fieldValues, 'customerEmail'), false);
    f.ui.output.openAssignment(); f.ui.render(); assert.equal(f.ui.output.activeTab, 'assignment'); assert.equal(f.ui.output.ticketId, 'created-A');
    assert.deepEqual(f.calls.assignment, ['created-A']); f.ui.unmount();
});

test('legacy draft email is removed from new form state and cannot block no-email creation', async () => {
    const f = await formFixture({ draft: { payload: { activeTab: 'assignment', fields: { personalId: '1234567', customerName: 'Synthetic', phone: '050', customerEmail: 'invalid@@legacy' } } } });
    assert.equal(f.ui.output.activeTab, 'form'); assert.equal(Object.hasOwn(f.ui.output.fields, 'customerEmail'), false);
    await f.ui.output.publishInquiry(); await f.ui.settle(); assert.equal(f.calls.created.length, 1); assert.deepEqual(f.calls.errors, []);
    assert.equal(Object.hasOwn(f.calls.created[0].fieldValues, 'customerEmail'), false); f.ui.unmount();
});

test('clear returns to Form, and a failed publication does not open assignment', async () => {
    const f = await formFixture({ create: async () => { throw Error('synthetic denial'); } }); f.fill();
    await f.ui.output.publishInquiry(); await f.ui.settle(); assert.equal(f.ui.output.activeTab, 'form'); assert.equal(f.ui.output.ticketId, '');
    f.ui.output.openAssignment(); f.ui.render(); await f.ui.output.resetFormContent(); await f.ui.settle(); assert.equal(f.ui.output.activeTab, 'form'); f.ui.unmount();
});

test('late publication after changing room cannot replace the new draft or its explicit tab', async () => {
    const pending = deferred(), f = await formFixture({ create: () => pending.promise }); f.fill();
    const publication = f.ui.output.publishInquiry(); await Promise.resolve();
    f.session.selectedRoom = f.session.organizationHierarchy.rooms[1];
    await f.ui.settle(); f.ui.output.openChat(); f.ui.render();
    pending.resolve({ data: { id: 'old-ticket' } }); await publication; await f.ui.settle();
    assert.equal(f.ui.output.destination.room.id, 'room-B'); assert.equal(f.ui.output.ticketId, ''); assert.equal(f.ui.output.activeTab, 'chat'); assert.deepEqual(f.calls.success, []); f.ui.unmount();
});

test('detail identity change resets Info synchronously, same-ticket refresh preserves explicit Send, reopen resets', async () => {
    const f = await modalFixture(); assert.ok(flatten(f.ui.output).some(n => n.type === 'canvas'));
    f.click('שליחת פנייה'); await f.ui.settle(); assert.equal(flatten(f.ui.output).some(n => n.type === 'canvas'), false);
    f.change({ ticket: ticket('A', { version: 2 }) }); await f.ui.settle(); assert.equal(flatten(f.ui.output).some(n => n.type === 'canvas'), false);
    f.change({ ticket: ticket('B') });
    assert.match(f.button('הפנייה הנוכחית').props.className, /text-\[var\(--color-primary\)\]/);
    assert.equal(flatten(f.ui.output).some(n => n.type === 'canvas'), false, 'old detail is absent while the new inquiry loads');
    await f.ui.settle(); assert.ok(flatten(f.ui.output).some(n => n.type === 'canvas')); assert.equal(text(f.ui.output).includes('היסטוריית שינויים'), false);
    f.click('שליחת פנייה'); await f.ui.settle(); f.ui.unmount(); f.ui.mount(f.Component, f.props()); await f.ui.settle(); assert.ok(flatten(f.ui.output).some(n => n.type === 'canvas')); f.ui.unmount();
});

test('all modal views omit Change History, keep historical-board permissions and never fetch audit history', async () => {
    const f = await modalFixture(); const { getTicketCapabilities, getTicketModalTabs } = f.load('src/features/tickets/config/ticketCapabilities.js');
    for (const view of ['open', 'my_tasks', 'history', 'external', 'default']) assert.equal(getTicketModalTabs(view).some(tab => tab.id === 'history'), false);
    assert.equal(getTicketCapabilities('history').canReopen, true); assert.equal(getTicketCapabilities('history').canEdit, false);
    await f.calls.subscriptions.at(-1).onInvalidate(); await f.ui.settle(); assert.deepEqual(f.calls.history, []); f.ui.unmount();
});

test('existing inquiry assignment follows server permission, refreshes after saving and retires on inquiry change', async () => {
    const f = await modalFixture({ get: id => Promise.resolve({ data: ticket(id, { capabilities: { canAssign: true } }) }) });
    f.click('שיוך משתמשים'); f.ui.render();
    const drawer = flatten(f.ui.output).find(node => node.type === 'assignment');
    assert.equal(drawer.props.inquiryId, 'A');
    await drawer.props.onSaved(); await f.ui.settle();
    assert.equal(f.calls.updated.at(-1).id, 'A');
    f.change({ ticket: ticket('B') }); await f.ui.settle();
    assert.equal(flatten(f.ui.output).some(node => node.type === 'assignment'), false);
    f.ui.unmount();

    for (const options of [{}, { get: id => Promise.resolve({ data: ticket(id, { capabilities: { canAssign: true } }) }), layoutSettings: { general: { userAssignmentEnabled: false } } }]) {
        const denied = await modalFixture(options);
        assert.equal(flatten(denied.ui.output).some(node => node.type === 'button' && text(node) === 'שיוך משתמשים'), false);
        denied.ui.unmount();
    }
});

test('view changes reset default Info and preserve disabled assignment, chat and historical permissions', async () => {
    const form = await formFixture({ assignmentEnabled: false }); form.ui.output.openAssignment(); form.ui.render(); assert.equal(form.ui.output.activeTab, 'form'); form.ui.unmount();
    const f = await modalFixture(); f.click('שליחת פנייה'); await f.ui.settle(); f.change({ viewType: 'history' });
    assert.match(f.button('הפנייה הנוכחית').props.className, /text-\[var\(--color-primary\)\]/); await f.ui.settle();
    assert.equal(flatten(f.ui.output).filter(n => n.type === 'button' && text(n) === 'שליחת פנייה').length, 0);
    f.click('צ׳אט הפנייה'); f.ui.render(); assert.equal(flatten(f.ui.output).find(n => n.type === 'chat').props.ticketId, 'A'); f.ui.unmount();
});

test('late detail and realtime reads from an old inquiry cannot replace the visible inquiry', async () => {
    const late = deferred(); let delay = false;
    const f = await modalFixture({ get: id => delay && id === 'A' ? late.promise : Promise.resolve({ data: ticket(id) }) });
    delay = true; const refresh = f.calls.subscriptions.at(-1).onInvalidate(); f.change({ ticket: ticket('B') }); await f.ui.settle();
    late.resolve({ data: ticket('A', { subject: 'old' }) }); await refresh; await f.ui.settle();
    assert.equal(flatten(f.ui.output).find(n => n.type === 'notifications').props.ticketId, 'B'); assert.deepEqual(f.calls.history, []); f.ui.unmount();
});

test('late initial detail response and SLA refresh remain confined to their retired inquiry', async () => {
    const initial = deferred(), f = await modalFixture({ get: id => id === 'A' ? initial.promise : Promise.resolve({ data: ticket(id) }) });
    f.change({ ticket: ticket('B') }); await f.ui.settle(); initial.resolve({ data: ticket('A', { description: 'retired' }) }); await f.ui.settle();
    assert.equal(flatten(f.ui.output).find(n => n.type === 'canvas').props.values.description, '');
    assert.equal(flatten(f.ui.output).find(n => n.type === 'notifications').props.ticketId, 'B'); f.ui.unmount();
    const pending = deferred(); let delay = false;
    const g = await modalFixture({ get: id => delay && id === 'A' ? pending.promise : Promise.resolve({ data: ticket(id) }) });
    delay = true; const refresh = g.calls.sla.at(-1)(); g.change({ ticket: ticket('B') }); await g.ui.settle();
    pending.resolve({ data: ticket('A', { description: 'retired SLA' }) }); await refresh; await g.ui.settle();
    assert.equal(flatten(g.ui.output).find(n => n.type === 'canvas').props.values.description, ''); g.ui.unmount();
});

test('late save and transfer resolution from retired inquiry do not update its parent', async () => {
    const pending = deferred(), f = await modalFixture({ update: () => pending.promise });
    f.click('עריכת פנייה'); const saving = f.click('שמור שינויים'); f.change({ ticket: ticket('B') }); await f.ui.settle();
    pending.resolve({ data: ticket('A') }); await saving; await f.ui.settle(); assert.deepEqual(f.calls.updated, []); f.ui.unmount();
    const acceptance = deferred();
    const g = await modalFixture({
        get: async id => ({ data: ticket(id, { activeTransferId: id === 'A' ? 'transfer-A' : null }) }),
        accept: () => acceptance.promise
    });
    const accepting = g.click('קבלת פנייה');
    g.change({ ticket: ticket('B') }); await g.ui.settle();
    acceptance.resolve({ data: { ticket: ticket('A', { activeTransferId: null }), transfer: { id: 'transfer-A' } } });
    await accepting; await g.ui.settle(); assert.deepEqual(g.calls.updated, []); g.ui.unmount();
});

test('transfer success only closes its live Send view; leaving that tab fences late completion', async () => {
    for (const leave of [false, true]) {
        const pending = deferred(), f = await modalFixture({
            transfer: () => pending.promise, get: async id => ({ data: ticket(id, { description: 'Synthetic inquiry', priority: 'LOW' }) })
        }); f.click('שליחת פנייה'); await f.ui.settle();
        const selection = () => flatten(f.ui.output).find(n => n.type === 'destination-fields').props.selection;
        selection().setEnvironmentId('env'); f.ui.render();
        selection().setSubEnvironmentId('sub'); f.ui.render();
        selection().setRoomId('dest'); await f.ui.settle();
        const reason = flatten(f.ui.output).find(n => n.type === 'input' && n.props.placeholder === 'הסיבה להעברת הפנייה'); reason.props.onChange({ target: { value: 'synthetic reason' } }); f.ui.render();
        const controls = flatten(f.ui.output).filter(n => n.type === 'button' && text(n) === 'שליחת הפנייה'); const transfer = controls.at(-1).props.onClick();
        if (leave) { f.click('הפנייה הנוכחית'); await f.ui.settle(); }
        pending.resolve({ data: { id: 'transfer' } }); await transfer; await f.ui.settle(); assert.equal(f.calls.transferred.length, leave ? 0 : 1); f.ui.unmount();
    }
});

test('current detail edit saves ordinary fields at the captured version without reintroducing retired customer email', async () => {
    const f = await modalFixture(); f.click('עריכת פנייה');
    const canvas = flatten(f.ui.output).find(n => n.type === 'canvas');
    canvas.props.onValueChange('phone', '0012345678'); f.ui.render();
    await f.click('שמור שינויים'); await f.ui.settle(); assert.equal(f.calls.update.length, 1); assert.equal(f.calls.update[0][0], 'A');
    assert.equal(f.calls.update[0][1].fieldValues.phone, '0012345678');
    assert.equal(Object.hasOwn(f.calls.update[0][1].fieldValues, 'customerEmail'), false);
    assert.equal(f.calls.update[0][2], 1); assert.equal(f.calls.updated.length, 1); f.ui.unmount();
});

test('server accepts absent email and strips caller-supplied email so automatic recipient cannot be overridden', () => {
    const { parseCreateTicket } = require(path.join(root, '../tamar-server/src/modules/tickets/validation/ticketValidation.js'));
    const request = { body: { roomId: '111111111111111111111111', subject: 'Synthetic inquiry', description: 'Synthetic details', fieldValues: { customerId: '123', customerName: 'Synthetic' } } };
    let error; parseCreateTicket(request, {}, value => { error = value; }); assert.equal(error, undefined); assert.equal(Object.hasOwn(request.ticketInput.fieldValues, 'customerEmail'), false);
    const { sanitizeFieldValues } = require(path.join(root, '../tamar-server/src/modules/tickets/domain/fieldValues.js'));
    for (const customerEmail of ['bad@@email', 'existing@example.test']) {
        assert.equal(Object.hasOwn(sanitizeFieldValues({ customerEmail }), 'customerEmail'), false);
    }
});

test('QA3 default creation sends no unconfigured location, even from a legacy draft', async () => {
    const f = await formFixture({ draft: { payload: { fields: { personalId: '1234567', customerName: 'Synthetic', phone: '050', location: 'legacy' } } } });
    await f.ui.output.publishInquiry(); await f.ui.settle();
    assert.equal(f.calls.created.length, 1);
    assert.equal(Object.hasOwn(f.calls.created[0].fieldValues, 'location'), false); f.ui.unmount();
});
test('QA3 explicitly configured required location is visible and blocks incomplete publication', async () => {
    const f = await formFixture({ fields: [{ id: 'location', name: 'מיקום', type: 'text', required: true }] }); f.fill();
    assert.equal(f.ui.output.dynamicFields.some(field => field.id === 'location'), true);
    await f.ui.output.publishInquiry(); await f.ui.settle(); assert.equal(f.calls.created.length, 0);
    f.ui.output.setField('location', 'אגף א'); f.ui.render();
    await f.ui.output.publishInquiry(); await f.ui.settle(); assert.equal(f.calls.created.length, 1);
    assert.equal(f.calls.created[0].fieldValues.location, 'אגף א'); f.ui.unmount();
});
test('QA3 typed configured location retains its array payload and validation', async () => {
    const f = await formFixture({ fields: [{ id: 'location', name: 'מיקום', type: 'checkboxes', required: true, options: ['א', 'ב'] }] }); f.fill();
    f.ui.output.setField('location', ['unknown']); f.ui.render(); await f.ui.output.publishInquiry(); await f.ui.settle();
    assert.equal(f.calls.created.length, 0);
    f.ui.output.setField('location', ['א', 'ב']); f.ui.render(); await f.ui.output.publishInquiry(); await f.ui.settle();
    assert.equal(f.calls.created.length, 1); assert.deepEqual(f.calls.created[0].fieldValues.location, ['א', 'ב']); f.ui.unmount();
});
test('QA3 configured dependent location honors applicability and empty mappings', async () => {
    const f = await formFixture({ fields: [{ id: 'zone', name: 'אזור', type: 'select', options: ['A','B'] }, { id: 'location', name: 'מיקום', type: 'select', options: ['a1'], required: true, parentId: 'zone', dependencyMap: { A: ['a1'], B: [] } }] }); f.fill();
    f.ui.output.setField('zone', 'A'); f.ui.render(); await f.ui.output.publishInquiry(); await f.ui.settle(); assert.equal(f.calls.created.length, 0);
    f.ui.output.setField('location', 'a1'); f.ui.render(); f.ui.output.setField('zone', 'B'); f.ui.render();
    await f.ui.output.publishInquiry(); await f.ui.settle(); assert.equal(f.calls.created.length, 1);
    assert.equal(Object.hasOwn(f.calls.created[0].fieldValues, 'location'), false); f.ui.unmount();
});

test('manual New Inquiry renders all four existing optional IT-Zi definitions empty without changing required counts', async () => {
    const baseline = await formFixture(), fields = managedFieldFixture(), f = await formFixture({ fields });
    assert.equal(f.ui.output.requiredTotal, baseline.ui.output.requiredTotal);
    assert.deepEqual(f.ui.output.dynamicFields.map(field => field.id), fields.map(field => field.id));
    for (const field of fields) { assert.equal(f.ui.output.fields[field.id], ''); assert.equal(field.required, false); }
    f.fill(); await f.ui.output.publishInquiry(); await f.ui.settle();
    assert.equal(f.calls.created.length, 1, 'Optional integration fields may all stay empty on manual publication');
    for (const field of fields) assert.equal(f.calls.created[0].fieldValues[field.id], '');
    assert.equal(Object.keys(f.calls.created[0].fieldValues).filter(id => id.startsWith('room-A-existing-')).length, 4);
    baseline.ui.unmount(); f.ui.unmount();
});

test('manual values use the existing managed IDs and survive scoped room draft switches without foreign fields', async () => {
    const a = managedFieldFixture('room-A'), b = managedFieldFixture('room-B');
    const f = await formFixture({ fieldsByRoom: { 'room-A': a, 'room-B': b }, persistDrafts: true });
    f.fill(); a.forEach((field, index) => f.ui.output.setField(field.id, `manual A ${index}`)); f.ui.render();
    await f.chooseDestination('room-B'); await f.ui.settle();
    assert.deepEqual(f.ui.output.dynamicFields.map(field => field.id), b.map(field => field.id));
    assert(a.every(field => !Object.hasOwn(f.ui.output.fields, field.id)));
    assert(b.every(field => f.ui.output.fields[field.id] === ''));
    f.ui.output.setField(b[0].id, 'manual B'); f.ui.render();
    await f.chooseDestination('room-A'); await f.ui.settle();
    a.forEach((field, index) => assert.equal(f.ui.output.fields[field.id], `manual A ${index}`));
    assert(b.every(field => !Object.hasOwn(f.ui.output.fields, field.id)));
    await f.ui.output.publishInquiry(); await f.ui.settle();
    assert.equal(f.calls.created.length, 1);
    a.forEach((field, index) => assert.equal(f.calls.created[0].fieldValues[field.id], `manual A ${index}`));
    assert(b.every(field => !Object.hasOwn(f.calls.created[0].fieldValues, field.id)));
    f.ui.unmount();
});

test('late managed settings from a retired room cannot replace the current room field definitions', async () => {
    const pending = deferred(), a = managedFieldFixture('room-A'), b = managedFieldFixture('room-B');
    const f = await formFixture({ settingsLoad: roomId => roomId === 'room-B' ? pending.promise : Promise.resolve({ settings: { fields: a, general: {} } }) });
    const change = f.chooseDestination('room-B');
    await f.ui.settle();
    assert.equal(f.ui.output.targetBlocked, true);
    assert.equal(f.ui.output.initialLoading, false);
    await f.chooseDestination('room-A'); await f.ui.settle();
    pending.resolve({ settings: { fields: b, general: {} } }); await change; await f.ui.settle();
    assert.deepEqual(f.ui.output.dynamicFields.map(field => field.id), a.map(field => field.id));
    assert(b.every(field => !Object.hasOwn(f.ui.output.fields, field.id))); f.ui.unmount();
});

test('manual detail edit permits managed values while keeping definition metadata out of the versioned Ticket update', async () => {
    const fields = managedFieldFixture();
    const layoutSettings = { fields, sections: [{ id: 'itzi', title: 'IT-Zi', fields: fields.map(field => ({ id: field.id, visible: true })) }] };
    const f = await modalFixture({ realLayout: true, layoutSettings, get: async id => ({ data: ticket(id, { fieldValues: { customerId: '123', phone: '050' } }) }) });
    let canvas = flatten(f.ui.output).find(node => node.type === 'canvas');
    assert.deepEqual(canvas.props.fields.filter(field => field.ownerIntegration === 'ITZI').map(field => field.id), fields.map(field => field.id));
    f.click('עריכת פנייה'); canvas = flatten(f.ui.output).find(node => node.type === 'canvas');
    for (const [index, field] of fields.entries()) {
        assert.equal(canvas.props.isFieldEditable(field), true);
        canvas.props.onValueChange(field.id, `manual detail ${index}`);
    }
    f.ui.render(); await f.click('שמור שינויים'); await f.ui.settle();
    assert.equal(f.calls.update.length, 1); assert.equal(f.calls.update[0][2], 1);
    fields.forEach((field, index) => assert.equal(f.calls.update[0][1].fieldValues[field.id], `manual detail ${index}`));
    assert.equal(Object.hasOwn(f.calls.update[0][1], 'fields'), false);
    assert(fields.every(field => field.cannotDelete && field.locked && field.required === false)); f.ui.unmount();
});
