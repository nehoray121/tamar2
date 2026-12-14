require('./helpers/no-database.cjs');
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {exportFields,projectExportValues,loadExportSchema}=require('../src/modules/analytics/dashboardExportDetails.js');
const {parseQuery}=require('../src/api/controllers/AnalyticsController.js');
const createAnalyticsController=require('../src/api/controllers/AnalyticsController.js');
const chain=value=>({select(){return this},lean(){return this},exec:async()=>value});

test('export details are explicitly requested with a strict boolean query',()=>{
    assert.equal(parseQuery({includeExportDetails:'true'}).includeExportDetails,true);
    assert.equal(parseQuery({}).includeExportDetails,false);
    assert.throws(()=>parseQuery({includeExportDetails:'yes'}));
});

test('Accept negotiation enables details only when explicitly supported and requested', async () => {
    const calls=[];
    const controller=createAnalyticsController({analyticsService:{aggregate:async(user,query)=>{calls.push(query);return {}}}});
    for (const accept of ['application/json','application/json; tamar-export-details=1','application/json; tamar-export-details=10']) {
        await controller.dashboard({user:{_id:'u1'},query:{},headers:{accept}}, {setHeader(){},json(){}});
    }
    assert.deepEqual(calls.map(query=>query.includeExportDetails),[false,true,false]);
});
test('configured visibility and canvas restrictions remove hidden/contact values before serialization',()=>{
    const settings={fields:[{id:'phone',name:'טלפון',visible:false},{id:'customerEmail',name:'דואל',showInDetails:false},{id:'secret',name:'סודי',visible:false},{id:'outside',name:'מחוץ לתצוגה'},{id:'category',name:'שירות',type:'select',options:['א']},{id:'child',name:'תת סוג',type:'multiselect',parentId:'category'}],sections:[{fields:[{id:'category'},{id:'child'}]}]};
    const fields=exportFields(settings);
    assert.deepEqual(fields.filter(f=>['category','child'].includes(f.id)).map(f=>[f.id,f.name,f.parentId]),[['category','שירות',null],['child','תת סוג','category']]);
    const values=projectExportValues({fieldValues:{phone:'PRIVATE',customerEmail:'PRIVATE',secret:'PRIVATE',outside:'PRIVATE',category:'א',child:['ב','ג'],unknown:'PRIVATE'}},fields);
    assert.deepEqual(values,{category:'א',child:['ב','ג']});
    assert.ok(!JSON.stringify(fields).includes('סודי'));
});
test('fixed authorized customer fields match the existing detail contract; explicit settings override them',()=>{
    assert.ok(exportFields().some(field=>field.id==='customerEmail'));
    assert.ok(!exportFields({fields:[{id:'customerId',active:false}]}).some(field=>field.id==='customerId'));
    assert.ok(!exportFields({fields:[{id:'handler',visible:true}]}).some(field=>field.id==='handler'));
});
test('schema reads only matched rooms and rejects a room outside the active access scope',async()=>{
    const queries=[];
    const models={Room:{find:q=>{queries.push(q);return chain([{_id:'r1',name:'חדר',systemId:'s',environmentId:'e',subEnvironmentId:'sub'}])}},Environment:{find:()=>chain([{_id:'e',name:'סביבה'}])},SubEnvironment:{find:()=>chain([{_id:'sub',name:'תת סביבה'}])},OrganizationSetting:{find:q=>{queries.push(q);return chain([{scopeId:'r1',value:{fields:[{id:'field-a',name:'סוג רשת',type:'select',options:['מקומית']}]}}])}}};
    const schema=await loadExportSchema(['r1','r1'],{isActive:true,roomIds:['r1'],memberships:[]},models);
    assert.equal(schema.rooms[0].subEnvironment,'תת סביבה');
    assert.equal(schema.rooms[0].fields.find(f=>f.id==='field-a').name,'סוג רשת');
    assert.deepEqual(queries[0],{_id:{$in:['r1']}});
    await assert.rejects(loadExportSchema(['r1'],{isActive:true,roomIds:['r2'],memberships:[]},models),/outside/);
    await assert.rejects(loadExportSchema(['r1'],{isActive:false,roomIds:['r1'],memberships:[]},models),/outside/);
});
test('same field IDs in different rooms keep each room’s schema and label',async()=>{
    const rooms=['r1','r2'].map(_id=>({_id,name:_id,systemId:'s',environmentId:'e',subEnvironmentId:'sub'}));
    const models={Room:{find:()=>chain(rooms)},Environment:{find:()=>chain([])},SubEnvironment:{find:()=>chain([])},OrganizationSetting:{find:()=>chain(rooms.map(r=>({scopeId:r._id,value:{fields:[{id:'field-a',name:'סוג '+r._id,type:'select'}]}})))}};
    const schema=await loadExportSchema(['r1','r2'],{isActive:true,roomIds:['r1','r2'],memberships:[]},models);
    assert.deepEqual(schema.rooms.map(room=>room.fields.find(f=>f.id==='field-a').name),['סוג r1','סוג r2']);
});

test('analytics export enriches the same authorized facet without changing counts or leaking raw fields', async () => {
    const fs = require('node:fs');
    const vm = require('node:vm');
    const path = require('node:path');
    const file = path.resolve(__dirname, '../src/modules/analytics/AnalyticsService.js');
    const localRequire = require('node:module').createRequire(file);
    const captured = [], schemaCalls = [];
    const ticket = {_id:'ticket-1', ticketNumber:'000001', currentRoomId:'r1', priority:'CRITICAL', status:'OPEN', createdAt:new Date('2026-10-01'), fieldValues:{phone:'0500123456',secret:'PRIVATE'}};
    const schema = {version:1,rooms:[{id:'r1',fields:[{id:'phone',name:'טלפון',type:'phone'}]}]};
    const dependencies = {
        '../tickets/models/Ticket.js': {aggregate(pipeline) {
            captured.push(pipeline);
            return {option(){return this},async exec(){return pipeline.find(stage => stage.$facet)?.$facet?.trend ? [{metrics:[{total:1,open:1,closed:0}],inquiries:[ticket],trend:[{_id:'2026-10',total:1,items:[ticket._id]}],categoryTrend:[{_id:'קריטית',total:1,items:[ticket._id]}]}] : [{}]}};
        }},
        '../sla/slaAnalytics.js': {...localRequire('../sla/slaAnalytics.js'),summary:async()=>({})},
        './centralUserSummaries.js': {attachWorkloadSummaries:async()=>[]},
        './dashboardExportDetails.js': {projectExportValues,loadExportSchema:async(ids,access)=>{schemaCalls.push({ids,access});return schema}}
    };
    const sandbox = {module:{exports:{}},exports:{},require:id=>Object.hasOwn(dependencies,id)?dependencies[id]:localRequire(id),Date,Map,Set,Object,Array,String,Number,Boolean};
    vm.runInNewContext(fs.readFileSync(file,'utf8'),sandbox,{filename:file});
    const service = new sandbox.module.exports({ historyRepository: { withTicketActors: async rows => rows.map(row => ({ ...row, creator: { displayName: 'Synthetic actor' } })) } });
    const access = {isActive:true,roomIds:['r1']};
    service.resolveMatch = async()=>({match:{currentRoomId:'r1'},access});
    const original = await service.aggregate('u1');
    const enriched = await service.aggregate('u1',{includeExportDetails:true});
    assert.deepEqual(JSON.parse(JSON.stringify(enriched.metrics)),JSON.parse(JSON.stringify(original.metrics)));
    assert.equal(original.exportSchema,undefined);
    assert.equal(original.trend[0].items[0].exportValues,undefined);
    assert.equal(enriched.trend[0].items[0], enriched.categoryTrend[0].items[0]);
    assert.notEqual(original.trend[0].items[0], enriched.trend[0].items[0]);
    assert.deepEqual(enriched.trend[0].items[0].exportValues,{phone:'0500123456'});
    assert.equal(enriched.trend[0].items[0].priorityLabel,'קריטית');
    assert.ok(!JSON.stringify(enriched).includes('PRIVATE'));
    assert.equal(enriched.exportSchema,schema);
    assert.deepEqual(Array.from(schemaCalls[0].ids).filter(Boolean),['r1']);
    assert.equal(schemaCalls[0].access,access);
    assert.deepEqual(JSON.parse(JSON.stringify(captured[0][0])),JSON.parse(JSON.stringify(captured[2][0])));
    const facets = [captured[0], captured[2]].map(pipeline => pipeline.find(stage => stage.$facet).$facet);
    for (const facet of facets) assert.equal(facet.trend[0].$group.items.$push, '$_id');
    assert.equal(facets[0].inquiries.at(-1).$project.fieldValues,undefined);
    assert.equal(facets[1].inquiries.at(-1).$project.fieldValues,1);
    assert.deepEqual(enriched.categoryTrend[0].items[0].exportValues,{phone:'0500123456'});
    assert.equal(captured.length,4); // Existing dashboard and attention queries only.
});

test('large dashboard reads keep the authorized filter, original order and a two-batch bound', async () => {
    const fs = require('node:fs'), vm = require('node:vm'), path = require('node:path');
    const file = path.resolve(__dirname, '../src/modules/analytics/AnalyticsService.js');
    const localRequire = require('node:module').createRequire(file);
    const match = {currentRoomId:'room-1'}, ids = Array.from({length:4101}, (_, i) => String(i));
    let pending = 0, peak = 0, reads = 0;
    const tickets = {
        aggregate(pipeline) {
            const details = pipeline.some(stage => stage.$facet?.trend);
            return {option(){return this}, async exec() {
                return details ? [{inquiries:[], trend:[{items:ids}], categoryTrend:[]}] : [{}];
            }};
        },
        find(filter) {
            assert.equal(filter.$and[0], match);
            const requested = filter.$and[1]._id.$in;
            return {select(){return this},lean(){return this},async exec(){
                reads++;
                peak = Math.max(peak, ++pending);
                await new Promise(resolve => setImmediate(resolve));
                pending--;
                return requested.slice().reverse().map(_id => ({_id, status:'OPEN', currentRoomId:'room-1'}));
            }};
        }
    };
    const dependencies = {
        '../tickets/models/Ticket.js': tickets,
        '../sla/slaAnalytics.js': {...localRequire('../sla/slaAnalytics.js'),summary:async()=>({})},
        './centralUserSummaries.js': {attachWorkloadSummaries:async()=>[]}
    };
    const sandbox = {module:{exports:{}}, require:id=>Object.hasOwn(dependencies,id)?dependencies[id]:localRequire(id)};
    vm.runInNewContext(fs.readFileSync(file,'utf8'),sandbox,{filename:file});
    const service = new sandbox.module.exports({historyRepository:{withTicketActors:async()=>[]}});
    service.resolveMatch = async()=>({match,access:{isActive:true}});
    const result = await service.aggregate('user');
    assert.equal(peak,2);
    assert.equal(reads,3);
    assert.deepEqual(Array.from(result.trend[0].items, item => item.ticketId), ids);
});

test('export request uses actual scope resolution and denies inactive or foreign rooms before aggregation', async () => {
    const fs = require('node:fs'), vm = require('node:vm'), path = require('node:path');
    const file = path.resolve(__dirname, '../src/modules/analytics/AnalyticsService.js');
    const localRequire = require('node:module').createRequire(file);
    let aggregateReads = 0, schemaReads = 0, lineageReads = 0;
    const dependencies = {
        '../tickets/models/Ticket.js': {aggregate(){aggregateReads++;throw new Error('Unauthorized aggregate')}},
        './dashboardExportDetails.js': {projectExportValues,loadExportSchema(){schemaReads++;throw new Error('Unauthorized schema')}}
    };
    const sandbox = {module:{exports:{}},exports:{},require:id=>Object.hasOwn(dependencies,id)?dependencies[id]:localRequire(id),Date,Map,Set,Object,Array,String,Number,Boolean};
    vm.runInNewContext(fs.readFileSync(file,'utf8'),sandbox,{filename:file});
    for (const access of [
        {isActive:false,systemIds:['s1'],roomIds:['r1']},
        {isActive:true,global:false,systemIds:['s1'],roomIds:['other-room']},
        {isActive:true,global:false,systemIds:['other-system'],roomIds:['r1']}
    ]) {
        const service = new sandbox.module.exports({
            scopeResolver:{resolveEffectiveAccess:async()=>access},
            organization:{integrityService:{resolveRoom:async()=>{lineageReads++;return {system:{_id:'s1'}}}}}
        });
        await assert.rejects(service.aggregate('u1',{roomId:'r1',includeExportDetails:true}),error=>error.statusCode===403);
    }
    assert.equal(aggregateReads,0);
    assert.equal(schemaReads,0);
    assert.equal(lineageReads,2);
});

test('a foreign-system administrator cannot read export settings or parent names', async () => {
    let downstreamReads = 0;
    const forbidden = {find(){downstreamReads++;throw new Error('Unauthorized metadata read')}};
    const models = {
        Room:{find:()=>chain([{_id:'r2',systemId:'s2',environmentId:'e2',subEnvironmentId:'sub2'}])},
        Environment:forbidden,SubEnvironment:forbidden,OrganizationSetting:forbidden
    };
    await assert.rejects(loadExportSchema(['r2'],{
        isActive:true,global:false,systemIds:['s1'],roomIds:[],
        memberships:[{role:'SUPER_ADMIN',scopeType:'SYSTEM',scopeId:'s1',systemId:'s1'}]
    },models),error=>error.statusCode===403);
    assert.equal(downstreamReads,0);
});
