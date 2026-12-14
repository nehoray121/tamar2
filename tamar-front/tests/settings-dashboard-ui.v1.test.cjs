'use strict';
// Source regression checks. The settings API and React hooks are isolated test
// doubles. No application server, network, database, or real user settings.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const Module = require('node:module');
const crypto = require('node:crypto');
const root = path.resolve(__dirname, '..');
const read = p => fs.readFileSync(path.join(root, p), 'utf8');
const localRequire = Module.createRequire(path.join(root, 'package.json'));
let compile, compilerIdentity;
for (const req of [localRequire, require]) {
    try { const e = req('esbuild'); compilerIdentity = 'esbuild@' + e.version; compile = (name, code) => e.transformSync(code, { sourcefile: name, loader: name.endsWith('.jsx') ? 'jsx' : 'js', format: 'cjs', jsx: 'transform', target: 'es2022' }).code; break; } catch {}
    try { const t = req('typescript'); compilerIdentity = 'typescript@' + t.version; compile = (name, code) => t.transpileModule(code, { fileName: name, compilerOptions: { jsx: t.JsxEmit.React, module: t.ModuleKind.CommonJS, target: t.ScriptTarget.ES2022, esModuleInterop: true, allowJs: true } }).outputText; break; } catch {}
}
if (!compile) throw new Error('An installed esbuild or TypeScript is required; no download is performed.');
console.log('SETTINGS UI TEST COMPILER: ' + compilerIdentity);
// Post-transform instrumentation must target the final module.exports object.
// Compilers may replace it; the original exports parameter is then a stale alias.
const PRIVATE_EDITOR_EXPORTS = 'module.exports.__test = { DependencyPreview, RuleCard };';
function executeCommonJs(name, code, dependencies = {}, extra = '') {
    const mod = { exports: {} };
    const req = id => {
        if (!Object.hasOwn(dependencies, id)) throw new Error('Unreviewed test dependency: ' + name + ' -> ' + id);
        return dependencies[id];
    };
    new vm.Script('(function(require,module,exports,window,crypto){\n' + code + '\n' + extra + '\n})', { filename: name })
        .runInThisContext()(req, mod, mod.exports, { setTimeout: () => 0, clearTimeout() {}, confirm: () => true, addEventListener() {}, removeEventListener() {} }, crypto.webcrypto);
    return mod.exports;
}
function load(name, dependencies = {}, extra = '') {
    return executeCommonJs(name, compile(name, read(name)), dependencies, extra);
}
const defs = load('src/features/settings/constants/settingsDefaults.js');
const legacySettingsFixture = () => ({ ...defs.createDefaultSettings(), fields: structuredClone(defs.legacyInquiryFields), sections: defs.createDefaultSections(defs.legacyInquiryFields) });
const policy = load('src/features/settings/utils/retiredSystemFields.js');
const detailLayout = load('src/features/inquiries/layout/inquiryDetailLayout.js', {
    '../../settings/constants/settingsDefaults.js': defs,
    '../domain/inquirySystemControls.js': load('src/features/inquiries/domain/inquirySystemControls.js')
});
const detailReadLayout = load('src/features/inquiries/layout/inquiryDetailReadLayout.js', {
    '../../settings/constants/settingsDefaults.js': defs,
    '../../settings/utils/retiredSystemFields.js': policy,
    './inquiryDetailLayout.js': detailLayout
});
const checkboxNotes = load('src/features/inquiries/domain/checkboxNotes.js');
const tableLayout = load('src/features/inquiries/layout/inquiryTableLayout.js', {
    '../domain/checkboxNotes.js': checkboxNotes,
    '../domain/inquirySystemControls.js': load('src/features/inquiries/domain/inquirySystemControls.js'),
    '../../settings/constants/settingsDefaults.js': defs,
    '../../settings/utils/retiredSystemFields.js': policy,
    '../../tickets/utils/ticketWorkflowStatus.js': load('src/features/tickets/utils/ticketWorkflowStatus.js'),
    // This suite exercises settings normalization, not intake value rendering.
    '../../itzi/domain/intakePresentation.js': { INTAKE_STATUS_LABELS: {} }
});
const repoPath = 'src/features/settings/services/settingsRepository.js';
function repository(api = {}) {
    return load(repoPath, {
        '../constants/settingsDefaults.js': defs,
        '../utils/retiredSystemFields.js': policy,
        '../../inquiries/layout/inquiryDetailLayout.js': detailLayout,
        '../../inquiries/layout/inquiryDetailReadLayout.js': detailReadLayout,
        '../../inquiries/layout/inquiryTableLayout.js': tableLayout,
        '../api/settingsApi.js': { settingsApi: api }
    });
}
const { normalizeSettings } = repository();
const clone = x => JSON.parse(JSON.stringify(x));
const field = (s, id) => s.fields.find(f => f.id === id);
function setup(mapping) {
    const s = legacySettingsFixture();
    field(s, 'neighborhood').dependencyMap = clone(mapping);
    return s;
}
const freeze = x => { if (x && typeof x === 'object' && !Object.isFrozen(x)) { Object.freeze(x); Object.values(x).forEach(freeze); } return x; };

for (const [name, mapping] of [
    ['replaced built-in city mapping', { 'תל אביב': ['הדר'], 'חיפה': ['יפו'] }],
    ['one removed mapping', { 'תל אביב': [], 'חיפה': ['הדר'] }],
    ['explicit fully empty mapping', {}],
    ['all parent rows cleared', { 'תל אביב': [], 'חיפה': [], 'ירושלים': [] }]
]) {
    test('normalization retains ' + name, () => {
        const s = setup(mapping), actual = field(normalizeSettings(s), 'neighborhood').dependencyMap;
        for (const key of field(s, 'city').options) assert.deepEqual(actual[key] || [], mapping[key] || []);
    });
    test('normalization is idempotent after ' + name, () => {
        const once = normalizeSettings(setup(mapping));
        assert.deepEqual(normalizeSettings(once), once);
    });
}
test('custom dependent fields survive normalization', () => {
    const s = setup({});
    s.fields.push({ id: 'field-select-parent', name: 'Parent', type: 'select', options: ['A', 'B'] });
    s.fields.push({ id: 'field-select-child', name: 'Child', type: 'multiselect', parentId: 'field-select-parent', options: ['X', 'Y'], dependencyMap: { A: ['Y'], B: ['X'] } });
    assert.deepEqual(field(normalizeSettings(s), 'field-select-child').dependencyMap, { A: ['Y'], B: ['X'] });
});
test('invalid and duplicate child options are removed without default refill', () => {
    const s = setup({ 'תל אביב': ['הדר', 'הדר', 'לא קיים'], 'unknown parent': ['יפו'] });
    const m = field(normalizeSettings(s), 'neighborhood').dependencyMap;
    assert.deepEqual(m['תל אביב'], ['הדר']); assert.equal(Object.hasOwn(m, 'unknown parent'), false);
});
test('non-array row is treated as empty rather than default data', () => {
    assert.deepEqual(field(normalizeSettings(setup({ 'תל אביב': 'יפו' })), 'neighborhood').dependencyMap['תל אביב'], []);
});
test('parent option labels do not pollute object prototypes', () => {
    const s = setup({});
    field(s, 'city').options = ['__proto__', 'constructor'];
    field(s, 'neighborhood').dependencyMap = JSON.parse('{"__proto__":["יפו"],"constructor":["הדר"]}');
    const result = field(normalizeSettings(s), 'neighborhood').dependencyMap;
    assert.equal(Object.getPrototypeOf(result), Object.prototype);
    assert.deepEqual(result.__proto__, ['יפו']); assert.deepEqual(result.constructor, ['הדר']);
});
test('missing legacy map retains defaults for the unchanged built-in parent', () => {
    const s = legacySettingsFixture(); const expected = clone(field(s, 'neighborhood').dependencyMap);
    delete field(s, 'neighborhood').dependencyMap;
    const map = field(normalizeSettings(s), 'neighborhood').dependencyMap;
    for (const [k, v] of Object.entries(expected)) assert.deepEqual(map[k], v);
});
test('changing parent without a map cannot borrow the former parent defaults', () => {
    const s = legacySettingsFixture();
    s.fields.push({ id: 'other-parent', name: 'Other', type: 'select', options: ['תל אביב'] });
    field(s, 'neighborhood').parentId = 'other-parent'; delete field(s, 'neighborhood').dependencyMap;
    assert.deepEqual(field(normalizeSettings(s), 'neighborhood').dependencyMap['תל אביב'], []);
});
for (const id of ['city', 'neighborhood']) test('removing the final option in ' + id + ' stays empty', () => {
    const s = legacySettingsFixture(); field(s, id).options = [];
    assert.deepEqual(field(normalizeSettings(s), id).options, []);
});
test('unlinking preserves child options without restoring the relationship', () => {
    const s = setup({}); const n = field(s, 'neighborhood'); const options = clone(n.options);
    n.parentId = undefined;
    const after = field(normalizeSettings(s), 'neighborhood');
    assert.equal(after.parentId, undefined); assert.deepEqual(after.options, options); assert.deepEqual(after.dependencyMap, {});
});
test('normalization is nonmutating and does not alias mapping arrays', () => {
    const s = setup({ 'תל אביב': ['הדר'] }), before = clone(s); freeze(s);
    const n = normalizeSettings(s); assert.deepEqual(s, before);
    field(n, 'neighborhood').dependencyMap['תל אביב'].push('יפו'); assert.deepEqual(s, before);
});
test('retired handler and its links stay removed, same-name custom field survives', () => {
    const s = setup({});
    s.fields.push({ id: 'handler', name: 'גורם מטפל', type: 'select', options: ['A'] }, { id: 'field-select-manual', name: 'גורם מטפל', type: 'select', options: ['A'] });
    field(s, 'neighborhood').parentId = 'handler';
    const n = normalizeSettings(s);
    assert.equal(field(n, 'handler'), undefined); assert.ok(field(n, 'field-select-manual')); assert.equal(field(n, 'neighborhood').parentId, undefined);
});
test('normalization leaves room SLA policy and unrelated general settings intact', () => {
    const s = setup({ 'תל אביב': ['הדר'] });
    s.slaPolicy = { mode: 'date', marker: 'keep', baseline: '08:00' }; s.general.userAssignmentEnabled = false;
    const n = normalizeSettings(s); assert.deepEqual(n.slaPolicy, s.slaPolicy); assert.equal(n.general.userAssignmentEnabled, false);
});
test('save then load preserves edits through both repository normalization passes', async () => {
    let persisted, savedRoom, sentVersion;
    const { settingsRepository: r } = repository({
        async saveRoomSettings(id, value, version) { savedRoom = id; sentVersion = version; persisted = clone(value); return { data: { value: clone(persisted), version: version + 1 } }; },
        async getRoomSettings(id) { assert.equal(id, savedRoom); return { data: { value: clone(persisted), version: sentVersion + 1 } }; }
    });
    const s = setup({ 'תל אביב': ['הדר'], 'חיפה': [] });
    const saved = await r.save('room-A', s, 13); const reloaded = await r.load('room-A');
    assert.equal(saved.version, 14); assert.equal(sentVersion, 13);
    for (const v of [saved.settings, reloaded.settings, persisted]) {
        assert.deepEqual(field(v, 'neighborhood').dependencyMap['תל אביב'], ['הדר']);
        assert.deepEqual(field(v, 'neighborhood').dependencyMap['חיפה'], []);
    }
});
test('save failures remain failures; no false saved response', async () => {
    const { settingsRepository: r } = repository({ async saveRoomSettings() { throw new Error('VERSION_CONFLICT'); } });
    await assert.rejects(r.save('room-A', setup({}), 3), /VERSION_CONFLICT/);
});
test('settings API preserves room path and optimistic concurrency header', async () => {
    let got;
    const api = load('src/features/settings/api/settingsApi.js', { '../../tickets/boards/api/authenticatedHttpClient.js': { authenticatedHttpClient() {}, getRequestContextVersion: () => 0 } }).createSettingsApi((...args) => { got = args; });
    await api.saveRoomSettings('room/A', { marker: 1 }, 7);
    assert.equal(got[0], '/api/settings/rooms/room%2FA'); assert.equal(got[1].method, 'PUT'); assert.equal(got[1].headers['If-Match'], '"7"');
});
test('serial autosave keeps the newer mapping and updated version', async () => {
    const { createLatestSettingsSaveQueue } = load('src/features/settings/services/settingsSaveQueue.js');
    let unblock; const received = [], committed = [];
    const q = createLatestSettingsSaveQueue({ initialVersion: 1, save: async (settings, version) => { received.push({ settings, version }); if (received.length === 1) await new Promise(resolve => { unblock = resolve; }); return { settings, version: version + 1 }; }, reload: async () => { throw Error('unexpected'); }, onSaved: x => committed.push(x) });
    q.enqueue(setup({ 'תל אביב': ['יפו'] }), 1);
    q.markRevision(2); q.enqueue(setup({ 'תל אביב': ['הדר'] }), 2); unblock(); await q.whenIdle();
    assert.deepEqual(received.map(x => x.version), [1, 2]); assert.equal(committed.length, 1);
    assert.deepEqual(field(committed[0].settings, 'neighborhood').dependencyMap['תל אביב'], ['הדר']);
});

function hooks() {
    let states = [], deps = [], idx = 0, effects = [], changed = false;
    const h = { React: {
        createElement(type, props, ...children) { return { type, props: { ...(props || {}), children } }; },
        useState(initial) { const i = idx++; if (!(i in states)) states[i] = typeof initial === 'function' ? initial() : initial; return [states[i], v => { const next = typeof v === 'function' ? v(states[i]) : v; if (!Object.is(next, states[i])) changed = true; states[i] = next; }]; },
        useRef(value) { const [r] = h.React.useState(() => ({ current: value })); return r; },
        useMemo(fn) { idx++; return fn(); },
        useCallback(fn) { idx++; return fn; },
        useEffect(fn, d) { const i = idx++; if (!deps[i] || d.some((v, j) => !Object.is(v, deps[i][j]))) { deps[i] = d; effects.push(fn); } },
        useId() { return 'test-select-id'; }
    }, render(fn, props) { let node; for (let pass = 0; pass < 25; pass++) { idx = 0; effects = []; changed = false; node = fn(props); const list = effects; effects = []; list.forEach(effect => effect()); if (!changed) return node; } throw new Error('Hook effects did not settle'); } };
    h.React.useLayoutEffect = h.React.useEffect;
    return h;
}
const flatten = node => !node || typeof node !== 'object' ? [] : [node, ...(node.props?.children || []).flat(Infinity).flatMap(flatten)];
const textOf = node => Array.isArray(node) ? node.map(textOf).join('') : node && typeof node === 'object' ? textOf(node.props?.children || []) : String(node ?? '');
const draftService = load('src/features/settings/services/fieldEditorDraft.js', { '../constants/settingsDefaults.js': defs });
function centralModules(h) {
    const react = h.React, icon = { __esModule: true, default() {} };
    const dialog = load('src/features/settings/components/FieldEditorDialog.jsx', {
        react, 'react-dom': { createPortal: node => node },
        '../../../components/ui/DesignPrimitives.jsx': { Modal() {} }
    });
    const optionTiles = load('src/features/settings/components/FieldOptionTiles.jsx', {
        react, '../../../components/common/Icon.jsx': icon, './FieldEditorDialog.jsx': dialog
    });
    const settingHelp = { __esModule: true, default: function SettingHelp() {} };
    const dependencies = load('src/features/inquiries/domain/fieldDependencies.js');
    const requiredness = load('src/features/inquiries/domain/dependentRequiredness.js', { './fieldDependencies.js': dependencies });
    const typed = load('src/features/inquiries/domain/typedFieldValues.js', { './checkboxNotes.js': checkboxNotes });
    const formFields = load('src/features/inquiries/domain/inquiryFormFields.js', {
        '../../settings/constants/settingsDefaults.js': defs,
        '../../settings/utils/retiredSystemFields.js': load('src/features/settings/utils/retiredSystemFields.js'),
        './typedFieldValues.js': typed, './fieldDependencies.js': dependencies, './dependentRequiredness.js': requiredness
    });
    const creationLayout = load('src/features/inquiries/layout/inquiryCreationLayout.js', {
        '../domain/inquiryFormFields.js': formFields, './inquiryLayout.js': load('src/features/inquiries/layout/inquiryLayout.js')
    });
    const roomSelect = load('src/features/inquiries/components/RoomFieldSelect.jsx', { react, 'react-dom': { createPortal: node => node }, '../../../components/common/Icon.jsx': icon });
    const checkbox = load('src/features/inquiries/components/CheckboxGroup.jsx', { react, '../domain/typedFieldValues.js': typed,
        '../domain/checkboxNotes.js': checkboxNotes, './RoomFieldSelect.jsx': roomSelect });
    const room = load('src/features/inquiries/components/RoomFieldsCard.jsx', {
        react, 'react-router-dom': { Link: 'a' }, '../../../app/routing/tamarNavigation.js': load('src/app/routing/tamarNavigation.js'), './CheckboxGroup.jsx': checkbox, '../domain/fieldDependencies.js': dependencies,
        '../domain/dependentRequiredness.js': requiredness, '../../../components/common/Icon.jsx': icon, './RoomFieldSelect.jsx': roomSelect,
        '../layout/inquiryCreationLayout.js': creationLayout, './TimePicker.jsx': { __esModule: true, default: () => null }
    });
    const dependency = load('src/features/settings/components/FieldDependencyEditor.jsx', {
        react, '../../../components/common/Icon.jsx': icon,
        './SettingHelp.jsx': settingHelp,
        '../../inquiries/components/RoomFieldsCard.jsx': room,
        '../../inquiries/domain/fieldDependencies.js': dependencies,
        '../services/fieldEditorDraft.js': draftService, '../styles/fieldDependencyEditor.css': {}
    }, PRIVATE_EDITOR_EXPORTS);
    const central = load('src/features/settings/components/CentralFieldEditor.jsx', {
        react, '../../../components/common/Icon.jsx': icon, './FieldDependencyEditor.jsx': dependency,
        './SettingHelp.jsx': settingHelp,
        '../services/fieldEditorDraft.js': draftService, '../constants/settingsDefaults.js': defs,
        './FieldOptionTiles.jsx': optionTiles, '../styles/centralFieldEditor.css': {},
        './CheckboxNotesSettings.jsx': { __esModule: true, default: () => null }
    });
    return { central, dependency, dialog, settingHelp };
}
function pageEnv() {
    const h = hooks(), editorHooks = hooks(), { central, dependency, dialog, settingHelp } = centralModules(editorHooks);
    let settings = legacySettingsFixture(), room = { backendId: 'room-A', name: 'A' }, writes = 0;
    const navigation = load('src/features/settings/services/settingsNavigationGuard.js');
    const draftHook = load('src/features/settings/hooks/useFieldEditorDraft.js', { react: h.React, '../services/fieldEditorDraft.js': draftService, '../services/settingsNavigationGuard.js': navigation,
        '../../drafts/useLocalFormDraft.js': { __esModule: true, default: () => ({ write: () => true, clear() {}, token() {}, blocked: false }) } });
    const autosaveGuard = load('src/features/settings/hooks/useSettingsAutosaveGuard.js', { react: h.React });
    const portalMenu = load('src/components/common/PortalMenu.jsx', {
        react: h.React, 'react-dom': { createPortal: node => node }
    });
    const deps = { react: h.React,
        '../../features/drafts/DraftRecoveryNotice.jsx': { __esModule: true, default() {} },
        '../../components/common/useAppDialog.js': { __esModule: true, default: () => async () => true },
        '../../features/sla/SlaSettingsCard.jsx': { __esModule: true, default() {} },
        '../../features/settings/components/InquiryCreationLayoutEditor.jsx': { __esModule: true, default() {} },
        '../../features/settings/components/SubmissionGuidelinesSettings.jsx': { __esModule: true, default() {} },
        '../../features/settings/components/SettingHelp.jsx': settingHelp,
        '../../components/common/Icon.jsx': { __esModule: true, default() {} },
        '../../components/common/PortalMenu.jsx': portalMenu,
        '../../components/common/PageLoadingState.jsx': { PageErrorState() {}, PageLoadingState() {} },
        '../../features/settings/hooks/useRoomSettings.js': { useRoomSettings: () => ({ settings, setSettings: v => { settings = typeof v === 'function' ? v(settings) : v; writes++; }, loaded: true, saveStatus: 'saved', hasUnsavedSettings: () => false,
            commitFieldDraft: async (base, value, id) => { settings = draftService.mergeFieldDraft(base, value, settings, id); writes++; return settings; } }) },
        '../../features/settings/components/CentralFieldEditor.jsx': central,
        '../../features/settings/components/FieldEditorDialog.jsx': dialog,
        '../../features/settings/hooks/useFieldEditorDraft.js': draftHook,
        '../../features/settings/hooks/useSettingsAutosaveGuard.js': autosaveGuard,
        '../../features/settings/styles/settingsFieldEditor.v4ao.css': {}, './generalSettings.css': {},
        '../../features/settings/components/InquiryLayoutBuilder.jsx': { __esModule: true, default() {} },
        // Peripheral to field-editor regressions; customer-email behavior is
        // intentionally outside this suite and no preview API is exercised.
        '../../features/settings/components/CustomerEmailPreview.jsx': { __esModule: true, default() {} },
        '../../store/session.store.js': { useSessionStore: selector => selector({ selectedRoom: room }) },
        '../../features/settings/constants/settingsDefaults.js': defs,
        '../../features/tickets/services/notificationSoundService.js': { closeSoundOptions: [], notificationSoundService: {} }
    };
    const m = load('src/pages/SettingsPage/SettingsPage.jsx', deps, 'module.exports.__test = { EmptyState, ActiveFieldsPanel, TemplatePanel };');
    return { h, m, central, dependency, editorHooks, render: () => h.render(m.default), get settings() { return settings; }, get writes() { return writes; }, setRoom: r => { room = r; } };
}
const findComponent = (n, name) => flatten(n).find(x => typeof x.type === 'function' && x.type.name === name);
const editorNode = e => findComponent(e.render(), 'CentralFieldEditor');
test('first settings visit has no automatically selected field or save', () => {
    const e = pageEnv(); const tree = e.render();
    assert.equal(findComponent(tree, 'CentralFieldEditor').props.editor.field, null);
    assert.equal(findComponent(tree, 'ActiveFieldsPanel').props.selectedId, null);
    assert.equal(e.writes, 0);
});
test('empty editor contains the requested exact caption and dashed-state wrapper', () => {
    const e = pageEnv(), tree = e.editorHooks.render(e.central.default, editorNode(e).props);
    assert.equal(tree.props.className, 'tamar-settings-editor-empty-v1');
    assert.equal(textOf(flatten(tree).find(node => node.type === 'h3')), 'בחר תבנית');
    assert.equal(tree.props.role, 'status');
    assert.equal(flatten(tree).filter(node => node.type === 'button').length, 0);
});
test('selecting an existing field opens it without editing settings', () => {
    const e = pageEnv(); findComponent(e.render(), 'ActiveFieldsPanel').props.onSelect(field(e.settings, 'neighborhood'));
    assert.equal(editorNode(e).props.editor.field.id, 'neighborhood'); assert.equal(editorNode(e).props.editor.mode, 'edit'); assert.equal(editorNode(e).props.editor.canSave, false); assert.equal(e.writes, 0);
});
test('creating a field through a template saves the new field and resets the creation draft', async () => {
    const e = pageEnv(), before = clone(e.settings);
    findComponent(e.render(), 'TemplatePanel').props.onCreate({ type: 'text', name: 'טקסט קצר', example: 'טקסט' });
    const editor = editorNode(e).props.editor;
    assert.equal(editor.mode, 'create'); assert.match(editor.field.id, /^draft-/); assert.equal(editor.templateType, 'text');
    assert.equal(findComponent(e.render(), 'ActiveFieldsPanel').props.selectedId, null);
    assert.deepEqual(e.settings, before); assert.equal(e.writes, 0);
    assert.equal(await editor.save(), true);
    assert.equal(e.settings.fields.length, before.fields.length + 1); assert.equal(e.writes, 1);
    assert.match(e.settings.fields.at(-1).id, /^field-text-/);
    assert.equal(editorNode(e).props.editor.field, null);
    assert.equal(editorNode(e).props.editor.mode, null);
    assert.equal(editorNode(e).props.editor.templateType, null);
    assert.equal(editorNode(e).props.editor.dirty, false);
    assert.equal(findComponent(e.render(), 'ActiveFieldsPanel').props.selectedId, null);
    assert.deepEqual(e.settings.fields.slice(0, before.fields.length), before.fields);
});
test('switching rooms resets selection without changing fields', () => {
    const e = pageEnv(); findComponent(e.render(), 'ActiveFieldsPanel').props.onSelect(field(e.settings, 'neighborhood')); e.render();
    e.setRoom({ backendId: 'room-B', name: 'B' }); e.render();
    assert.equal(editorNode(e).props.editor.field, null); assert.equal(e.writes, 0);
});
test('delete selected field returns to empty editor and preserves other fields', async () => {
    const e = pageEnv(); const n = field(e.settings, 'neighborhood'); findComponent(e.render(), 'ActiveFieldsPanel').props.onSelect(n);
    const otherFields = clone(e.settings.fields.filter(item => item.id !== n.id));
    await editorNode(e).props.onDelete(n);
    assert.equal(editorNode(e).props.editor.field, null); assert.equal(field(e.settings, 'neighborhood'), undefined);
    assert.deepEqual(e.settings.fields, otherFields); assert.equal(e.writes, 1);
});
test('editor key is stable across saves but distinct across field selections', async () => {
    const e = pageEnv(); const initial = editorNode(e).props.key;
    findComponent(e.render(), 'ActiveFieldsPanel').props.onSelect(field(e.settings, 'neighborhood'));
    const one = editorNode(e).props.key;
    assert.notEqual(one, initial);
    const editor = editorNode(e).props.editor; editor.change({ ...editor.field, name: 'Updated field' });
    await editorNode(e).props.editor.save(); assert.equal(editorNode(e).props.key, one); assert.equal(e.writes, 1);
    findComponent(e.render(), 'ActiveFieldsPanel').props.onSelect(field(e.settings, 'city'));
    assert.notEqual(editorNode(e).props.key, one);
});
test('dependency add/remove events preserve the currently chosen parent and other rows', () => {
    const e = pageEnv(); let current = clone(field(e.settings, 'neighborhood'));
    const value = field(e.settings, 'city').options[1];
    const p = { parent: field(e.settings, 'city'), value, onChange: v => { current = v; } };
    const render = () => e.editorHooks.render(e.dependency.__test.RuleCard, { ...p, field: current });
    let tree = render();
    const parent = field(e.settings, 'city').options[1]; const otherRows = clone(current.dependencyMap);
    flatten(tree).find(node => node.type === 'button').props.onClick(); tree = render();
    const candidate = current.options.find(x => !(current.dependencyMap[parent] || []).includes(x));
    const choice = n => flatten(n).find(node => node.type === 'label' && textOf(node) === candidate);
    flatten(choice(tree)).find(node => node.type === 'input').props.onChange(); assert.ok(current.dependencyMap[parent].includes(candidate));
    tree = render(); assert.equal(flatten(tree).find(node => node.type === 'button').props['aria-expanded'], true);
    flatten(choice(tree)).find(node => node.type === 'input').props.onChange();
    assert.equal(current.dependencyMap[parent].includes(candidate), false);
    for (const key of Object.keys(otherRows)) if (key !== parent) assert.deepEqual(current.dependencyMap[key], otherRows[key]);
    assert.equal(current.parentId, 'city');
});
test('reselecting same parent does not erase the mapping', () => {
    const e = pageEnv(); const f = field(e.settings, 'neighborhood'); let changes = 0, changed;
    const before = clone(f);
    const t = e.editorHooks.render(e.dependency.default, { field: f, dependent: true, fields: e.settings.fields, onChange(value) { changes++; changed = value; } });
    flatten(t).find(n => n.type === 'select').props.onChange({ target: { value: f.parentId } });
    assert.equal(changes, 0);
    assert.deepEqual(f, before);
    flatten(t).find(n => n.type === 'select').props.onChange({ target: { value: '' } });
    assert.equal(changes, 1); assert.equal(changed.parentId, undefined);
    assert.deepEqual(changed.dependencyMap, {}); assert.deepEqual(changed.options, before.options);
});

function toolbar() {
    const h = hooks(); const sla = load('src/features/sla/SlaControls.jsx', { '../../components/common/Icon.jsx': { __esModule: true, default() {} }, react: h.React, './slaPresentation.js': load('src/features/sla/slaPresentation.js'), './sla.css': {} });
    const excel = load('src/components/ui/ExcelButton.jsx', { react: h.React, './excelButton.css': {} });
    const component = load('src/features/dashboard/components/DashboardFilterToolbar.jsx', { react: h.React, '../../../components/common/TamarIcon.jsx': { __esModule: true, default: () => null }, '../../sla/SlaControls.jsx': sla, '../../../components/ui/ExcelButton.jsx': excel, './dashboardFilterToolbar.css': {} }).default;
    let filters = { category: 'period', grouping: 'monthly', dateFrom: '', dateTo: '', slaStatus: 'all', sortOrder: 'desc', preserve: 99 }, exports = 0;
    const expand = n => { if (n == null || typeof n !== 'object') return n; if (typeof n.type === 'function') return expand(n.type(n.props)); return { ...n, props: { ...n.props, children: (n.props.children || []).flat(Infinity).map(expand) } }; };
    return { tree: () => expand(h.render(component, { isExpanded: true, filters, setFilters: f => { filters = f(filters); }, categoryOptions: [{ value: 'period', label: 'תקופה' }, { value: 'priority', label: 'רמת דחיפות' }], sortOptions: [{ value: 'desc', label: 'מהגבוה לנמוך' }], onExport() { exports++; } })), get filters() { return filters; }, get exports() { return exports; } };
}
test('expanded toolbar preserves all seven controls and the SLA filter', () => {
    const t = toolbar().tree(); const row = flatten(t).find(n => n.props.className === 'tamar-period-toolbar-v1__row'); assert.equal(row.props.children.length, 7);
    assert.equal(flatten(t).filter(n => n.type === 'input' && n.props.type === 'date').length, 2);
    assert.equal(flatten(t).filter(n => n.type === 'select').length, 3);
});
test('period buttons expose current pressed state and only change grouping', () => {
    const e = toolbar(); const t = e.tree(); const bs = flatten(t).filter(n => n.type === 'button' && n.props['aria-pressed'] !== undefined);
    assert.equal(bs.length, 3); assert.equal(bs.filter(n => n.props['aria-pressed']).length, 1);
    bs[0].props.onClick(); assert.equal(e.filters.grouping, 'daily'); assert.equal(e.filters.preserve, 99); assert.equal(e.filters.slaStatus, 'all');
});
for (const [label, key, value] of [['מתאריך', 'dateFrom', '2026-09-01'], ['עד', 'dateTo', '2026-09-15'], ['קטגוריה', 'category', 'priority'], ['מיון', 'sortOrder', 'asc']]) test('toolbar updates ' + key + ' without clearing other filters', () => {
    const e = toolbar(); const n = flatten(e.tree()).find(n => n.props['aria-label'] === label && ['input', 'select'].includes(n.type)); assert.ok(n);
    n.props.onChange({ target: { value } }); assert.equal(e.filters[key], value); assert.equal(e.filters.preserve, 99); assert.equal(n.props.onInput, undefined);
});
test('toolbar SLA choices and handler remain from the shared SLA component', () => {
    const e = toolbar(); const t = e.tree(); const label = flatten(t).find(n => n.props.className === 'tamar-sla-filter');
    const n = flatten(label).find(n => n.type === 'select'); assert.ok(n); assert.ok(flatten(n).filter(x => x.type === 'option').length >= 5);
    n.props.onChange({ target: { value: 'breached' } }); assert.equal(e.filters.slaStatus, 'breached'); assert.equal(e.filters.category, 'period');
});
test('export button invokes only the existing callback', async () => {
    const e = toolbar(); await flatten(e.tree()).find(n => n.type === 'button' && n.props['aria-label'] === 'הורדת הנתונים ל־Excel').props.onClick(); assert.equal(e.exports, 1); assert.equal(e.filters.preserve, 99);
});
test('new toolbar stylesheet is scoped and controls share 40px geometry', () => {
    const css = localRequire('postcss').parse(read('src/features/dashboard/components/dashboardFilterToolbar.css'));
    const rules = []; css.walkRules(rule => rules.push(rule));
    for (const rule of rules) for (const selector of rule.selectors) {
        assert.ok(selector.startsWith('.tamar-period-toolbar-v1') || selector.startsWith('.dashboard-filter-toolbar-v4a.tamar-period-toolbar-v1'), `Unscoped toolbar rule: ${selector}`);
    }
    const controls = rules.find(rule => rule.selectors.includes('.tamar-period-toolbar-v1 .tamar-sla-filter'));
    const declarations = Object.fromEntries(controls.nodes.map(node => [node.prop, node.value]));
    assert.equal(declarations.height, '40px'); assert.equal(declarations['min-height'], '40px');
    assert.equal(declarations['min-width'], '0'); assert.equal(declarations['flex-wrap'], 'nowrap');
    const row = rules.find(rule => rule.selector === '.tamar-period-toolbar-v1__row');
    assert.equal(row.nodes.find(node => node.prop === 'display').value, 'grid');
    assert.ok(rules.some(rule => rule.selector.includes(':focus-within')));
    const queries = []; css.walkAtRules('container', query => queries.push(query));
    assert.equal(queries.length, 3); assert.ok(queries.every(query => query.params.startsWith('tamar-period-toolbar ')));
    assert.ok(queries.every(query => query.nodes.some(rule => rule.selector === '.tamar-period-toolbar-v1__row' && rule.nodes.some(node => node.prop === 'grid-template-columns'))));
});
test('empty editor is dashed without touching the current field footer', () => {
    const css = read('src/features/settings/styles/settingsFieldEditor.v4ao.css'); assert.match(css, /\.tamar-settings-editor-empty-v1\s*>\s*div\s*\{[^}]*border-style:\s*dashed/s);
    const e = pageEnv();
    const render = () => e.editorHooks.render(e.central.default, editorNode(e).props);
    assert.equal(flatten(render()).filter(node => node.type === 'footer' || node.type === 'button').length, 0);
    findComponent(e.render(), 'ActiveFieldsPanel').props.onSelect(field(e.settings, 'city'));
    const edit = flatten(render()).find(node => node.type === 'footer'); assert.ok(edit);
    assert.ok(textOf(edit).includes('מחיקת שדה')); assert.ok(textOf(edit).includes('שמירה')); assert.ok(!textOf(edit).includes('ביטול יצירת שדה'));
    assert.equal(flatten(edit).find(node => node.type === 'button' && textOf(node) === 'שמירה').props.disabled, true);
    findComponent(e.render(), 'TemplatePanel').props.onCreate({ type: 'text', name: 'טקסט קצר' });
    const create = flatten(render()).find(node => node.type === 'footer');
    assert.ok(textOf(create).includes('ביטול יצירת שדה')); assert.ok(!textOf(create).includes('מחיקת שדה'));
    assert.equal(flatten(create).find(node => node.type === 'button' && textOf(node) === 'שמירה').props.disabled, false);
    editorNode(e).props.onDelete(editorNode(e).props.editor.field);
    assert.equal(flatten(render()).filter(node => node.type === 'footer' || node.type === 'button').length, 0); assert.equal(e.writes, 0);
});
test('unlinked built-in field remains unlinked after JSON save and reload', () => {
    const s = setup({}); delete field(s, 'neighborhood').parentId;
    const once = normalizeSettings(s);
    const wire = JSON.parse(JSON.stringify(once));
    const loaded = normalizeSettings(wire);
    assert.equal(field(loaded, 'neighborhood').parentId, undefined);
    assert.deepEqual(field(loaded, 'neighborhood').dependencyMap, {});
    assert.deepEqual(field(loaded, 'neighborhood').options, field(s, 'neighborhood').options);
});
test('saving settings does not create a default parent for an unrelated field', () => {
    const s = legacySettingsFixture();
    s.fields.push({ id: 'field-select-independent', name: 'בחירה', type: 'select', options: ['א', 'ב'] });
    const n = normalizeSettings(JSON.parse(JSON.stringify(normalizeSettings(s))));
    assert.equal(field(n, 'field-select-independent').parentId, undefined);
    assert.deepEqual(field(n, 'field-select-independent').options, ['א', 'ב']);
});

// Test the loader contract directly as well as through the active real compiler.
// These fixtures model CommonJS exports ownership; they do not replace UI assertions.
for (const [label, finish] of [
    ['replaced module.exports', 'module.exports = { default: SettingsPage };'],
    ['retained exports alias', 'exports.default = SettingsPage;']
]) test('private editor export instrumentation handles ' + label, () => {
    const code = 'function SettingsPage() { return "page"; }\n' +
        'function DependencyPreview() { return "preview"; }\n' +
        'function RuleCard() { return "rule"; }\n' + finish;
    const loaded = executeCommonJs('test-only-commonjs-fixture.cjs', code, {}, PRIVATE_EDITOR_EXPORTS);
    assert.equal(loaded.default(), 'page');
    assert.equal(loaded.__test.DependencyPreview(), 'preview');
    assert.equal(loaded.__test.RuleCard(), 'rule');
});
test('active compiler preserves default and exposes the actual private settings editors', () => {
    const e = pageEnv();
    assert.equal(typeof e.m.default, 'function', compilerIdentity);
    for (const key of ['DependencyPreview', 'RuleCard']) {
        assert.equal(typeof e.dependency.__test?.[key], 'function', compilerIdentity + ': ' + key);
    }
    assert.equal(editorNode(e).type, e.central.default);
    for (const dependency of ['node:fs', './unreviewed.jsx', './unreviewed.css']) {
        assert.throws(() => executeCommonJs('unknown-dependency.cjs', `require(${JSON.stringify(dependency)})`), /Unreviewed test dependency/);
    }
});
