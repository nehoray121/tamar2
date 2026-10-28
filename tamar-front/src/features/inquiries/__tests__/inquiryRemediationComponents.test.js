import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { build } from 'esbuild';

const require = createRequire(import.meta.url);
async function loadComponent(path) {
    const compiled = await build({ entryPoints: [fileURLToPath(new URL(path, import.meta.url))], bundle: true, write: false, platform: 'node', format: 'cjs', packages: 'external' });
    const output = { exports: {} };
    Function('require', 'module', 'exports', compiled.outputFiles[0].text)(require, output, output.exports);
    return output.exports;
}

test('F05 rendered dependent control agrees with requiredness and explains an explicit empty mapping', async () => {
    const { DynamicField } = await loadComponent('../components/RoomFieldsCard.jsx');
    const parent = { id: 'parent', name: 'Parent' };
    const field = { id: 'child', name: 'Child', type: 'select', parentId: parent.id, required: true, dependencyMap: { A: ['X'], B: [] } };
    const render = (value) => renderToStaticMarkup(React.createElement(DynamicField, { field, value: '', onChange() {}, values: { parent: value }, fieldsById: new Map([['parent', parent]]) }));
    const empty = render('B');
    assert.match(empty, /disabled=""/);
    assert.match(empty, /השדה אינו חל על הבחירה הנוכחית/);
    assert.doesNotMatch(empty, />\*<\/span>/);
    const available = render('A');
    assert.doesNotMatch(available, /disabled=""/);
    assert.match(available, />\*<\/span>/);
    assert.match(available, /<option value="X">X<\/option>/);
});

test('F04 history renders distinct loading/error/empty states and the display number', async () => {
    const { default: Drawer } = await loadComponent('../components/CustomerHistoryDrawer.jsx');
    const render = props => renderToStaticMarkup(React.createElement(Drawer, { open: true, inquiries: [], onClose() {}, onView() {}, ...props }));
    assert.match(render({ status: 'loading' }), /role="status"[^>]*>טוען/);
    assert.match(render({ status: 'error', error: 'Denied' }), /role="alert"/);
    assert.match(render({ status: 'ready' }), /לא נמצאו פניות פתוחות/);
    const result = render({ status: 'ready', inquiries: [{ id: 'internal-id', ticketNumber: 'TAMAR-001', description: 'safe', priority: 'low', status: 'open' }] });
    assert.match(result, /TAMAR-001/);
    assert.doesNotMatch(result, /internal-id/);
    assert.match(result, />צפה<\/button>/);
});

test('New Inquiry retains all four action buttons and their independent handlers', async () => {
    const { default: Actions } = await loadComponent('../components/PublishActions.jsx');
    const calls = [];
    const tree = Actions({ onPublish: () => calls.push('publish'), onRequestPublishAndClose: () => calls.push('close'),
        setIsShortcutsOpen: update => calls.push(update(false) ? 'shortcuts' : 'wrong'),
        setIsClearConfirmOpen: open => calls.push(open ? 'confirm-clear' : 'wrong') });
    const buttons = React.Children.toArray(tree.props.children.props.children).filter(node => node.type === 'button');
    assert.equal(buttons.length, 4);
    assert.equal(buttons[2].props['aria-label'], 'קיצורי מקלדת');
    buttons.forEach(button => button.props.onClick());
    assert.deepEqual(calls, ['publish', 'close', 'shortcuts', 'confirm-clear']);
    assert.ok(buttons.every(button => button.props.type === 'button'));
});
