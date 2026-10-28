'use strict';
// Real service, access resolver and lineage validation; in-memory repository
// boundaries only. This suite neither connects to MongoDB nor measures latency.
const test = require('node:test');
const assert = require('node:assert/strict');
const { RoomFieldCopyService } = require('../src/modules/organization/services/RoomFieldCopyService.js');
const ScopeResolver = require('../src/shared/auth/authorization/ScopeResolver.js');
const AccessIntegrity = require('../src/shared/auth/authorization/HierarchyIntegrityService.js');
const OrganizationIntegrity = require('../src/modules/organization/services/OrganizationIntegrityService.js');
const Authorization = require('../src/shared/auth/authorization/OrganizationHierarchyAuthorizationService.js');
const Room = require('../src/modules/organization/models/Room.js');
const Setting = require('../src/modules/settings/models/OrganizationSetting.js');
const id = value => value.toString(16).padStart(24, '0');
const actor = id(99);
const same = (a, b) => String(a) === String(b);
const active = item => item && item.isActive && !item.archivedAt;
const publicProperties = ['name', 'type', 'typeLabel', 'required', 'placeholder', 'helpText', 'options', 'min', 'max', 'minLength', 'maxLength', 'minDate', 'maxDate', 'active', 'visible', 'showInNewInquiry', 'showInDetails', 'showInRow', 'width', 'id', 'parentId', 'dependencyMap'];
const protectedField = field => field.locked || ['priority', 'phone', 'customerId', 'customerName', 'description', 'treatment', 'location', 'status', 'openDate', 'closingDate'].includes(field.id);

// Reference orchestration captured before remediation. source() retains its
// original fresh authorization and transactional settings lookup.
async function legacyList(service, subEnvironmentId) {
    const lineage = await service.authorization.assertCanCreateRoom(actor, subEnvironmentId);
    const access = await service.authorization.access(actor);
    const superAdmin = access.memberships.some(m => m.role === 'SUPER_ADMIN' && same(m.systemId, lineage.system._id));
    const rooms = await Room.find({systemId:lineage.system._id,isActive:true,archivedAt:null,...(superAdmin?{}:{_id:{$in:access.managedRoomIds}})}).select('_id').lean();
    const sources = [];
    for (const room of rooms) sources.push(await service.source(actor, String(room._id), lineage.system._id));
    return sources.map(source => ({...source, fields:source.fields.map(field => ({
        ...Object.fromEntries(publicProperties.filter(key => Object.hasOwn(field, key)).map(key => [key, field[key]])),
        protected:protectedField(field), copyable:!protectedField(field)
    }))}));
}

function fixture() {
    const systems = [1, 2].map(value => ({_id:id(value), isActive:true}));
    const environments = [
        {_id:id(11), systemId:systems[0]._id, isActive:true},
        {_id:id(12), systemId:systems[0]._id, isActive:true},
        {_id:id(13), systemId:systems[1]._id, isActive:true}
    ];
    const subs = environments.map((environment, index) => ({
        _id:id(21 + index), systemId:environment.systemId, environmentId:environment._id, isActive:true
    }));
    // Deliberately nonlexicographic source order, and two Rooms with the same name.
    const room = (value, sub, name) => ({...sub, _id:id(value), subEnvironmentId:sub._id, name});
    const rooms = [
        room(102, subs[0], 'אותו שם'), room(101, subs[0], 'מקור א'),
        room(104, subs[1], 'אותו שם'), room(103, subs[1], 'מקור ב'),
        room(105, subs[2], 'מערכת אחרת')
    ];
    const fields = [
        {id:'priority', name:'Priority', type:'select', locked:true, options:['A','B'], required:true},
        {id:'parent', name:'Parent', type:'select', options:['A','B'], active:true, visible:true, minLength:1, maxLength:50},
        {id:'child', name:'Child', type:'multiselect', options:['X','Y'], parentId:'parent', dependencyMap:{A:[],B:['X']}, required:false, width:'מלא', showInRow:false, placeholder:'בחר', helpText:'עזרה'},
        {id:'handler', name:'Retired', type:'select', options:['X']},
        {id:'retired-child', name:'Independent', type:'select', options:['Y'], parentId:'handler', dependencyMap:{X:['Y']}},
        {id:'link', name:'Link', type:'link', linkConfig:{url:'https://example.test/'}, tickets:['private'], value:'private'},
        {id:'locked-custom', name:'Locked', type:'text', locked:true, min:0, max:5, minDate:'2026-01-01', maxDate:'2026-12-31', showInDetails:true, showInNewInquiry:false}
    ];
    const settings = new Map(rooms.slice(0, 4).map((room, index) => [room._id, {
        scopeId:room._id, scopeType:'ROOM', namespace:'room-settings', version:index + 3,
        value:{fields:structuredClone(fields), general:{privateConfiguration:true}, sections:[{privateConfiguration:true}]}
    }]));
    // One allowed Room intentionally has no saved settings, so default/version0 is tested.
    settings.delete(rooms[2]._id);
    const state = {systems, environments, subs, rooms, settings, memberships:[], userActive:true, counts:{}, candidates:null, queries:[], sessions:[]};
    const count = key => state.counts[key] = (state.counts[key] || 0) + 1;
    const get = (collection, value) => collection.find(row => same(row._id, value));
    const canonical = (scopeType, scopeId) => {
        let room, sub, environment, system;
        if (scopeType === 'ROOM') { room = get(rooms, scopeId); if (!active(room)) return null; sub = get(subs, room.subEnvironmentId); }
        if (scopeType === 'SUB_ENVIRONMENT') sub = get(subs, scopeId);
        if (sub) { if (!active(sub)) return null; environment = get(environments, sub.environmentId); }
        if (scopeType === 'ENVIRONMENT') environment = get(environments, scopeId);
        if (environment) { if (!active(environment)) return null; system = get(systems, environment.systemId); }
        if (scopeType === 'SYSTEM') system = get(systems, scopeId);
        if (!active(system)) return null;
        return {systemId:system._id, environmentId:environment?._id, subEnvironmentId:sub?._id, roomId:room?._id};
    };
    const matchingRooms = (key, ids) => rooms.filter(room => ids.some(value => same(value, room[key])) && canonical('ROOM', room._id)).map(room => room._id);
    const scopeResolver = new ScopeResolver({
        userRepository:{async findActiveById(_actor, options) {count('access');state.sessions.push(options?.session);return state.userActive ? {_id:actor,isActive:true} : null;}},
        membershipRepository:{async findActiveByUserId() {return state.memberships;}},
        hierarchyIntegrityService:new AccessIntegrity({hierarchyRepository:{
            async resolveScopeLineage(scopeType, scopeId) {return canonical(scopeType, scopeId);},
            async findActiveRoomIdsBySystemIds(ids) {return matchingRooms('systemId', ids);},
            async findActiveRoomIdsByEnvironmentIds(ids) {return matchingRooms('environmentId', ids);},
            async findActiveRoomIdsBySubEnvironmentIds(ids) {return matchingRooms('subEnvironmentId', ids);},
            async findActiveSubEnvironmentIdsByEnvironmentIds(ids) {return subs.filter(sub => ids.includes(sub.environmentId) && canonical('SUB_ENVIRONMENT', sub._id)).map(sub => sub._id);}
        }})
    });
    const integrityService = new OrganizationIntegrity(Object.fromEntries([
        ['systemRepository', systems], ['environmentRepository', environments], ['subEnvironmentRepository', subs], ['roomRepository', rooms]
    ].map(([name, rows]) => [name, {async findById(value) {count(name);return get(rows, value);}}])));
    state.authorization = new Authorization({scopeResolver, integrityService});
    state.service = new RoomFieldCopyService(state.authorization);
    state.membership = (role, entity = role === 'SUPER_ADMIN' ? systems[0] : role === 'ENVIRONMENT_ADMIN' ? environments[0] : role === 'SYSTEM_ADMIN' ? subs[0] : rooms[0]) => {
        const scopeType = {SUPER_ADMIN:'SYSTEM', ENVIRONMENT_ADMIN:'ENVIRONMENT', SYSTEM_ADMIN:'SUB_ENVIRONMENT', ROOM_MANAGER:'ROOM', ROOM_USER:'ROOM'}[role];
        return {userId:actor,isActive:true,role, scopeType, scopeId:entity._id, ...canonical(scopeType, entity._id)};
    };
    return state;
}

async function withModels(state, callback) {
    const originals = {roomFind:Room.find, settingFind:Setting.find, settingFindOne:Setting.findOne};
    Room.find = filter => ({select:projection => ({lean:async () => {
        state.queries.push({kind:'rooms', filter, projection});
        return structuredClone(state.candidates || state.rooms.filter(room => same(room.systemId, filter.systemId) && active(room) && (!filter._id || filter._id.$in.some(value => same(value, room._id)))));
    }})});
    Setting.findOne = filter => ({session:session => ({lean:async () => {
        state.queries.push({kind:'setting-one', filter, session});
        return structuredClone(state.settings.get(String(filter.scopeId)) || null);
    }})});
    Setting.find = filter => ({select:projection => ({lean:async () => {
        state.queries.push({kind:'settings-batch', filter, projection});
        assert.equal(filter.scopeType, 'ROOM');
        assert.equal(filter.namespace, 'room-settings');
        assert.ok(filter.scopeId.$in.length <= 50);
        assert.equal(projection, 'scopeId version value');
        await state.onSettingsRead?.(filter);
        return filter.scopeId.$in.map(value => state.settings.get(String(value))).filter(Boolean).reverse().map(setting => ({
            scopeId:setting.scopeId, version:setting.version,
            value:structuredClone(setting.value)
        }));
    }})});
    try {return await callback();}
    finally {Room.find = originals.roomFind;Setting.find = originals.settingFind;Setting.findOne = originals.settingFindOne;}
}

for (const [role, expected] of [
    ['SUPER_ADMIN', [102,101,104,103]], ['ENVIRONMENT_ADMIN', [102,101]],
    ['SYSTEM_ADMIN', [102,101]]
]) {
    test(`${role}: exact legacy source order, fields, dependencies and versions`, async () => {
        const state = fixture();state.memberships = [state.membership(role)];
        await withModels(state, async () => {
            const before = await legacyList(state.service, state.subs[0]._id);
            state.counts = {};state.queries = [];
            const after = await state.service.list(actor, state.subs[0]._id);
            assert.deepEqual(after, before);
            assert.deepEqual(after.map(source => source.roomId), expected.map(id));
            assert.equal(state.counts.access, 1);
            assert.ok(state.queries.filter(query => query.kind === 'settings-batch').length === 1);
            const fields = after[0].fields;
            assert.deepEqual(fields.find(field => field.id === 'child').dependencyMap, {A:[],B:['X']});
            assert.equal(fields.find(field => field.id === 'priority').copyable, false);
            assert.equal(fields.find(field => field.id === 'locked-custom').protected, true);
            assert.equal(fields.some(field => field.id === 'handler'), false);
            assert.equal(fields.find(field => field.id === 'retired-child').parentId, undefined);
            assert.deepEqual(fields.find(field => field.id === 'retired-child').dependencyMap, {});
            assert.equal(fields.find(field => field.id === 'link').tickets, undefined);
            assert.equal(after[0].version, 3);
            if (role === 'SUPER_ADMIN') assert.equal(after[2].version, 0);
        });
    });
}

for (const scenario of ['ROOM_USER', 'foreign-system', 'foreign-environment', 'inactive-user', 'revoked-memberships']) {
    test(`${scenario}: same forbidden error with no source/settings disclosure`, async () => {
        const state = fixture();
        state.memberships = scenario === 'ROOM_USER' ? [state.membership('ROOM_USER')]
            : scenario === 'foreign-system' ? [state.membership('SUPER_ADMIN', state.systems[1])]
            : scenario === 'foreign-environment' ? [state.membership('ENVIRONMENT_ADMIN', state.environments[1])]
            : scenario === 'revoked-memberships' ? [] : [state.membership('SUPER_ADMIN')];
        if (scenario === 'inactive-user') state.userActive = false;
        await withModels(state, async () => {
            for (const list of [() => legacyList(state.service, state.subs[0]._id), () => state.service.list(actor, state.subs[0]._id)]) {
                await assert.rejects(list, {code:'ORGANIZATION_HIERARCHY_MANAGEMENT_FORBIDDEN', statusCode:403});
            }
            assert.equal(state.queries.length, 0);
        });
    });
}

test('multiple memberships preserve authorized cross-Environment sources but exclude other Systems and user-only Rooms', async () => {
    const state = fixture();state.memberships = [
        state.membership('SYSTEM_ADMIN'), state.membership('ROOM_MANAGER', state.rooms[3]),
        state.membership('ROOM_USER', state.rooms[2]), state.membership('ROOM_MANAGER', state.rooms[4]),
        state.membership('ROOM_MANAGER', state.rooms[0])
    ];
    await withModels(state, async () => {
        assert.deepEqual(await state.service.list(actor, state.subs[0]._id), await legacyList(state.service, state.subs[0]._id));
        assert.deepEqual((await state.service.list(actor, state.subs[0]._id)).map(source => source.roomId), [102,101,103].map(id));
    });
});

test('revocation, regrant and deactivation are observed by the next request on the same service instance', async () => {
    const state = fixture();state.memberships = [state.membership('SYSTEM_ADMIN')];
    await withModels(state, async () => {
        assert.equal((await state.service.list(actor, state.subs[0]._id)).length, 2);
        state.memberships = [];
        await assert.rejects(() => state.service.list(actor, state.subs[0]._id), {code:'ORGANIZATION_HIERARCHY_MANAGEMENT_FORBIDDEN'});
        state.memberships = [state.membership('SYSTEM_ADMIN')];
        assert.equal((await state.service.list(actor, state.subs[0]._id)).length, 2);
        state.userActive = false;
        await assert.rejects(() => state.service.list(actor, state.subs[0]._id), {code:'ORGANIZATION_HIERARCHY_MANAGEMENT_FORBIDDEN'});
        assert.equal(state.counts.access, 4);
    });
});

test('a retained membership in the destination does not retain a revoked source membership', async () => {
    const state = fixture();state.memberships = [state.membership('SYSTEM_ADMIN'), state.membership('ROOM_MANAGER', state.rooms[3])];
    await withModels(state, async () => {
        assert.deepEqual((await state.service.list(actor, state.subs[0]._id)).map(source => source.roomId), [102,101,103].map(id));
        state.memberships.pop();
        assert.deepEqual((await state.service.list(actor, state.subs[0]._id)).map(source => source.roomId), [id(102),id(101)]);
        state.memberships = [];
        await assert.rejects(() => state.service.list(actor, state.subs[0]._id), {code:'ORGANIZATION_HIERARCHY_MANAGEMENT_FORBIDDEN'});
    });
});

for (const [scenario, expectedCode, mutate] of [
    ['inactive source parent', 'ORGANIZATION_SCOPE_INACTIVE', state => {state.subs[1].isActive = false;}],
    ['inconsistent source lineage', 'INCONSISTENT_ORGANIZATION_LINEAGE', state => {state.rooms[2].environmentId = state.environments[0]._id;}],
    ['missing source parent', 'SUB_ENVIRONMENT_NOT_FOUND', state => {state.rooms[2].subEnvironmentId = id(777);}],
    ['inactive destination', 'ORGANIZATION_SCOPE_INACTIVE', state => {state.subs[0].isActive = false;}]
]) {
    test(`${scenario}: original canonical error is retained`, async () => {
        const state = fixture();state.memberships = [state.membership('SUPER_ADMIN')];mutate(state);
        await withModels(state, async () => {
            await assert.rejects(() => legacyList(state.service, state.subs[0]._id), {code:expectedCode});
            await assert.rejects(() => state.service.list(actor, state.subs[0]._id), {code:expectedCode});
        });
    });
}

test('query-boundary forged unauthorized or foreign candidates fail before settings access', async () => {
    const state = fixture();state.memberships = [state.membership('SYSTEM_ADMIN')];
    await withModels(state, async () => {
        for (const room of [state.rooms[2], state.rooms[4]]) {
            state.candidates = [room];state.queries = [];
            await assert.rejects(() => state.service.list(actor, state.subs[0]._id), {code:'FIELD_COPY_FORBIDDEN', statusCode:403});
            assert.equal(state.queries.some(query => query.kind === 'settings-batch'), false);
        }
    });
});

test('duplicate candidates are deduplicated without reordering the first occurrence', async () => {
    const state = fixture();state.memberships = [state.membership('SUPER_ADMIN')];
    state.candidates = [state.rooms[1], state.rooms[0], state.rooms[1]];
    await withModels(state, async () => {
        assert.deepEqual((await state.service.list(actor, state.subs[0]._id)).map(source => source.roomId), [101,102].map(id));
        assert.deepEqual(state.queries.find(query => query.kind === 'settings-batch').filter.scopeId.$in, [101,102].map(id));
    });
});

test('zero sources returns the same empty response and performs no settings query', async () => {
    const state = fixture();state.memberships = [state.membership('SUPER_ADMIN')];state.candidates = [];
    await withModels(state, async () => {
        assert.deepEqual(await state.service.list(actor, state.subs[0]._id), await legacyList(state.service, state.subs[0]._id));
        assert.equal(state.queries.some(query => query.kind.startsWith('setting')), false);
    });
});

test('creation after list resolves fresh transactional access and rejects stale versions or revoked sources', async () => {
    const state = fixture();state.memberships = [state.membership('SYSTEM_ADMIN')];
    const session = {testSession:true}, destination = id(800);
    await withModels(state, async () => {
        const [source] = await state.service.list(actor, state.subs[0]._id);
        const selection = {roomId:source.roomId, fieldId:'parent', version:source.version};
        state.settings.get(source.roomId).version++;
        await assert.rejects(() => state.service.build(actor, state.systems[0]._id, destination, [selection], session), {code:'FIELD_COPY_STALE', statusCode:409});
        selection.version++;
        const copy = await state.service.build(actor, state.systems[0]._id, destination, [selection], session);
        assert.equal(copy.fields.at(-1).name, 'Parent');
        assert.equal(state.sessions.at(-1), session);
        assert.equal(state.queries.filter(query => query.kind === 'setting-one').at(-1).session, session);
        state.memberships = [];
        await assert.rejects(() => state.service.build(actor, state.systems[0]._id, destination, [selection], session), {code:'FIELD_COPY_FORBIDDEN', statusCode:403});
    });
});

for (const [label, value] of [
    ['missing', undefined], ['null', null], ['false', false], ['zero', 0], ['empty-string', ''],
    ['object without fields', {}], ['null fields', {fields:null}], ['missing fields', {fields:undefined}],
    ['array value', []], ['empty fields', {fields:[]}]
]) {
    test(`Mixed settings ${label}: preserve exact fallback or error semantics`, async () => {
        const state = fixture();state.memberships = [state.membership('SYSTEM_ADMIN')];
        state.settings.get(state.rooms[0]._id).value = value;
        await withModels(state, async () => {
            const result = async fn => {
                try {return {value:await fn()};}
                catch (error) {return {error:{name:error.name, message:error.message, code:error.code, statusCode:error.statusCode}};}
            };
            assert.deepEqual(await result(() => state.service.list(actor, state.subs[0]._id)), await result(() => legacyList(state.service, state.subs[0]._id)));
        });
    });
}

test('160 sources retain exact output across bounded sequential batches and reversed settings results', async () => {
    const state = fixture();state.memberships = [state.membership('SUPER_ADMIN')];
    const template = structuredClone(state.settings.get(state.rooms[0]._id));
    state.rooms.splice(0, state.rooms.length, ...Array.from({length:160}, (_, index) => ({
        _id:id(1000 + index), name:`Synthetic ${index}`, isActive:true,
        systemId:state.systems[0]._id, environmentId:state.environments[index % 2]._id,
        subEnvironmentId:state.subs[index % 2]._id
    })));
    state.settings.clear();
    for (const [index, room] of state.rooms.entries()) {
        if (index % 7) state.settings.set(room._id, {...structuredClone(template), scopeId:room._id, version:index + 1});
    }
    await withModels(state, async () => {
        const expected = await legacyList(state.service, state.subs[0]._id);
        state.queries = [];state.counts = {};
        let release, entered;
        const firstReadEntered = new Promise(resolve => {entered = resolve;});
        const firstReadGate = new Promise(resolve => {release = resolve;});
        let reads = 0;
        state.onSettingsRead = async () => {if (++reads === 1) {entered();await firstReadGate;}};
        const pending = state.service.list(actor, state.subs[0]._id);
        await firstReadEntered;
        assert.equal(reads, 1);
        release();
        assert.deepEqual(await pending, expected);
        assert.deepEqual(state.queries.filter(query => query.kind === 'settings-batch').map(query => query.filter.scopeId.$in.length), [50,50,50,10]);
        assert.equal(state.counts.access, 1);
        assert.equal(state.counts.systemRepository, 1);
        assert.equal(state.counts.environmentRepository, 2);
        assert.equal(state.counts.subEnvironmentRepository, 2);
        assert.equal(state.counts.roomRepository || 0, 0);
    });
});
