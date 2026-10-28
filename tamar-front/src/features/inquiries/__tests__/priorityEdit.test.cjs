'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const path = require('node:path'), vm = require('node:vm'), fs = require('node:fs');
const React = require('react'), { renderToStaticMarkup } = require('react-dom/server');
const { transformSync } = require('esbuild');
const { TICKET_PRIORITY_VALUES } = require('../../../../../tamar-server/src/modules/tickets/domain/constants.js');
const flatten = node => React.isValidElement(node) ? [node, ...React.Children.toArray(node.props.children).flatMap(flatten)] : [];
async function component() {
    const adapter = await import('../../tickets/domain/ticketListAdapter.js');
    const source = fs.readFileSync(path.join(__dirname, '../layout/InquiryFormField.jsx'), 'utf8');
    const code = transformSync(source, { loader: 'jsx', format: 'cjs' }).code, module = { exports: {} };
    new vm.Script('(function(require,module,exports){' + code + '\n})').runInThisContext()(id => {
        if (id === 'react') return React;
        if (id.endsWith('ticketListAdapter.js')) return adapter;
        return () => null;
    }, module, module.exports);
    return module.exports.default;
}
const field = { id: 'priority', name: 'רמת דחיפות', type: 'select', options: ['נמוכה-3', 'בינונית-2', 'גבוהה-1'] };
test('editing every existing priority selects its canonical enum and emits the enum without changing it on render', async () => {
    const Field = await component();
    for (const priority of TICKET_PRIORITY_VALUES) {
        const changes = [], tree = Field({ field, value: priority, editable: true, onChange: (...args) => changes.push(args) });
        const select = flatten(tree).find(node => node.type === 'select');
        assert.equal(select.props.value, priority); assert.deepEqual(changes, []);
        assert.deepEqual(flatten(select).filter(node => node.type === 'option' && node.props.value).map(node => node.props.value), TICKET_PRIORITY_VALUES);
        assert.match(renderToStaticMarkup(tree), new RegExp('value="' + priority + '" selected=""'));
        select.props.onChange({ target: { value: 'LOW' } }); assert.deepEqual(changes, [['priority', 'LOW']]);
    }
});
test('legacy display labels select HIGH without turning a canonical CRITICAL value into HIGH', async () => {
    const Field = await component();
    for (const [value, expected] of [['גבוהה-1', 'HIGH'], ['CRITICAL', 'CRITICAL']]) {
        const select = flatten(Field({ field, value, editable: true })).find(node => node.type === 'select'); assert.equal(select.props.value, expected);
    }
});
test('custom select options remain untouched', async () => {
    const Field = await component(), select = flatten(Field({ field: { ...field, id: 'custom' }, value: 'גבוהה-1', editable: true })).find(node => node.type === 'select');
    assert.equal(select.props.value, 'גבוהה-1'); assert.deepEqual(flatten(select).filter(node => node.type === 'option' && node.props.value).map(node => node.props.value), field.options);
});
