import test from 'node:test';
import assert from 'node:assert/strict';
import { createDefaultSettings, legacyInquiryFields } from '../constants/settingsDefaults.js';
import { normalizeSettings } from '../services/settingsRepository.js';
import { inquiryDetailLayout, defaultInquiryDetailFields } from '../../inquiries/layout/inquiryDetailLayout.js';
const assertOnlyNativeReferences = sections => assert.deepEqual(
  sections.flatMap(section=>section.fields.map(field=>field.id)).sort(),
  defaultInquiryDetailFields.map(field=>field.id).sort()
);

test('ROOM-FIELDS-01/10 empty fields survive normalization, JSON persistence and fresh normalization', () => {
  let settings = createDefaultSettings();
  for (let i=0; i<3; i++) {
    settings = normalizeSettings(JSON.parse(JSON.stringify(settings)));
    assert.deepEqual(settings.fields, []);
    assertOnlyNativeReferences(settings.sections);
    assert.deepEqual(settings.tableFields, []);
  }
});
test('missing field collection initializes empty; malformed data does not masquerade as empty', () => {
  assert.deepEqual(normalizeSettings({}).fields, []);
  for (const fields of [null, false, '', {}, 0]) assert.throws(() => normalizeSettings({fields}), TypeError);
});
test('ROOM-FIELDS-03/10 exact subset remains exact without synthesizing an incident-description record', () => {
  const fields = [{id:'B',name:'Field B',type:'text'},{id:'D',name:'Field D',type:'select',options:['Z','A'],required:true}];
  const value = normalizeSettings({fields, sections:[], tableFields:[]});
  assert.deepEqual(value.fields.map(f=>f.id), ['B','D']);
  assertOnlyNativeReferences(value.sections);
  assert.deepEqual(value.tableFields, []);
  assert.deepEqual(normalizeSettings(JSON.parse(JSON.stringify(value))), value);
});
test('existing configured legacy fields are retained, including historical system names', () => {
  const fields = structuredClone(legacyInquiryFields);
  assert.deepEqual(normalizeSettings({fields}).fields.map(f=>f.id), fields.map(f=>f.id));
  assert.deepEqual(fields, legacyInquiryFields);
});

test('fixed detail controls stay available without being written into empty room settings', () => {
  const settings=createDefaultSettings(), before=structuredClone(settings);
  const layout=inquiryDetailLayout(settings);
  assert.deepEqual(layout.fields.map(f=>f.id),['priority','customerId','customerName','phone','description']);
  assert.deepEqual(layout.sections.flatMap(section=>section.fields.map(f=>f.id)).sort(),layout.fields.map(f=>f.id).sort());
  assert.deepEqual(settings,before);
  assert.deepEqual(settings.fields,[]);
});

test('detail layout preserves configured fields and avoids duplicate system references', () => {
  const fields=[{id:'description',name:'Existing description',type:'longtext'},{id:'custom',name:'Custom',type:'text'}];
  const sections=[{id:'existing',title:'Existing layout',fields:[{id:'description'},{id:'custom'}]}];
  const result=inquiryDetailLayout({fields,sections});
  assert.deepEqual(result.fields.map(f=>f.id).sort(),['priority','customerId','customerName','phone','description','custom'].sort());
  assert.equal(result.sections.at(-1).id,sections[0].id);
  assert.equal(result.sections.at(-1).title,sections[0].title);
  assert.deepEqual(result.sections.at(-1).fields.map(field=>field.id),['description','custom']);
  assert.equal(result.sections.at(-1).fields[0].visible,true);
  assert.equal(result.sections.at(-1).fields[0].width,'רוחב מלא');
  assert.equal(result.fields.find(f=>f.id==='description').name,'Existing description');
});
