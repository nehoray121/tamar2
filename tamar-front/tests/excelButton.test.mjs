import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { transformSync } from 'esbuild';

function button(props) {
    // Exercise the actual async click handler; no DOM/CSS implementation copies.
    const React = { createElement: (type, props, ...children) => ({ type, props: { ...props, children } }),
        useRef: value => ({ current: value }), useState: value => [value, () => {}] };
    const source = fs.readFileSync(new URL('../src/components/ui/ExcelButton.jsx', import.meta.url), 'utf8');
    const module = { exports: {} };
    new Function('require', 'module', 'exports', transformSync(source, { loader:'jsx',format:'cjs' }).code)(
        dependency => dependency === 'react' ? React : {}, module, module.exports);
    return module.exports.default(props);
}
test('Excel prevents repeated clicks until creation finishes and allows a later export', async () => {
    let release, calls = 0;
    const pending = new Promise(resolve => { release = resolve; });
    const view = button({ onClick: async () => { calls++; await pending; } });
    const first = view.props.onClick(); await view.props.onClick();
    assert.equal(calls,1); release(); await first;
    await view.props.onClick(); assert.equal(calls,2);
});
test('Excel blocks disabled and busy exports and recovers from failure', async () => {
    let calls=0;
    for(const state of [{disabled:true},{busy:true}]) {
        const view=button({...state,onClick:()=>calls++});assert.equal(view.props.disabled,true);await view.props.onClick();
    }
    assert.equal(calls,0);
    const view=button({onClick:()=>{calls++;throw Error('failed')}});
    await assert.rejects(view.props.onClick(),/failed/);await assert.rejects(view.props.onClick(),/failed/);assert.equal(calls,2);
});
