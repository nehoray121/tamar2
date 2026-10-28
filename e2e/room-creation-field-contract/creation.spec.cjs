const { test, expect, runtime, audit, login, api, withDb, ObjectId, record, shot, enterRoom, navigate } = require('./helpers.cjs');
const fs = require('node:fs');
const path = require('node:path');
const { chooseOption, expectValue } = require('../full-system-acceptance/ui.cjs');
const before = process.env.ROOM_FIELDS_BASELINE === '1';
const phase = before ? 'before' : 'after';
const legacyIds = ['priority','customerId','treatment','description','location','city','neighborhood','status','openDate','phone','network','closingDate','extraNotes'];
const fixedLabels = ['מספר אישי של הלקוח','שם הלקוח','טלפון ליצירת קשר','רמת דחיפות','תיאור תקלה','אופן טיפול בפנייה','מיקום','סביבה','תת-סביבה','חדר'];
const seededSources = new WeakMap(), loadedSources = new WeakMap();
const fixtureFields = [
  { id:'A', name:'Field A', type:'text' },
  { id:'B', name:'Field B', type:'select', options:['Z','A','B'], required:true, width:'רוחב מלא', showInRow:false, helpText:'Synthetic help' },
  { id:'C', name:'Field C', type:'time', min:'01:00', max:'23:00' },
  { id:'D', name:'Field D', type:'multiselect', options:['third','first','second'], required:false, width:'שליש רוחב', showInDetails:false },
  { id:'E', name:'Field E', type:'link', linkConfig:{label:'Synthetic link',url:'/synthetic',targetType:'internal',displayStyle:'text',openInNewTab:false,description:'link help'} },
  { id:'parent', name:'Parent A', type:'select', options:['P1','P2'] },
  { id:'child', name:'Child B', type:'select', options:['Y','X'], parentId:'parent', dependencyMap:{P1:[],P2:['X','Y']} },
  { id:'unrelated', name:'Unrelated C', type:'text' },
  { id:'priority', name:'Protected priority', type:'select', options:['גבוהה-1','בינונית-2','נמוכה-3'], locked:true },
  { id:'customerName', name:'Protected customer name', type:'text', locked:false }
].map(field => ({active:true,visible:true,showInNewInquiry:true,showInDetails:true,showInRow:true,required:false,width:'חצי רוחב',...field}));
async function seedSource(page, roomId = runtime.ids.roomA, fields = fixtureFields) {
  const current = await api(page, `/api/settings/rooms/${roomId}`);
  expect(current.ok).toBe(true);
  const value = {...current.data.value, fields:structuredClone(fields), sections:[],tableFields:[]};
  const saved = await api(page, `/api/settings/rooms/${roomId}`, 'PUT', {value}, current.data.version);
  expect(saved.ok).toBe(true);
  if (!seededSources.has(page)) seededSources.set(page, new Map());
  seededSources.get(page).set(roomId, saved.data);
  return saved.data;
}
async function choose(page, names, sourceName='Room A') {
  const toggle = page.getByRole('checkbox', { name:'העתקת שדות נבחרים מחדרים בניהולי (רשות)', exact:true });
  if (!(await toggle.isChecked())) {
    const startedAt = new Date().toISOString(), started = Date.now();
    const responseReady = page.waitForResponse(r => r.request().method() === 'GET' && new URL(r.url()).pathname.endsWith('/field-copy-sources'), {timeout:60000});
    await toggle.check();
    const response = await responseReady, body = await response.json();
    record(`room-copy-source-readiness-${Date.now()}`, {startedAt,elapsedMs:Date.now()-started,status:response.status(),sourceCount:Array.isArray(body.data)?body.data.length:null,deadlineMs:60000,sourceName,requestedFieldNames:names});
    expect(response.status()).toBe(200);
    expect(Array.isArray(body.data)).toBe(true);
    loadedSources.set(page, body.data);
  }
  const loaded = loadedSources.get(page)?.filter(s => s.name === sourceName);
  expect(loaded, 'one canonical source in the actual source response').toHaveLength(1);
  const expectedRoomId = sourceName === 'Room A' ? runtime.ids.roomA : runtime.ids.roomB;
  expect(loaded[0].roomId).toBe(expectedRoomId);
  const seeded = seededSources.get(page)?.get(expectedRoomId);
  expect(seeded, 'source was seeded in this case').toBeTruthy();
  expect(loaded[0].version).toBe(seeded.version);
  for (const name of names) {
    const expectedField = seeded.value.fields.find(f => f.name === name);
    expect(expectedField).toBeTruthy();
    expect(loaded[0].fields.find(f => f.name === name)?.id).toBe(expectedField.id);
  }
  const source = page.getByRole('group', {name:sourceName,exact:true});
  await expect(source).toBeVisible();
  for (const name of names) {
    await source.getByRole('checkbox', {name:new RegExp(`^${name} ·`)}).check();
    await source.getByRole('textbox', {name:`שם ביעד: ${name}`,exact:true}).fill(name);
  }
  return source;
}
async function openCreate(page, name) {
  const sub = page.locator('article').filter({ has: page.getByRole('heading', { name: 'SubEnvironment SE1', exact: true }) });
  if (await sub.count()) await sub.getByTestId('organization-entity-open').click();
  await page.getByTestId('organization-create-action').click();
  await page.getByTestId('organization-create-name').fill(name);
}
async function create(page, name, fields = []) {
  await openCreate(page, name);
  if (fields.length) {
    await choose(page, fields);
  }
  const response = page.waitForResponse(r => r.request().method() === 'POST' && /\/sub-environments\/[^/]+\/rooms$/.test(new URL(r.url()).pathname));
  await page.getByTestId('organization-create-submit').click();
  const r = await response, body = await r.json();
  expect(r.status()).toBe(201);
  await expect(page.getByTestId('organization-create-dialog')).toHaveCount(0);
  return { payload: r.request().postDataJSON(), response: body, roomId: body.data.id };
}
async function reconcile(page, result, expectedNames, label) {
  const read = await api(page, `/api/settings/rooms/${result.roomId}`);
  expect(read.ok).toBe(true);
  const stored = await withDb(db => db.collection('organizationSettings').findOne({ scopeType: 'ROOM', scopeId: new ObjectId(result.roomId), namespace: 'room-settings' }));
  expect(stored.value.fields).toEqual(read.data.value.fields);
  expect(read.data.value.fields.map(f => f.name)).toEqual(expectedNames);
  await enterRoom(page, result.response.data.name);
  await navigate(page, 'הגדרות מערכת');
  await expect(page.getByRole('heading', { name: `הגדרות - ${result.response.data.name}`, exact: true })).toBeVisible();
  await expect(page.getByText('טוען הגדרות חדר…', { exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', {name:/^פעולות עבור /})).toHaveCount(expectedNames.length);
  const settingsNames = await page.getByRole('button', { name: /^פעולות עבור / }).evaluateAll(buttons => buttons.map(b => b.getAttribute('aria-label').replace('פעולות עבור ', '')));
  expect(settingsNames).toEqual(expectedNames);
  await shot(page, `${phase}-${label}-${result.roomId}-settings`);
  await navigate(page, 'פנייה חדשה');
  await expect(page.locator('main').first()).toContainText('שדות מערכת');
  await expect(page.getByText('טוען הגדרות טופס…', { exact: true })).toHaveCount(0);
  if (!before) for (const name of expectedNames) await expect(page.locator('label:visible').filter({hasText:new RegExp('^'+name+'\\s*\\*?\\s*$')})).toBeVisible();
  const rendered = await page.locator('main').first().evaluate(main => [...main.querySelectorAll('label')].filter(n => n.checkVisibility()).map(n => n.textContent.trim()));
  if (!before) expect(rendered.map(n=>n.replace(/\s*\*$/, '')).sort()).toEqual([...fixedLabels,...expectedNames].sort());
  await shot(page, `${phase}-${label}-${result.roomId}-inquiry`);
  if (!before) {
    await page.reload();
    await navigate(page, 'פנייה חדשה');
    await expect(page.locator('main').first()).toContainText('שדות מערכת');
    await expect.poll(async () => page.locator('main').first().evaluate(main => [...main.querySelectorAll('label')].filter(n=>n.checkVisibility()).map(n=>n.textContent.trim().replace(/\s*\*$/,'')).sort())).toEqual([...fixedLabels,...expectedNames].sort());
    await navigate(page, 'הגדרות מערכת');
    await expect(page.getByRole('heading', {name:`הגדרות - ${result.response.data.name}`,exact:true})).toBeVisible();
    await expect(page.getByRole('button', {name:/^פעולות עבור /})).toHaveCount(expectedNames.length);
    expect(await page.getByRole('button', {name:/^פעולות עבור /}).evaluateAll(bs=>bs.map(b=>b.getAttribute('aria-label').replace('פעולות עבור ','')))).toEqual(expectedNames);
    const fresh = await api(page, `/api/settings/rooms/${result.roomId}`);
    expect(fresh.data.value.fields).toEqual(read.data.value.fields);
    const normalized = await page.evaluate(async value => (await import('/src/features/settings/services/settingsRepository.js')).normalizeSettings(value), fresh.data.value);
    const saved = await api(page, `/api/settings/rooms/${result.roomId}`, 'PUT', {value:normalized}, fresh.data.version);
    expect(saved.ok).toBe(true);
    expect(saved.data.value.fields.map(f=>f.id)).toEqual(read.data.value.fields.map(f=>f.id));
    const afterSave = await api(page, `/api/settings/rooms/${result.roomId}`);
    const dbAfter = await withDb(db=>db.collection('organizationSettings').findOne({scopeId:new ObjectId(result.roomId),namespace:'room-settings'}));
    expect(dbAfter.value).toEqual(afterSave.data.value);
    expect(dbAfter.value.fields.map(f=>f.name)).toEqual(expectedNames);
  }
  record(`${phase}-${label}-${result.roomId}`, { ...result, sourceRoomId: result.payload.fieldCopies[0]?.roomId ?? null, selectedIds: result.payload.fieldCopies.map(f => f.fieldId), api: read.data, database: stored.value, settingsNames, rendered, reloadAndSaveVerified: !before });
  return { read, stored, rendered };
}
test(`${phase} ROOM-FIELDS-01 FAKE-ROOM-FIELDS-01/04 zero selection across browser API Mongo Settings Inquiry`, async ({ page }) => {
  await login(page);
  const result = await create(page, `${phase}-zero-${Date.now()}`);
  expect(result.payload.fieldCopies).toEqual([]);
  const names = before ? ['דחיפות','מ.א של הלקוח','אופן טיפול בפנייה','תיאור תקלה','מיקום','עיר','שכונה','סטטוס','תאריך פתיחה','טלפון','סוג רשת','תאריך סגירה','שדות נוספים'] : [];
  const state = await reconcile(page, result, names, 'zero');
  expect(state.read.data.value.fields.map(f => f.id)).toEqual(before ? legacyIds : []);
});
if (!before) {
  for (const [label, names, ids] of [['one',['Field B'],['B']],['subset',['Field B','Field D'],['B','D']],['dependency',['Parent A','Child B'],['parent','child']],['unrelated',['Unrelated C'],['unrelated']]]) {
    test(`ROOM-FIELDS-02/03/04/10/11 exact ${label} browser API DB settings reload`, async ({page}) => {
      await login(page);
      const source = await seedSource(page);
      const result = await create(page, `${label}-${Date.now()}`, names);
      expect(result.payload.fieldCopies.map(f=>f.fieldId)).toEqual(ids);
      const state = await reconcile(page,result,names,label);
      for (let i=0;i<ids.length;i++) {
        const original=source.value.fields.find(f=>f.id===ids[i]), copy=state.read.data.value.fields[i];
        expect(copy.id).not.toBe(original.id);
        for(const key of ['name','type','options','required','active','visible','width','showInNewInquiry','showInDetails','showInRow','helpText']) if(Object.hasOwn(original,key)) expect(copy[key],key).toEqual(original[key]);
      }
      if(label==='dependency') {
        expect(state.read.data.value.fields[1].parentId).toBe(state.read.data.value.fields[0].id);
        expect(state.read.data.value.fields[1].dependencyMap).toEqual({P1:[],P2:['X','Y']});
        await navigate(page,'פנייה חדשה');
        await chooseOption(page.getByRole('combobox',{name:'Parent A',exact:true}), 'P2');
        const child = page.getByRole('combobox',{name:'Child B',exact:true});
        await expect(child).toBeEnabled();
        await child.click();
        const options=page.getByRole('listbox').getByRole('option');
        await expect(options).toHaveCount(3);
        await expect(options.first()).toHaveAttribute('aria-selected','true');
        expect((await options.locator('span:first-child').allTextContents()).slice(1)).toEqual(['X','Y']);
        await child.press('Escape');
      }
      expect((await api(page,`/api/settings/rooms/${runtime.ids.roomA}`)).data).toEqual(source);
      if(label==='subset') {
        const current=(await api(page,`/api/settings/rooms/${result.roomId}`)).data;
        current.value.fields[0].options.push('destination-only');
        expect((await api(page,`/api/settings/rooms/${result.roomId}`,'PUT',{value:current.value},current.version)).ok).toBe(true);
        expect((await api(page,`/api/settings/rooms/${runtime.ids.roomA}`)).data).toEqual(source);
        const changedSource=structuredClone(source.value);changedSource.fields.find(f=>f.id==='B').options.push('source-only');
        expect((await api(page,`/api/settings/rooms/${runtime.ids.roomA}`,'PUT',{value:changedSource},source.version)).ok).toBe(true);
        expect((await api(page,`/api/settings/rooms/${result.roomId}`)).data.value.fields[0].options).toEqual(['Z','A','B','destination-only']);
        record(`source-independence-${result.roomId}`,{sourceRoomId:runtime.ids.roomA,destinationRoomId:result.roomId,sourceBefore:source.value,sourceAfter:changedSource,destinationAfter:current.value});
      }
    });
  }
  test('ROOM-FIELDS-05 child-only rejects without injecting a parent; explicit unlink succeeds', async ({page}) => {
    await login(page);await seedSource(page);
    const name=`child-only-${Date.now()}`;await openCreate(page,name);await choose(page,['Child B']);
    await expect(page.getByRole('alert').filter({hasText:'יש לבחור במפורש'})).toBeVisible();
    const failure=page.waitForResponse(r=>r.request().method()==='POST'&&r.url().endsWith('/rooms'));
    await page.getByTestId('organization-create-submit').click();expect((await failure).status()).toBe(400);
    expect(await withDb(db=>db.collection('rooms').countDocuments({name}))).toBe(0);
    await expect(page.getByRole('group',{name:'Room A',exact:true}).getByRole('checkbox',{name:/^Child B ·/})).toBeChecked();
    await page.getByRole('checkbox',{name:/^ניתוק מפורש/}).check();
    const success=page.waitForResponse(r=>r.request().method()==='POST'&&r.url().endsWith('/rooms'));
    await page.getByTestId('organization-create-submit').click();const r=await success;expect(r.status()).toBe(201);const response=await r.json();
    await expect(page.getByTestId('organization-create-dialog')).toHaveCount(0);
    const result={payload:r.request().postDataJSON(),response,roomId:response.data.id};
    const state=await reconcile(page,result,['Child B'],'unlinked');expect(state.read.data.value.fields[0].parentId).toBeUndefined();expect(state.read.data.value.fields[0].dependencyMap).toBeUndefined();
  });
  test('ROOM-FIELDS-06/08/09 cancel refresh source changes and protected checkboxes preserve exact draft', async ({page}) => {
    await login(page);await seedSource(page);await seedSource(page,runtime.ids.roomB,[{id:'second',name:'Second source',type:'text'}]);
    const name=`cancel-${Date.now()}`;await openCreate(page,name);const source=await choose(page,['Field B']);
    await expect(source.getByRole('checkbox',{name:/^Protected priority ·/})).toBeDisabled();
    await expect(source.getByRole('checkbox',{name:/^Protected customer name ·/})).toBeDisabled();
    await page.evaluate(async()=>{await (await import('/src/store/session.store.js')).useSessionStore.getState().initializeRuntimeContext({force:true,preserveAuthenticatedView:true});});
    await expect(page.getByTestId('organization-create-name')).toHaveValue(name);
    await expect(source.getByRole('checkbox',{name:/^Field B ·/})).toBeChecked();
    await source.getByRole('checkbox',{name:/^Field B ·/}).uncheck();await choose(page,['Second source'],'Room B');
    const preview=page.getByLabel('תצוגה מקדימה של שדות היעד');await expect(preview.locator('li')).toHaveText(['Second source']);
    await page.getByTestId('organization-create-dialog').getByRole('button',{name:'ביטול',exact:true}).click();
    expect(await withDb(db=>db.collection('rooms').countDocuments({name}))).toBe(0);
    await openCreate(page,`switch-${Date.now()}`);
    await expect(page.getByRole('checkbox',{name:'העתקת שדות נבחרים מחדרים בניהולי (רשות)',exact:true})).not.toBeChecked();
    await choose(page,['Second source'],'Room B');
    const response=page.waitForResponse(r=>r.request().method()==='POST'&&r.url().endsWith('/rooms'));
    await page.getByTestId('organization-create-submit').click();const r=await response;expect(r.status()).toBe(201);
    const payload=r.request().postDataJSON();expect(payload.fieldCopies.map(f=>[f.roomId,f.fieldId])).toEqual([[runtime.ids.roomB,'second']]);
    const body=await r.json();expect((await api(page,`/api/settings/rooms/${body.data.id}`)).data.value.fields.map(f=>f.name)).toEqual(['Second source']);
    record(`cancel-refresh-switch-${body.data.id}`,{cancelledName:name,backgroundRefreshPreservedDraft:true,payload,response:body});
  });
  test('ROOM-FIELDS-07 create failure retry and double click create exactly one destination', async ({page}) => {
    await login(page);await seedSource(page);const name=`retry-${Date.now()}`;await openCreate(page,name);await choose(page,['Field B','Field D']);
    const endpoint=`**/api/sub-environments/${runtime.ids.subEnvironment}/rooms`;let firstPayload;
    await page.route(endpoint,async route=>{firstPayload=route.request().postDataJSON();await route.fulfill({status:503,contentType:'application/json',body:JSON.stringify({success:false,error:{code:'CONTROLLED_FAILURE',message:'Controlled test failure'}})});},{times:1});
    await page.getByTestId('organization-create-submit').click();await expect(page.getByTestId('organization-create-dialog').getByRole('alert')).toBeVisible();
    expect(await withDb(db=>db.collection('rooms').countDocuments({name}))).toBe(0);
    await expect(page.getByLabel('תצוגה מקדימה של שדות היעד').locator('li')).toHaveText(['Field B','Field D']);
    const success=page.waitForResponse(r=>r.request().method()==='POST'&&r.url().endsWith('/rooms')&&r.status()===201);
    await page.getByTestId('organization-create-submit').dblclick();const r=await success;const response=await r.json();
    expect(r.request().postDataJSON()).toEqual(firstPayload);
    const replay=await api(page,`/api/sub-environments/${runtime.ids.subEnvironment}/rooms`,'POST',firstPayload);expect(replay.data.id).toBe(response.data.id);
    expect(await withDb(db=>db.collection('rooms').countDocuments({name}))).toBe(1);
    expect(await withDb(db=>db.collection('organizationSettings').countDocuments({scopeId:new ObjectId(response.data.id)}))).toBe(1);
    expect((await api(page,`/api/settings/rooms/${response.data.id}`)).data.value.fields.map(f=>f.name)).toEqual(['Field B','Field D']);
    record(`failure-retry-${response.data.id}`,{payload:firstPayload,response,replayedRoomId:replay.data.id,roomCount:1,settingsCount:1});
  });
  test('FAKE-ROOM-FIELDS-02/03/05 exact real fields and submission survive a stale placeholder draft', async ({page}) => {
    await login(page);await seedSource(page);
    const result=await create(page,`publish-real-fields-${Date.now()}`,['Field A','Field B']);
    const state=await reconcile(page,result,['Field A','Field B'],'real-fields-publish');
    const settings=(await api(page,`/api/settings/rooms/${result.roomId}`)).data;
    settings.value.general.userAssignmentEnabled=false;
    expect((await api(page,`/api/settings/rooms/${result.roomId}`,'PUT',{value:settings.value},settings.version)).ok).toBe(true);
    await navigate(page,'פנייה חדשה');
    await page.getByRole('textbox',{name:'מספר אישי של הלקוח',exact:true}).fill('990000111');
    await page.getByRole('textbox',{name:'שם הלקוח',exact:true}).fill('Synthetic room contract customer');
    await page.getByRole('textbox',{name:'טלפון ליצירת קשר',exact:true}).fill('0500000000');
    await page.getByPlaceholder('לדוגמה: תיאור הפנייה, דרך פתרון...', {exact:true}).fill('Synthetic room contract inquiry');
    await page.locator('input[aria-label="Field A"]:visible').fill('Real answer');
    await chooseOption(page.getByRole('combobox',{name:'Field B',exact:true}), 'Z');
    const draftForRoom = id => {
      const key=Object.keys(localStorage).find(k=>k.startsWith('tamar:new-inquiry-draft:')&&k.endsWith(':'+id));
      return key ? {key,value:JSON.parse(localStorage.getItem(key))} : null;
    };
    await expect.poll(async()=> (await page.evaluate(draftForRoom,result.roomId))?.value.payload.fields[state.read.data.value.fields[0].id]).toBe('Real answer');
    await page.evaluate(id=>{
      const key=Object.keys(localStorage).find(k=>k.startsWith('tamar:new-inquiry-draft:')&&k.endsWith(':'+id));
      const value=JSON.parse(localStorage.getItem(key));Object.assign(value.payload.fields,{extraRequired:'obsolete demo',extraOptional:'obsolete demo',customerEmail:'invalid@@legacy'});localStorage.setItem(key,JSON.stringify(value));
    },result.roomId);
    await page.reload();await navigate(page,'פנייה חדשה');
    await expect(page.locator('input[aria-label="Field A"]:visible')).toHaveValue('Real answer');
    await expectValue(page.getByRole('combobox',{name:'Field B',exact:true}), 'Z');
    await expect.poll(async()=>Object.keys((await page.evaluate(draftForRoom,result.roomId)).value.payload.fields).sort()).toEqual(['personalId','customerName','phone','priority','description','treatmentMode','location','closureSummary',...state.read.data.value.fields.map(f=>f.id)].sort());
    expect(Object.hasOwn((await page.evaluate(draftForRoom,result.roomId)).value.payload.fields,'customerEmail')).toBe(false);
    await expect(page.getByRole('textbox',{name:/דוא״ל הלקוח/})).toHaveCount(0);
    expect((await page.evaluate(draftForRoom,result.roomId)).value.payload.fields.closureSummary).toBe('');
    const restoredDraftKeys=Object.keys((await page.evaluate(draftForRoom,result.roomId)).value.payload.fields);
    const response=page.waitForResponse(r=>r.request().method()==='POST'&&new URL(r.url()).pathname==='/api/tickets');
    await page.getByRole('button',{name:'פרסם פנייה',exact:true}).click();
    const r=await response;expect(r.status()).toBe(201);const body=await r.json();const payload=r.request().postDataJSON();
    expect(Object.hasOwn(payload,'closureSummary')).toBe(false);
    expect(Object.hasOwn(payload,'publishAndClose')).toBe(false);
    expect(body.data.status).toBe('OPEN');
    const expectedKeys=['customerId','customerName','phone','treatment','location',...state.read.data.value.fields.map(f=>f.id)].sort();
    expect(Object.keys(payload.fieldValues).sort()).toEqual(expectedKeys);
    expect(Object.hasOwn(payload.fieldValues,'customerEmail')).toBe(false);
    const fresh=await api(page,`/api/tickets/${body.data.id}`);
    expect(Object.keys(fresh.data.fieldValues).sort()).toEqual(expectedKeys);
    expect(Object.hasOwn(fresh.data.fieldValues,'customerEmail')).toBe(false);
    const stored=await withDb(db=>db.collection('tickets').findOne({_id:new ObjectId(body.data.id)}));
    expect(stored.fieldValues).toEqual(fresh.data.fieldValues);
    expect(Object.keys(stored.fieldValues).sort()).toEqual(expectedKeys);
    expect(Object.hasOwn(stored.fieldValues,'customerEmail')).toBe(false);
    record(`FAKE-ROOM-FIELDS-05-${result.roomId}`,{roomId:result.roomId,ticketId:body.data.id,payload,apiFieldValues:fresh.data.fieldValues,dbFieldValues:stored.fieldValues,restoredDraftKeys});
    await navigate(page,'פניות פתוחות');
    await page.getByPlaceholder('חיפוש לפי מספר פנייה, נושא או תיאור...').fill(body.data.ticketNumber);
    await page.getByText(body.data.ticketNumber,{exact:true}).first().click();
    await expect(page.getByText('Synthetic room contract inquiry',{exact:true})).toBeVisible();
    await expect(page.getByText('Real answer',{exact:true})).toBeVisible();
    expect(await page.getByTestId('ticket-detail-card').evaluateAll(cards=>cards.map(card=>card.getAttribute('data-inquiry-field-content')).sort())).toEqual(['priority','customerId','customerName','customerEmail','phone','treatment','location','description',...state.read.data.value.fields.map(f=>f.id)].sort());
    await shot(page,`fixed-details-${body.data.id}`);
    expect((await api(page,`/api/settings/rooms/${result.roomId}`)).data.value.fields.map(f=>f.id)).toEqual(state.read.data.value.fields.map(f=>f.id));
  });
  test('super-admin organization creation forwards the selected set and retry identity', async ({page}) => {
    await login(page);await seedSource(page);await enterRoom(page,'Room A');await navigate(page,'מרכז שליטה');
    await page.getByRole('button',{name:'מבנה ארגוני',exact:true}).click();
    await page.getByRole('button').filter({hasText:'SubEnvironment SE1'}).last().click();
    await page.getByRole('button',{name:'יצירת חדר',exact:true}).click();
    await page.getByTestId('organization-create-name').fill(`super-admin-copy-${Date.now()}`);
    await choose(page,['Field A','Field B']);
    const response=page.waitForResponse(r=>r.request().method()==='POST'&&r.url().endsWith('/rooms'));
    await page.getByTestId('organization-create-submit').click();const r=await response;expect(r.status()).toBe(201);const body=await r.json();const payload=r.request().postDataJSON();
    expect(payload.fieldCopies.map(f=>f.fieldId)).toEqual(['A','B']);expect(payload.requestId).toBeTruthy();
    const saved=await api(page,`/api/settings/rooms/${body.data.id}`);
    expect(saved.data.value.fields.map(f=>f.name)).toEqual(['Field A','Field B']);
    record(`super-admin-copy-${body.data.id}`,{payload,response:body,settings:saved.data});
  });
}
module.exports = { openCreate, create, reconcile };
