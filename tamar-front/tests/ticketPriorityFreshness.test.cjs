'use strict';
// Presentation regression only: production components render real React markup;
// isolated hook state represents an already resolved details response. Browser
// save/realtime and real persistence are verified separately, not inferred here.
const test=require('node:test'),assert=require('node:assert/strict'),path=require('node:path'),vm=require('node:vm');
const {createRequire}=require('node:module');
const sourceRoot=path.resolve(process.env.TAMAR_PRIORITY_SOURCE_ROOT||path.join(__dirname,'..'));
const runtimeRoot=path.resolve(process.env.TAMAR_PRIORITY_DEPENDENCY_ROOT||sourceRoot);
const runtimeRequire=createRequire(path.join(runtimeRoot,'package.json'));
const React=runtimeRequire('react'),{renderToStaticMarkup}=runtimeRequire('react-dom/server'),esbuild=runtimeRequire('esbuild');
const stubs={
 '/features/itzi/operations/OperationsActivity.jsx':'export const OperationsActivityProvider = props => props.children; export const OperationsActivityIndicator = () => null;',
 '/features/itzi/operations/OperationsReports.jsx':'export const useOperationsReports = () => ({renderFieldFooter:()=>null,renderKind:()=>null,renderUploader:()=>null,items:[],metadata:null,viewer:null});',
 '/features/tickets/api/ticketsApi.js':'export const ticketsApi = {};',
 '/features/sla/useSlaRefresh.js':'export function useSlaRefresh() {}',
 '/store/session.store.js':'export const useSessionStore = selector => selector({currentUser:{id:"synthetic-reviewer"}});',
 '/features/settings/hooks/useRoomSettings.js':'export const useRoomSettings = () => ({settings:{fields:[],sections:[]}});',
 '/features/tickets/boards/realtime/boardSocket.js':'export const subscribeBoardRealtime = () => () => {}; export const subscribeOperationsRealtime = () => () => {}; export const subscribeAssignmentRealtime = () => () => {};',
 '/features/tickets/notifications/CustomerNotifications.jsx':'export default function CustomerNotifications(){return null}',
 '/features/sla/SlaDetails.jsx':'export default function SlaDetails(){return null}',
 '/features/tickets/chat/components/TicketChatDrawer.jsx':'export default function TicketChatDrawer(){return null}'
};
async function compile(relative){
 const result=await esbuild.build({entryPoints:[path.join(sourceRoot,relative)],bundle:true,write:false,platform:'node',format:'cjs',packages:'external',loader:{'.css':'empty'},define:{'import.meta.env':'{}'},logLevel:'silent',plugins:[{name:'priority-presentation-boundaries',setup(builder){
  builder.onResolve({filter:/^\./},args=>{const normalized=path.resolve(args.resolveDir,args.path).replaceAll('\\','/'),key=Object.keys(stubs).find(key=>normalized.endsWith(key));return key?{path:key,namespace:'priority-stub'}:undefined;});
  builder.onLoad({filter:/.*/,namespace:'priority-stub'},args=>({contents:stubs[args.path],loader:'js'}));
 }}]});
 return hooks=>{const module={exports:{}},react={...React,...hooks};react.default=react;
  vm.runInNewContext(result.outputFiles[0].text,{module,exports:module.exports,require:id=>id==='react'?react:id==='react-dom'?{...runtimeRequire(id),createPortal:children=>children}:runtimeRequire(id),document:{body:{}},window:{},URL,URLSearchParams,AbortController,setTimeout,clearTimeout,console},{timeout:5000});
  return module.exports.default;
 };
}
let modal,card;
test.before(async()=>{modal=await compile('src/pages/TicketListPage/TicketModal.jsx');card=await compile('src/features/dashboard/components/UrgencyBreakdownCard.jsx');});
test.after(()=>esbuild.stop());
const labels={CRITICAL:'גבוהה-1',HIGH:'גבוהה-1',MEDIUM:'בינונית-2',LOW:'נמוכה-3'};
function renderModal(row,detail){
 let index=0;const Component=modal({useState:initial=>{const slot=index++;return slot===0?[detail,()=>{}]:slot===1?[detail?'ready':'loading',()=>{}]:React.useState(initial);}});
 return renderToStaticMarkup(React.createElement(Component,{ticket:row,viewType:'open',onClose(){}}));
}
for(const priority of Object.keys(labels))test('fresh resolved '+priority+' controls both detail value and correctly styled Hebrew header despite stale board snapshot',()=>{
 const stale=priority==='LOW'||priority==='MEDIUM'?'גבוהה-1':'נמוכה-3';
 const row=Object.freeze({ticketId:'inquiry-a',id:'board-a',priority:stale,ticketVersion:1});
 const detail=Object.freeze({id:'inquiry-a',version:2,priority,status:'OPEN',fieldValues:{customerId:'990000005'},capabilities:{canEdit:true}});
 const html=renderModal(row,detail),header=html.match(/class="tamar-ticket-view-title[^"]*"[\s\S]*?<\/h2>([\s\S]*?)<\/div>/)?.[1];
 assert.ok(header,'Actual details header rendered');assert.match(header,new RegExp('>'+labels[priority]+'<'));
 const tone=priority==='LOW'?'border-fuchsia-300':priority==='MEDIUM'?'border-orange-300':'border-red-300';assert.ok(header.includes(tone),'Header color retains the existing urgency design');
 assert.match(html,new RegExp('data-inquiry-field-content="priority"[\\s\\S]*?<dd dir="auto">'+labels[priority]+'</dd>'));
 assert.equal(row.priority,stale);assert.equal(detail.priority,priority);assert.equal(detail.version,2);
});
test('loading details retain the existing Hebrew board priority fallback',()=>{
 const html=renderModal(Object.freeze({ticketId:'inquiry-a',id:'board-a',priority:'נמוכה-3'}),null);
 assert.match(html,/border-fuchsia-300[^"]*">נמוכה-3<\/span>/);
});
const descendants=node=>!node||typeof node!=='object'?[]:[node,...React.Children.toArray(node.props?.children).flatMap(descendants)];
function legendRows(data,onClick){const Component=card({useMemo:fn=>fn()});return descendants(Component({priorityData:data,expandedSection:null,toggleExpandedSection(){},handleDonutClick:onClick})).filter(node=>node.type==='button'&&node.props.className==='tamar-claude-urgency-legend__row');}
test('distinct canonical priority legend rows keep stable unique identities and exact click populations when display labels coincide',()=>{
 const data=[{key:'CRITICAL',label:'גבוהה-1',rawLabel:'גבוהה-1',value:1},{key:'HIGH',label:'גבוהה-1',rawLabel:'גבוהה-1',value:3}],clicked=[];
 const rows=legendRows(data,item=>clicked.push(item));assert.equal(rows.length,2);assert.equal(new Set(rows.map(row=>row.key)).size,2,'Two same-label categories remain separate React children');
 rows.forEach(row=>row.props.onClick());assert.deepEqual(clicked.map(item=>[item.key,item.value]),[['CRITICAL',1],['HIGH',3]]);
 const before=new Map(clicked.map((item,index)=>[item.key,rows[index].key]));const reversed=legendRows([...data].reverse(),()=>{});
 assert.deepEqual(reversed.map(row=>row.key),[before.get('HIGH'),before.get('CRITICAL')]);
});
test('legacy label-only legend groups remain distinct and clickable',()=>{
 const data=[{label:'קבוצה א',value:2},{label:'קבוצה ב',value:1}],clicked=[];const rows=legendRows(data,item=>clicked.push(item));
 assert.equal(rows.length,2);assert.equal(new Set(rows.map(row=>row.key)).size,2);rows[1].props.onClick();assert.equal(clicked[0].label,'קבוצה ב');assert.equal(clicked[0].value,1);
});
