'use strict';
// Draft target: e2e/manual-ui-acceptance/ui6-table-persistence.spec.cjs.
// This separate supplemental case contributes zero to the original 219.
// Run only through the reviewed genuine isolated API/Mongo fixture lifecycle.
const h=require('../system-e2e-remediation/qa-fixtures.cjs');
const {test,expect,fixture,api,responseFor,navigate,enterRoom,record,shot,dbRead,ObjectId}=h;

test('[MANUAL-UI6-PERSISTENCE] table column add drag keyboard remove and reload preserve definitions in isolated Mongo',async({page})=>{
 const fields=[
  {id:'manual-table-alpha',name:'עמודת בדיקה א',type:'text',required:false},
  {id:'manual-table-beta',name:'עמודת בדיקה ב',type:'text',required:false},
  {id:'manual-table-gamma',name:'עמודת בדיקה ג',type:'text',required:false}
 ];
 // Existing reviewed fixture creates a fresh synthetic room and these field
 // definitions using the real authorized API. Tested table changes below use UI.
 const f=await fixture(page,{fields}),url=`/api/settings/rooms/${f.room.id}`;
 const before=(await api(page,url)).data;
 expect(before.value.tableFields).toEqual([]);
 for(const field of fields)expect(before.value.fields.find(item=>item.id===field.id)).toMatchObject(field);
 // The ordinary repository normalizes sparse stored settings on load/save.
 // Bind preservation to that complete canonical baseline, retaining every supplied property.
 const canonicalFields=await page.evaluate(async raw=>{const {normalizeSettings}=await import('/src/features/settings/services/settingsRepository.js');return JSON.parse(JSON.stringify(normalizeSettings(raw))).fields;},before.value);
 expect(canonicalFields.map(field=>field.id)).toEqual(before.value.fields.map(field=>field.id));
 expect(new Set(canonicalFields.map(field=>field.id)).size).toBe(canonicalFields.length);
 for(let i=0;i<before.value.fields.length;i++)for(const [key,value]of Object.entries(before.value.fields[i])){expect(Object.hasOwn(canonicalFields[i],key)).toBe(true);expect(canonicalFields[i][key]).toEqual(value);}
 record('MANUAL-UI6-NORMALIZED-BASELINE',{rawFields:before.value.fields,canonicalFields,normalizer:{path:'tamar-front/src/features/settings/services/settingsRepository.js',sha256:'32a8b3da6d0e8fed1a1c3b73d461b3404344b356f235219e029c6d5bcce9b35b'},normalization:'Actual candidate browser import before tested mutation'});
 await navigate(page,'הגדרות מערכת');
 await page.getByRole('button',{name:'הגדרות תצוגה',exact:true}).click();
 await page.getByRole('button',{name:'פנייה בטבלה',exact:true}).click();
 const editor=page.locator('section').filter({has:page.getByRole('heading',{name:'שדות בשורת פנייה',exact:true})});
 const add=page.getByRole('combobox',{name:'הוספת עמודה לטבלה',exact:true});
 const checkpoints=[];
 async function persisted(stage,expected){
  await expect.poll(async()=>{const got=await api(page,url);return got.ok&&JSON.stringify(got.data.value.tableFields);},{timeout:15000}).toBe(JSON.stringify(expected));
  const current=(await api(page,url)).data;
  expect(current.value.fields).toEqual(canonicalFields);
  const rows=await dbRead('organizationSettings',{scopeId:new ObjectId(f.room.id),namespace:'room-settings'},{value:1,version:1});
  expect(rows).toHaveLength(1);
  expect(rows[0].value.tableFields).toEqual(expected);
  expect(rows[0].value.fields).toEqual(canonicalFields);
  expect(rows[0].version).toBe(current.version);
  const labels=await editor.locator('[draggable="true"] > span[title]').allTextContents();
  expect(labels).toEqual(expected.map(id=>fields.find(field=>field.id===id).name));
  // Actual preview uses InquiryListRow; its unique visible labels are mapped
  // back to fixture IDs, rather than copying the editor/API order as proof.
  const preview=page.getByTestId('live-display-preview').locator('.tamar-live-table [data-testid="board-item-row"]');
  await expect(preview).toBeVisible();
  const previewLabels=await preview.locator(':scope > div > span.min-w-0 > span.inquiry-muted-text').allTextContents();
  expect(previewLabels).toEqual(expected.map(id=>fields.find(field=>field.id===id).name));
  const previewIds=previewLabels.map(label=>{const matching=fields.filter(field=>field.name===label);expect(matching).toHaveLength(1);return matching[0].id;});
  expect(previewIds).toEqual(expected);
  checkpoints.push({stage,tableFields:current.value.tableFields,previewLabels,previewIds,previewIdDerivation:'Unique actual InquiryListRow DOM labels mapped to fixture field IDs',version:current.version,dbVersion:rows[0].version,fieldDefinitionsUnchanged:true});
 }
 async function change(action,stage,expected){
  const saved=responseFor(page,url,'PUT');await action();expect((await saved).ok()).toBe(true);await persisted(stage,expected);
 }
 for(let index=0;index<fields.length;index++)await change(()=>add.selectOption(fields[index].id),'add-'+index,fields.slice(0,index+1).map(field=>field.id));
 const card=field=>editor.locator('[draggable="true"]').filter({has:page.getByRole('button',{name:`הסר את העמודה ${field.name} מהטבלה`,exact:true})});
 await change(()=>card(fields[0]).dragTo(card(fields[2])),'native-drag',[fields[1].id,fields[2].id,fields[0].id]);
 const previous=page.getByRole('button',{name:`העבר את העמודה ${fields[0].name} למיקום הקודם`,exact:true});
 await previous.focus();await expect(previous).toBeFocused();
 await change(()=>page.keyboard.press('Enter'),'keyboard-move',[fields[1].id,fields[0].id,fields[2].id]);
 await change(()=>page.getByRole('button',{name:`הסר את העמודה ${fields[1].name} מהטבלה`,exact:true}).click(),'remove-column',[fields[0].id,fields[2].id]);
 await shot(page,'MANUAL-UI6-table-after-actions');
 await page.reload();await enterRoom(page,f.room.name);await navigate(page,'הגדרות מערכת');
 await page.getByRole('button',{name:'הגדרות תצוגה',exact:true}).click();await page.getByRole('button',{name:'פנייה בטבלה',exact:true}).click();
 await persisted('after-browser-reload',[fields[0].id,fields[2].id]);
 await expect(add.locator(`option[value="${fields[1].id}"]`)).toHaveText(fields[1].name);
 await shot(page,'MANUAL-UI6-table-after-reload');
 record('MANUAL-UI6-PERSISTENCE',{classification:'SUPPLEMENTAL_GENUINE_API_MONGO_BROWSER',contributionToOriginal219:0,roomId:f.room.id,syntheticRoomOnly:true,actions:'UI add, native drag, keyboard move, remove, reload',checkpoints,originalFieldDefinitions:before.value.fields,canonicalFieldDefinitions:canonicalFields,removedColumnStillDefined:fields[1].id});
});
