import assert from 'node:assert/strict';
import test from 'node:test';
import { createRequire } from 'node:module';
import { defaultInquiryDetailFields, inquiryDetailFields, inquiryDetailLayout, normalizeInquiryDetailSections } from '../tamar-front/src/features/inquiries/layout/inquiryDetailLayout.js';
import { normalizeSettings } from '../tamar-front/src/features/settings/services/settingsRepository.js';
import { detailDisplayValue } from '../tamar-front/src/pages/TicketListPage/inquiryDetailPresentation.js';
const require = createRequire(import.meta.url);
const { defaultDetailIds, ensureInquiryDetailLayout } = require('../tamar-server/src/modules/settings/services/inquiryDetailLayout.js');
const ids = sections => sections.flatMap(section => section.fields.map(field => field.id));
const custom = { id:'custom-field',name:'שדה חדר',type:'text',group:'room',active:true,visible:true,required:false,width:'חצי רוחב' };

test('native detail IDs agree across separately deployed client/server packages', () => {
    assert.deepEqual(defaultDetailIds, defaultInquiryDetailFields.map(field => field.id));
    assert.equal(defaultDetailIds.length, 5);
});

for (const sections of [undefined, [], [{id:'existing',title:'הקבוצה שלי',fields:[{id:'custom-field',width:'שליש רוחב',visible:true}]}]]) {
    test('complete legacy layout without changing saved custom order: ' + JSON.stringify(sections), () => {
        const settings = {fields:[custom],...(sections ? {sections} : {})};
        const client = inquiryDetailLayout(settings);
        const server = ensureInquiryDetailLayout(settings);
        assert.deepEqual(server.sections, client.sections);
        for (const id of defaultDetailIds) assert.equal(ids(client.sections).filter(value=>value===id).length,1);
        if(sections?.length) assert.deepEqual(client.sections.find(s=>s.id==='existing'),sections[0]);
        assert.deepEqual(ensureInquiryDetailLayout(server),server);
        assert.deepEqual(inquiryDetailLayout({...settings,sections:client.sections}),client);
        assert.deepEqual(settings.fields,[custom]);
    });
}

test('saved default positions, group titles and supported widths survive normalization', () => {
    const settings={fields:[custom],sections:[
        {id:'my-room',title:'הקבוצה הראשונה',fields:[{id:'phone',visible:false,width:'שליש רוחב'},{id:'custom-field',visible:true,width:'רוחב מלא'}]},
        {id:'moved',title:'הקבוצה השנייה',fields:[{id:'customerId',visible:false,width:'רוחב מלא'},{id:'phone',visible:true,width:'חצי רוחב'}]},
    ]};
    const layout=inquiryDetailLayout(settings);
    assert.deepEqual(layout.sections.find(s=>s.id==='my-room').fields,[{id:'phone',visible:true,width:'שליש רוחב'},{id:'custom-field',visible:true,width:'רוחב מלא'}]);
    assert.deepEqual(layout.sections.find(s=>s.id==='moved').fields,[{id:'customerId',visible:true,width:'רוחב מלא'}]);
    assert.ok(layout.sections.findIndex(s=>s.id==='my-room')<layout.sections.findIndex(s=>s.id==='moved'));
    assert.deepEqual(ensureInquiryDetailLayout(settings).sections,layout.sections);
});

test('default visibility does not change requiredness or add room definitions', () => {
    const settings={fields:[custom,{id:'phone',required:false,active:false,visible:false,locked:false}],sections:[],general:{incidentDescription:{label:'פירוט',required:false}}};
    const normalized=normalizeSettings(settings),layout=inquiryDetailLayout(normalized);
    const phone=layout.fields.find(f=>f.id==='phone'),description=layout.fields.find(f=>f.id==='description');
    assert.equal(phone.required,false);assert.equal(phone.active,true);assert.equal(phone.visible,true);assert.equal(phone.locked,true);
    assert.equal(description.required,false);assert.equal(description.name,'פירוט');
    assert.deepEqual(normalized.fields.map(f=>f.id),['custom-field','phone']);
    assert.equal(layout.fields.some(f=>f.id==='customerEmail'),false);
    assert.deepEqual(normalizeSettings(normalized),normalized);
    for(const field of layout.fields.filter(f=>defaultDetailIds.includes(f.id))) assert.equal(detailDisplayValue(field,''),'—');
});

test('deleting a protected group or sending hidden defaults cannot remove fields at save boundary', () => {
    const original=ensureInquiryDetailLayout({fields:[custom],sections:[]});
    const value={...original,sections:original.sections.slice(1).map(s=>({...s,fields:s.fields.map(f=>({...f,visible:false,width:'שליש רוחב'}))}))};
    const saved=ensureInquiryDetailLayout(value);
    for(const id of defaultDetailIds) {
        const refs=saved.sections.flatMap(s=>s.fields).filter(f=>f.id===id);
        assert.equal(refs.length,1);assert.equal(refs[0].visible,true);
    }
    assert.equal(saved.sections.flatMap(s=>s.fields).find(f=>f.id==='description').width,'רוחב מלא');
    assert.deepEqual(normalizeInquiryDetailSections(value.sections,inquiryDetailFields(value)),saved.sections);
});

test('existing fixed group is completed in place and repeated saves never duplicate it',()=>{
    const settings={fields:[custom],sections:[{id:'fixed-critical',title:'כותרת שמורה',fields:[{id:'phone',width:'רוחב מלא',visible:true}]}]};
    const normalized=normalizeSettings(settings);
    assert.deepEqual(normalized.sections.find(s=>s.id==='fixed-critical').fields.map(f=>f.id),['phone','priority','customerId']);
    assert.equal(normalized.sections.find(s=>s.id==='fixed-critical').title,'כותרת שמורה');
    assert.deepEqual(normalizeSettings(normalized),normalized);
    assert.equal(new Set(ids(normalized.sections)).size,ids(normalized.sections).length);
});

test('erroneous legacy references do not define email, location, treatment or another room field',()=>{
    const settings={fields:[custom],sections:[{id:'saved',title:'קבוצה קיימת',fields:[
        {id:'phone',visible:true,width:'שליש רוחב'},
        ...['customerEmail','location','treatment','other-room-field'].map(id=>({id,visible:true,width:'חצי רוחב'})),
        {id:custom.id,visible:true,width:'רוחב מלא'}
    ]}]};
    const before=structuredClone(settings);
    const client=inquiryDetailLayout(settings),server=ensureInquiryDetailLayout(settings);
    assert.deepEqual(client.sections,server.sections);
    assert.deepEqual(client.sections.find(s=>s.id==='saved').fields,[settings.sections[0].fields[0],settings.sections[0].fields.at(-1)]);
    assert.deepEqual(client.fields.map(f=>f.id).sort(),[...defaultDetailIds,custom.id].sort());
    assert.deepEqual(settings,before);
    assert.deepEqual(server.fields,before.fields);
    assert.deepEqual(normalizeSettings(server).sections,client.sections);
});

test('configured location and treatment remain room fields with their saved placement and visibility',()=>{
    const fields=[custom,{id:'location',name:'מיקום אמיתי',type:'text',group:'room',active:true,visible:true,required:false},
        {id:'treatment',name:'טיפול אמיתי',type:'select',group:'room',active:true,visible:true,required:false,options:['א','ב']}];
    const sections=[{id:'kept',title:'של החדר',fields:[{id:'treatment',visible:false,width:'שליש רוחב'},{id:'location',visible:true,width:'רוחב מלא'}]}];
    const layout=inquiryDetailLayout({fields,sections});
    assert.deepEqual(layout.sections.find(s=>s.id==='kept'),sections[0]);
    for(const id of ['location','treatment']) assert.equal(layout.fields.find(f=>f.id===id).isDefault,false);
    assert.deepEqual(ensureInquiryDetailLayout({fields,sections}).sections,layout.sections);
    const differentRoom=inquiryDetailLayout({fields:[custom],sections});
    assert.equal(differentRoom.fields.some(f=>['location','treatment'].includes(f.id)),false);
    assert.deepEqual(differentRoom.sections.find(s=>s.id==='kept').fields,[]);
});

test('email is omitted from detail layout without deleting existing definitions or historical values',()=>{
    const fields=[custom,{id:'customerEmail',name:'דוא״ל הלקוח (אופציונלי)',type:'text',active:true,visible:true}];
    const settings={fields,sections:[{id:'existing',title:'קיימת',fields:[{id:'customerEmail',visible:true,width:'רוחב מלא'},{id:custom.id,visible:true,width:'חצי רוחב'}]}]};
    const saved=ensureInquiryDetailLayout(settings);
    assert.deepEqual(saved.fields,fields);
    assert.equal(ids(saved.sections).includes('customerEmail'),false);
    assert.equal(inquiryDetailLayout(saved).fields.some(f=>f.id==='customerEmail'),false);
    assert.deepEqual(inquiryDetailLayout(saved).sections,saved.sections);
    assert.deepEqual(ensureInquiryDetailLayout(saved),saved);
});
