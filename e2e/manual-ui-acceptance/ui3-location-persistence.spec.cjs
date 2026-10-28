'use strict';
// Draft target: e2e/manual-ui-acceptance/ui3-location-persistence.spec.cjs.
// Two supplemental genuine API/Mongo/browser cases; zero original219 credit.
const h=require('../system-e2e-remediation/qa-fixtures.cjs');
const {test,expect,fixture,fill,created,persisted,responseFor,api,dbRead,ObjectId,enterRoom,openTicket,record,shot}=h;
const requiredMessage='יש להשלים את כל שדות החובה לפני הפרסום';

for(const configured of [false,true])test(`[MANUAL-UI3-LOCATION-${configured?'CONFIGURED':'ABSENT'}] new inquiry preserves ${configured?'required typed configured Location':'absence of unconfigured Location'} through real creation and reload`,async({page})=>{
 const field={id:'location',name:'מיקום מוגדר לבדיקה',type:'checkboxes',required:true,options:['אגף א','אגף ב'],showInDetails:true};
 const f=await fixture(page,{fields:configured?[field]:[]}),outgoing=[];
 // This fixture owns its newly created room. No preexisting inquiry/profile,
 // membership or business record is selected for modification.
 const settingsBefore=(await api(page,`/api/settings/rooms/${f.room.id}`)).data;
 expect(settingsBefore.value.fields.some(item=>item.id==='location')).toBe(configured);
 expect(await dbRead('tickets',{currentRoomId:new ObjectId(f.room.id)},{ticketNumber:1})).toHaveLength(0);
 const onRequest=request=>{if(new URL(request.url()).pathname==='/api/tickets'&&request.method()==='POST')outgoing.push(request.postDataJSON());};
 page.on('request',onRequest);
 try{
  const reservation=responseFor(page,'/api/tickets/number-reservations');await fill(page,f);expect((await reservation).ok()).toBe(true);
  await expect(page.locator('.inquiry-workspace input[type="email"]')).toHaveCount(0);
  await expect(page.getByRole('textbox',{name:'מיקום',exact:true})).toHaveCount(0);
  const location=page.locator('.inquiry-room-fields__item[data-field-id="location"]');
  if(configured){
   await expect(location).toBeVisible();const group=location.getByRole('group',{name:field.name,exact:true});await expect(group).toHaveAttribute('aria-required','true');
   await page.getByRole('button',{name:'פרסם פנייה',exact:true}).click();await expect(page.getByText(requiredMessage,{exact:true}).first()).toBeVisible();
   expect(outgoing).toHaveLength(0);expect(await dbRead('tickets',{currentRoomId:new ObjectId(f.room.id)},{ticketNumber:1})).toHaveLength(0);
   // Choose out of order: the typed field keeps configured option order and an
   // array payload, rather than the removed fixed string overwriting Location.
   await group.getByRole('checkbox',{name:'אגף ב',exact:true}).check();await group.getByRole('checkbox',{name:'אגף א',exact:true}).check();
  }else await expect(location).toHaveCount(0);
  await shot(page,`MANUAL-UI3-${configured?'configured':'absent'}-before-publish`);
  const response=responseFor(page,'/api/tickets');await page.getByRole('button',{name:'פרסם פנייה',exact:true}).click();const ticket=await created(await response);
  expect(outgoing).toHaveLength(1);expect(outgoing[0].roomId).toBe(f.room.id);expect(Object.hasOwn(outgoing[0].fieldValues,'customerEmail')).toBe(false);
  const check=async stage=>{
   const value=await persisted(page,ticket);expect(value.fresh.currentRoomId).toBe(f.room.id);expect(String(value.db.currentRoomId)).toBe(f.room.id);
   // UI removal constrains the outgoing payload, not a new storage schema.
   const payload=outgoing[0].fieldValues;
   expect(Object.hasOwn(payload,'customerEmail')).toBe(false);
   if(configured){for(const fields of [payload,value.fresh.fieldValues,value.db.fieldValues]){expect(Array.isArray(fields.location)).toBe(true);expect(fields.location).toEqual(field.options);}}
   else expect(Object.hasOwn(payload,'location')).toBe(false);
   for(const key of ['location','customerEmail'])expect(value.fresh.fieldValues[key]).toEqual(value.db.fieldValues[key]);
   expect(value.fresh.fieldValues.customerName).toBe(f.label);expect(value.db.fieldValues.customerName).toBe(f.label);
   const settingsAfter=(await api(page,`/api/settings/rooms/${f.room.id}`)).data;expect(settingsAfter.value.fields).toEqual(settingsBefore.value.fields);
   return{stage,ticketId:ticket.id,roomId:f.room.id,apiLocation:value.fresh.fieldValues.location,dbLocation:value.db.fieldValues.location,locationPropertyPresent:Object.hasOwn(value.db.fieldValues,'location'),storageObservations:['location','customerEmail'].map(key=>({key,apiPresent:Object.hasOwn(value.fresh.fieldValues,key),apiValue:value.fresh.fieldValues[key],mongoPresent:Object.hasOwn(value.db.fieldValues,key),mongoValue:value.db.fieldValues[key]})),version:value.fresh.version,fieldDefinitionsUnchanged:true};
  };
  const checkpoints=[await check('after-create')];
  await page.reload();await enterRoom(page,f.room.name);await openTicket(page,ticket);
  if(configured){const card=page.getByTestId('ticket-details-modal').locator('[data-inquiry-field-content="location"]');await expect(card).toBeVisible();await expect(card.locator('dt')).toHaveText(field.name);await expect(card.locator('dd')).toHaveText(field.options.join(', '));}
  checkpoints.push(await check('after-reload-and-visible-open'));
  await shot(page,`MANUAL-UI3-${configured?'configured':'absent'}-after-reload`);
  expect(await dbRead('tickets',{currentRoomId:new ObjectId(f.room.id)},{ticketNumber:1})).toHaveLength(1);
  record(`MANUAL-UI3-LOCATION-${configured?'CONFIGURED':'ABSENT'}`,{classification:'SUPPLEMENTAL_GENUINE_API_MONGO_BROWSER',contributionToOriginal219:0,configured,syntheticRoomOnly:true,roomId:f.room.id,requiredValidation:configured?'Actual UI rejection; no POST/no ticket before checkbox selection':'No unconfigured Location required',payload:outgoing[0],checkpoints});
 }finally{page.off('request',onRequest);}
});
