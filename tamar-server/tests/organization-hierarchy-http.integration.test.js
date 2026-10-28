const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { after, before, beforeEach, test } = require('node:test');
const createApp = require('../src/app.js');
const { ROLES, SCOPE_TYPES } = require('../src/shared/auth/policy/constants.js');
const Environment = require('../src/modules/organization/models/Environment.js');
const OrganizationMembership = require('../src/modules/memberships/models/OrganizationMembership.js');
const createServiceContainer = require('../src/infrastructure/bootstrap/createServiceContainer.js');
const { clearTestCollections, connectTestDatabase, dropAndDisconnectTestDatabase } = require('./helpers/testDatabase.js');
const { createTestConfig, createVerifier, initializeAuthKeys, signToken } = require('./helpers/authFixture.js');

const logger = { info() {}, warn() {}, error() {}, debug() {} };
let config;
let services;
let server;
let baseUrl;
let counter = 0;

const requestJson = async (path, { token, method = 'GET', body } = {}) => {
    const response = await fetch(baseUrl + path, {
        method,
        headers: {
            ...(token ? { Authorization: 'Bearer ' + token } : {}),
            ...(body !== undefined ? { 'Content-Type': 'application/json' } : {})
        },
        ...(body !== undefined ? { body: JSON.stringify(body) } : {})
    });
    return { response, body: await response.json() };
};

const createHierarchy = async (suffix = String(++counter)) => {
    const management = services.organization.managementService;
    const system = await management.createSystem({ key: 'hier-system-' + suffix, name: 'System ' + suffix });
    const environment = await management.createEnvironment({
        systemId: system._id, key: 'hier-env-' + suffix, name: 'Environment ' + suffix
    });
    const subEnvironment = await management.createSubEnvironment({
        systemId: system._id, environmentId: environment._id,
        key: 'hier-sub-' + suffix, name: 'SubEnvironment ' + suffix
    });
    const room = await management.createRoom({
        systemId: system._id, environmentId: environment._id, subEnvironmentId: subEnvironment._id,
        key: 'hier-room-' + suffix, name: 'Room ' + suffix
    });
    return { system, environment, subEnvironment, room };
};

const createActor = async (hierarchy, role = ROLES.SUPER_ADMIN, suffix) => {
    const actorIndex = ++counter;
    const actorSuffix = suffix || String(actorIndex);
    const subject = 'hierarchy-http-' + actorSuffix;
    const personalNumber = '7' + String(actorIndex).padStart(6, '0');
    const canonicalNumber = services.auth.personalNumberService.normalize(personalNumber);
    const user = await services.userRepository.create({
        externalIdentity: { provider: config.auth.providerKey, subject },
        personalNumber: canonicalNumber,
        displayName: 'Hierarchy User ' + actorSuffix,
        isActive: true
    });
    const roomRole = [ROLES.ROOM_USER, ROLES.ROOM_MANAGER].includes(role);
    const environmentRole = role === ROLES.ENVIRONMENT_ADMIN;
    const subEnvironmentRole = role === ROLES.SYSTEM_ADMIN;
    const membership = await services.membershipRepository.create({
        userId: user._id,
        role,
        scopeType: roomRole
            ? SCOPE_TYPES.ROOM
            : environmentRole
                ? SCOPE_TYPES.ENVIRONMENT
                : subEnvironmentRole
                    ? SCOPE_TYPES.SUB_ENVIRONMENT
                    : SCOPE_TYPES.SYSTEM,
        scopeId: roomRole
            ? hierarchy.room._id
            : environmentRole
                ? hierarchy.environment._id
                : subEnvironmentRole
                    ? hierarchy.subEnvironment._id
                    : hierarchy.system._id,
        systemId: hierarchy.system._id,
        environmentId: role === ROLES.SUPER_ADMIN
            ? undefined
            : hierarchy.environment._id,
        subEnvironmentId: roomRole || subEnvironmentRole
            ? hierarchy.subEnvironment._id
            : undefined,
        roomId: roomRole ? hierarchy.room._id : undefined,
        isActive: true,
        assignedBy: user._id
    });
    const token = await signToken({ subject, personalNumber, displayName: 'Hierarchy User ' + actorSuffix });
    return { user, membership, token };
};

test('hierarchy route map and OpenAPI document both canonical authenticated creation endpoints', () => {
    const projectRoot = path.resolve(__dirname, '..');
    const routeSource = fs.readFileSync(path.join(projectRoot, 'src/api/routes/organizationHierarchy.routes.js'), 'utf8');
    const routeMap = fs.readFileSync(path.join(projectRoot, 'docs/api-route-map.md'), 'utf8');
    const openApi = JSON.parse(fs.readFileSync(path.join(projectRoot, 'docs/openapi/organization-hierarchy-management.yaml'), 'utf8'));
    assert.ok(routeSource.includes("'/environments/:environmentId/sub-environments'"));
    assert.ok(routeSource.includes("'/sub-environments/:subEnvironmentId/rooms'"));
    assert.ok(openApi.paths['/environments/{environmentId}/sub-environments']?.post);
    assert.ok(openApi.paths['/sub-environments/{subEnvironmentId}/rooms']?.post);
    assert.ok(routeMap.includes('| POST | `/api/environments/:environmentId/sub-environments` |'));
    assert.ok(routeMap.includes('| POST | `/api/sub-environments/:subEnvironmentId/rooms` |'));
});

before(async () => {
    await initializeAuthKeys();
    await connectTestDatabase();
    config = createTestConfig();
    services = createServiceContainer({ config, logger });
    services.auth.accessTokenVerifier = createVerifier(config.auth);
    server = createApp({ config, logger, services }).listen(0, '127.0.0.1');
    await new Promise((resolve) => server.once('listening', resolve));
    baseUrl = 'http://127.0.0.1:' + server.address().port;
});

beforeEach(clearTestCollections);

after(async () => {
    await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
    await dropAndDisconnectTestDatabase();
});

test('hierarchy creation endpoints require a verified active Tamar membership', async () => {
    const id = '507f1f77bcf86cd799439011';
    for (const path of ['/api/environments/' + id + '/sub-environments', '/api/sub-environments/' + id + '/rooms']) {
        const result = await requestJson(path, { method: 'POST', body: { name: 'אסור' } });
        assert.equal(result.response.status, 401);
        assert.equal(result.body.error.code, 'AUTHENTICATION_REQUIRED');
    }
});

test('exact-System SUPER_ADMIN capability creates canonical persisted SubEnvironment and Room DTOs', async () => {
    const hierarchy = await createHierarchy();
    const actor = await createActor(hierarchy);
    const auth = await requestJson('/api/auth/me', { token: actor.token });
    assert.equal(auth.response.status, 200);
    assert.deepEqual(auth.body.data.capabilities.organizationHierarchy, {
        canCreateEnvironment: true,
        canCreateSubEnvironment: true,
        canCreateRoom: true,
        superAdminSystemIds: [String(hierarchy.system._id)],
        environmentAdminEnvironmentIds: [],
        systemAdminSubEnvironmentIds: [],
        roomManagerSubEnvironmentIds: []
    });

    const subCreated = await requestJson('/api/environments/' + hierarchy.environment._id + '/sub-environments', {
        token: actor.token, method: 'POST', body: { name: 'תת סביבה חדשה', description: 'נשמרת בשרת' }
    });
    assert.equal(subCreated.response.status, 201);
    assert.match(subCreated.body.data.id, /^[a-f0-9]{24}$/);
    assert.equal(subCreated.body.data.environmentId, String(hierarchy.environment._id));
    assert.equal(subCreated.body.data.systemId, String(hierarchy.system._id));
    assert.equal(subCreated.body.data.__v, undefined);
    assert.ok(await services.organization.subEnvironmentRepository.findById(subCreated.body.data.id));

    const roomCreated = await requestJson('/api/sub-environments/' + subCreated.body.data.id + '/rooms', {
        token: actor.token, method: 'POST', body: { name: 'חדר חדש', description: 'חדר אמיתי' }
    });
    assert.equal(roomCreated.response.status, 201);
    assert.match(roomCreated.body.data.id, /^[a-f0-9]{24}$/);
    assert.equal(roomCreated.body.data.subEnvironmentId, subCreated.body.data.id);
    assert.equal(roomCreated.body.data.environmentId, String(hierarchy.environment._id));
    assert.ok(await services.organization.roomRepository.findById(roomCreated.body.data.id));
});

test('hierarchy creation honors the current scoped role matrix', async () => {
    const owned = await createHierarchy('owned');
    const foreign = await createHierarchy('foreign');
    const superAdmin = await createActor(owned, ROLES.SUPER_ADMIN, 'super');
    const environmentAdmin = await createActor(
        owned,
        ROLES.ENVIRONMENT_ADMIN,
        'environment-admin'
    );
    const systemAdmin = await createActor(
        owned,
        ROLES.SYSTEM_ADMIN,
        'system-admin'
    );
    const roomManager = await createActor(
        owned,
        ROLES.ROOM_MANAGER,
        'room-manager'
    );
    const roomUser = await createActor(
        owned,
        ROLES.ROOM_USER,
        'room-user'
    );

    const crossSystem = await requestJson(
        '/api/environments/' + foreign.environment._id + '/sub-environments',
        {
            token: superAdmin.token,
            method: 'POST',
            body: { name: 'Cross system' }
        }
    );
    assert.equal(crossSystem.response.status, 403);
    assert.equal(
        crossSystem.body.error.code,
        'ORGANIZATION_HIERARCHY_MANAGEMENT_FORBIDDEN'
    );

    const environmentOwned = await requestJson(
        '/api/environments/' + owned.environment._id + '/sub-environments',
        {
            token: environmentAdmin.token,
            method: 'POST',
            body: { name: 'Environment admin sub-environment' }
        }
    );
    assert.equal(environmentOwned.response.status, 201);

    const environmentForeign = await requestJson(
        '/api/environments/' + foreign.environment._id + '/sub-environments',
        {
            token: environmentAdmin.token,
            method: 'POST',
            body: { name: 'Foreign environment' }
        }
    );
    assert.equal(environmentForeign.response.status, 403);

    for (const actor of [systemAdmin, roomManager]) {
        const result = await requestJson(
            '/api/sub-environments/' + owned.subEnvironment._id + '/rooms',
            {
                token: actor.token,
                method: 'POST',
                body: { name: 'Managed room ' + actor.user.displayName }
            }
        );
        // A room grant cannot authorize creation of a sibling room. The
        // sub-environment administrator owns the destination parent scope.
        assert.equal(result.response.status, actor === systemAdmin ? 201 : 403);
        if (actor === roomManager) assert.equal(result.body.error.code, 'ORGANIZATION_HIERARCHY_MANAGEMENT_FORBIDDEN');
    }

    const userRoom = await requestJson(
        '/api/sub-environments/' + owned.subEnvironment._id + '/rooms',
        {
            token: roomUser.token,
            method: 'POST',
            body: { name: 'Room user cannot create' }
        }
    );
    assert.equal(userRoom.response.status, 403);
    assert.equal(
        userRoom.body.error.code,
        'ORGANIZATION_HIERARCHY_MANAGEMENT_FORBIDDEN'
    );

    const systemAdminSubEnvironment = await requestJson(
        '/api/environments/' + owned.environment._id + '/sub-environments',
        {
            token: systemAdmin.token,
            method: 'POST',
            body: { name: 'System admin cannot create sub-environment' }
        }
    );
    assert.equal(systemAdminSubEnvironment.response.status, 403);
});

test('validation, inactive parents and duplicate canonical keys fail without creating extra entities', async () => {
    const hierarchy = await createHierarchy();
    const actor = await createActor(hierarchy);
    const initialCount = await services.organization.subEnvironmentRepository.countActiveByEnvironmentId(hierarchy.environment._id);

    const protectedField = await requestJson('/api/environments/' + hierarchy.environment._id + '/sub-environments', {
        token: actor.token, method: 'POST', body: { name: 'Invalid', environmentId: String(hierarchy.environment._id) }
    });
    assert.equal(protectedField.response.status, 400);
    assert.equal(protectedField.body.error.code, 'VALIDATION_ERROR');

    const first = await requestJson('/api/environments/' + hierarchy.environment._id + '/sub-environments', {
        token: actor.token, method: 'POST', body: { name: 'שם כפול' }
    });
    const duplicate = await requestJson('/api/environments/' + hierarchy.environment._id + '/sub-environments', {
        token: actor.token, method: 'POST', body: { name: 'שם כפול' }
    });
    assert.equal(first.response.status, 201);
    assert.equal(duplicate.response.status, 409);
    assert.equal(duplicate.body.error.code, 'DUPLICATE_SUB_ENVIRONMENT_KEY');

    await Environment.updateOne({ _id: hierarchy.environment._id }, { $set: { isActive: false } });
    const inactive = await requestJson('/api/environments/' + hierarchy.environment._id + '/sub-environments', {
        token: actor.token, method: 'POST', body: { name: 'לא ייווצר' }
    });
    assert.equal(inactive.response.status, 400);
    assert.equal(inactive.body.error.code, 'ORGANIZATION_SCOPE_INACTIVE');
    assert.equal(await services.organization.subEnvironmentRepository.countActiveByEnvironmentId(hierarchy.environment._id), initialCount + 1);
});

test('removing the real MongoDB SUPER_ADMIN membership removes hierarchy capabilities after reauthentication', async () => {
    const hierarchy = await createHierarchy();
    const actor = await createActor(hierarchy);
    const before = await requestJson('/api/auth/me', { token: actor.token });
    assert.equal(before.body.data.capabilities.organizationHierarchy.canCreateRoom, true);

    await OrganizationMembership.updateOne({ _id: actor.membership._id }, {
        $set: { isActive: false, revokedAt: new Date(), revokedBy: actor.user._id }
    });
    const afterAuth = await requestJson('/api/auth/me', { token: actor.token });
    assert.equal(afterAuth.body.data.status, 'ACCESS_REQUIRED');
    assert.equal(afterAuth.body.data.reason, 'NO_ACTIVE_MEMBERSHIPS');
    assert.equal(afterAuth.body.data.capabilities, undefined);

    const denied = await requestJson('/api/sub-environments/' + hierarchy.subEnvironment._id + '/rooms', {
        token: actor.token, method: 'POST', body: { name: 'No longer allowed' }
    });
    assert.equal(denied.response.status, 403);
    assert.equal(denied.body.error.code, 'FORBIDDEN');
});

test('R02 selective copy is atomic, independent and idempotent under concurrent HTTP retry', async () => {
    const Room = require('../src/modules/organization/models/Room.js');
    const Setting = require('../src/modules/settings/models/OrganizationSetting.js');
    const {createDefaultRoomSettings} = require('../src/modules/settings/services/defaultRoomSettings.js');
    await Setting.syncIndexes();
    const h=await createHierarchy(),a=await createActor(h,ROLES.ENVIRONMENT_ADMIN);
    const value=createDefaultRoomSettings(h.room._id);
    value.fields.push({id:'custom-parent',name:'Custom parent',type:'select',options:['A','B']},{id:'custom-child',name:'Custom child',type:'select',options:['X'],parentId:'custom-parent',dependencyMap:{A:[],B:['X']}});
    await Setting.create({scopeType:'ROOM',scopeId:h.room._id,namespace:'room-settings',systemId:h.system._id,environmentId:h.environment._id,subEnvironmentId:h.subEnvironment._id,roomId:h.room._id,value,version:7,updatedBy:a.user._id});
    const endpoint='/api/sub-environments/'+h.subEnvironment._id+'/rooms';
    const body={name:'Copied room',requestId:'copy-idempotency',fieldCopies:['custom-parent','custom-child'].map(fieldId=>({roomId:String(h.room._id),fieldId,version:7}))};
    const copies=await Promise.all([requestJson(endpoint,{token:a.token,method:'POST',body}),requestJson(endpoint,{token:a.token,method:'POST',body})]);
    for(const result of copies) assert.equal(result.response.status,201,JSON.stringify(result.body));
    assert.equal(copies[0].body.data.id,copies[1].body.data.id);
    assert.equal(await Room.countDocuments({name:body.name}),1);
    const target=await Setting.findOne({scopeId:copies[0].body.data.id,namespace:'room-settings'}).lean();
    assert.equal(await Setting.countDocuments({scopeId:copies[0].body.data.id}),1);
    const parent=target.value.fields.find(f=>f.name==='Custom parent'),child=target.value.fields.find(f=>f.name==='Custom child');
    assert.deepEqual(target.value.fields.map(f=>f.name), ['Custom parent','Custom child']);
    assert.notEqual(parent.id,'custom-parent');assert.equal(child.parentId,parent.id);assert.deepEqual(child.dependencyMap,{A:[],B:['X']});
    assert.deepEqual(target.value.general,createDefaultRoomSettings(target.scopeId).general);
    assert.ok(target.value.sections.some(s=>s.fields.some(f=>f.id===child.id)));
    await Setting.updateOne({_id:target._id},{$set:{'value.fields':target.value.fields.map(f=>f.id===parent.id?{...f,name:'Edited copy'}:f)}});
    const original=await Setting.findOne({scopeId:h.room._id}).lean();assert.equal(original.value.fields.find(f=>f.id==='custom-parent').name,'Custom parent');
    const mutation=services.organization.mutationService,create=mutation.organizationSettingModel.create;
    mutation.organizationSettingModel.create=async()=>{throw Error('Synthetic initial settings failure');};
    try {await assert.rejects(mutation.createRoom(a.user._id,h.subEnvironment._id,{...body,name:'Rollback room',requestId:'rollback'}),/Synthetic initial settings failure/);}
    finally {mutation.organizationSettingModel.create=create;}
    assert.equal(await Room.countDocuments({name:'Rollback room'}),0);
});

test('ROOM-FIELDS-01/10 missing and empty selections persist exactly zero; invalid falsy payloads fail', async () => {
    const h=await createHierarchy(), actor=await createActor(h);
    const Room=require('../src/modules/organization/models/Room.js'), Setting=require('../src/modules/settings/models/OrganizationSetting.js');
    const endpoint='/api/sub-environments/'+h.subEnvironment._id+'/rooms';
    for (const [suffix, selection] of [['missing',undefined],['empty',[]]]) {
        const created=await requestJson(endpoint,{token:actor.token,method:'POST',body:{name:'ROOM-FIELDS-zero-'+suffix,...(selection===undefined?{}:{fieldCopies:selection})}});
        assert.equal(created.response.status,201,JSON.stringify(created.body));
        const id=created.body.data.id;
        const read=await requestJson('/api/settings/rooms/'+id,{token:actor.token});
        assert.equal(read.response.status,200);
        const stored=await Setting.findOne({scopeId:id,namespace:'room-settings'}).lean();
        assert.deepEqual(read.body.data.value.fields,[]);
        assert.deepEqual(stored.value.fields,[]);
        assert.deepEqual(stored.value.sections,[]);
        assert.deepEqual(stored.value.tableFields,[]);
    }
    for (const [index,fieldCopies] of [null,false,0,'',{},'[]'].entries()) {
        const name='ROOM-FIELDS-invalid-'+index;
        const result=await requestJson(endpoint,{token:actor.token,method:'POST',body:{name,fieldCopies}});
        assert.equal(result.response.status,400,JSON.stringify(result.body));
        assert.equal(result.body.error.code,'FIELD_COPY_INVALID');
        assert.equal(await Room.countDocuments({name}),0);
    }
});

test('ROOM-FIELDS-07 field-copy failure after room insert rolls back room and settings; retry and replay are unique', async () => {
    const h=await createHierarchy(), actor=await createActor(h);
    const Room=require('../src/modules/organization/models/Room.js'), Setting=require('../src/modules/settings/models/OrganizationSetting.js');
    const {RoomFieldCopyService}=require('../src/modules/organization/services/RoomFieldCopyService.js');
    const build=RoomFieldCopyService.prototype.build;
    const roomsBefore=await Room.countDocuments({}),settingsBefore=await Setting.countDocuments({});
    let attemptedRoomId;
    RoomFieldCopyService.prototype.build=async function(userId,systemId,roomId,selections,session) {
        if(session) {attemptedRoomId=roomId;assert.ok(await Room.findById(roomId).session(session));throw Error('Controlled post-insert copy failure');}
        return build.call(this,userId,systemId,roomId,selections,session);
    };
    const body={name:'ROOM-FIELDS-copy-retry',requestId:'ROOM-FIELDS-07',fieldCopies:[]};
    const endpoint='/api/sub-environments/'+h.subEnvironment._id+'/rooms';
    try {
        const failure=await requestJson(endpoint,{token:actor.token,method:'POST',body});
        assert.equal(failure.response.status,500);
        assert.ok(attemptedRoomId);
    } finally {RoomFieldCopyService.prototype.build=build;}
    assert.equal(await Room.countDocuments({}),roomsBefore);
    assert.equal(await Setting.countDocuments({}),settingsBefore);
    assert.equal(await Room.countDocuments({_id:attemptedRoomId}),0);
    assert.equal(await Setting.countDocuments({scopeId:attemptedRoomId}),0);
    const retry=await requestJson(endpoint,{token:actor.token,method:'POST',body});
    assert.equal(retry.response.status,201,JSON.stringify(retry.body));
    const replay=await requestJson(endpoint,{token:actor.token,method:'POST',body});
    assert.equal(replay.response.status,201);
    assert.equal(retry.body.data.id,replay.body.data.id);
    assert.equal(await Room.countDocuments({name:body.name}),1);
    assert.equal(await Setting.countDocuments({scopeId:retry.body.data.id}),1);
});

test('R02 source management is rechecked after preview, including revocation and no eligible sources', async () => {
    const h=await createHierarchy();
    // Keep destination creation authority while revoking a separate source
    // room grant; ROOM_MANAGER alone no longer creates sibling rooms.
    const destinationSub=await services.organization.managementService.createSubEnvironment({systemId:h.system._id,environmentId:h.environment._id,key:'destination-sub',name:'Destination sub'});
    const h2=await services.organization.managementService.createRoom({systemId:h.system._id,environmentId:h.environment._id,subEnvironmentId:destinationSub._id,key:'destination-authority',name:'Destination authority'});
    const a=await createActor({...h,subEnvironment:destinationSub,room:h2},ROLES.SYSTEM_ADMIN);
    const sourceGrant=await services.membershipRepository.create({userId:a.user._id,role:ROLES.ROOM_MANAGER,scopeType:SCOPE_TYPES.ROOM,scopeId:h.room._id,systemId:h.system._id,environmentId:h.environment._id,subEnvironmentId:h.subEnvironment._id,roomId:h.room._id,isActive:true,assignedBy:a.user._id});
    const endpoint='/api/sub-environments/'+destinationSub._id;
    const listed=await requestJson(endpoint+'/field-copy-sources',{token:a.token});assert.equal(listed.response.status,200);
    const source=listed.body.data.find(s=>s.roomId===String(h.room._id));assert.ok(source);
    await OrganizationMembership.updateOne({_id:sourceGrant._id},{$set:{isActive:false,revokedAt:new Date(),revokedBy:a.user._id}});
    const denied=await requestJson(endpoint+'/rooms',{token:a.token,method:'POST',body:{name:'Revoked source copy',fieldCopies:[{roomId:String(h.room._id),fieldId:'city',destinationName:'City copy',version:source.version}]}});
    assert.equal(denied.response.status,403);
    await services.organization.roomRepository.updateById(h2._id,{isActive:false});
    await OrganizationMembership.updateOne({_id:a.membership._id},{$set:{isActive:false,revokedAt:new Date(),revokedBy:a.user._id}});
    const deniedAfterAllRevoked=await requestJson(endpoint+'/field-copy-sources',{token:a.token});assert.equal(deniedAfterAllRevoked.response.status,403);
    await services.organization.roomRepository.updateById(h.room._id,{isActive:false});
    const creator=await createActor(h,ROLES.ENVIRONMENT_ADMIN);
    const fresh=await requestJson(endpoint+'/field-copy-sources',{token:creator.token});assert.equal(fresh.response.status,200);assert.deepEqual(fresh.body.data,[]);
});
