'use strict';
// Real authorization services; synthetic repositories, no database or live session.
const test = require('node:test');
const assert = require('node:assert/strict');
const ScopeResolver = require('../src/shared/auth/authorization/ScopeResolver.js');
const Integrity = require('../src/shared/auth/authorization/HierarchyIntegrityService.js');
const Authorization = require('../src/shared/auth/authorization/AuthorizationService.js');
const HierarchyAuthorization = require('../src/shared/auth/authorization/OrganizationHierarchyAuthorizationService.js');
const Settings = require('../src/modules/settings/services/SettingsService.js');
const Tickets = require('../src/modules/tickets/services/TicketAuthorizationService.js');
const Approval = require('../src/modules/accessRequests/services/AccessRequestApprovalPolicy.js');
const Identity = require('../src/shared/auth/AuthenticatedIdentityService.js');
const Requests = require('../src/modules/accessRequests/repositories/AccessRequestRepository.js');
const RequestModel = require('../src/modules/accessRequests/models/AccessRequest.js');
const { hasGlobalAdministratorGrant } = require('../src/shared/auth/policy/authority.js');
const { organizationRoomsForAccess } = require('../src/infrastructure/socket/initializeSocket.js');
const requireMembership = require('../src/shared/middleware/requireEffectiveMembership.js');
const id = n => n.toString(16).padStart(24, '0');
const actor = id(900), other = id(901);
const grant = () => ({ version: 1, grantedAt: new Date('2026-10-12T09:00:00Z'), grantedBy: 'synthetic-operator', reason: 'synthetic approval' });
const clone = value => structuredClone(value);
function fixture({ global = false, memberships = [] } = {}) {
    const nodes = [];
    for (let sys = 1; sys <= 3; sys++) {
        nodes.push({ scopeType: 'SYSTEM', scopeId: id(sys), systemId: id(sys) });
        for (let env = 0; env < 2; env++) {
            const environmentId = id(sys * 100 + env * 10);
            nodes.push({ scopeType: 'ENVIRONMENT', scopeId: environmentId, systemId: id(sys), environmentId });
            for (let sub = 0; sub < 2; sub++) {
                const subEnvironmentId = id(sys * 1000 + env * 100 + sub * 10);
                const parent = { systemId: id(sys), environmentId, subEnvironmentId };
                nodes.push({ ...parent, scopeType: 'SUB_ENVIRONMENT', scopeId: subEnvironmentId });
                for (let room = 0; room < 2; room++) {
                    const roomId = id(sys * 10000 + env * 1000 + sub * 100 + room);
                    nodes.push({ ...parent, roomId, scopeType: 'ROOM', scopeId: roomId });
                }
            }
        }
    }
    const user = { _id: actor, isActive: true, ...(global ? { globalAdminGrant: grant() } : {}) };
    const state = { user, memberships, nodes };
    const rows = (type, key, ids) => nodes.filter(n => n.scopeType === type && (!key || ids.map(String).includes(n[key]))).map(n => n.scopeId);
    const hierarchyIntegrityService = new Integrity({ hierarchyRepository: {
        resolveScopeLineage: async (type, value) => clone(nodes.find(n => n.scopeType === type && n.scopeId === String(value))),
        findActiveSystemIds: async () => rows('SYSTEM'),
        findActiveEnvironmentIdsBySystemIds: async ids => rows('ENVIRONMENT','systemId',ids),
        findActiveSubEnvironmentIdsByEnvironmentIds: async ids => rows('SUB_ENVIRONMENT','environmentId',ids),
        findActiveRoomIdsBySystemIds: async ids => rows('ROOM','systemId',ids),
        findActiveRoomIdsByEnvironmentIds: async ids => rows('ROOM','environmentId',ids),
        findActiveRoomIdsBySubEnvironmentIds: async ids => rows('ROOM','subEnvironmentId',ids)
    } });
    const scopeResolver = new ScopeResolver({ userRepository: { findActiveById: async () => clone(state.user) },
        membershipRepository: { findActiveByUserId: async () => clone(state.memberships) }, hierarchyIntegrityService });
    const roleScope = (role, sys, env = 0, sub = 0, room = 0) => {
        const type = { SUPER_ADMIN:'SYSTEM', ENVIRONMENT_ADMIN:'ENVIRONMENT', SYSTEM_ADMIN:'SUB_ENVIRONMENT', ROOM_MANAGER:'ROOM', ROOM_USER:'ROOM' }[role];
        const value = type === 'SYSTEM' ? sys : type === 'ENVIRONMENT' ? sys*100+env*10 : type === 'SUB_ENVIRONMENT' ? sys*1000+env*100+sub*10 : sys*10000+env*1000+sub*100+room;
        return clone(nodes.find(n => n.scopeType === type && n.scopeId === id(value)));
    };
    const member = (role,...args) => ({ userId:actor,isActive:true,role,...roleScope(role,...args) });
    const lineage = async (type, value) => {
        const row = nodes.find(n => n.scopeType === type && n.scopeId === String(value));
        if (!row) throw new Error('invalid lineage');
        return { system:{_id:row.systemId}, environment: row.environmentId ? {_id:row.environmentId}:undefined,
            subEnvironment:row.subEnvironmentId ? {_id:row.subEnvironmentId}:undefined, room:row.roomId ? {_id:row.roomId}:undefined };
    };
    const integrityService = { resolveSystem:value=>lineage('SYSTEM',value), resolveEnvironment:value=>lineage('ENVIRONMENT',value),
        resolveSubEnvironment:value=>lineage('SUB_ENVIRONMENT',value), resolveRoom:value=>lineage('ROOM',value) };
    return { state, member, roleScope, scopeResolver, hierarchyIntegrityService,
        authorization:new Authorization({scopeResolver}), tickets:new Tickets({scopeResolver}),
        hierarchy:new HierarchyAuthorization({scopeResolver,integrityService}),
        settings:new Settings({scopeResolver,organization:{integrityService}}),
        policy:new Approval({scopeResolver,hierarchyIntegrityService}) };
}

const cases = [
 ['global A',true,[],1,0,0,0,true],['global B',true,[],2,0,0,0,true],['global C',true,[],3,0,0,0,true],
 ['SUPER_ADMIN A own',false,[['SUPER_ADMIN',1]],1,0,0,0,true],
 ['SUPER_ADMIN A foreign',false,[['SUPER_ADMIN',1]],2,0,0,0,false],
 ['SUPER_ADMIN A + ROOM_USER B',false,[['SUPER_ADMIN',1],['ROOM_USER',2]],2,0,0,0,false],
 ['SUPER_ADMIN A + ENVIRONMENT_ADMIN B own',false,[['SUPER_ADMIN',1],['ENVIRONMENT_ADMIN',2]],2,0,0,0,true],
 ['ENVIRONMENT_ADMIN B other Environment',false,[['ENVIRONMENT_ADMIN',2]],2,1,0,0,false],
 ['SYSTEM_ADMIN own',false,[['SYSTEM_ADMIN',2]],2,0,0,0,true],
 ['SYSTEM_ADMIN other SubEnvironment',false,[['SYSTEM_ADMIN',2]],2,0,1,0,false],
 ['ROOM_MANAGER own',false,[['ROOM_MANAGER',2]],2,0,0,0,true],
 ['ROOM_MANAGER sibling',false,[['ROOM_MANAGER',2]],2,0,0,1,false],
 ['ROOM_USER own admin',false,[['ROOM_USER',2]],2,0,0,0,false],
 ['no membership',false,[],2,0,0,0,false]
];
for(const [label,global,grants,sys,env,sub,room,allowed] of cases) test(`matrix: ${label}`,async()=>{
 const f=fixture({global}); f.state.memberships=grants.map(args=>f.member(...args));
 const target=f.roleScope('ROOM_USER',sys,env,sub,room);
 const access=await f.scopeResolver.resolveEffectiveAccess(actor);
 assert.equal(access.global,global);
 assert.equal(await f.authorization.canAssignRole(actor,'ROOM_USER',target),allowed);
 assert.equal(f.tickets.hasManagementAuthority(access,{...target,currentRoomId:target.roomId}),allowed);
 if(allowed) await f.settings.authorize(actor,target.roomId,{write:true});
 else await assert.rejects(f.settings.authorize(actor,target.roomId,{write:true}),e=>e.statusCode===403);
});

test('original P1 invariant: local SUPER_ADMIN A + ordinary Room B never assign/review privileged B',async()=>{
 const f=fixture();f.state.memberships=[f.member('SUPER_ADMIN',1),f.member('ROOM_USER',2)];
 const room=f.roleScope('ROOM_USER',2), scope=f.roleScope('ENVIRONMENT_ADMIN',2);
 const access=await f.scopeResolver.resolveEffectiveAccess(actor);
 assert.equal(f.tickets.canCreate(access,room),true);
 for(const role of ['SUPER_ADMIN','ENVIRONMENT_ADMIN','SYSTEM_ADMIN','ROOM_MANAGER']) assert.equal(await f.authorization.canAssignRole(actor,role,f.roleScope(role,2)),false);
 const request={requestedRole:'ENVIRONMENT_ADMIN',requestedScopeType:scope.scopeType,requestedScopeId:scope.scopeId,...scope};
 await assert.rejects(f.policy.assertCanReview({reviewerUserId:actor,accessRequest:request,approvedRole:'ENVIRONMENT_ADMIN',approvedScope:scope}),{code:'ACCESS_REQUEST_REVIEW_FORBIDDEN'});
 assert.deepEqual(access.superAdminSystemIds,[id(1)]);
 const channels=organizationRoomsForAccess(access);
 assert(channels.includes(`system:${id(1)}`));assert(channels.includes(`room:${room.roomId}`));
 assert(!channels.includes(`system:${id(2)}`));assert(!channels.includes(`reviewer:system:${id(2)}`));
});

test('global no-local-membership hierarchy, all roles, room settings and subscriptions work across three Systems',async()=>{
 const f=fixture({global:true}); const access=await f.scopeResolver.resolveEffectiveAccess(actor);
 assert.deepEqual(access.memberships,[]);assert.equal(access.roomIds.length,24);
 for(const sys of [3,1,2]) {
  await f.hierarchy.assertCanCreateEnvironment(actor,id(sys));
  await f.hierarchy.assertCanCreateSubEnvironment(actor,f.roleScope('ENVIRONMENT_ADMIN',sys).scopeId);
  await f.hierarchy.assertCanCreateRoom(actor,f.roleScope('SYSTEM_ADMIN',sys).scopeId);
  for(const role of ['SUPER_ADMIN','ENVIRONMENT_ADMIN','SYSTEM_ADMIN','ROOM_MANAGER','ROOM_USER']) assert.equal(await f.authorization.canAssignRole(actor,role,f.roleScope(role,sys)),true);
  assert(organizationRoomsForAccess(access).includes(`reviewer:system:${id(sys)}`));
 }
 const err=await new Promise(resolve=>requireMembership({scopeResolver:f.scopeResolver})({user:{_id:actor}},{},resolve));assert.equal(err,undefined);
});

test('global auth/me authorizes no memberships; a forged JWT global/role cannot restore revoked grant',async()=>{
 const f=fixture({global:true}); const service=new Identity({scopeResolver:f.scopeResolver,accessRequestRepository:{findCurrentPendingForIdentity:async()=>null}});
 service.resolveUser=async()=>f.state.user; service.safeIdentity=()=>({displayName:'Synthetic'});
 let state=await service.getAuthenticationState({global:true,role:'SUPER_ADMIN'});
 assert.equal(state.status,'AUTHORIZED');assert.equal(state.capabilities.manageSystem,true);
 assert.deepEqual(state.capabilities.organizationHierarchy.superAdminSystemIds,[id(1),id(2),id(3)]);
 delete f.state.user.globalAdminGrant;
 state=await service.getAuthenticationState({global:true,role:'SUPER_ADMIN'});assert.equal(state.status,'ACCESS_REQUIRED');
});

test('role remains bound to scope under every order and duplicate/inactive/revoked/stale input',async()=>{
 const f=fixture();const rows=[f.member('SUPER_ADMIN',1),f.member('ENVIRONMENT_ADMIN',2),f.member('ROOM_USER',3)];
 const invalid=[{...f.member('SUPER_ADMIN',3),isActive:false},{...f.member('SUPER_ADMIN',3),revokedAt:new Date()},
  {...f.member('SUPER_ADMIN',3),revokedBy:other},{...f.member('SUPER_ADMIN',3),userId:other},
  {...f.member('SUPER_ADMIN',3),scopeId:id(1)},{...f.member('SUPER_ADMIN',3),scopeId:id(99),systemId:id(99)}];
 for(const order of [[0,1,2],[0,2,1],[1,0,2],[1,2,0],[2,0,1],[2,1,0]]) {
  f.state.memberships=[...order.map(i=>rows[i]),...rows,...invalid];
  assert.equal((await f.scopeResolver.resolveEffectiveAccess(actor)).global,false);
  assert.equal(await f.authorization.canAssignRole(actor,'ENVIRONMENT_ADMIN',f.roleScope('ENVIRONMENT_ADMIN',2)),false);
  assert.equal(await f.authorization.canAssignRole(actor,'ROOM_MANAGER',f.roleScope('ROOM_MANAGER',2)),true);
  assert.equal(await f.authorization.canAssignRole(actor,'ROOM_USER',f.roleScope('ROOM_USER',2,1)),false);
  assert.equal(await f.authorization.canAssignRole(actor,'ROOM_USER',f.roleScope('ROOM_USER',3)),false);
 }
});

test('global must be explicit valid central state; malformed targets still fail normal validation',async()=>{
 const f=fixture({global:true});
 for(const fake of [true,{}, {...grant(),version:2},{...grant(),grantedAt:'2026-10-12'},{...grant(),grantedBy:''},{...grant(),revokedAt:new Date()}]) assert.equal(hasGlobalAdministratorGrant({isActive:true,globalAdminGrant:fake}),false);
 assert.equal(hasGlobalAdministratorGrant({isActive:false,globalAdminGrant:grant()}),false);
 await assert.rejects(f.authorization.canAssignRole(actor,'SUPER_ADMIN',{scopeType:'SYSTEM',scopeId:id(2),systemId:id(1)}));
 await assert.rejects(f.authorization.canAssignRole(actor,'ROOM_USER',{...f.roleScope('ROOM_USER',2),systemId:id(1)}));
 await assert.rejects(f.authorization.canAssignRole(actor,'SUPER_ADMIN',{scopeType:'GLOBAL'}));
});

test('next resolution observes downgrade, local revocation, global revocation, regrant and deletion independently',async()=>{
 const f=fixture({global:true});f.state.memberships=[f.member('SUPER_ADMIN',1),f.member('ROOM_USER',2)];
 delete f.state.user.globalAdminGrant;
 assert.equal(await f.authorization.canAssignRole(actor,'ENVIRONMENT_ADMIN',f.roleScope('ENVIRONMENT_ADMIN',2)),false);
 assert.equal(await f.authorization.canAssignRole(actor,'ENVIRONMENT_ADMIN',f.roleScope('ENVIRONMENT_ADMIN',1)),true);
 f.state.memberships[0]=f.member('ROOM_USER',1);
 assert.equal(await f.authorization.canAssignRole(actor,'ROOM_USER',f.roleScope('ROOM_USER',1)),false);
 f.state.memberships[1].isActive=false;
 assert(!(await f.scopeResolver.resolveEffectiveAccess(actor)).roomIds.includes(f.roleScope('ROOM_USER',2).roomId));
 f.state.memberships.push(f.member('ROOM_USER',2));assert.equal((await f.scopeResolver.resolveEffectiveAccess(actor)).global,false);
 f.state.user=null;assert.equal((await f.scopeResolver.resolveEffectiveAccess(actor)).isActive,false);
});

test('review queues use admin Systems only; explicit global queues cover all requestable roles',async t=>{
 const f=fixture();f.state.memberships=[f.member('SUPER_ADMIN',1),f.member('ROOM_USER',2)];let captured;
 t.mock.method(RequestModel,'aggregate',pipeline=>{captured=pipeline[0].$match;return{allowDiskUse(){return this;},cursor(){return{async *[Symbol.asyncIterator](){},async close(){}};}};});
 const list=async()=>{const access=await f.scopeResolver.resolveEffectiveAccess(actor);return new Requests().listReviewable(access,{}, {validateScope:request=>f.policy.assertCanReviewTarget(access,request)});};
 await list();
 assert.equal(captured.$or.length,1);assert.equal(String(captured.$or[0].systemId),id(1));
 assert.deepEqual(captured.$or[0].$or.map(item=>item.requestedRole),['ROOM_USER','ROOM_MANAGER','SYSTEM_ADMIN','ENVIRONMENT_ADMIN']);
 f.state.user.globalAdminGrant=grant();await list();
 assert.equal(captured.$or.length,1);assert.equal(captured.$or[0].systemId,undefined);
 assert.deepEqual(captured.$or[0].$or.map(item=>item.requestedRole),['ROOM_USER','ROOM_MANAGER','SYSTEM_ADMIN','ENVIRONMENT_ADMIN']);
});

test('Room manager cannot create a sibling Room; own Room management remains allowed',async()=>{
 const f=fixture();f.state.memberships=[f.member('ROOM_MANAGER',2)];
 await assert.rejects(f.hierarchy.assertCanCreateRoom(actor,f.roleScope('SYSTEM_ADMIN',2).scopeId),{code:'ORGANIZATION_HIERARCHY_MANAGEMENT_FORBIDDEN'});
 await f.settings.authorize(actor,f.roleScope('ROOM_MANAGER',2).roomId,{write:true});
});

test('actual registry router reads explicit grant per actor context and revocation narrows the next read',async()=>{
 const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
 const {createRequire}=require('node:module');const mongoose=require('mongoose');
 const file=path.resolve(__dirname,'../src/infrastructure/database/modelFactory.js');const actualRequire=createRequire(file);
 const topology=actualRequire('./topology.js');const oid=value=>new mongoose.Types.ObjectId(value);
 const user={_id:oid(actor),isActive:true,globalAdminGrant:grant()};let latestProjection,latestFilter;
 const registries=[1,2,3].map(sys=>({_id:oid(id(sys*100)),systemId:oid(id(sys)),databaseName:topology.environmentDatabaseName(id(sys*100)),connectionKey:'primary',schemaVersion:1}));
 const memberships=[{userId:user._id,role:'ROOM_USER',isActive:true,environmentId:registries[1]._id,systemId:registries[1].systemId}];
 const connection={readyState:1,useDb(){return {collection(name){
  if(name==='users')return {findOne:async(_query,options)=>{latestProjection=options.projection;return clone(user);}};
  if(name==='memberships')return {find:()=>({toArray:async()=>memberships})};
  if(name==='organizationRegistry')return {find:filter=>{latestFilter=filter;return {sort(){return this;},toArray:async()=>registries.filter(row=>!filter.$or||filter.$or.some(clause=>Object.entries(clause).every(([key,condition])=>condition.$in.some(v=>String(v)===String(row[key])))))}}};
  throw Error('Unexpected collection '+name);
 }}}};
 const boundary=Object.create(mongoose);Object.defineProperty(boundary,'connection',{value:connection});
 const module={exports:{}};vm.runInNewContext(fs.readFileSync(file,'utf8'),{module,exports:module.exports,process,require:name=>name==='mongoose'?boundary:actualRequire(name)},{filename:file});
 const factory=module.exports;
 const read=()=>factory.withActorDatabaseContext(actor,()=>factory.registryRows());
 assert.equal((await read()).length,3);assert.equal(latestProjection.globalAdminGrant,1);assert.equal(latestProjection.isActive,1);assert.equal(latestFilter.$or,undefined);
 delete user.globalAdminGrant;assert.equal((await read()).length,1);assert.equal(latestFilter.$or.length,2);
 assert.equal((await read())[0]._id.toString(),id(200));
});

test('actual user creation/assignment succeeds globally in A/B/C and rolls back forbidden cross-System creation',async t=>{
 const mongoose=require('mongoose');const Lock=require('../src/modules/users/models/UserLifecycleLock.js');
 const Management=require('../src/modules/users/services/UserManagementService.js');
 const Memberships=require('../src/modules/memberships/services/MembershipService.js');
 const Protected=require('../src/modules/memberships/services/ProtectedRoleAssignmentService.js');
 const f=fixture({global:true});let users=[],memberships=[];let sequence=3000;
 const query=value=>({exec:async()=>value});
 t.mock.method(Lock,'updateOne',()=>query(null));t.mock.method(Lock,'findOneAndUpdate',()=>query(null));
 t.mock.method(mongoose,'startSession',async()=>({endSession:async()=>{},withTransaction:async work=>{
  const before=clone({users,memberships});try{await work();}catch(e){users=before.users;memberships=before.memberships;throw e;}
 }}));
 const userRepository={findByPersonalNumber:async number=>users.find(u=>u.personalNumber===number),
  create:async row=>{const user={...row,_id:id(++sequence)};users.push(user);return clone(user);},
  findActiveById:async value=>users.find(u=>u._id===value&&u.isActive)};
 const membershipRepository={create:async row=>{memberships.push(clone(row));return {...row,_id:id(++sequence)};}};
 const deps={userRepository,membershipRepository,scopeResolver:f.scopeResolver,hierarchyIntegrityService:f.hierarchyIntegrityService,authorizationService:f.authorization};
 const management=new Management({...deps,membershipService:new Memberships(deps),protectedRoleAssignmentService:new Protected(deps),
  personalNumberService:{pattern:/^\d{9}$/,normalize:value=>value}});
 management.get=async(_actor,userId)=>({id:userId,memberships:memberships.filter(m=>m.userId===userId)});
 for(const [index,sys] of [1,2,3].entries()){
  const role=index===2?'SUPER_ADMIN':'ENVIRONMENT_ADMIN';
  // This authorization-only fixture supplies an explicit synthetic address;
  // environment-derived email defaults have separate persistence tests.
  const result=await management.create(actor,{personalNumber:`00999110${index}`,displayName:'Synthetic only',email:`global-${index}@example.test`,role,scope:f.roleScope(role,sys)});
  assert.equal(result.memberships.length,1);assert.equal(result.memberships[0].scopeId,f.roleScope(role,sys).scopeId);
  assert.equal(result.memberships[0].role,role);assert.equal(users[index].globalAdminGrant,undefined);
 }
 delete f.state.user.globalAdminGrant;f.state.memberships=[f.member('SUPER_ADMIN',1),f.member('ROOM_USER',2)];
 await assert.rejects(management.create(actor,{personalNumber:'009991199',displayName:'Denied synthetic',email:'denied@example.test',role:'ENVIRONMENT_ADMIN',scope:f.roleScope('ENVIRONMENT_ADMIN',2)}),{code:'ROLE_ASSIGNMENT_FORBIDDEN'});
 assert.equal(users.length,3);assert.equal(memberships.length,3);
});
