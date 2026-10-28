const test = require('node:test');
const assert = require('node:assert/strict');
const { copyDefinitions, RoomFieldCopyService } = require('../src/modules/organization/services/RoomFieldCopyService.js');
const { createDefaultRoomSettings } = require('../src/modules/settings/services/defaultRoomSettings.js');
const defaults = () => createDefaultRoomSettings('destination');
const source = { roomId: 'source', fields: 'ABCDE'.split('').map(id => ({ id, name: `Field ${id}`, type: 'select', options: ['Z','A','B'], required: id === 'D', active: true, visible: true, showInNewInquiry: true, showInDetails: false, showInRow: false, width: 'שליש רוחב', placeholder: '', helpText: 'help', min: 1, max: 9 })) };
const select = (...ids) => ids.map(fieldId => ({ roomId: 'source', fieldId }));
const copy = (...ids) => copyDefinitions(defaults(), [source], select(...ids));
test('ROOM-FIELDS-01/12 no selection creates zero definitions and no synthetic system duplicates', () => {
  assert.deepEqual(copy().fields, []);
  assert.deepEqual(copy().sections, []);
  assert.deepEqual(copy().tableFields, []);
});
for (const [caseId, ids] of [['02',['B']], ['03',['B','D']]]) test(`ROOM-FIELDS-${caseId} exact selected set with independent identities and configuration`, () => {
  const result = copy(...ids);
  assert.deepEqual(result.fields.map(f => f.name), ids.map(id => `Field ${id}`));
  for (let i = 0; i < ids.length; i++) {
    const { id, ...definition } = source.fields.find(f => f.id === ids[i]);
    assert.notEqual(result.fields[i].id, id);
    for (const [key, value] of Object.entries(definition)) assert.deepEqual(result.fields[i][key], value, key);
    assert.deepEqual(result.sections[0].fields[i], { id: result.fields[i].id, visible: false, width: 'שליש רוחב' });
  }
  result.fields[0].options.push('changed');
  assert.deepEqual(source.fields[1].options, ['Z','A','B']);
});
const dependent = {roomId:'source', fields:[{id:'parent',name:'Parent A',type:'select',options:['A','B']},{id:'child',name:'Child B',type:'select',options:['X','Y'],parentId:'parent',dependencyMap:{A:[],B:['Y','X']}},{id:'other',name:'Unrelated C',type:'text'}]};
test('ROOM-FIELDS-04 maps the dependency only to the destination parent', () => {
  const result = copyDefinitions(defaults(), [dependent], select('parent','child'));
  assert.deepEqual(result.fields.map(f => f.name), ['Parent A','Child B']);
  assert.equal(result.fields[1].parentId, result.fields[0].id);
  assert.deepEqual(result.fields[1].dependencyMap, { A:[], B:['Y','X'] });
  result.fields[1].dependencyMap.B.push('Z');
  assert.deepEqual(dependent.fields[1].dependencyMap.B, ['Y','X']);
});
test('ROOM-FIELDS-05 missing parent is rejected unless explicitly unlinked; unrelated selection adds nothing', () => {
  assert.throws(() => copyDefinitions(defaults(), [dependent], select('child')), { code: 'FIELD_COPY_PARENT_REQUIRED' });
  const unlinked = copyDefinitions(defaults(), [dependent], [{...select('child')[0], unlinkParent:true}]);
  assert.deepEqual(unlinked.fields.map(f => f.name), ['Child B']);
  assert.equal(unlinked.fields[0].parentId, undefined);
  assert.deepEqual(unlinked.fields[0].dependencyMap, {});
  assert.deepEqual(copyDefinitions(defaults(), [dependent], select('other')).fields.map(f => f.name), ['Unrelated C']);
});
test('invalid selections are distinct from an explicit empty array', async () => {
  const service = new RoomFieldCopyService({});
  for (const selections of [null, false, 0, '', {}, '[]']) await assert.rejects(service.build('user','system','room',selections), { code: 'FIELD_COPY_INVALID' });
  assert.deepEqual((await service.build('user','system','room',[])).fields, []);
});
test('ROOM-FIELDS-12 fixed and historical system IDs cannot become custom copies', () => {
  for (const id of ['priority','customerId','customerName','phone','description','treatment','location','status','openDate','closingDate']) {
    assert.throws(() => copyDefinitions(defaults(), [{roomId:'source',fields:[{id,name:id,type:'text'}]}], select(id)), {code:'FIELD_COPY_PROTECTED'});
  }
});

test('selected hidden/link definitions preserve supported configuration without sharing nested state', () => {
  const source={roomId:'source',fields:[{id:'link',name:'Guide',type:'link',visible:false,active:false,showInNewInquiry:false,linkConfig:{label:'Guide label',url:'/guide',description:'Help',targetType:'internal',displayStyle:'text',openInNewTab:false}},{id:'empty',name:'Empty choices',type:'select',options:[]}]};
  const result=copyDefinitions(defaults(),[source],select('link','empty'));
  assert.deepEqual(result.fields.map(f=>f.name),['Guide','Empty choices']);
  assert.deepEqual(result.fields[0].linkConfig,source.fields[0].linkConfig);
  assert.equal(result.fields[0].active,false);assert.equal(result.fields[0].visible,false);assert.equal(result.fields[0].showInNewInquiry,false);
  assert.deepEqual(result.fields[1].options,[]);
  result.fields[0].linkConfig.url='/changed';assert.equal(source.fields[0].linkConfig.url,'/guide');
});
