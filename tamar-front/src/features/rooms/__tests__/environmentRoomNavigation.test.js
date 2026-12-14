import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { pathToFileURL } from 'node:url';
import { create } from 'zustand';
import { runAuthenticationRetry } from '../../auth/startupRetry.js';
import { createNavigationRuntime, routeView, routeUrl, viewUrl, parseRoute } from '../../../app/routing/tamarNavigation.js';
import { hasApplicationAccess } from '../../auth/applicationAccess.js';
import * as lastRoomStorage from '../services/lastRoomStorage.js';

// Execute the actual session-store body with real hierarchy policy functions.
// Only authentication/transport/browser storage are synthetic; no network opens.
const sourceRoot=process.env.TAMAR_ENV_SOURCE||process.cwd();
const policy=await import(pathToFileURL(path.join(sourceRoot,'src/features/rooms/services/hierarchyAutoEntry.js')));
const sid='1'.repeat(24),eid='2'.repeat(24),other='3'.repeat(24),sub='4'.repeat(24),rid='5'.repeat(24);
const environment={id:eid,systemId:sid,name:'Chosen environment'},second={id:other,systemId:sid,name:'Other environment'};
const parent={id:sub,environmentId:eid,systemId:sid,name:'Parent'};
const room={id:rid,environmentId:eid,subEnvironmentId:sub,systemId:sid,name:'Only room'};
function hierarchy(){return{systems:[{id:sid}],environments:[environment,second],subEnvironments:[parent],rooms:[room]};}
function harness({storage=new Map(),local=new Map(),search='',hash='',historyState=null,organization=hierarchy(),creator=true}={}){
 let currentHierarchy=organization,guard=action=>action(),loader=null;const listeners=new Map(),entries=[];
 const location={pathname:'/',search,hash,origin:'http://127.0.0.1:5196',href:'http://127.0.0.1:5196/'+search+hash};
 const setUrl=value=>{if(!value)return;const u=new URL(value,location.href);Object.assign(location,{pathname:u.pathname,search:u.search,hash:u.hash,href:u.href});};
 const history={state:historyState,pushState(state,_title,url){this.state=state;setUrl(url);entries.push({state,url});},replaceState(state,_title,url){this.state=state;setUrl(url);}};
 const window={location,history,localStorage:{getItem:k=>local.get(k)??null,setItem:(k,v)=>local.set(k,v),removeItem:k=>local.delete(k)},sessionStorage:{getItem:k=>storage.get(k)??null,setItem:(k,v)=>storage.set(k,v),removeItem:k=>storage.delete(k)},addEventListener:(type,fn)=>listeners.set(type,fn),removeEventListener:(type,fn)=>{if(listeners.get(type)===fn)listeners.delete(type);}};
 const tamarNavigation=createNavigationRuntime(window);
 tamarNavigation.bind((to,options)=>{history[options.replace?'replaceState':'pushState'](options.state,'','#'+to);});
 const capabilities={organizationHierarchy:{canCreateRoom:creator,canCreateSubEnvironment:creator,environmentAdminEnvironmentIds:creator?[eid]:[],superAdminSystemIds:[],systemAdminSubEnvironmentIds:[],roomManagerSubEnvironmentIds:[]}};
 const result=()=>({authState:{status:'AUTHORIZED',user:{id:'synthetic-user',personalNumber:'0012345'},memberships:[{role:creator?'ENVIRONMENT_ADMIN':'ROOM_USER',scopeId:eid}],capabilities},hierarchy:currentHierarchy});
 const runtime={mode:'organizational-sso',prepareRequest(){},clear(){}};
 const original=fs.readFileSync(path.join(sourceRoot,'src/store/session.store.js'),'utf8');
 const source=original.replace(/^import .*;\r?\n/gm,'').replaceAll('export const ','const ');
 const context={create,AbortController,runAuthenticationRetry,...policy,...lastRoomStorage,tamarNavigation,routeView,routeUrl,viewUrl,parseRoute,hasApplicationAccess,URL,URLSearchParams,Promise,queueMicrotask,setTimeout,clearTimeout,window,
  getRuntimeAuthentication:async()=>runtime,loadRuntimeOrganizationContext:async options=>{
   const context=loader?await loader():result();
   options.onAccessDecision?.(context.authState);
   return context;
  },
  runSettingsGuardedTransition:action=>guard(action),closeBoardSocket(){},refreshSubscribedData(){},suspendAccessTokenProvider(){},revokeCurrentAccessSession:async()=>({serverSessionEnded:true}),module:{exports:{}}};
 vm.runInNewContext(source+'\nmodule.exports={useSessionStore};',context,{filename:path.join(sourceRoot,'src/store/session.store.js')});
 const store=context.module.exports.useSessionStore;
 return{store,storage,local,navigation:tamarNavigation,window,entries,capabilities,result,initialize:()=>store.getState().initializeRuntimeContext(),setHierarchy:h=>{currentHierarchy=h;},setLoader:f=>{loader=f;},setGuard:g=>{guard=g;},pop:(state,url)=>{history.state=state;setUrl(url.includes('#')?url:'#'+(url.startsWith('/?roomId=')?'/dashboard'+url.slice(1):url));tamarNavigation.accept({...parseRoute(location.hash.slice(1)),state});return store.getState().revalidateBrowserEntry();}};
}
const state=h=>h.store.getState();
const assertDirectory=(h,id=eid,parentId=null)=>{assert.equal(state(h).currentView,'hierarchy');assert.equal(state(h).selectedEnvironment?.id,id);assert.equal(state(h).selectedRoom,null);assert.equal(state(h).hierarchySubEnvironmentId,parentId);};

for (const authState of [
 {status:'ACCESS_REQUIRED',reason:'NO_ACTIVE_MEMBERSHIPS',user:{id:'synthetic-user'}},
 {status:'ACCESS_REQUIRED',reason:'USER_NOT_PROVISIONED',identity:{subject:'unprovisioned'}},
 {status:'ACCESS_REQUEST_PENDING'}
]) test(`AUTH-HISTORY ${authState.reason || authState.status} cannot enter the shell through Back or Forward`, async()=>{
 const h=harness(); await h.initialize(); state(h).confirmEnvironment(environment); state(h).selectRoom(room);
 h.setLoader(async()=>({authState,hierarchy:{systems:[],environments:[],subEnvironments:[],rooms:[]}}));
 for(const entry of [snapshot('directory'),snapshot('room'),{view:'super_admin'}]) {
  const checking=h.pop(entry, entry.view==='super_admin'?'/super-admin/overview':'/?roomId='+rid);
  assert.notEqual(state(h).currentView,'super_admin','a pending Back cannot enter the requested administrative route');
  await checking;
  assert.equal(hasApplicationAccess(state(h)),false);
  assert.equal(state(h).currentView, authState.reason === 'USER_NOT_PROVISIONED' ? 'hierarchy' : 'access_requests');
  assert.equal(state(h).selectedRoom,null); assert.equal(state(h).memberships.length,0);
 }
});
test('AUTH-HISTORY expired credentials on Back clear prior user and room',async()=>{
 const h=harness(); await h.initialize(); state(h).confirmEnvironment(environment); state(h).selectRoom(room);
 h.setLoader(async()=>{throw Object.assign(new Error('expired'),{status:401});});
 await h.pop(snapshot('room'),'/?roomId='+rid);
 assert.equal(state(h).authStatus,'expired'); assert.equal(hasApplicationAccess(state(h)),false);
 assert.equal(state(h).currentUser,null); assert.equal(state(h).selectedRoom,null);
});
test('AUTH-HISTORY a late successful Back check cannot resurrect a logged-out session',async()=>{
 const h=harness(); await h.initialize(); let resolve;
 h.setLoader(()=>new Promise(r=>{resolve=r;}));
 const back=h.pop(snapshot('room'),'/?roomId='+rid); await tick();
 assert.equal(state(h).accessRefreshing,true);
 await state(h).invalidateOrganizationalSession(); resolve(h.result()); await back;
 assert.equal(state(h).currentUser,null); assert.equal(hasApplicationAccess(state(h)),false);
});
test('AUTH-HISTORY a suspended cached document requires fresh authorization',async()=>{
 const h=harness(); await h.initialize(); assert.equal(hasApplicationAccess(state(h)),true);
 state(h).markBrowserSessionStale(); assert.equal(hasApplicationAccess(state(h)),false);
 h.setLoader(async()=>({authState:{status:'ACCESS_REQUEST_PENDING'},hierarchy:{}}));
 await state(h).revalidateBrowserEntry(); assert.equal(hasApplicationAccess(state(h)),false);
 assert.equal(state(h).currentView,'access_requests');
});
test('AUTH-HISTORY authorized administrator remains admitted with zero environments',async()=>{
 const h=harness({organization:{systems:[{id:sid}],environments:[],subEnvironments:[],rooms:[]},creator:true});
 await h.initialize(); assert.equal(hasApplicationAccess(state(h)),true);
 state(h).navigate('super_admin'); assert.equal(state(h).currentView,'super_admin');
 await h.pop({view:'super_admin'},'/super-admin/organization');
 assert.equal(hasApplicationAccess(state(h)),true); assert.equal(state(h).currentView,'super_admin');
});

test('cold reload preserves a direct link to the access requests page in an authorized room',async()=>{
 const h=harness({creator:false,organization:one()});
 await h.initialize();
 const hash=`#/access_requests?roomId=${rid}`;
 const reloaded=harness({creator:false,organization:one(),storage:h.storage,hash});
 await reloaded.initialize();
 assert.equal(state(reloaded).currentView,'access_requests');
 assert.equal(state(reloaded).selectedRoom?.id,rid);
 assert.equal(new URL(reloaded.window.location.href).hash.split('?')[0],'#/access_requests');
});

test('an existing access request gate still advances when the user is granted a room',async()=>{
 const h=harness({creator:false,organization:one()});
 h.setLoader(async()=>({authState:{status:'ACCESS_REQUEST_PENDING',user:{id:'synthetic-user'}},hierarchy:{}}));
 await h.initialize();
 assert.equal(state(h).currentView,'access_requests');
 h.setLoader(async()=>h.result());
 await h.initialize();
 assert.equal(state(h).currentView,'dashboard');
 assert.equal(state(h).selectedRoom?.id,rid);
});

test('ROOM-CONTEXT Back to Rooms preserves origin without filtering or entering it, including reload',async()=>{
 const h=harness({creator:false,organization:one()});await h.initialize();assert.equal(state(h).selectedRoom?.id,rid);
 state(h).browseEnvironmentRooms();assertDirectory(h);assert.equal(state(h).hierarchyDirectoryRoomId,rid);assert.equal(state(h).hasSelectedRoom,false);
 const reload=harness({creator:false,organization:one(),storage:h.storage,historyState:h.window.history.state,hash:h.window.location.hash});await reload.initialize();
 assertDirectory(reload);assert.equal(state(reload).hierarchyDirectoryRoomId,rid);
});
test('ROOM-CONTEXT selecting another directory room updates only its canonical selection',async()=>{
 const next={...room,id:'7'.repeat(24),name:'Another room'},organization={...hierarchy(),rooms:[room,next]};
 const h=harness({organization});await h.initialize();state(h).confirmEnvironment(environment);state(h).selectRoom(room);state(h).browseEnvironmentRooms();
 state(h).selectDirectoryRoom(next.id);assertDirectory(h);assert.equal(state(h).hierarchyPreviewRoomId,next.id);assert.equal(state(h).hierarchyDirectoryRoomId,rid);
 state(h).selectRoom(next);assert.equal(state(h).selectedRoom.id,next.id);state(h).browseEnvironmentRooms();assertDirectory(h);assert.equal(state(h).hierarchyDirectoryRoomId,next.id);
 state(h).confirmEnvironment(second);assert.equal(state(h).hierarchyDirectoryRoomId,null);
});
test('ROOM-CONTEXT preview is transient and Back preserves scope without restoring preview',async()=>{
 const next={...room,id:'7'.repeat(24)},organization={...hierarchy(),rooms:[room,next]},h=harness({organization});
 await h.initialize();state(h).confirmEnvironment(environment);state(h).openSubEnvironment(parent);
 assert.equal(state(h).hierarchyPreviewRoomId,null);assert.equal(state(h).selectedRoom,null);
 const historyBefore=JSON.stringify(h.window.history.state),storageBefore=JSON.stringify([...h.storage]);
 state(h).selectDirectoryRoom(next.id);
 assert.equal(state(h).hierarchyPreviewRoomId,next.id);assert.equal(state(h).selectedRoom,null);
 assert.equal(JSON.stringify(h.window.history.state),historyBefore);assert.equal(JSON.stringify([...h.storage]),storageBefore);
 state(h).selectRoom(next);assert.equal(state(h).selectedRoom.id,next.id);assert.equal(state(h).hierarchyPreviewRoomId,null);
 const entered=h.window.history.state;
 state(h).browseEnvironmentRooms({preserveRoomScope:true});
 assert.equal(state(h).hierarchySubEnvironmentId,sub);assert.equal(state(h).selectedRoom,null);assert.equal(state(h).hierarchyPreviewRoomId,null);
 const directory=h.window.history.state;
 const reload=harness({organization,storage:h.storage,historyState:directory,hash:h.window.location.hash});await reload.initialize();
 assert.equal(state(reload).hierarchySubEnvironmentId,sub);assert.equal(state(reload).hierarchyPreviewRoomId,null);assert.equal(state(reload).selectedRoom,null);
 await h.pop(entered,'/?roomId='+next.id+'&environmentId='+eid);assert.equal(state(h).selectedRoom.id,next.id);
 await h.pop(directory,'/');assert.equal(state(h).hierarchySubEnvironmentId,sub);assert.equal(state(h).hierarchyPreviewRoomId,null);assert.equal(state(h).selectedRoom,null);
 await state(h).initializeRuntimeContext({force:true,preserveAuthenticatedView:true});
 assert.equal(state(h).hierarchyPreviewRoomId,null);assert.equal(state(h).selectedRoom,null);
 state(h).browseEnvironmentRooms();assertDirectory(h);
});
test('ROOM-CONTEXT refresh removes an inaccessible directory origin and cannot re-enter it',async()=>{
 const h=harness();await h.initialize();state(h).confirmEnvironment(environment);state(h).selectRoom(room);state(h).browseEnvironmentRooms();
 h.setHierarchy({...hierarchy(),rooms:[]});await state(h).initializeRuntimeContext({force:true,preserveAuthenticatedView:true});
 assertDirectory(h);assert.equal(state(h).hierarchyDirectoryRoomId,null);
});
test('ROOM-CONTEXT browser Back and Forward restore directory selection separately from entered room',async()=>{
 const h=harness();await h.initialize();state(h).confirmEnvironment(environment);state(h).selectRoom(room);
 const entered=h.window.history.state;state(h).browseEnvironmentRooms();const directory=h.window.history.state;
 await h.pop(entered,'/?roomId='+rid+'&environmentId='+eid);assert.equal(state(h).selectedRoom?.id,rid);
 await h.pop(directory,'/');assertDirectory(h);assert.equal(state(h).hierarchyDirectoryRoomId,rid);
});

test('ENV-NAV-001 explicit environment with one room stops at the room directory',async()=>{const h=harness();await h.initialize();state(h).confirmEnvironment(environment);assertDirectory(h);});
test('ENV-NAV-002 explicit environment clears stale room and preserves issued authority',async()=>{const h=harness();await h.initialize();state(h).confirmEnvironment(environment);state(h).selectRoom(room);assert.equal(state(h).selectedRoom?.id,rid);const before=JSON.stringify(state(h).capabilities);state(h).confirmEnvironment(environment);assertDirectory(h);assert.equal(JSON.stringify(state(h).capabilities),before);});
test('ENV-NAV-003 empty authorized environment remains a directory without auto fallback',async()=>{const h=harness();await h.initialize();state(h).confirmEnvironment(second);assertDirectory(h,other);});
test('ENV-NAV-004 repeated same-environment choice and switching never choose a room',async()=>{const h=harness();await h.initialize();for(const env of[environment,environment,second,environment]){state(h).confirmEnvironment(env);assertDirectory(h,env.id);}});
test('ENV-NAV-005 directory intent survives a fresh initialization with browser storage',async()=>{const h=harness();await h.initialize();state(h).confirmEnvironment(environment);const reload=harness({storage:h.storage});await reload.initialize();assertDirectory(reload);});
test('ENV-NAV-006 background refresh preserves explicit directory and canonical selection',async()=>{const h=harness();await h.initialize();state(h).confirmEnvironment(environment);h.setHierarchy({...hierarchy(),environments:[{...environment,name:'Renamed'},second]});await state(h).initializeRuntimeContext({force:true,preserveAuthenticatedView:true});assertDirectory(h);assert.equal(state(h).selectedEnvironment.name,'Renamed');});
test('ENV-NAV-007 explicit room selection alone opens a validated room',async()=>{const h=harness();await h.initialize();state(h).confirmEnvironment(environment);state(h).selectRoom({...room,name:'Untrusted display'});assert.equal(state(h).currentView,'dashboard');assert.equal(state(h).selectedRoom.name,'Only room');assert.equal(state(h).selectedRoom.id,rid);});
test('ENV-NAV-008 return to environment chooser clears descendants',async()=>{const h=harness();await h.initialize();state(h).confirmEnvironment(environment);state(h).selectRoom(room);assert.equal(state(h).selectedRoom?.id,rid);state(h).navigate('hierarchy');assert.equal(state(h).selectedEnvironment,null);assert.equal(state(h).selectedRoom,null);assert.equal(state(h).showEnvModal,true);});
test('ENV-NAV-009 invalid environment and inactive room cannot grant selection or authority',async()=>{const h=harness({organization:{...hierarchy(),rooms:[{...room,isActive:false}]}});await h.initialize();const before=JSON.stringify(state(h).capabilities);state(h).confirmEnvironment({id:'9'.repeat(24),name:'Forged'});assert.equal(state(h).selectedEnvironment,null);state(h).confirmEnvironment(environment);assert.equal(state(h).showEnvModal,false);state(h).selectRoom(room);assert.equal(state(h).selectedRoom,null);assert.equal(JSON.stringify(state(h).capabilities),before);});
test('ENV-NAV-010 explicit environment continues to honor settings and authentication guards',async()=>{const h=harness();await h.initialize();state(h).navigate('hierarchy');h.setGuard(()=>false);state(h).confirmEnvironment(environment);assert.equal(state(h).selectedEnvironment,null);h.setGuard(a=>a());h.store.setState({authStatus:'expired'});state(h).confirmEnvironment(environment);assert.equal(state(h).selectedEnvironment,null);});
test('ENV-NAV-011 explicit subenvironment directory filter does not auto-enter its sole room',async()=>{const h=harness();await h.initialize();state(h).confirmEnvironment(environment);state(h).openSubEnvironment(parent);assert.equal(state(h).currentView,'hierarchy');assert.equal(state(h).selectedRoom,null);assert.equal(state(h).hierarchySubEnvironmentId,sub);});
test('ENV-NAV-012 explicit room URL is canonical while invalid URL never falls back to sole room',async()=>{const valid=harness({search:'?roomId='+rid});await valid.initialize();assert.equal(state(valid).selectedRoom?.id,rid);assert.equal(state(valid).currentView,'dashboard');const invalid=harness({organization:{...hierarchy(),environments:[environment]},search:'?roomId='+'9'.repeat(24)});await invalid.initialize();assert.equal(state(invalid).selectedRoom,null);assert.equal(state(invalid).currentView,'hierarchy');});

const one=()=>({...hierarchy(),environments:[environment]});
const snapshot=(intent,extra={})=>({tamarHierarchyNavigation:{intent,environmentId:intent==='environments'?null:eid,subEnvironmentId:null,roomId:null,view:'hierarchy',directoryView:'rooms',...extra}});
const tick=()=>new Promise(resolve=>setImmediate(resolve));
test('ENV-NAV-013 sole environment and sole room automatically enter at both permission levels',async()=>{const reader=harness({organization:one(),creator:false});await reader.initialize();assert.equal(state(reader).selectedRoom?.id,rid);assert.equal(state(reader).currentView,'dashboard');const creator=harness({organization:one()});await creator.initialize();assert.equal(state(creator).selectedRoom?.id,rid);assert.equal(state(creator).currentView,'dashboard');});
test('ENV-NAV-014 creation authority in another environment cannot suppress the current sole-room policy',async()=>{const h=harness({creator:true});h.capabilities.organizationHierarchy.environmentAdminEnvironmentIds=[other];await h.initialize();state(h).confirmEnvironment(environment);assert.equal(state(h).selectedRoom?.id,rid);assert.equal(state(h).currentView,'dashboard');});
test('ENV-NAV-015 all valid rooms across different parents prevent automatic room entry',async()=>{const p={...parent,id:'6'.repeat(24)},r={...room,id:'7'.repeat(24),subEnvironmentId:p.id};const h=harness({creator:false,organization:{...one(),subEnvironments:[parent,p],rooms:[room,r]}});await h.initialize();assertDirectory(h);assert.equal(state(h).hierarchyDirectoryView,'sub_envs');state(h).openSubEnvironment(parent);assert.equal(state(h).selectedRoom,null);assert.equal(state(h).hierarchySubEnvironmentId,sub);});
test('ENV-NAV-016 empty sole environment remains usable for creator and reader without manufactured room',async()=>{for(const creator of[false,true]){const h=harness({creator,organization:{...one(),rooms:[],subEnvironments:[]}});await h.initialize();assertDirectory(h);assert.equal(state(h).capabilities.organizationHierarchy.canCreateRoom,creator);}});
test('ENV-NAV-017 Back chooser remains paused through refresh and reload; new confirmation re-evaluates',async()=>{const h=harness({creator:false,organization:one()});await h.initialize();state(h).navigate('hierarchy');await state(h).initializeRuntimeContext({force:true,preserveAuthenticatedView:true});assert.equal(state(h).selectedEnvironment,null);assert.equal(state(h).showEnvModal,true);const reloaded=harness({creator:false,organization:one(),storage:h.storage,historyState:h.window.history.state,hash:h.window.location.hash});await reloaded.initialize();assert.equal(state(reloaded).selectedRoom,null);assert.equal(state(reloaded).showEnvModal,true);state(reloaded).confirmEnvironment(environment);assert.equal(state(reloaded).selectedRoom?.id,rid);});
test('ENV-NAV-018 explicit all-room and subdirectory intents persist without automatic loops',async()=>{const h=harness({creator:false,organization:one()});await h.initialize();state(h).browseEnvironmentRooms();assertDirectory(h);state(h).browseSubEnvironments();assert.equal(state(h).hierarchyDirectoryView,'sub_envs');assert.equal(state(h).selectedRoom,null);const reloaded=harness({creator:false,organization:one(),storage:h.storage,historyState:h.window.history.state,hash:h.window.location.hash});await reloaded.initialize();assert.equal(state(reloaded).hierarchyDirectoryView,'sub_envs');assert.equal(state(reloaded).selectedRoom,null);});
test('ENV-NAV-019 legacy or session-only room storage never overrides fresh multi-room directory',async()=>{for(const intent of[undefined,'room']){const storage=new Map([['tamar:canonical-room-context:v1',JSON.stringify({environmentId:eid,roomId:rid,subEnvironmentId:sub,intent,view:'new_complaint'})]]);const h=harness({storage,organization:{...one(),rooms:[room,{...room,id:'7'.repeat(24)}]},creator:false});await h.initialize();assertDirectory(h,eid,sub);}});
test('ENV-NAV-020 a hash dashboard route overrides stale history view metadata',async()=>{const h=harness({hash:'#/dashboard?roomId='+rid,historyState:snapshot('room',{roomId:rid,subEnvironmentId:sub,view:'new_complaint'})});await h.initialize();assert.equal(state(h).currentView,'dashboard');assert.equal(state(h).selectedRoom?.id,rid);});
test('ENV-NAV-021 hash room tabs create history and reload restores the requested form',async()=>{const h=harness();await h.initialize();state(h).confirmEnvironment(environment);state(h).selectRoom(room);const length=h.entries.length;state(h).navigate('new_complaint');assert.equal(state(h).currentView,'new_complaint');assert.equal(h.entries.length,length+1);assert.equal(h.window.history.state.tamarHierarchyNavigation.view,'new_complaint');assert.match(h.window.location.hash,/^#\/new_complaint\?/);const reload=harness({historyState:h.window.history.state,hash:h.window.location.hash,storage:h.storage});await reload.initialize();assert.equal(state(reload).currentView,'new_complaint');});

for (const automatic of [false, true]) test(`ITZI-NAV read-only intake restores refresh/back/forward after ${automatic ? 'automatic' : 'explicit'} room entry`, async () => {
 const h = harness({ creator: !automatic, organization: one() }); await h.initialize();
 if (!state(h).selectedRoom) state(h).selectRoom(room);
 state(h).navigate('intake_requests');
 const intakeEntry = h.window.history.state, intakeUrl = h.window.location.href;
 assert.equal(intakeEntry.tamarHierarchyNavigation.view, 'intake_requests');
 const reload = harness({ creator: !automatic, organization: one(), storage: h.storage, historyState: intakeEntry,hash:new URL(intakeUrl).hash, search: h.window.location.search });
 await reload.initialize(); assert.equal(state(reload).currentView, 'intake_requests'); assert.equal(state(reload).selectedRoom.id, rid);
 state(reload).navigate('dashboard'); const dashboardEntry = reload.window.history.state, dashboardUrl = reload.window.location.href;
 await reload.pop(intakeEntry, intakeUrl); assert.equal(state(reload).currentView, 'intake_requests');
 await reload.pop(dashboardEntry, dashboardUrl); assert.equal(state(reload).currentView, 'dashboard');
});
test('ENV-NAV-022 forged room parent fields cannot override canonical room lineage',async()=>{const h=harness();await h.initialize();state(h).confirmEnvironment(environment);const before={authority:JSON.stringify(state(h).capabilities),url:h.window.location.href};state(h).selectRoom({...room,environmentId:other,subEnvironmentId:'9'.repeat(24)});assertDirectory(h);assert.equal(JSON.stringify(state(h).capabilities),before.authority);assert.equal(h.window.location.href,before.url);state(h).selectRoom(room);assert.equal(state(h).selectedRoom?.id,rid);assert.equal(state(h).selectedRoom?.environmentId,eid);assert.equal(state(h).selectedRoom?.subEnvironmentId,sub);});
test('ENV-NAV-023 revoked room disappears on authenticated refresh without retaining stale selection',async()=>{const h=harness({search:'?roomId='+rid});await h.initialize();h.setHierarchy({...hierarchy(),rooms:[]});await state(h).initializeRuntimeContext({force:true,preserveAuthenticatedView:true});assert.equal(state(h).selectedRoom,null);assert.notEqual(state(h).currentView,'dashboard');});
test('ENV-NAV-024 browser Back during hierarchy refresh honors a deferred dirty-settings guard',async()=>{const h=harness();await h.initialize();state(h).confirmEnvironment(environment);state(h).selectRoom(room);state(h).navigate('settings');let release,allow;h.setLoader(()=>new Promise(r=>{release=r;}));const refreshing=state(h).initializeRuntimeContext({force:true,preserveAuthenticatedView:true});await tick();const back=h.pop(snapshot('directory'),'/?return=directory');await tick();h.setGuard(action=>{allow=action;return false;});release(h.result());await back;assert.equal(state(h).currentView,'settings');assert.equal(state(h).selectedRoom?.id,rid);assert.equal(new URLSearchParams(h.navigation.read().search).get('roomId'),rid);assert.equal(typeof allow,'function');allow();assertDirectory(h);});
test('ENV-NAV-025 later chooser action invalidates an already deferred Back callback',async()=>{const h=harness();await h.initialize();state(h).confirmEnvironment(environment);state(h).selectRoom(room);state(h).navigate('settings');let old;h.setGuard(action=>{old=action;return false;});await h.pop(snapshot('directory'),'/?return=directory');h.setGuard(action=>action());state(h).navigate('hierarchy');old();assert.equal(state(h).selectedEnvironment,null);assert.equal(state(h).showEnvModal,true);});
test('ENV-NAV-026 administrative Back queued during refresh retains its administrative URL',async()=>{const h=harness();await h.initialize();state(h).confirmEnvironment(environment);let release;h.setLoader(()=>new Promise(r=>{release=r;}));const refreshing=state(h).initializeRuntimeContext({force:true,preserveAuthenticatedView:true});await tick();const back=h.pop({view:'super_admin'},'/super-admin/organization');await tick();release(h.result());await back;assert.equal(state(h).currentView,'super_admin');assert.equal(h.window.location.hash,'#/super-admin/organization');});
test('ENV-NAV-027 explicit environment modal opened during refresh survives completion',async()=>{const h=harness();await h.initialize();state(h).confirmEnvironment(environment);state(h).selectRoom(room);let release;h.setLoader(()=>new Promise(r=>{release=r;}));const refreshing=state(h).initializeRuntimeContext({force:true,preserveAuthenticatedView:true});await tick();state(h).openEnvironmentModal();release(h.result());await refreshing;assert.equal(state(h).showEnvModal,true);});
test('ENV-NAV-028 invalidated session cannot apply a previously deferred Back callback',async()=>{const h=harness();await h.initialize();state(h).confirmEnvironment(environment);state(h).selectRoom(room);let old;h.setGuard(action=>{old=action;return false;});await h.pop(snapshot('directory'),'/?return=directory');state(h).invalidateOrganizationalSession();old();assert.equal(state(h).selectedRoom,null);assert.notEqual(state(h).authStatus,'authenticated');});
for(const environmentCount of[0,1,2])for(const roomCount of[0,1,2])for(const creator of[false,true])test(`ENV-POLICY table environments${environmentCount} rooms${roomCount} creator${creator}`,async()=>{const organization={...hierarchy(),environments:[environment,second].slice(0,environmentCount),rooms:environmentCount?Array.from({length:roomCount},(_,i)=>({...room,id:String(5+i).repeat(24)})):[]};const h=harness({organization,creator});await h.initialize();if(environmentCount===1||(environmentCount===2&&roomCount>0)){if(roomCount===1){assert.equal(state(h).currentView,'dashboard');assert.equal(state(h).selectedRoom?.id,rid);}else assertDirectory(h,eid,roomCount===2?sub:null);}else{assert.equal(state(h).selectedRoom,null);assert.equal(state(h).selectedEnvironment,null);assert.equal(state(h).showEnvModal,environmentCount>0||creator);if(environmentCount===0&&!creator)assert.equal(state(h).currentView,'access_requests');}assert.equal(state(h).capabilities.organizationHierarchy.canCreateRoom,creator);});
test('ENV-POLICY last room wins after one becomes two on reload',async()=>{const h=harness({creator:false,organization:one()});await h.initialize();assert.equal(state(h).selectedRoom?.id,rid);const reload=harness({creator:false,organization:{...one(),rooms:[room,{...room,id:'7'.repeat(24)}]},storage:h.storage,local:h.local,historyState:h.window.history.state,hash:h.window.location.hash,search:h.window.location.search});await reload.initialize();assert.equal(state(reload).selectedRoom?.id,rid);});
test('ENV-POLICY last room survives a gained scoped creation capability on reload',async()=>{const h=harness({creator:false,organization:one()});await h.initialize();assert.equal(state(h).selectedRoom?.id,rid);const reload=harness({creator:true,organization:one(),storage:h.storage,local:h.local,historyState:h.window.history.state,hash:h.window.location.hash,search:h.window.location.search});await reload.initialize();assert.equal(state(reload).selectedRoom?.id,rid);});
test('ENV-POLICY explicit clicked room still survives count and capability changes on reload',async()=>{const h=harness({creator:false,organization:one()});await h.initialize();state(h).browseEnvironmentRooms();state(h).selectRoom(room);const reload=harness({creator:true,organization:{...one(),rooms:[room,{...room,id:'7'.repeat(24)}]},storage:h.storage,historyState:h.window.history.state,hash:h.window.location.hash,search:h.window.location.search});await reload.initialize();assert.equal(state(reload).selectedRoom?.id,rid);assert.equal(state(reload).currentView,'dashboard');});
test('ENV-POLICY background refresh does not eject an active form after automatic room selection',async()=>{const h=harness({creator:false,organization:one()});await h.initialize();state(h).navigate('new_complaint');h.setHierarchy({...one(),rooms:[room,{...room,id:'7'.repeat(24)}]});await state(h).initializeRuntimeContext({force:true,preserveAuthenticatedView:true});assert.equal(state(h).currentView,'new_complaint');assert.equal(state(h).selectedRoom?.id,rid);});
test('ENV-POLICY unresolved hierarchy and capabilities cannot prematurely enter a room',async()=>{const h=harness({creator:false,organization:one()});let release;h.setLoader(()=>new Promise(r=>{release=r;}));const loading=h.initialize();await tick();assert.equal(state(h).selectedRoom,null);assert.equal(state(h).hierarchyStatus,'loading');h.capabilities.organizationHierarchy={canCreateRoom:true,canCreateSubEnvironment:true,environmentAdminEnvironmentIds:[eid]};release(h.result());await loading;assert.equal(state(h).selectedRoom?.id,rid);});
test('ENV-POLICY automatically chosen environment re-evaluates one becomes multiple on reload',async()=>{const h=harness({creator:true,organization:{...one(),rooms:[]}});await h.initialize();assertDirectory(h);const reload=harness({creator:true,organization:{...hierarchy(),rooms:[]},storage:h.storage,historyState:h.window.history.state,hash:h.window.location.hash,search:h.window.location.search});await reload.initialize();assert.equal(state(reload).selectedEnvironment,null);assert.equal(state(reload).showEnvModal,true);});
test('ENV-POLICY explicitly confirmed environment remains chosen while its automatic room re-evaluates',async()=>{const h=harness({creator:false,organization:one()});await h.initialize();state(h).navigate('hierarchy');state(h).confirmEnvironment(environment);assert.equal(state(h).selectedRoom?.id,rid);const reload=harness({creator:false,organization:{...hierarchy(),rooms:[room,{...room,id:'7'.repeat(24)}]},storage:h.storage,historyState:h.window.history.state,hash:h.window.location.hash,search:h.window.location.search});await reload.initialize();assertDirectory(reload);});
for(const[creator,roomCount]of[[true,0],[false,0],[false,2]])test(`ENV-POLICY automatic directory creator${creator} rooms${roomCount} does not pin a formerly sole environment`,async()=>{const rooms=Array.from({length:roomCount},(_,i)=>({...room,id:String(5+i).repeat(24)})),h=harness({creator,organization:{...one(),rooms}});await h.initialize();assertDirectory(h,eid,roomCount===2?sub:null);const reload=harness({creator,organization:{...hierarchy(),rooms:roomCount?[...rooms,{...room,id:'9'.repeat(24),environmentId:other,subEnvironmentId:'8'.repeat(24)}]:[],subEnvironments:[parent,{...parent,id:'8'.repeat(24),environmentId:other}]},storage:h.storage,historyState:h.window.history.state,hash:h.window.location.hash,search:h.window.location.search});await reload.initialize();assert.equal(state(reload).selectedEnvironment,null);assert.equal(state(reload).showEnvModal,true);});
test('ENV-POLICY paused Back chooser remains paused when accessible environments shrink to one',async()=>{const h=harness({creator:false});await h.initialize();state(h).confirmEnvironment(environment);assert.equal(state(h).selectedRoom?.id,rid);state(h).navigate('hierarchy');const reload=harness({creator:false,organization:one(),storage:h.storage,historyState:h.window.history.state,hash:h.window.location.hash,search:h.window.location.search});await reload.initialize();assert.equal(state(reload).showEnvModal,true);assert.equal(state(reload).selectedEnvironment,null);assert.equal(state(reload).selectedRoom,null);});
