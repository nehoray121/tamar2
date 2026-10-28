import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const root = process.env.TAMAR_UI_COMPONENT_ROOT || fileURLToPath(new URL('../', import.meta.url));
const require = createRequire(path.join(root, 'package.json'));
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
let renderedShell;
const componentReact = {
    ...React,
    createElement(type, props, ...children) {
        const element = React.createElement(type, props, ...children);
        if (typeof type === 'function' && props?.title === 'צ׳אט פנימי ולוג' && props.footer) {
            renderedShell = element;
        }
        return element;
    }
};
const { build, stop } = require('esbuild');
test.after(stop);
const output = await build({ entryPoints: [path.join(root, 'src/features/inquiries/components/InternalChatDrawer.jsx')], bundle: true, write: false, platform: 'node', format: 'cjs', external: ['react'] });
const module = { exports: {} };
vm.runInNewContext(output.outputFiles[0].text, { module, exports: module.exports, require: name => name === 'react' ? componentReact : require(name) });
const Drawer = module.exports.default;
const renderDrawer = props => {
    renderedShell = undefined;
    // Render under React's dispatcher now that the drawer owns focus hooks.
    // Capture the real shell element so callback and glyph assertions stay exact.
    renderToStaticMarkup(React.createElement(Drawer, props));
    assert.ok(renderedShell, 'The rendered chat retains its drawer shell');
    return renderedShell;
};
const walk = (node, predicate) => node == null || typeof node !== 'object' ? [] : Array.isArray(node) ? node.flatMap(item => walk(item, predicate)) : [...(predicate(node) ? [node] : []), ...walk(node.props?.children, predicate)];
const props = { open: true, onClose() {}, messages: [{ id: 'message-1', authorId: 'self', author: 'משתמש סינתטי', text: 'הודעה קיימת', createdAt: '2026-10-18T07:00:00Z', time: '10:00' }], currentUserId: 'self', draft: 'הודעה לבדיקה', setDraft() {}, onSend() {} };

test('New Inquiry chat keeps the actual send glyph and gives only that glyph the leftward RTL rotation', () => {
    const tree = renderDrawer(props), icons = walk(tree.props.footer, node => node.props?.name === 'send');
    assert.equal(icons.length, 1);
    const svg = icons[0].type(icons[0].props);
    assert.equal(svg.type, 'svg');
    assert.match(svg.props.className, /(?:^|\s)-rotate-90(?:\s|$)/, 'Upward send glyph must rotate left, consistently with existing-inquiry chat');
    assert.doesNotMatch(svg.props.className, /(?:^|\s)rotate-180(?:\s|$)/);
    const paths = walk(svg, node => node.type === 'path');
    assert.ok(paths.some(node => node.props.d === 'M12 19l9 2-9-18-9 18 9-2zm0 0v-8'), 'Preserve the existing send icon artwork');
    assert.equal(tree.props.open, true);
    assert.equal(tree.props.bodyClassName, 'overflow-y-auto', 'Notice and messages share the bounded scroll area above the composer');
});

test('New Inquiry chat preserves draft input, send delegation, existing messages and drawer lifecycle props', () => {
    let sent = 0, edited;
    const onSend = () => sent++, onClose = () => {};
    const tree = renderDrawer({ ...props, onSend, onClose, setDraft: value => { edited = value; } });
    const textarea = walk(tree.props.footer, node => node.type === 'textarea')[0];
    assert.equal(textarea.props.value, props.draft);
    textarea.props.onChange({ target: { value: 'טיוטה מעודכנת' } });
    assert.equal(edited, 'טיוטה מעודכנת');
    const send = walk(tree.props.footer, node => node.type === 'button')[0];
    assert.equal(send.props.type, 'button');
    assert.equal(send.props.onClick, onSend);
    send.props.onClick(); assert.equal(sent, 1);
    assert.equal(tree.props.onClose, onClose);
    assert.equal(walk(tree, node => node.type === 'p' && node.props.children === 'הודעה קיימת').length, 1);
    assert.equal(props.messages[0].text, 'הודעה קיימת');
});
