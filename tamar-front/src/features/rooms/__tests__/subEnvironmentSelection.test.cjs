const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
const { transformSync } = require('esbuild');

const root = path.resolve(__dirname, '../../../..');
const environment = { id: 'env-a', name: 'ראשית' };
const parent = { id: 'sub-a', environmentId: environment.id, name: 'כללי' };
const room = { id: 'room-a', environmentId: environment.id, subEnvironmentId: parent.id, name: 'חדר ראשי' };

async function harness(overrides = {}) {
    const { buildHierarchyBreadcrumb } = await import('../services/hierarchyBreadcrumbModel.js');
    const modalRequests = [];
    let modalProps;
    let context = { level: 'sub_envs', selectedEnvironment: environment, selectedSubEnvironment: null,
        subEnvs: [parent], roomsList: [room], hierarchyStatus: 'ready', hierarchyError: '',
        canCreateRoomFor: () => false, setShowCreateModal: value => modalRequests.push(value),
        selectDirectoryRoom: id => { context = { ...context, previewRoomId: id }; }, ...overrides };
    let cursor = 0, effects = [], slots = [], dependencies = [];
    const fakeReact = { ...React,
        useState: initial => { const i = cursor++; if (!(i in slots)) slots[i] = initial;
            return [slots[i], value => { slots[i] = typeof value === 'function' ? value(slots[i]) : value; }]; },
        useMemo: fn => fn(),
        useEffect: (fn, deps) => { const i = cursor++; if (!dependencies[i] || deps.some((x, n) => x !== dependencies[i][n])) effects.push(fn); dependencies[i] = deps; }
    };
    const mocks = {
        react: fakeReact,
        '../../components/common/Icon.jsx': () => null,
        '../../features/theme/ThemeControl.jsx': () => null,
        '../../components/ui/index.js': { Badge: ({ children }) => React.createElement('span', null, children) },
        '../../features/rooms/hooks/useRoomHierarchy.js': { useRoomHierarchy: () => context },
        '../../features/rooms/services/hierarchyBreadcrumbModel.js': { buildHierarchyBreadcrumb },
        './CreateItemModal.jsx': props => { modalProps = props; return null; },
        './hierarchyResponsive.css': {},
        '../../features/rooms/components/EnvironmentEmailSettings.jsx': () => null,
        '../../features/rooms/components/EnvironmentOuSettings.jsx': () => null
    };
    const source = fs.readFileSync(path.join(root, 'src/pages/HierarchyPage/HierarchyPage.jsx'), 'utf8');
    const module = { exports: {} };
    new Function('require', 'module', 'exports', transformSync(source, { loader: 'jsx', format: 'cjs' }).code)(id => {
        assert.ok(Object.hasOwn(mocks, id), `Unexpected dependency ${id}`); return mocks[id];
    }, module, module.exports);
    const render = () => { cursor = 0; effects = []; let tree = module.exports.default({});
        if (effects.length) { effects.forEach(fn => fn()); cursor = 0; effects = []; tree = module.exports.default({}); }
        return { tree, html: renderToStaticMarkup(tree) }; };
    const findCard = (tree, id) => {
        if (!React.isValidElement(tree)) return null;
        if (tree.props.item?.id === id && tree.props.onSelect) return tree;
        return React.Children.toArray(tree.props.children).map(child => findCard(child, id)).find(Boolean);
    };
    const findAction = tree => {
        if (!React.isValidElement(tree)) return null;
        if (tree.props['data-testid'] === 'organization-create-action') return tree;
        return React.Children.toArray(tree.props.children).map(findAction).find(Boolean);
    };
    return { render, modalRequests, get modalProps() { return modalProps; },
        create: () => findAction(render().tree).props.onClick(),
        select: id => findCard(render().tree, id).props.onSelect(), patch: values => { context = { ...context, ...values }; } };
}
const currentPath = html => html.match(/data-testid="organization-context-path"[^>]*>([^<]*)</)[1];

for (const count of [1, 2]) test(`explicit directory with ${count} sub-environments starts neutral`, async () => {
    const h = await harness({ subEnvs: count === 1 ? [parent] : [parent, { ...parent, id: 'sub-b', name: 'אחרת' }] });
    const { html } = h.render();
    assert.equal(currentPath(html), 'ראשית');
    assert.match(html, /בחרו פריט כדי לראות פרטים/);
    assert.doesNotMatch(html, /ring-1 ring-\[var\(--color-primary\)\]/);
    assert.equal((html.match(/data-testid="organization-entity-card"/g) || []).length, count);
    assert.doesNotMatch(html, /תת־סביבה מסומנת/);
});

test('only explicit card selection updates breadcrumb, details and highlight; a fresh mount stays neutral', async () => {
    const h = await harness(); h.select(parent.id);
    const { html } = h.render();
    assert.equal(currentPath(html), 'ראשית / כללי');
    assert.match(html, /תת־סביבה מסומנת/);
    assert.match(html, /ring-1 ring-\[var\(--color-primary\)\]/);
    assert.doesNotMatch(html, /בחרו פריט כדי לראות פרטים/);
    assert.equal(currentPath((await harness()).render().html), 'ראשית');
});

test('switching environment clears pending selection and returning does not resurrect it', async () => {
    const h = await harness(); h.select(parent.id);
    h.patch({ selectedEnvironment: { id: 'env-b', name: 'שנייה' }, subEnvs: [{ ...parent, id: 'sub-b', environmentId: 'env-b' }] });
    assert.equal(currentPath(h.render().html), 'שנייה');
    h.patch({ selectedEnvironment: environment, subEnvs: [parent] });
    assert.equal(currentPath(h.render().html), 'ראשית');
});

test('Back from a room directory clears the pending sub-environment while retaining room behavior', async () => {
    const h = await harness(); h.select(parent.id);
    h.patch({ level: 'rooms', selectedSubEnvironment: parent, directoryRoomId: room.id });
    assert.equal(currentPath(h.render().html), 'ראשית / כללי');
    h.patch({ level: 'sub_envs', selectedSubEnvironment: null, directoryRoomId: null });
    assert.equal(currentPath(h.render().html), 'ראשית');
    assert.match(h.render().html, /בחרו פריט כדי לראות פרטים/);
});

test('room directory has no automatic preview from first room or persisted last room', async () => {
    const otherRoom = { ...room, id: 'room-b', name: 'חדר נוסף' };
    const h = await harness({ level: 'rooms', selectedSubEnvironment: parent, roomsList: [room, otherRoom], directoryRoomId: room.id });
    const { html } = h.render();
    assert.equal(currentPath(html), 'ראשית / כללי');
    assert.match(html, /בחרו פריט כדי לראות פרטים/);
    assert.doesNotMatch(html, /ring-1 ring-\[var\(--color-primary\)\]/);
    assert.doesNotMatch(html, /data-breadcrumb-segment="room"/);
    h.select(otherRoom.id);
    assert.equal(currentPath(h.render().html), 'ראשית / כללי');
    assert.doesNotMatch(h.render().html, /בחרו פריט כדי לראות פרטים/);
    assert.match(h.render().html, /ראשית \/ כללי \/ חדר נוסף/);
    assert.match(h.render().html, /ring-1 ring-\[var\(--color-primary\)\]/);
    h.patch({ previewRoomId: null });
    assert.match(h.render().html, /בחרו פריט כדי לראות פרטים/);
});

for (const level of ['sub_envs', 'rooms']) for (const authorized of [false, true]) {
    test(`${level} renders only its own authorized creation action (${authorized})`, async () => {
        const h = await harness({ level, canCreateSubEnvironment: authorized, canCreateRoomFor: () => authorized });
        const { html } = h.render();
        assert.equal(html.includes('data-testid="organization-create-action"'), authorized);
        assert.doesNotMatch(html, /data-testid="organization-create-sub-environment"/);
        assert.equal(html.includes('יצירת חדר חדש'), level === 'rooms' && authorized);
        assert.equal(html.includes('יצירת תת-סביבה'), level === 'sub_envs' && authorized);
        if (authorized) { h.create(); assert.equal(h.modalRequests.at(-1), level === 'rooms' ? 'room' : 'sub_env'); }
    });
}

test('directory switch updates creation action and uses explicit scope rather than highlighted room', async () => {
    const h = await harness({ canCreateSubEnvironment: true, canCreateRoomFor: () => true });
    h.create(); assert.equal(h.modalRequests.at(-1), 'sub_env');
    h.patch({ level: 'rooms', directoryRoomId: room.id });
    h.create(); assert.equal(h.modalRequests.at(-1), 'room');
    assert.equal(h.modalProps.currentSubEnvironment, null);
    assert.deepEqual(h.modalProps.subEnvironments, [parent]);
    h.patch({ selectedSubEnvironment: parent }); h.render();
    assert.equal(h.modalProps.currentSubEnvironment, parent);
    h.patch({ level: 'sub_envs', selectedSubEnvironment: null });
    h.create(); assert.equal(h.modalRequests.at(-1), 'sub_env');
});

test('room creation respects the filtered scope rather than permission in another parent', async () => {
    const other = { ...parent, id: 'sub-b' };
    const h = await harness({ level: 'rooms', selectedSubEnvironment: parent, subEnvs: [parent, other],
        canCreateSubEnvironment: true, canCreateRoomFor: candidate => candidate.id === other.id });
    assert.doesNotMatch(h.render().html, /data-testid="organization-create-action"/);
    assert.doesNotMatch(h.render().html, /data-testid="organization-create-sub-environment"/);
});
