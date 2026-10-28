'use strict';
// Reviewed, isolated source tests only. No server startup, external network or database.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const Module = require('node:module');
const P = 'tamar-server/src/';
const PATHS = {
  auth:P+'modules/tickets/services/TicketAuthorizationService.js', cap:P+'modules/tickets/services/TicketCapabilityService.js',
  tauth:P+'modules/tickets/transfers/services/TicketTransferAuthorizationService.js', transfer:P+'modules/tickets/transfers/services/TicketTransferService.js',
  ticket:P+'modules/tickets/services/TicketService.js', ticketRepo:P+'modules/tickets/repositories/TicketRepository.js',
  tdto:P+'modules/tickets/services/ticketDto.js', dto:P+'modules/tickets/transfers/domain/transfer.dto.js',
  board:P+'modules/tickets/boards/domain/board.dto.js', query:P+'modules/tickets/boards/services/TicketBoardQueryService.js',
  history:P+'modules/tickets/repositories/TicketHistoryRepository.js', room:P+'repositories/RoomRepository.js',
  pub:P+'modules/tickets/services/TicketRealtimePublisher.js', tpub:P+'modules/tickets/transfers/services/TicketTransferRealtimePublisher.js',
  audience:P+'modules/tickets/services/TicketRealtimeAudienceResolver.js', init:P+'socket/initializeSocket.js',
  adapter:'tamar-front/src/features/tickets/boards/domain/boardItemAdapter.js', types:'tamar-front/src/features/tickets/boards/domain/boardTypes.js',
  workflow:'tamar-front/src/features/tickets/utils/ticketWorkflowStatus.js', row:'tamar-front/src/features/tickets/components/InquiryListRow.jsx',
  socket:'tamar-front/src/features/tickets/boards/realtime/boardSocket.js', hook:'tamar-front/src/features/tickets/boards/hooks/useTicketBoard.js'
};
const ALLOWED = new Set([...Object.values(PATHS),
  P+'errors/AppError.js',P+'domain/access/constants.js',P+'modules/sla/slaCore.js',
  P+'modules/sla/SlaService.js',P+'services/settings/defaultRoomSettings.js',P+'services/settings/retiredSystemFields.js',
  'tamar-front/src/features/sla/SlaControls.jsx','tamar-front/src/features/sla/slaPresentation.js',P+'modules/tickets/domain/constants.js',
  P+'modules/tickets/domain/assignmentConstants.js',P+'modules/tickets/domain/errors.js',
  P+'modules/tickets/transfers/domain/transfer.constants.js',P+'modules/tickets/transfers/domain/transfer.errors.js',
  P+'modules/tickets/boards/domain/board.constants.js',P+'modules/tickets/boards/domain/board.errors.js',
  'tamar-front/src/features/settings/utils/retiredSystemFields.js','tamar-front/src/features/tickets/utils/inquiryRowActivation.js'
]);
const clone = (value) => structuredClone(value);
const forbidden = () => { throw new Error('External runtime access is forbidden in these tests'); };
class ObjectId { constructor(value) { this.value=String(value); } toString(){return this.value;} }
const jsxReact = { createElement:(type, props, ...children)=>({type,props:{...props,children}}),
  useState:(v)=>[typeof v==='function'?v():v,()=>{}], useRef:(v)=>({current:v}), useEffect:()=>{}, useMemo:(fn)=>fn() };
const asReact = (value) => ({__esModule:true,default:value,...value});
function compiler(root) {
  const local = Module.createRequire(path.join(root, 'tamar-front/package.json'));
  for (const loader of [local, require]) {
    try { const e=loader('esbuild'); return (rel,code)=>e.transformSync(code,{loader:rel.endsWith('.jsx')?'jsx':'js',format:'cjs',target:'es2022',logLevel:'silent',sourcefile:rel}).code; } catch {}
    try { const t=loader('typescript'); return (rel,code)=>t.transpileModule(code,{fileName:rel,compilerOptions:{allowJs:true,jsx:t.JsxEmit.React,module:t.ModuleKind.CommonJS,target:t.ScriptTarget.ES2022,esModuleInterop:true}}).outputText; } catch {}
  }
  throw new Error('An already-installed esbuild or TypeScript is required; nothing is installed automatically.');
}
function makeLoader(read, compile, overrides = {}) {
  const stubs={
    'node:crypto':require('node:crypto'), 'tamar-front/src/features/sla/sla.css':{},
    mongoose:{Types:{ObjectId}},react:asReact(jsxReact),'socket.io':{Server:forbidden},'socket.io-client':{io:forbidden},
    [P+'config/socket.js']:{createSocketOptions:forbidden},
    [P+'models/OrganizationSetting.js']:{},[P+'modules/tickets/models/Ticket.js']:{},
    [P+'modules/sla/slaSchemas.js']:{SlaPolicy:{},SlaEvent:{},SlaRuntime:{}},
    [P+'modules/tickets/boards/models/TicketBoardCategory.js']:{collection:{name:'ticketboardcategories'}},
    [P+'modules/tickets/boards/models/TicketBoardItemState.js']:{collection:{name:'ticketboarditemstates'}},
    ['tamar-front/src/features/tickets/boards/api/authenticatedHttpClient.js']:{getAccessToken:forbidden},
    ['tamar-front/src/components/common/Icon.jsx']:{__esModule:true,default:()=>null},
    ['tamar-front/src/components/common/PortalMenu.jsx']:{__esModule:true,default:()=>null},
    ['tamar-front/src/features/tickets/components/InquiryPinButton.jsx']:{__esModule:true,default:()=>null},
    ['tamar-front/src/features/tickets/components/InquiryCategoryBadge.jsx']:{__esModule:true,default:()=>null},
    ...overrides
  };
  const cache=new Map();
  const load=(rel)=>{
    if(Object.prototype.hasOwnProperty.call(stubs,rel))return stubs[rel];
    if(!ALLOWED.has(rel))throw new Error('Unreviewed dependency: '+rel);
    if(cache.has(rel))return cache.get(rel).exports;
    const module={exports:{}};cache.set(rel,module);
    const req=(name)=>load(name.startsWith('.')?path.posix.normalize(path.posix.join(path.posix.dirname(rel),name)):name);
    const code=compile(rel,read(rel).replace(/import\.meta\.env/g,'({})'));
    new vm.Script('(function(require,module,exports){\n'+code+'\n})',{filename:rel}).runInThisContext()(req,module,module.exports);
    return module.exports;
  };
  return load;
}
const flush=async()=>{for(let n=0;n<16;n++)await Promise.resolve();};
function expand(node) {
  if(node===false||node==null)return [];
  if(Array.isArray(node))return node.flatMap(expand);
  if(typeof node!=='object')return [node];
  if(typeof node.type==='function')return expand(node.type(node.props));
  return [{...node,props:{...node.props,children:expand(node.props?.children)}}];
}
const walk=(nodes)=>nodes.flatMap((node)=>typeof node==='object'?[node,...walk(node.props.children)]:[]);
async function verify(root, {read=(rel)=>fs.readFileSync(path.join(root,...rel.split('/')),'utf8'),log=console.log}={}) {
  const compile=compiler(root),load=makeLoader(read,compile),tests=[];
  const test=(name,fn)=>tests.push({name,fn});
  const {deriveExternalState}=load(PATHS.dto),board=load(PATHS.board),{adaptBoardItem}=load(PATHS.adapter);
  const workflow=load(PATHS.workflow),Pub=load(PATHS.pub),TPub=load(PATHS.tpub),Audience=load(PATHS.audience);
  const Authorization=load(PATHS.auth),Capability=load(PATHS.cap);
  const {organizationRoomsForAccess}=load(PATHS.init),socket=load(PATHS.socket);
  const scopes=['A','B','C'].map((r)=>({_id:r,systemId:'S',environmentId:'E-'+r,subEnvironmentId:'SE-'+r}));
  const canonical=()=>({_id:'ticket',ticketNumber:'T-42',sequenceNumber:42,systemId:'S',environmentId:'E-C',subEnvironmentId:'SE-C',
    originalRoomId:'A',currentRoomId:'C',visibleRoomIds:['A','B','C'],createdBy:'original',subject:'Existing subject',status:'OPEN',version:9,
    fieldValues:{custom:'preserve',slaDueAt:'2030-01-01T08:00:00Z'},activeAssigneeIds:[],activeTransferId:null});
  const edge=(from='A',to='B',status='ACCEPTED')=>({_id:from+'-'+to,ticketId:'ticket',ticketNumber:'T-42',sequence:1,systemId:'S',
    sourceRoomId:from,destinationRoomId:to,sourceEnvironmentId:'E-'+from,sourceSubEnvironmentId:'SE-'+from,
    destinationEnvironmentId:'E-'+to,destinationSubEnvironmentId:'SE-'+to,status});
  const row=(tr,ticket,kind='EXTERNAL_SENT')=>adaptBoardItem(board.toTransferBoardItem(tr,ticket,kind,kind==='EXTERNAL_SENT'?tr.sourceRoomId:tr.destinationRoomId,null,null,{},deriveExternalState(tr,ticket)));
  for(const kind of ['EXTERNAL_SENT','EXTERNAL_RECEIVED'])for(const [status,code,label]of[
    ['PENDING_ACCEPTANCE','pending','מחכה לאישור'],['ACCEPTED','processing','מחכה לטיפול בחדר'],['CANCELLED','cancelled','ההעברה בוטלה']]){
    test(kind+' displays '+status,()=>{const r=row(edge('A','B',status),canonical(),kind);assert.equal(r.submissionStatus,code);assert.equal(workflow.getTicketWorkflowLabel(r),label);assert.equal(r.ticketId,'ticket');});
  }
  for(const kind of ['EXTERNAL_SENT','EXTERNAL_RECEIVED'])for(const from of ['A','B']){
    test(kind+' '+from+' follows closure and reopen',()=>{
      const tr=edge(from,from==='A'?'B':'C'),ticket=canonical();
      assert.deepEqual(workflow.getTicketWorkflowBadges(row(tr,{...ticket,status:'CLOSED'},kind)),['done']);
      const r=row(tr,{...ticket,reopenedAt:'2026-09-15T10:00:00Z'},kind);
      assert.deepEqual(workflow.getTicketWorkflowBadges(r),['reopened','processing']);assert.equal(r.displayId,'T-42');
    });
  }
  test('pending destination can accept or cancel but cannot edit, assign or transfer',()=>{
    const authorization=new Authorization({scopeResolver:null}),capability=new Capability({authorizationService:authorization});
    const transfer=edge('B','C','PENDING_ACCEPTANCE'),ticket={...canonical(),currentRoomId:'C',activeTransferId:transfer._id};
    const access={isActive:true,roomIds:['C'],managedRoomIds:['C'],memberships:[{role:'ROOM_MANAGER',systemId:'S',environmentId:'E-C',subEnvironmentId:'SE-C',roomId:'C'}]};
    const result=capability.forTicket(access,ticket,transfer);
    assert.equal(result.canAcceptTransfer,true);assert.equal(result.canCancelTransfer,true);assert.equal(result.canEdit,false);assert.equal(result.canAssign,false);assert.equal(result.canTransfer,false);
  });
  test('pending source can cancel but cannot edit the destination-owned ticket',()=>{
    const authorization=new Authorization({scopeResolver:null}),capability=new Capability({authorizationService:authorization});
    const transfer=edge('B','C','PENDING_ACCEPTANCE'),ticket={...canonical(),currentRoomId:'C',activeTransferId:transfer._id};
    const access={isActive:true,roomIds:['B'],managedRoomIds:['B'],memberships:[{role:'ROOM_MANAGER',systemId:'S',environmentId:'E-B',subEnvironmentId:'SE-B',roomId:'B'}]};
    const result=capability.forTicket(access,ticket,transfer);
    assert.equal(result.canAcceptTransfer,false);assert.equal(result.canCancelTransfer,true);assert.equal(result.canEdit,false);assert.equal(result.readOnlyReason,'TRANSFER_PENDING_ACCEPTANCE');
  });
  test('previous accepted edge stays accepted while next edge waits',()=>{
    const t={...canonical(),activeTransferId:'B-C'};
    assert.equal(deriveExternalState(edge(),t),'PROCESSING');assert.equal(row(edge('B','C','PENDING_ACCEPTANCE'),t).submissionStatus,'pending');
  });
  test('cancelled edge retains its history when ticket closes',()=>assert.deepEqual(workflow.getTicketWorkflowBadges(row(edge('A','B','CANCELLED'),{...canonical(),status:'CLOSED'})),['done','cancelled']));
  test('reopened pending edge still shows approval requirement',()=>assert.deepEqual(workflow.getTicketWorkflowBadges(row(edge('B','C','PENDING_ACCEPTANCE'),{...canonical(),reopenedAt:new Date()})),['reopened','pending']));
  test('stale DONE cannot override canonical OPEN',()=>assert.deepEqual(workflow.getTicketWorkflowBadges({status:'open',externalState:'DONE',reopenedAt:new Date()}),['reopened']));
  for(const bad of [null,undefined,'bad-date','',false])test('no false reopen marker '+String(bad),()=>assert.deepEqual(workflow.getTicketWorkflowBadges({status:'OPEN',reopenedAt:bad}),[]));
  test('closed canonical state overrides stale pending edge',()=>assert.deepEqual(workflow.getTicketWorkflowBadges({status:'closed',submissionStatus:'pending'}),['done']));
  test('new open ordinary row is not described as reopened',()=>assert.equal(workflow.getTicketWorkflowLabel({status:'open'}),'פתוחה'));
  const Row=load(PATHS.row).InquiryListRow;
  for(const [viewType,toggle,kind]of[['external','sent','EXTERNAL_SENT'],['external','received','EXTERNAL_RECEIVED'],['history',null,'CLOSED'],['open',null,'OPEN']]){
    test('render actual JSX status badges in '+kind,()=>{
      const t=kind.startsWith('EXTERNAL')?row(edge('A','B','PENDING_ACCEPTANCE'),canonical(),kind)
        :adaptBoardItem(board.toTicketBoardItem({...canonical(),status:kind==='CLOSED'?'CLOSED':'OPEN',reopenedAt:new Date()},kind,'C',null,null,{}));
      const tree=expand(jsxReact.createElement(Row,{ticket:t,viewType,toggleState:toggle}));
      const badges=walk(tree).filter(n=>n.props['data-testid']==='ticket-workflow-badge');
      assert.ok(badges.length);assert.equal(badges[0].props['data-workflow-status'],kind==='CLOSED'?'done':kind==='OPEN'?'reopened':'pending');
      assert.ok(walk(tree).some(n=>n.props['data-testid']==='ticket-workflow-status'&&n.props.dir==='rtl'));
    });
  }
  test('status field and badge use same label without restoring handler',()=>{
    const t=row(edge('A','B','PENDING_ACCEPTANCE'),canonical());
    const tree=walk(expand(jsxReact.createElement(Row,{ticket:t,viewType:'external',toggleState:'received',tableFields:['status','handler'],fieldDefinitions:[{id:'status'},{id:'handler'}]})));
    const text=tree.flatMap(n=>n.props.children).filter(v=>typeof v==='string').join(' ');
    assert.ok(text.includes('מחכה לאישור'));assert.ok(!tree.some(n=>n.props.value==='handler'));
  });
  for(const event of ['ticket:created','ticket:updated','ticket:closed','ticket:reopened','transfer:initiated','transfer:accepted','transfer:cancelled']){
    test(event+' reaches chain rooms and all inherited managers only',async()=>{
      const calls=[],lookups=[];const audience=new Audience({roomRepository:{async findRealtimeScopes(ids,system){lookups.push({ids,system});return scopes;}}});
      const pub=event.startsWith('transfer')?new TPub({audienceResolver:audience}):new Pub({audienceResolver:audience});
      pub.setIo({to:channels=>({emit:(name,payload)=>calls.push({channels,name,payload})})});
      const t=canonical();await (event.startsWith('transfer')?pub.publish(event,edge('B','C'),t):pub.publish(event,t));
      assert.equal(lookups.length,1);assert.equal(lookups[0].system,'S');assert.deepEqual(new Set(lookups[0].ids),new Set(['A','B','C']));
      const emitted=calls.find(c=>c.name===event);assert.ok(emitted);
      for(const r of ['A','B','C'])for(const role of ['ROOM_USER','ROOM_MANAGER','SYSTEM_ADMIN','ENVIRONMENT_ADMIN','SUPER_ADMIN']){
        const rooms=organizationRoomsForAccess({memberships:[{role,roomId:r,subEnvironmentId:'SE-'+r,environmentId:'E-'+r,systemId:'S'}]});
        assert.ok(rooms.some(c=>emitted.channels.includes(c)),event+'/'+r+'/'+role);
      }
      for(const c of ['room:Z','environment:E-Z','subEnvironment:SE-Z','system:OTHER','reviewer:system:S'])assert.ok(!emitted.channels.includes(c),c);
      assert.equal(new Set(emitted.channels).size,emitted.channels.length);
      assert.ok(calls.some(c=>c.name==='dashboard:invalidate'));
      for(const forbiddenKey of ['subject','description','fieldValues','createdBy','activeAssigneeIds'])assert.ok(!(forbiddenKey in emitted.payload));
      assert.equal(socket.shouldInvalidateWorkflowEvent(event,emitted.payload,'Z','EXTERNAL_SENT'),false);
      if(event!=='ticket:created')for(const r of ['A','B','C'])assert.equal(socket.shouldInvalidateWorkflowEvent(event,emitted.payload,r,'EXTERNAL_SENT'),true);
    });
  }
  test('audience ignores injected unrelated scopes and other systems',async()=>{
    const audience=new Audience({roomRepository:{async findRealtimeScopes(){return [...scopes,{_id:'Z',systemId:'S',environmentId:'SECRET'},{_id:'A',systemId:'OTHER',subEnvironmentId:'SECRET'}];}}});
    const channels=await audience.resolve(canonical(),['room:A']);assert.ok(!channels.some(c=>c.includes('SECRET')));assert.ok(channels.includes('environment:E-A'));
  });
  for(const Publisher of [Pub,TPub]){
    test(Publisher.name+' no IO means no lookup',async()=>{const p=new Publisher({audienceResolver:{resolve:forbidden}});await(Publisher===Pub?p.publish('ticket:closed',canonical()):p.publish('transfer:accepted',edge(),canonical()));});
    test(Publisher.name+' lookup failure is logged and preserves direct delivery',async()=>{
      const calls=[],logs=[];const p=new Publisher({logger:{warn:(...args)=>logs.push(args)},audienceResolver:{resolve:async()=>{throw new Error('DB unavailable');}}});
      p.setIo({to:channels=>({emit:(event)=>calls.push({channels,event})})});
      await(Publisher===Pub?p.publish('ticket:closed',canonical()):p.publish('transfer:accepted',edge('B','C'),canonical()));
      assert.ok(logs.some(l=>l[0]==='ticket.realtime_scope_lookup_failed'));assert.ok(calls.every(c=>c.channels.includes('room:A')));
    });
    test(Publisher.name+' emit failure never rejects committed operation',async()=>{
      const logs=[];const p=new Publisher({logger:{warn:(...args)=>logs.push(args)}});p.setIo({to(){throw new Error('transport');}});
      await(Publisher===Pub?p.publish('ticket:closed',canonical()):p.publish('transfer:accepted',edge(),canonical()));assert.equal(logs.length,1);
    });
  }
  test('room scope repository is bounded, narrow and system-filtered',async()=>{
    let filter,fields,timeout;const q={select(v){fields=v;return this;},maxTimeMS(v){timeout=v;return this;},lean(){return this;},async exec(){return scopes;}};
    const R=makeLoader(read,compile,{[P+'models/Room.js']:{find(f){filter=f;return q;}}})(PATHS.room);
    const r=new R();await r.findRealtimeScopes(['A','B'],'S');assert.deepEqual(filter,{_id:{$in:['A','B']},systemId:'S'});assert.equal(timeout,3000);assert.equal(fields,'_id systemId environmentId subEnvironmentId');
    filter=null;assert.deepEqual(await r.findRealtimeScopes([],'S'),[]);assert.equal(filter,null);
  });
  test('history query uses ObjectId, newest lifecycle version, no writes and one aggregate',async()=>{
    let pipeline,options,session;const q={option(v){options=v;return this;},session(v){session=v;return this;},async exec(){return [{_id:'id',versionAfter:7,reopenedAt:new Date()}];}};
    const H=makeLoader(read,compile,{[P+'modules/tickets/models/TicketHistory.js']:{aggregate(v){pipeline=v;return q;}}})(PATHS.history);
    const h=new H();const result=await h.latestReopenByTicketIds(['id','id']);assert.equal(pipeline[0].$match.ticketId.$in.length,1);assert.ok(pipeline[0].$match.ticketId.$in[0]instanceof ObjectId);
    assert.equal(pipeline[0].$match.eventType,'TICKET_REOPENED');assert.equal(pipeline[1].$sort.versionAfter,-1);assert.equal(result.get('id').versionAfter,7);assert.equal(options.maxTimeMS,5000);assert.equal(session,null);
    pipeline=null;assert.equal((await h.latestReopenByTicketIds([])).size,0);assert.equal(pipeline,null);
  });
  for(const kind of ['OPEN','CLOSED','EXTERNAL_SENT','EXTERNAL_RECEIVED'])test('authorized '+kind+' page derives reopen marker in one bounded batch',async()=>{
    const Query=load(PATHS.query),steps=[],ids=[];const t={...canonical(),status:kind==='CLOSED'?'CLOSED':'OPEN'};
    const raw=kind.startsWith('EXTERNAL')?[{...edge(),_ticket:t},{...edge('B','C'),_ticket:t}]:[t];
    const q=new Query({authorizationService:{async authorize(){steps.push('authorize');return {access:{managedRoomIds:[]}};}},categoryRepository:{},
      queryRepository:{async aggregateTickets(){steps.push('query');return [{items:raw,total:[{count:raw.length}]}];},async aggregateTransfers(){steps.push('query');return [{items:raw,total:[{count:raw.length}]}];}},
      capabilityService:{forAuthorizedItem:()=>({canChangePin:true})},ticketCapabilityService:{forTicket:()=>({canClose:false})},
      historyRepository:{async latestReopenByTicketIds(v){steps.push('history');ids.push(v);return new Map([['ticket',{versionAfter:8,reopenedAt:'2026-09-15T10:00:00Z'}]]);}}});
    const result=await q.list('user','A',kind,{page:1,limit:25,sortBy:'createdAt'});assert.equal(result.items.length,raw.length);assert.equal(result.pagination.totalItems,raw.length);assert.equal(steps[0],'authorize');
    if(kind==='CLOSED'){assert.equal(ids.length,0);assert.equal(result.items[0].ticket.reopenedAt,null);}else{assert.equal(ids.length,1);assert.deepEqual(ids[0],['ticket']);assert.ok(result.items.every(i=>i.ticket.reopenedAt));}
    assert.ok(result.items.every(i=>i.ticket.capabilities.canClose===false));assert.ok(!('reopenedAt'in t));
  });
  test('board permission failure does not query or enrich any data',async()=>{
    const Query=load(PATHS.query);const q=new Query({authorizationService:{authorize:async()=>{throw new Error('denied');}},queryRepository:{aggregateTransfers:forbidden},historyRepository:{latestReopenByTicketIds:forbidden}});
    await assert.rejects(()=>q.list('user','A','EXTERNAL_SENT',{}),/denied/);
  });
  test('ticket detail does not expose history until authorization succeeds',async()=>{
    const S=load(PATHS.ticket);const s=new S({authorizationService:{resolveAccess:async()=>({}),canView:()=>false},ticketRepository:{findById:async()=>canonical()},historyRepository:{latestReopenByTicketIds:forbidden}});
    await assert.rejects(()=>s.get('unknown','ticket'),e=>e.code==='TICKET_NOT_FOUND');
  });
  test('ticket details preserve creator, assignment, SLA fields and marker after reload',async()=>{
    const S=load(PATHS.ticket);const t=canonical();const s=new S({authorizationService:{resolveAccess:async()=>({}),canView:()=>true},ticketRepository:{findById:async()=>t},capabilityService:{forTicket:()=>({canReopen:false})},
      assigneeSummaryService:{forTicket:async()=>[]},historyRepository:{latestReopenByTicketIds:async()=>new Map([['ticket',{versionAfter:8,reopenedAt:'2026-09-15T10:00:00Z'}]])}});
    const dto=await s.get('user','ticket');assert.equal(dto.creator.id,'original');assert.deepEqual(dto.activeAssigneeIds,[]);assert.equal(dto.reopenedAt,'2026-09-15T10:00:00Z');assert.deepEqual(dto.fieldValues,t.fieldValues);assert.ok(!('reopenedAt'in t));
  });
  test('future history version is not applied to an older ticket snapshot',async()=>{
    const S=load(PATHS.ticket);const s=new S({historyRepository:{latestReopenByTicketIds:async()=>new Map([['ticket',{versionAfter:12,reopenedAt:new Date()}]])}});
    assert.equal((await s.withReopenMarkers([canonical()]))[0].reopenedAt,null);
  });
  test('repository close/reopen stays optimistic and never creates another ticket',async()=>{
    const calls=[];const R=makeLoader(read,compile,{[P+'modules/tickets/models/Ticket.js']:{findOneAndUpdate(...args){calls.push(args);return {lean(){return this;},exec:async()=>canonical()};}}})(PATHS.ticketRepo);
    const r=new R();await r.close('ticket',9,{status:'CLOSED'});await r.reopen('ticket',10);
    assert.deepEqual(calls[0][0],{_id:'ticket',status:'OPEN',version:9,activeTransferId:null});assert.equal(calls[1][0].status,'CLOSED');assert.equal(calls[1][0].version,10);
    for(const [,updates]of calls){assert.equal(updates.$inc.version,1);assert.ok(!('createdBy'in updates.$set));assert.ok(!('visibleRoomIds'in updates.$set));}
  });
  function chainFixture({auto=false,failHistory=null,withSla=false,failSla=null}={}) {
    const Authorization=load(PATHS.auth),Capability=load(PATHS.cap),TransferAuthorization=load(PATHS.tauth),TransferService=load(PATHS.transfer),TicketService=load(PATHS.ticket);
    let state={ticket:{...canonical(),environmentId:'E-A',subEnvironmentId:'SE-A',currentRoomId:'A',visibleRoomIds:['A'],version:1},transfers:[],history:[],slaEvents:[]};
    const slaCore=load(P+'modules/sla/slaCore.js');
    const slaPolicy={...slaCore.normalizePolicy({mode:'date',fieldId:'received',duration:{value:7,unit:'days'}},{fields:[{id:'received',type:'date'}]}),roomId:'A',version:2};
    if(withSla){state.ticket.createdAt=new Date('2026-09-14T07:00:00Z');state.ticket.fieldValues.received='2026-09-14';state.ticket.sla=slaCore.takeSnapshot(state.ticket,slaPolicy,new Date('2026-09-14T07:00:00Z'));}
    const events=[],pending=[],session={},stats={transactions:0}, warnings=[];let inTransaction=false;
    const roles=(id)=>auto?[{userId:id,role:'SUPER_ADMIN',systemId:'S',scopeType:'SYSTEM',scopeId:'S',isActive:true}]
      :[{userId:id,role:'ROOM_USER',systemId:'S',environmentId:'E-'+id,subEnvironmentId:'SE-'+id,roomId:id,scopeType:'ROOM',scopeId:id,isActive:true}];
    const auth=new Authorization({scopeResolver:{resolveEffectiveAccess:async(id)=>({userId:id,isActive:true,roomIds:auto?['A','B','C']:[id],memberships:roles(id),managedRoomIds:[]})}});
    const cap=new Capability({authorizationService:auth});
    const checkSession=(o)=>{assert.equal(inTransaction,true);assert.equal(o?.session,session);};
    const transactionRunner={async run(fn){assert.equal(inTransaction,false);stats.transactions++;const before=clone(state);inTransaction=true;try{return await fn(session);}catch(e){state=before;throw e;}finally{inTransaction=false;}}};
    const ticketRepository={
      async updateOpen(id,version,updates,o){checkSession(o);if(state.ticket.version!==version||state.ticket.status!=='OPEN'||state.ticket.activeTransferId)return null;state.ticket={...state.ticket,...clone(updates),version:version+1};return clone(state.ticket);},
      findById:async(id)=>id==='ticket'?clone(state.ticket):null,
      async beginTransfer(id,version,updates,o){checkSession(o);if(state.ticket.version!==version||state.ticket.status!=='OPEN'||state.ticket.activeTransferId)return null;state.ticket={...state.ticket,...clone(updates),version:version+1};return clone(state.ticket);},
      async resolveTransfer(id,version,tid,room,updates,o){checkSession(o);if(state.ticket.version!==version||state.ticket.activeTransferId!==tid||state.ticket.currentRoomId!==room||state.ticket.status!=='OPEN')return null;state.ticket={...state.ticket,...clone(updates),version:version+1};return clone(state.ticket);},
      async close(id,version,updates,o){checkSession(o);if(state.ticket.version!==version||state.ticket.activeTransferId||state.ticket.status!=='OPEN')return null;state.ticket={...state.ticket,...clone(updates),version:version+1};return clone(state.ticket);},
      async reopen(id,version,o){checkSession(o);if(state.ticket.version!==version||state.ticket.activeTransferId||state.ticket.status!=='CLOSED')return null;state.ticket={...state.ticket,status:'OPEN',closedBy:null,closedAt:null,closureSummary:null,version:version+1,...(Object.hasOwn(o,'sla')?{sla:clone(o.sla)}:{})};for(const key of ['treatment','status','closingDate','closedAt','closureSummary'])delete state.ticket.fieldValues[key];return clone(state.ticket);}
    };
    const transferRepository={
      nextSequence:async()=>state.transfers.length+1,
      async create(payload,o){checkSession(o);const t={_id:'transfer-'+payload.sequence,...clone(payload)};state.transfers.push(t);return {...clone(t),toObject:()=>clone(t)};},
      findById:async(id)=>clone(state.transfers.find(t=>t._id===id)||null),
      async acceptPending(id,updates,o){checkSession(o);const t=state.transfers.find(t=>t._id===id&&t.status==='PENDING_ACCEPTANCE');if(!t)return null;Object.assign(t,clone(updates),{status:'ACCEPTED'});return clone(t);},
      async cancelPending(id,updates,o){checkSession(o);const t=state.transfers.find(t=>t._id===id&&t.status==='PENDING_ACCEPTANCE');if(!t)return null;Object.assign(t,clone(updates),{status:'CANCELLED'});return clone(t);}
    };
    const historyRepository={
      async append(payload,o){checkSession(o);if(payload.eventType===failHistory)throw new Error('history failure');state.history.push({...clone(payload),createdAt:new Date()});},
      async latestReopenByTicketIds(ids){const map=new Map();for(const h of state.history)if(ids.includes(String(h.ticketId))&&h.eventType==='TICKET_REOPENED')map.set(String(h.ticketId),{versionAfter:h.versionAfter,reopenedAt:h.createdAt});return map;}
    };
    const organization={integrityService:{async resolveRoom(id,o){if(o?.session)checkSession(o);const r=scopes.find(r=>r._id===id);if(!r)throw new Error('unknown room');return {system:{_id:'S',key:'TMR'},environment:{_id:r.environmentId},subEnvironment:{_id:r.subEnvironmentId},room:{_id:id}};}}};
    const audience=new Audience({roomRepository:{findRealtimeScopes:async()=>scopes}});
    const wrap=(pub)=>{pub.setIo({to:channels=>({emit:(event,payload)=>events.push({channels,event,payload})})});return {publish(...args){assert.equal(inTransaction,false);const p=pub.publish(...args);pending.push(Promise.resolve(p));}};};
    const logger={warn:(...args)=>warnings.push(args)};
    const summaries={forTicket:async()=>[],mapByIds:async(ids)=>new Map(ids.filter(Boolean).map(id=>[String(id),{id:String(id),displayName:String(id)}]))};
    const shared={authorizationService:auth,capabilityService:cap,transactionRunner,organization,ticketRepository,historyRepository,transferRepository,assigneeSummaryService:summaries};
    const transfer=new TransferService({...shared,transferAuthorizationService:new TransferAuthorization({ticketAuthorizationService:auth}),
      assignmentRepository:{findActiveByTicketId:async()=>[],endActive:forbidden},realtimePublisher:wrap(new TPub({audienceResolver:audience,logger}))});
    let slaService;
    if(withSla){
      const Sla=load(P+'modules/sla/SlaService.js');slaService=new Sla({});
      slaService.lockPolicy=slaService.readPolicy=async(roomId,sessionArg)=>{assert.equal(roomId,'A');checkSession({session:sessionArg});return clone(slaPolicy);};
      slaService.record=async(ticket,kind,actorId,sessionArg,details,at)=>{checkSession({session:sessionArg});if(kind===failSla)throw new Error('SLA event failure');state.slaEvents.push({ticketId:ticket._id,kind,actorId,details:clone(details),at});};
    }
    const ticket=new TicketService({...shared,slaService,realtimePublisher:wrap(new Pub({audienceResolver:audience,logger}))});
    return {transfer,ticket,state:()=>clone(state),events,stats,warnings,
      send:async(actor,to)=>transfer.initiate(actor,'ticket',state.ticket.version,{destinationRoomId:to,reason:'Chain verification'}),
      accept:async(actor,id)=>transfer.accept(actor,id,state.ticket.version),
      close:async(actor,version=state.ticket.version)=>ticket.close(actor,'ticket',version,'Closed for chain test'),
      reopen:async(actor,version=state.ticket.version)=>ticket.reopen(actor,'ticket',version),
      flush:async()=>{await Promise.all(pending);}};
  }
  test('complete A to B to C workflow: pending, accepted, closed, reopened, same identity',async()=>{
    const f=chainFixture();const original=f.state().ticket;const ab=await f.send('A','B');assert.equal(ab.transfer.status,'PENDING_ACCEPTANCE');
    assert.equal(workflow.getTicketWorkflowLabel(row(f.state().transfers[0],f.state().ticket)),'מחכה לאישור');
    await assert.rejects(()=>f.close('B'));await f.accept('B',ab.transfer.id);
    assert.equal(f.state().transfers[0].acceptedBy,'B');assert.equal(workflow.getTicketWorkflowLabel(row(f.state().transfers[0],f.state().ticket)),'מחכה לטיפול בחדר');
    const bc=await f.send('B','C');let s=f.state();assert.equal(s.transfers[0].status,'ACCEPTED');assert.equal(s.transfers[1].status,'PENDING_ACCEPTANCE');
    assert.equal(row(s.transfers[0],s.ticket).submissionStatus,'processing');assert.equal(row(s.transfers[1],s.ticket).submissionStatus,'pending');
    await f.accept('C',bc.transfer.id);await assert.rejects(()=>f.close('A'));await f.close('C');s=f.state();
    for(const tr of s.transfers)for(const kind of ['EXTERNAL_SENT','EXTERNAL_RECEIVED'])assert.equal(workflow.getTicketWorkflowLabel(row(tr,s.ticket,kind)),'הפנייה נסגרה');
    await assert.rejects(()=>f.reopen('A'));await f.reopen('C');s=f.state();const projected=await f.ticket.get('A','ticket');
    assert.ok(projected.reopenedAt);assert.equal(projected.creator.id,'original');assert.equal(projected.currentRoomId,'C');assert.equal(projected.id,original._id);assert.equal(projected.ticketNumber,original.ticketNumber);
    assert.deepEqual(s.ticket.activeAssigneeIds,[]);assert.deepEqual(s.ticket.fieldValues,original.fieldValues);assert.ok(s.transfers.every(t=>t.status==='ACCEPTED'));
    assert.equal(s.history.filter(h=>h.eventType==='TICKET_REOPENED').length,1);assert.equal(s.history.filter(h=>h.eventType==='TICKET_CLOSED').length,1);
    await f.flush();assert.equal(f.warnings.length,0);
    for(const e of f.events.filter(e=>['ticket:closed','ticket:reopened'].includes(e.event)))for(const r of ['A','B','C'])assert.ok(e.channels.includes('environment:E-'+r));
  });
  test('automatic acceptance uses same chain lifecycle without fabricated waiting/assignment',async()=>{
    const f=chainFixture({auto:true});const ab=await f.send('admin','B');const bc=await f.send('admin','C');
    assert.equal(ab.transfer.status,'ACCEPTED');assert.equal(bc.transfer.status,'ACCEPTED');assert.equal(bc.transfer.acceptedBy.id,'admin');
    await f.close('admin');await f.reopen('admin');const s=f.state();assert.deepEqual(s.ticket.activeAssigneeIds,[]);assert.equal(s.ticket.createdBy,'original');assert.ok(s.transfers.every(t=>t.acceptedBy==='admin'));await f.flush();
  });
  test('cancelled later edge keeps earlier acceptance and common closure/reopen',async()=>{
    const f=chainFixture();const ab=await f.send('A','B');await f.accept('B',ab.transfer.id);const bc=await f.send('B','C');
    await f.transfer.cancel('B',bc.transfer.id,f.state().ticket.version,'Test cancellation');let s=f.state();assert.equal(s.ticket.currentRoomId,'B');assert.equal(s.transfers[0].status,'ACCEPTED');assert.equal(s.transfers[1].status,'CANCELLED');
    await f.close('B');s=f.state();assert.deepEqual(workflow.getTicketWorkflowBadges(row(s.transfers[1],s.ticket)),['done','cancelled']);await f.reopen('B');assert.equal(f.state().transfers[1].status,'CANCELLED');await f.flush();
  });
  test('multiple close/reopen cycles preserve every history event',async()=>{
    const f=chainFixture({auto:true});await f.send('admin','B');for(let i=0;i<3;i++){await f.close('admin');assert.equal((await f.ticket.get('admin','ticket')).reopenedAt,null);await f.reopen('admin');assert.ok((await f.ticket.get('admin','ticket')).reopenedAt);}
    const h=f.state().history;assert.equal(h.filter(h=>h.eventType==='TICKET_CLOSED').length,3);assert.equal(h.filter(h=>h.eventType==='TICKET_REOPENED').length,3);await f.flush();
  });
  test('returning to a previous room does not create a new ticket or reset old approvals',async()=>{
    const f=chainFixture({auto:true});await f.send('admin','B');await f.send('admin','C');await f.send('admin','A');const s=f.state();
    assert.equal(s.ticket.currentRoomId,'A');assert.equal(s.ticket._id,'ticket');assert.deepEqual(new Set(s.ticket.visibleRoomIds),new Set(['A','B','C']));assert.equal(s.transfers.length,3);assert.ok(s.transfers.every(t=>t.status==='ACCEPTED'));await f.flush();
  });
  for(const lifecycle of ['TICKET_CLOSED','TICKET_REOPENED'])test('history failure rolls back '+lifecycle+' and emits nothing new',async()=>{
    const f=chainFixture({auto:true,failHistory:lifecycle});await f.send('admin','B');if(lifecycle==='TICKET_REOPENED')await f.close('admin');await f.flush();
    const before=f.state(),eventCount=f.events.length;await assert.rejects(()=>lifecycle==='TICKET_CLOSED'?f.close('admin'):f.reopen('admin'),/history failure/);await f.flush();assert.deepEqual(f.state(),before);assert.equal(f.events.length,eventCount);
  });
  test('stale close version fails without state/history mutation',async()=>{const f=chainFixture({auto:true});await f.send('admin','B');const before=f.state();await assert.rejects(()=>f.close('admin',1),e=>e.code==='VERSION_CONFLICT');assert.deepEqual(f.state(),before);await f.flush();});


  // Merge-specific checks: real SLA lifecycle functions run inside the same
  // in-memory transaction fixture as real transfer/close/reopen services.
  for(const auto of [false,true]){
    test('SLA target and original owner survive '+(auto?'automatic':'manual')+' A-B-C transfers',async()=>{
      const f=chainFixture({auto,withSla:true}),before=f.state().ticket;
      const ab=await f.send(auto?'admin':'A','B');if(!auto)await f.accept('B',ab.transfer.id);
      assert.deepEqual(f.state().ticket.sla,before.sla);
      const bc=await f.send(auto?'admin':'B','C');if(!auto)await f.accept('C',bc.transfer.id);
      const s=f.state();assert.deepEqual(s.ticket.sla,before.sla);assert.equal(s.ticket.originalRoomId,'A');assert.equal(s.ticket.sla.policyRoomId,'A');assert.equal(s.ticket.currentRoomId,'C');
      assert.equal(s.ticket.createdBy,'original');assert.deepEqual(s.ticket.activeAssigneeIds,[]);assert.equal(s.slaEvents.length,0);await f.flush();
    });
    test('SLA closure freezes and reopening preserves original due date for '+(auto?'automatic':'manual')+' chain',async()=>{
      const f=chainFixture({auto,withSla:true}),before=f.state().ticket.sla,actor=auto?'admin':'C';
      const ab=await f.send(auto?'admin':'A','B');if(!auto)await f.accept('B',ab.transfer.id);
      const bc=await f.send(auto?'admin':'B','C');if(!auto)await f.accept('C',bc.transfer.id);
      await f.close(actor);let s=f.state();const core=load(P+'modules/sla/slaCore.js');
      assert.deepEqual(s.ticket.sla.dueAt,before.dueAt);assert.equal(s.slaEvents.at(-1).kind,'CLOSED');
      assert.equal(core.statusOf(s.ticket,new Date('2035-01-01')),core.statusOf(s.ticket,new Date('2030-01-01')));
      for(const tr of s.transfers)for(const kind of ['EXTERNAL_SENT','EXTERNAL_RECEIVED']){const r=row(tr,s.ticket,kind);assert.equal(workflow.getTicketWorkflowLabel(r),'הפנייה נסגרה');assert.ok(r.sla.status.startsWith('closed_'));}
      const reopened=await f.reopen(actor);s=f.state();assert.ok(reopened.reopenedAt,'Immediate mutation response includes reopening marker');
      assert.deepEqual(s.ticket.sla.dueAt,before.dueAt);assert.deepEqual(s.ticket.sla.baseAt,before.baseAt);assert.equal(s.ticket.sla.cycle,before.cycle+1);assert.notEqual(s.ticket.sla.identity,before.identity);
      assert.equal(s.slaEvents.at(-1).kind,'REOPENED');assert.equal(s.ticket.currentRoomId,'C');assert.ok(s.transfers.every(t=>t.status==='ACCEPTED'));
      const dto=await f.ticket.get(auto?'admin':'A','ticket');assert.ok(dto.reopenedAt);assert.equal(dto.sla.dueAt,new Date(before.dueAt).toISOString());assert.equal(dto.creator.id,'original');await f.flush();
    });
  }
  test('cancelling a later transfer neither resets SLA nor changes earlier approval',async()=>{
    const f=chainFixture({withSla:true}),before=f.state().ticket.sla;const ab=await f.send('A','B');await f.accept('B',ab.transfer.id);const bc=await f.send('B','C');
    await f.transfer.cancel('B',bc.transfer.id,f.state().ticket.version,'Cancel test');const s=f.state();assert.deepEqual(s.ticket.sla,before);assert.equal(s.transfers[0].status,'ACCEPTED');assert.equal(s.transfers[1].status,'CANCELLED');assert.equal(s.slaEvents.length,0);await f.flush();
  });
  for(const kind of ['CLOSED','REOPENED'])test('SLA '+kind+' failure rolls back lifecycle and emits no success',async()=>{
    const f=chainFixture({auto:true,withSla:true,failSla:kind});await f.send('admin','B');if(kind==='REOPENED')await f.close('admin');await f.flush();const before=f.state(),n=f.events.length;
    await assert.rejects(()=>kind==='CLOSED'?f.close('admin'):f.reopen('admin'),/SLA event failure/);await f.flush();assert.deepEqual(f.state(),before);assert.equal(f.events.length,n);
  });
  for(const kind of ['TICKET_CLOSED','TICKET_REOPENED'])test('history failure after SLA '+kind+' change rolls back both histories',async()=>{
    const f=chainFixture({auto:true,withSla:true,failHistory:kind});await f.send('admin','B');if(kind==='TICKET_REOPENED')await f.close('admin');await f.flush();const before=f.state(),n=f.events.length;
    await assert.rejects(()=>kind==='TICKET_CLOSED'?f.close('admin'):f.reopen('admin'),/history failure/);await f.flush();assert.deepEqual(f.state(),before);assert.equal(f.events.length,n);
  });
  test('editing a reopened ticket retains both its reopening marker and SLA',async()=>{
    const f=chainFixture({auto:true,withSla:true});await f.send('admin','B');await f.close('admin');await f.reopen('admin');const before=f.state().ticket.sla;
    const dto=await f.ticket.update('admin','ticket',f.state().ticket.version,{subject:'Updated subject'});assert.ok(dto.reopenedAt);assert.equal(dto.subject,'Updated subject');assert.equal(dto.sla.dueAt,new Date(before.dueAt).toISOString());assert.equal(dto.creator.id,'original');assert.deepEqual(f.state().ticket.sla,before);await f.flush();
  });
  for(const status of ['PENDING_ACCEPTANCE','ACCEPTED'])for(const kind of ['EXTERNAL_SENT','EXTERNAL_RECEIVED'])test(kind+' renders separate workflow and SLA badges for '+status,()=>{
    const core=load(P+'modules/sla/slaCore.js'),t={...canonical(),sla:{enabled:true,dueAt:new Date('2030-01-01T05:00:00Z')}};
    const r=row(edge('A','B',status),t,kind),tree=walk(expand(jsxReact.createElement(Row,{ticket:r,viewType:'external',toggleState:kind==='EXTERNAL_SENT'?'sent':'received',tableFields:[],fieldDefinitions:[]})));
    assert.ok(tree.some(n=>n.props['data-testid']==='ticket-workflow-status'));assert.ok(tree.some(n=>n.props['data-sla-state']===r.sla.status));assert.equal(r.sla.dueAt,'2030-01-01T05:00:00.000Z');
    assert.equal(r.submissionStatus,status==='PENDING_ACCEPTANCE'?'pending':'processing');
  });
  for(const kind of ['EXTERNAL_SENT','EXTERNAL_RECEIVED'])test(kind+' SLA filter still targets canonical joined ticket before pagination',()=>{
    const Q=load(PATHS.query),q=new Q({}),now=new Date('2026-09-15T00:00:00Z');
    const pipeline=q.transferPipeline('A',kind,{slaStatus:'breached',page:2,limit:10,sortBy:'initiatedAt',sortDirection:'desc'},now);
    const i=pipeline.findIndex(x=>x.$match?.['_ticket.sla.enabled']===true);assert.ok(i>0);assert.equal(pipeline[i].$match['_ticket.status'],'OPEN');assert.ok(i<pipeline.findIndex(x=>x.$facet));
  });
  test('SLA-enabled and disabled ticket DTOs retain workflow markers without stale closure',()=>{
    const dto=load(PATHS.tdto);for(const sla of [null,{enabled:true,dueAt:new Date('2030-01-01T05:00Z')}]){
      const t={...canonical(),sla,reopenedAt:'2026-09-15T10:00:00Z'},d=dto.toTicketDto(t,{},[],new Date('2026-09-15T00:00Z'));assert.equal(d.reopenedAt,t.reopenedAt);assert.equal(d.closure,null);assert.equal(d.creator.id,'original');if(sla)assert.equal(d.sla.evaluatedAt,'2026-09-15T00:00:00.000Z');else assert.equal(d.sla,null);
    }
  });

  // Minimal React hook scheduler; real hook and adapter, fake HTTP/socket only.
  function hookFixture() {
    const slots=[],effects=[],requests=[],subscriptions=[];let cursor=0,result,enabled=true,room='A';
    const R={
      useState(initial){const i=cursor++;if(!slots[i])slots[i]={value:typeof initial==='function'?initial():initial};return [slots[i].value,(value)=>{slots[i].value=typeof value==='function'?value(slots[i].value):value;}];},
      useRef(initial){const i=cursor++;if(!slots[i])slots[i]={current:initial};return slots[i];},
      useMemo(fn,deps){const i=cursor++;if(!slots[i]||deps.some((v,j)=>!Object.is(v,slots[i].deps[j])))slots[i]={deps,value:fn()};return slots[i].value;},
      useEffect(fn,deps){const i=cursor++;const old=slots[i];if(!old||!deps||deps.some((v,j)=>!Object.is(v,old.deps?.[j]))){effects.push(()=>{old?.cleanup?.();const record={deps,cleanup:fn()};slots[i]=record;});}}
    };
    const api={getBoardItems(args){let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b;});requests.push({args,resolve,reject});return promise;},getBoardCategories:async()=>({data:{items:[]}})};
    const hookLoad=makeLoader(read,compile,{react:asReact(R),[PATHS.socket]:{subscribeBoardRealtime(options){subscriptions.push(options);return ()=>{options.disposed=true;};}},
      ['tamar-front/src/features/tickets/boards/api/ticketBoardsApi.js']:{ticketBoardsApi:api},['tamar-front/src/features/tickets/boards/api/boardApiErrors.js']:{BoardApiError:Error}});
    const use=hookLoad(PATHS.hook).useTicketBoard;
    const render=()=>{cursor=0;result=use({roomId:room,boardType:'EXTERNAL_SENT',query:{},enabled});while(effects.length)effects.shift()();return result;};
    render();return {requests,render,get:()=>result,notify:()=>subscriptions.findLast(s=>!s.disposed).onInvalidate(),disable(){enabled=false;render();},switchRoom(v){room=v;render();},unmount(){for(const slot of slots)slot?.cleanup?.();}};
  }
  const response=(status='OPEN')=>({data:{items:[board.toTransferBoardItem(edge(),{...canonical(),status},'EXTERNAL_SENT','A',null,null,{},status==='OPEN'?'PROCESSING':'DONE')],pagination:{totalItems:1}}});
  test('workflow event during an in-flight load schedules exactly one follow-up',async()=>{
    const f=hookFixture();assert.equal(f.requests.length,1);for(let i=0;i<5;i++)f.notify();f.requests[0].resolve(response());await flush();assert.equal(f.requests.length,2);
    f.requests[1].resolve(response('CLOSED'));await flush();const output=f.render();assert.equal(output.items[0].status,'closed');assert.equal(f.requests.length,2);f.unmount();
  });
  test('disabling board discards queued workflow refresh',async()=>{
    const f=hookFixture();f.notify();f.disable();f.requests[0].resolve(response());await flush();assert.equal(f.requests.length,1);f.unmount();
  });
  test('changing room cannot replay queued refresh against old room',async()=>{
    const f=hookFixture();f.notify();f.switchRoom('B');assert.equal(f.requests.length,2);f.requests[0].resolve(response('CLOSED'));f.requests[1].resolve(response());await flush();assert.equal(f.requests.length,2);assert.equal(f.requests[1].args.roomId,'B');f.unmount();
  });
  test('unmount aborts queued reload and cleans subscriptions',async()=>{
    const f=hookFixture();f.notify();f.unmount();f.requests[0].resolve(response());await flush();assert.equal(f.requests.length,1);assert.equal(f.requests[0].args.signal.aborted,true);
  });
  test('failed in-flight request still honors one real invalidation without retry loop',async()=>{
    const f=hookFixture();f.notify();f.requests[0].reject(new Error('temporary error'));await flush();assert.equal(f.requests.length,2);f.requests[1].reject(new Error('still unavailable'));await flush();assert.equal(f.requests.length,2);f.unmount();
  });
  test('service container wires shared audience and lifecycle history into real services',()=>{
    const text=read(P+'services/createServiceContainer.js');assert.match(text,/new TicketRealtimeAudienceResolver\(\{\s*roomRepository: organization\.roomRepository/);
    assert.match(text,/new TicketRealtimePublisher\(\{ logger, audienceResolver: ticketAudienceResolver/);assert.match(text,/new TicketTransferRealtimePublisher\(\{ logger, audienceResolver: ticketAudienceResolver/);
    assert.match(text,/queryRepository: boardQueryRepository,\s*historyRepository: ticketHistoryRepository/);
  });
  test('modal keeps original history labels and presents reopened/closed lifecycle',()=>{
    const text=read('tamar-front/src/pages/TicketListPage/TicketModal.jsx');assert.match(text,/resolvedTicket\.reopenedAt \? 'הפנייה נפתחה מחדש'/);assert.match(text,/resolvedTicket\.status === 'CLOSED' \? 'הפנייה נסגרה'/);assert.match(text,/העברת הפנייה התקבלה אוטומטית/);
  });
  const results=[];for(const {name,fn}of tests){try{await fn();results.push({name,result:'PASS'});log('[PASS] '+name);}catch(error){results.push({name,result:'FAIL',message:error.stack||error.message});log('[FAIL] '+name+'\n'+(error.stack||error.message));}}
  const failed=results.filter(r=>r.result==='FAIL');const summary={total:results.length,passed:results.length-failed.length,failed:failed.length,results};
  if(failed.length){const e=new Error('Transfer chain checks failed: '+failed.length+'/'+results.length);e.results=summary;throw e;}
  log('CHAIN CHECKS: '+summary.passed+'/'+summary.total+' PASS (isolated; not live DB/browser)');return summary;
}
module.exports={verify};
if(require.main===module){const i=process.argv.indexOf('--root');const root=i>=0?process.argv[i+1]:process.argv[2];if(!root){console.error('Use --root <Tamar source directory>');process.exitCode=1;}else{verify(path.resolve(root)).catch(e=>{console.error(e.message);process.exitCode=1;});}}
