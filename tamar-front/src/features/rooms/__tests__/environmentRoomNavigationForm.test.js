import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { transformSync } from 'esbuild';
const flatten=node=>Array.isArray(node)?node.flatMap(flatten):node&&typeof node==='object'&&node.type?[node,...flatten(node.props.children)]:[];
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

function fixture(props={}){
 const ui=renderer(),calls={created:[],sources:[],cancel:0},cache=new Map(),root=process.env.TAMAR_ENV_SOURCE||process.cwd();
 const load=relative=>{if(cache.has(relative))return cache.get(relative).exports;const module={exports:{}};cache.set(relative,module);const source=fs.readFileSync(path.join(root,relative),'utf8'),code=transformSync(source,{loader:'jsx',format:'cjs',target:'es2022'}).code;
  const require=name=>{if(name==='react')return ui.React;if(name.endsWith('Icon.jsx'))return{default:()=>null};if(name.endsWith('organizationHierarchyApi.js'))return{organizationHierarchyApi:{listFieldCopySources:async input=>{calls.sources.push(input);return{data:[{roomId:'source',name:'Source',version:3,fields:[{id:'field',name:'Field',type:'text',copyable:true}]}]};}}};if(!name.startsWith('.'))throw Error('Unexpected fixture import '+name);return load(path.posix.normalize(path.posix.join(path.posix.dirname(relative),name)));};Function('require','module','exports',code)(require,module,module.exports);return module.exports;};
 const {CreateItemFormPanel}=load('src/pages/HierarchyPage/CreateItemModal.jsx'),values={type:'room',open:true,onCancel:()=>calls.cancel++,onCreateRoom:async input=>{calls.created.push(input);return{id:'synthetic-only'};},...props};ui.mount(CreateItemFormPanel,values);
 const byId=id=>{const matches=flatten(ui.output).filter(n=>n.props['data-testid']===id);assert.equal(matches.length,1,id);return matches[0];};
 return{ui,calls,byId,values,checkboxes:()=>flatten(ui.output).filter(n=>n.type==='input'&&n.props.type==='checkbox')};
}
test('ENV-FORM fixed-parent SuperAdmin consumer preserves canonical parent without reads or writes on open/cancel',()=>{const parent={id:'fixed-parent',name:'Fixed'},f=fixture({currentSubEnvironment:parent});assert.equal(f.byId('organization-create-parent').props.value,parent.id);assert.equal(f.calls.sources.length,0);assert.equal(f.calls.created.length,0);f.values.onCancel();assert.equal(f.calls.cancel,1);assert.equal(f.calls.created.length,0);f.ui.unmount();});
test('ENV-FORM multiple parents require explicit choice; changes clear selected field copies and do not create',async()=>{const f=fixture({subEnvironments:[{id:'a',name:'A'},{id:'b',name:'B'}]});assert.equal(f.byId('organization-create-parent').props.value,'');assert.equal(f.byId('organization-create-submit').props.disabled,true);f.byId('organization-create-parent').props.onChange({target:{value:'b'}});f.ui.render();assert.equal(f.byId('organization-create-parent').props.value,'b');assert.equal(f.calls.sources.length,0);assert.equal(f.calls.created.length,0);f.checkboxes()[0].props.onChange({target:{checked:true}});await f.ui.settle();assert.equal(f.calls.sources.length,1);assert.equal(f.calls.sources[0].subEnvironmentId,'b');f.checkboxes()[1].props.onChange({target:{checked:true}});f.ui.render();f.byId('organization-create-name').props.onChange({target:{value:' Synthetic room '}});f.ui.render();await f.byId('organization-create-submit').props.onClick();assert.equal(f.calls.created.length,1);assert.equal(f.calls.created[0].subEnvironmentId,'b');assert.equal(f.calls.created[0].name,'Synthetic room');assert.equal(f.calls.created[0].fieldCopies.length,1);assert.equal(f.calls.created[0].fieldCopies[0].version,3);assert.equal(f.calls.created[0].fieldCopies[0].fieldId,'field');assert.ok(f.calls.created[0].requestId);const oldRequestId=f.calls.created[0].requestId;f.byId('organization-create-parent').props.onChange({target:{value:'a'}});f.ui.render();assert.equal(f.checkboxes()[0].props.checked,false);assert.equal(f.calls.sources.length,1);await f.byId('organization-create-submit').props.onClick();assert.equal(f.calls.created[1].subEnvironmentId,'a');assert.equal(f.calls.created[1].fieldCopies.length,0);assert.notEqual(f.calls.created[1].requestId,oldRequestId);f.checkboxes()[0].props.onChange({target:{checked:true}});await f.ui.settle();assert.equal(f.calls.sources.length,2);assert.equal(f.calls.sources[1].subEnvironmentId,'a');f.ui.unmount();});
test('ENV-FORM zero-parent dialog cannot create implicitly',()=>{const f=fixture({subEnvironments:[]});assert.equal(f.byId('organization-create-parent').props.disabled,true);assert.equal(f.byId('organization-create-submit').props.disabled,true);assert.equal(f.calls.created.length,0);assert.equal(f.calls.sources.length,0);f.ui.unmount();});
test('ENV-FORM a sole available parent is not an explicit selection', async () => {
 const f=fixture({subEnvironments:[{id:'only-parent',name:'Only'}]});
 assert.equal(f.byId('organization-create-parent').props.value,'');
 assert.equal(f.byId('organization-create-submit').props.disabled,true);
 f.byId('organization-create-name').props.onChange({target:{value:'Synthetic'}}); f.ui.render();
 await f.byId('organization-create-submit').props.onClick();
 assert.equal(f.calls.created.length,0);
 f.byId('organization-create-parent').props.onChange({target:{value:'only-parent'}}); f.ui.render();
 await f.byId('organization-create-submit').props.onClick();
 assert.equal(f.calls.created.length,1);
 assert.equal(f.calls.created[0].subEnvironmentId,'only-parent'); f.ui.unmount();
});
test('ENV-FORM fixed-parent SuperAdmin valid submission preserves its parent and description',async()=>{const f=fixture({currentSubEnvironment:{id:'fixed-parent',name:'Fixed'}});f.byId('organization-create-name').props.onChange({target:{value:' Fixed new room '}});f.ui.render();f.byId('organization-create-description').props.onChange({target:{value:' Description '}});f.ui.render();await f.byId('organization-create-submit').props.onClick();assert.equal(f.calls.created.length,1);assert.equal(f.calls.created[0].subEnvironmentId,'fixed-parent');assert.equal(f.calls.created[0].description,'Description');assert.equal(f.calls.created[0].name,'Fixed new room');assert.equal(f.calls.created[0].fieldCopies.length,0);assert.equal(f.calls.sources.length,0);f.ui.unmount();});

test('ENV-OU creation requires exact digit text without trimming, coercion, padding or truncation', async () => {
 const created=[],f=fixture({type:'environment',onCreateEnvironment:async input=>{created.push(input);return{id:'created'};}});
 f.byId('organization-create-name').props.onChange({target:{value:'Synthetic environment'}});f.ui.render();
 flatten(f.ui.output).find(n=>n.type==='select'&&n.props['aria-label']==='דומיין דואר ברירת מחדל').props.onChange({target:{value:'army.idf.il'}});f.ui.render();
 assert.equal(f.byId('organization-create-ou').props.type,'text');assert.equal(f.byId('organization-create-ou').props.inputMode,'numeric');assert.equal(f.byId('organization-create-ou').props.required,true);
 for(const ou of ['', ' 123','123 ','+123','1e3','1.2','١٢٣','12345678901','123\n']) {
  f.byId('organization-create-ou').props.onChange({target:{value:ou}});f.ui.render();await f.byId('organization-create-submit').props.onClick();f.ui.render();
  assert.equal(created.length,0,JSON.stringify(ou));assert.equal(f.byId('organization-create-ou').props.value,ou);assert(flatten(f.ui.output).some(n=>n.props.role==='alert'));
 }
 for(const ou of ['001230','0000000000','0','1234567890']) {
  f.byId('organization-create-ou').props.onChange({target:{value:ou}});f.ui.render();await f.byId('organization-create-submit').props.onClick();f.ui.render();
  assert.equal(created.at(-1).ou,ou);assert.equal(created.at(-1).name,'Synthetic environment');assert.deepEqual(created.at(-1).emailSettings,{defaultEmailDomain:'army.idf.il'});
 }
 f.ui.unmount();
});

test('ENV-OU create conflict keeps the exact draft and gives an OU-specific explanation', async () => {
 const f=fixture({type:'environment',onCreateEnvironment:async()=>{throw Object.assign(new Error('backend conflict'),{status:409,code:'ENVIRONMENT_OU_CONFLICT'});}});
 f.byId('organization-create-name').props.onChange({target:{value:'Synthetic'}});f.ui.render();
 f.byId('organization-create-ou').props.onChange({target:{value:'00123'}});f.ui.render();
 flatten(f.ui.output).find(n=>n.type==='select'&&n.props['aria-label']==='דומיין דואר ברירת מחדל').props.onChange({target:{value:'army.idf.il'}});f.ui.render();
 await f.byId('organization-create-submit').props.onClick();f.ui.render();
 assert.equal(f.byId('organization-create-ou').props.value,'00123');assert.match(flatten(f.ui.output).filter(n=>n.props.role==='alert').map(n=>n.props.children).join(''),/OU.*כבר משויך לסביבה אחרת/);f.ui.unmount();
});
