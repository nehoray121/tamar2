'use strict';
// Real component contract regression. Browser geometry/wheel tests are required
// separately; this test does not treat a CSS string as proof of readable pixels.
const test=require('node:test'),assert=require('node:assert/strict'),path=require('node:path'),vm=require('node:vm'),{createRequire}=require('node:module');
const root=path.resolve(process.env.TAMAR_PREVIEW_SOURCE_ROOT||path.join(__dirname,'..')),runtime=path.resolve(process.env.TAMAR_PREVIEW_DEPENDENCY_ROOT||root),requireRuntime=createRequire(path.join(runtime,'package.json'));
const React=requireRuntime('react'),esbuild=requireRuntime('esbuild');let Row;
test.before(async()=>{
 const build=await esbuild.build({entryPoints:[path.join(root,'src/features/tickets/components/InquiryListRow.jsx')],bundle:true,write:false,platform:'node',format:'cjs',packages:'external',loader:{'.css':'empty'},define:{'import.meta.env':'{}'},logLevel:'silent',plugins:[{name:'preview-presence-boundary',setup(builder){
  builder.onResolve({filter:/OperationsActivity\.jsx$/},()=>({path:'operations-presence',namespace:'preview-stub'}));
  builder.onLoad({filter:/.*/,namespace:'preview-stub'},()=>({contents:'export const OperationsActivityIndicator=()=>null;',loader:'js'}));
 }}]});
 const module={exports:{}},react={...React,useState:initial=>[typeof initial==='function'?initial():initial,()=>{}],useRef:initial=>({current:initial}),useEffect:()=>{}};react.default=react;
 vm.runInNewContext(build.outputFiles[0].text,{module,exports:module.exports,require:id=>id==='react'?react:requireRuntime(id),window:{},document:{},console,setTimeout,clearTimeout,URL,URLSearchParams},{timeout:5000});Row=module.exports.InquiryListRow;
});
test.after(()=>esbuild.stop());
const fields=Object.freeze(Array.from({length:8},(_,i)=>Object.freeze({id:'column-'+i,name:'עמודת תצוגה סינתטית '+i,type:'text',active:true,visible:true,showInRow:true})));
function render(preview,{definitions=fields,selectionMode=false,manualMode=false}={}){return Row({ticket:{ticketId:'preview-only',boardItemId:'preview-only',displayId:'דוגמה בלבד',priority:'נמוכה',fieldValues:{}},tableFields:fields.map(f=>f.id),fieldDefinitions:definitions,preview,viewType:'open',selectionMode,manualMode});}
function configured(tree){return React.Children.toArray(tree.props.children).filter(node=>String(node?.key||'').includes('column-'));}
test('eight preview fields retain exact identity/order and intrinsic text column minima',()=>{const tree=render(true);assert.equal(tree.props.style.gridTemplateColumns,['minmax(min-content, 1.1fr)',...Array(8).fill('minmax(min-content, 1fr)'),'minmax(0, 150px)','auto'].join(' '));assert.deepEqual(configured(tree).map(n=>n.props.label),fields.map(f=>f.name));assert.equal(tree.props.tabIndex,-1);});
test('normal live inquiry row retains its exact original zero-minimum grid and keyboard entry',()=>{const tree=render(false);assert.equal(tree.props.style.gridTemplateColumns,['minmax(0, 1.1fr)',...Array(8).fill('minmax(0, 1fr)'),'minmax(0, 150px)','auto'].join(' '));assert.deepEqual(configured(tree).map(n=>n.key.slice(n.key.lastIndexOf('$')+1)),fields.map(f=>f.id));assert.ok(configured(tree).every(n=>n.props.label===undefined));assert.equal(tree.props.tabIndex,0);});
test('preview preserves visibility filtering and selection/manual columns without changing definitions',()=>{const definitions=fields.map((f,i)=>i===3?{...f,active:false}:f),before=JSON.stringify(definitions),tree=render(true,{definitions,selectionMode:true,manualMode:true});assert.equal(tree.props.style.gridTemplateColumns,['40px','40px','minmax(min-content, 1.1fr)',...Array(7).fill('minmax(min-content, 1fr)'),'minmax(0, 150px)','auto'].join(' '));assert.deepEqual(configured(tree).map(n=>n.props.label),fields.filter((_,i)=>i!==3).map(f=>f.name));assert.equal(JSON.stringify(definitions),before);});
