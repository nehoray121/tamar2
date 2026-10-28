const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
const { transformSync } = require('esbuild');

const root = path.resolve(__dirname, '../../../..');
const backend = path.join(root, '../tamar-server/src');
const AnalyticsService = require(path.join(backend, 'modules/analytics/AnalyticsService.js'));

test('organization reload DTO retains stored descriptions for every hierarchy level', async (t) => {
    const systemId = '111111111111111111111111';
    const kinds = ['System', 'Environment', 'SubEnvironment', 'Room'];
    for (const [index, kind] of kinds.entries()) {
        const model = require(path.join(backend, `modules/organization/models/${kind}.js`));
        const rows = [
            { _id: `${index + 2}`.repeat(24), systemId, name: kind, description: `Stored ${kind} description`, isActive: true },
            { _id: `${index + 6}`.repeat(24), systemId, name: `${kind} legacy`, isActive: true }
        ];
        t.mock.method(model, 'find', (filter) => {
            assert.equal(filter.isActive, true);
            assert.equal(filter.archivedAt, null);
            return { lean: () => ({ exec: async () => rows }) };
        });
    }
    const result = await AnalyticsService.prototype.organizationData(
        { systemIds: [systemId] }, {}, { environments: [], subEnvironments: [], rooms: [] }
    );
    for (const [key, kind] of [['systems', 'System'], ['environments', 'Environment'], ['subEnvironments', 'SubEnvironment'], ['rooms', 'Room']]) {
        assert.equal(result[key][0].description, `Stored ${kind} description`);
        assert.equal(result[key][1].description, '');
    }
});

function loadOrganizationTab() {
    const source = fs.readFileSync(path.join(root, 'src/features/superAdmin/components/OrganizationTab.jsx'), 'utf8');
    const code = transformSync(source, { loader: 'jsx', format: 'cjs', target: 'node20' }).code;
    const module = { exports: {} };
    const mocks = {
        react: React,
        '../../../components/common/Icon.jsx': () => null,
        '../../../pages/HierarchyPage/CreateItemModal.jsx': { CreateItemFormPanel: () => null },
        '../../rooms/services/organizationHierarchyApi.js': { organizationHierarchyApi: {} },
        '../../rooms/components/EnvironmentEmailSettings.jsx': () => null,
        '../../rooms/components/EnvironmentOuSettings.jsx': () => null,
        './ItziEnvironmentSettings.jsx': () => null,
        './SuperAdminPrimitives.jsx': {
            Drawer: () => null,
            StatusBadge: ({ children }) => React.createElement('span', null, children),
            SuperAdminCard: ({ children }) => React.createElement('div', null, children),
            MetricCard: ({ title, value, subtitle }) => React.createElement('section', { 'data-metric': title },
                React.createElement('h3', null, title), React.createElement('strong', null, value),
                React.createElement('p', null, subtitle))
        }
    };
    new Function('module', 'exports', 'require', code)(module, module.exports, (id) => {
        assert.ok(Object.hasOwn(mocks, id), `Unexpected component dependency: ${id}`);
        return mocks[id];
    });
    return module.exports.default;
}

test('entity cards label loaded user rows and filter-wide tickets without claiming selected-entity totals', () => {
    const Component = loadOrganizationTab();
    for (const selectedId of ['new-empty', 'existing']) {
        const data = {
            organization: {
                systems: [{ id: 'system' }], selected: { id: selectedId },
                environments: [
                    { id: 'new-empty', name: 'New empty environment', description: 'Stored new description', isActive: true },
                    { id: 'existing', name: 'Existing environment', description: 'Stored existing description', isActive: true }
                ], subEnvironments: [], rooms: []
            },
            users: { rows: Array.from({ length: 100 }, (_, id) => ({ id })) },
            overview: { kpis: [{ id: 'open', value: 20 }] }
        };
        const html = renderToStaticMarkup(React.createElement(Component, { data }));
        assert.match(html, /משתמשים ברשימה שנטענה/);
        assert.match(html, /רשימה חלקית בטווח ההרשאה/);
        assert.match(html, /פניות פתוחות בטווח הסינון/);
        assert.match(html, /לפי הסינון בראש העמוד/);
        assert.doesNotMatch(html, /משתמשים משויכים|פניות פעילות/);
        assert.match(html, /<strong>100<\/strong>/);
        assert.match(html, /<strong>20<\/strong>/);
        assert.match(html, selectedId === 'new-empty' ? /Stored new description/ : /Stored existing description/);
    }
});
