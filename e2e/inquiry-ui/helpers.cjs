'use strict';
const fs=require('node:fs'),path=require('node:path'),{expect}=require('@playwright/test'),H=require('../responsive-viewport/helpers.cjs');
async function open(page,options){
 const consoleMessages=[];page.on('console',message=>{if(['warning','error'].includes(message.type()))consoleMessages.push({at:new Date().toISOString(),type:message.type(),text:message.text()});});
 const local=process.env.TAMAR_INQUIRY_LOCAL_LOGIN==='1';let login;
 if(local){await page.addInitScript(()=>window.__INQUIRY_INITIAL_LOCAL_SESSION__=localStorage.getItem('tamar:local-persistent-session:v1'));login=(async()=>{const field=page.locator('input[name="local-development-personal-number"]');await expect(field).toBeVisible();expect(await page.evaluate(()=>window.__INQUIRY_INITIAL_LOCAL_SESSION__)).toBeNull();await field.fill('9090909');await page.locator('form button[type="submit"]').click();await expect(page.getByTestId('local-development-toolbar')).toBeVisible();})();}
 const opening=H.open(page,{populated:true,view:'new_complaint',...options}),events=local?(await Promise.all([opening,login]))[0]:await opening;
 events.consoleMessages=consoleMessages;events.startupMode=local?'fresh synthetic local login and actual49px toolbar':'synthetic provider bootstrap';
 if(!options.view||options.view==='new_complaint')await expect(page.getByRole('button',{name:'פרסם פנייה',exact:true})).toBeVisible();else await expect(page.getByTestId('board-item-row').first()).toBeVisible();events.phase='ready';
 if(local){const toolbar=page.getByTestId('local-development-toolbar');await expect(toolbar).toHaveCount(1);const box=await toolbar.boundingBox();expect(Math.abs(box.height-49)).toBeLessThanOrEqual(1);expect(events.requests.filter(r=>r.method==='POST'&&new URL(r.url).pathname==='/session/login')).toHaveLength(1);events.toolbar=box;}
 await page.evaluate(async()=>{await document.fonts.ready;await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));});return events;
}
async function reloadForm(page,events){
 const oldTimeOrigin=await page.evaluate(()=>performance.timeOrigin);
 events.fixtureTransitions.push({category:'inquiry-reload',reason:'reload-start',at:new Date().toISOString(),oldTimeOrigin});
 events.phase='bootstrap';
 await page.reload({waitUntil:'domcontentloaded'});
 await expect.poll(()=>page.evaluate(()=>({timeOrigin:performance.timeOrigin,selected:window.__TAMAR_RESPONSIVE_TRANSITIONS__?.some(e=>e.reason==='fixture-selection-end'&&e.view==='new_complaint')}))).toMatchObject({selected:true});
 const newTimeOrigin=await page.evaluate(()=>performance.timeOrigin);expect(newTimeOrigin).not.toBe(oldTimeOrigin);
 await expect(page.locator('.inquiry-tab-button--active')).toHaveText('טופס');
 await expect(page.getByRole('button',{name:'פרסם פנייה',exact:true})).toBeVisible();
 await page.evaluate(async()=>{await document.fonts.ready;await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));});
 events.fixtureTransitions.push({category:'inquiry-reload',reason:'reload-ready',at:new Date().toISOString(),newTimeOrigin});
 events.phase='ready';
}
function assertReservation(events,payload){
 expect(payload.reservationId).toMatch(/^[a-f0-9]{24}$/);expect(events.responseBodies.some(r=>r.body?.data?.id===payload.reservationId)).toBe(true);
 // All current callers create in fixtures without a configured Location field.
 // Required typed configured Location is covered by the separate UI3 persistence cases.
 expect(Object.hasOwn(payload,'location')).toBe(false);expect(Object.hasOwn(payload.fieldValues,'location')).toBe(false);
}
function assertTransport(events){let error;try{expect(events.evidenceId).toBeTruthy();H.assertTransport(events);expect(events.consoleMessages).toEqual([]);expect(events.websockets.filter(s=>s.error)).toEqual([]);}catch(e){error=e;throw e;}finally{if(events.evidenceId)fs.writeFileSync(path.join(H.evidence,events.evidenceId+'-transport.json'),JSON.stringify({at:new Date().toISOString(),status:error?'FAIL':'PASS',error:error?.stack,sourceBefore:events.sourceBefore,sourceAfter:events.sourceAfter,events},null,2));}}
async function assertInventory(page,variant='standard'){
 const root=page.locator('.inquiry-workspace');
 for(const label of ['מספר אישי של הלקוח','שם הלקוח','טלפון ליצירת קשר'])await expect(root.getByLabel(label,{exact:true})).toHaveCount(1);
 for(const label of ['סביבה','תת-סביבה','חדר'])await expect(root.getByRole('combobox',{name:label,exact:true})).toHaveCount(0);
 await expect(root.getByRole('button',{name:'שליחת פנייה לחדר אחר',exact:true})).toBeVisible();
 await expect(root.getByText('הפנייה עוברת לחדר הנוכחי',{exact:true})).toBeVisible();
 await expect(root.locator('.system-fields-card select')).toHaveCount(1);await expect(root.locator('.system-fields-card__description textarea')).toHaveCount(1);
 await expect(root.getByPlaceholder('הכנס/י אופן טיפול',{exact:true})).toHaveCount(1);
 // These fixtures do not configure Location. The removed fixed input must stay absent.
 await expect(root.getByPlaceholder('הכנס/י מיקום',{exact:true})).toHaveCount(0);
 await expect(root.getByRole('textbox',{name:'מיקום',exact:true})).toHaveCount(0);
 await expect(root.locator('.inquiry-room-fields__item[data-field-id="location"]')).toHaveCount(0);
 await expect(root.getByLabel('שדה לבדיקת תצוגה',{exact:true})).toHaveCount(1);
 await expect(root.locator('.inquiry-room-fields__item')).toHaveCount(variant==='dense'?32:variant==='controls'?3:2);
 if(variant==='dense')for(let i=1;i<=30;i++)await expect(root.getByLabel('שדה חדר סינתטי '+i,{exact:true})).toHaveCount(1);
 await expect(root.locator('input[type="email"],input[placeholder="customer@example.test"]')).toHaveCount(0);
 await expect(root.getByText(/דוא[״"']?ל הלקוח|ללא כתובת דוא/)).toHaveCount(0);
}
function save(id,value){fs.mkdirSync(H.evidence,{recursive:true});if(value.events)value.events.evidenceId=id;fs.writeFileSync(path.join(H.evidence,id+'.json'),JSON.stringify(value,null,2));}
module.exports={...H,open,reloadForm,assertTransport,assertInventory,assertReservation,save};
