const test=require('node:test'),assert=require('node:assert/strict');
const {copyDefinitions}=require('../src/modules/organization/services/RoomFieldCopyService.js');
const {createDefaultRoomSettings}=require('../src/modules/settings/services/defaultRoomSettings.js');
const defaults=()=>createDefaultRoomSettings('destination');
const source={roomId:'source-a',fields:[{id:'p',name:'Parent',type:'select',options:['A','B']},{id:'c',name:'Child',type:'select',options:['X'],parentId:'p',dependencyMap:{A:[],B:['X']}}]};
const choose=id=>({roomId:source.roomId,fieldId:id});
test('no selection preserves empty custom settings exactly',()=>assert.deepEqual(copyDefinitions(defaults(),[],[]),defaults()));
test('copy remaps identities and preserves explicit empty mappings',()=>{const copy=copyDefinitions(defaults(),[source],[choose('p'),choose('c')]);const p=copy.fields.find(f=>f.name==='Parent'),c=copy.fields.find(f=>f.name==='Child');assert.notEqual(p.id,'p');assert.equal(c.parentId,p.id);assert.deepEqual(c.dependencyMap,{A:[],B:['X']});c.options.push('new');assert.deepEqual(source.fields[1].options,['X']);assert.equal(copy.general.defaultPriority,defaults().general.defaultPriority);});
test('missing parent requires explicit inclusion or unlinking',()=>{assert.throws(()=>copyDefinitions(defaults(),[source],[choose('c')]),e=>e.code==='FIELD_COPY_PARENT_REQUIRED');const c=copyDefinitions(defaults(),[source],[{...choose('c'),unlinkParent:true}]).fields.at(-1);assert.equal(c.parentId,undefined);assert.deepEqual(c.dependencyMap,{});});
test('cycles rejected before writing destination',()=>{const cyclic=structuredClone(source);cyclic.fields[0].parentId='c';cyclic.fields[0].dependencyMap={X:['A']};assert.throws(()=>copyDefinitions(defaults(),[cyclic],[choose('p'),choose('c')]),e=>e.code==='FIELD_COPY_CYCLE');});
test('cross-source names collide explicitly',()=>assert.throws(()=>copyDefinitions(defaults(),[source,{...source,roomId:'source-b'}],[choose('p'),{roomId:'source-b',fieldId:'p'}]),e=>e.code==='FIELD_COPY_NAME_COLLISION'));
test('same source definition cannot be selected twice',()=>assert.throws(()=>copyDefinitions(defaults(),[source],[choose('p'),choose('p')]),e=>e.code==='FIELD_COPY_DUPLICATE'));
test('protected canonical field cannot be overwritten',()=>assert.throws(()=>copyDefinitions(defaults(),[{roomId:'source-a',fields:[{id:'customerId',name:'Customer',type:'text',locked:true}]}],[choose('customerId')]),e=>e.code==='FIELD_COPY_PROTECTED'));
test('no runtime or unrelated configuration leaks through definition copying',()=>{const polluted=structuredClone(source);Object.assign(polluted.fields[0],{tickets:['secret'],assignees:['id'],sla:{dueAt:'yesterday'},values:['entered'],history:['event']});const field=copyDefinitions(defaults(),[polluted],[choose('p')]).fields.at(-1);for(const key of ['tickets','assignees','sla','values','history'])assert.equal(Object.hasOwn(field,key),false);});

test('R02/R11 copies time and checkbox definitions independently without answers',()=>{
 const source={roomId:'typed-source',fields:[{id:'same-id',name:'Time',type:'time',required:true,value:'23:59'},{id:'checks',name:'Checks',type:'checkboxes',options:['A, comma','B'],values:['B']}]};
 const second={roomId:'other-source',fields:[{id:'same-id',name:'Other time',type:'time'}]};
 const result=copyDefinitions(defaults(),[source,second],[{roomId:source.roomId,fieldId:'same-id'},{roomId:source.roomId,fieldId:'checks'},{roomId:second.roomId,fieldId:'same-id'}]);
 const fields=result.fields.slice(-3);assert.notEqual(fields[0].id,fields[2].id);assert.equal(fields[0].type,'time');assert.equal(fields[1].type,'checkboxes');assert.deepEqual(fields[1].options,['A, comma','B']);assert.equal(fields[0].value,undefined);assert.equal(fields[1].values,undefined);fields[1].options.push('C');assert.deepEqual(source.fields[1].options,['A, comma','B']);
});
test('R02 ambiguous duplicate field identity in one source is rejected explicitly',()=>{
 const duplicated={roomId:'source-a',fields:[...source.fields,{...source.fields[0],name:'Different name'}]};assert.throws(()=>copyDefinitions(defaults(),[duplicated],[choose('p')]),e=>e.code==='FIELD_COPY_ID_COLLISION');
});
