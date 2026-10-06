const {test,expect,login,api,runtime,audit,record,shot,enterRoom,navigate}=require('../room-creation-field-contract/helpers.cjs');
const fs=require('node:fs');
const path=require('node:path');
const phase=process.env.ROOM_LAYOUT_PHASE||'after';
const longOption='בחירה ארוכה לבדיקת קריאות — מרכז השירות והתמיכה במערכות ארגוניות ובתשתיות תקשורת';
const fields=[
  {id:'layout-a',name:'Field A',type:'text'},
  {id:'layout-b',name:'Field B',type:'select',options:['אפשרות ראשונה',longOption,'אפשרות שלישית'],required:true},
  {id:'layout-c',name:'Field C',type:'date'},
  {id:'layout-d',name:'Field D',type:'phone'},
  {id:'layout-e',name:'Field E',type:'select',options:['בחירה קצרה','בחירה נוספת']},
  {id:'layout-f',name:'Field F',type:'text'},
  {id:'layout-long',name:'תיאור נוסף אמיתי',type:'longtext'},
  {id:'layout-child',name:'שדה תלוי',type:'select',options:['ערך תלוי'],parentId:'layout-e',dependencyMap:{'בחירה קצרה':['ערך תלוי'],'בחירה נוספת':[]}}
].map(field=>({active:true,visible:true,showInNewInquiry:true,showInDetails:true,showInRow:true,required:false,...field}));
async function setup(page) {
  await login(page);
  await expect.poll(()=>page.evaluate(async()=>(await import('/src/store/session.store.js')).useSessionStore.getState().hierarchyStatus)).toBe('ready');
  const environmentDialog=page.getByRole('dialog',{name:'בחירת סביבה',exact:true});
  await expect(environmentDialog.or(page.getByRole('heading',{name:'SubEnvironment SE1',exact:true})).first()).toBeVisible();
  if(await environmentDialog.count()) {
    await environmentDialog.getByRole('button',{name:/^Environment E1 /}).click();
    await environmentDialog.getByRole('button',{name:'אשר מעבר',exact:true}).click();
    await expect(environmentDialog).toHaveCount(0);
  }
  const prior=await api(page,`/api/settings/rooms/${runtime.ids.roomA}`);
  expect((await api(page,`/api/settings/rooms/${runtime.ids.roomA}`,'PUT',{value:{...prior.data.value,fields,sections:[],tableFields:[],general:{...prior.data.value.general,userAssignmentEnabled:false}}},prior.data.version)).ok).toBe(true);
  await enterRoom(page);await navigate(page,'פנייה חדשה');
  await expect(page.locator('select[aria-label="Field B"]:visible')).toBeVisible();
}
async function theme(page,dark) {
  await page.evaluate(dark=>{document.documentElement.dataset.theme=dark?'dark':'light';document.documentElement.classList.toggle('dark',dark);},dark);
  await page.locator('.inquiry-room-card').evaluate(async card=>{await Promise.all(card.getAnimations({subtree:true}).map(animation=>animation.finished.catch(()=>{})));});
}
async function longNames(page) {
  // Synthetic presentation-only fixture on the isolated API response. IDs and
  // hierarchy shape are unchanged; selection transitions still use real code.
  await page.route('**/api/access-request-options**',async route=>{
    const response=await route.fetch();const body=await response.json();
    function walk(value) {
      if(!value||typeof value!=='object')return;
      const id=value.id||value._id;
      if(value.name && id===runtime.ids.environment)value.name='סביבת בדיקות ארוכה — שירותי תקשורת ומערכות מידע';
      if(value.name && id===runtime.ids.subEnvironment)value.name='תת־סביבה ארוכה — מוקד תמיכה ותפעול אזורי';
      if(value.name && [runtime.ids.roomA,runtime.ids.roomB].includes(id))value.name=id===runtime.ids.roomA?'חדר בדיקות ארוך — צוות תשתיות ושירותי משתמשים':'חדר חלופי ארוך — צוות תפעול ושירות';
      Object.values(value).forEach(walk);
    }
    walk(body);await route.fulfill({response,json:body});
  });
  await page.evaluate(async()=>{await (await import('/src/store/session.store.js')).useSessionStore.getState().initializeRuntimeContext({force:true,preserveAuthenticatedView:true});});
}
async function dimensions(page) {
  return page.locator('.inquiry-room-card').evaluate(card=>{
    const rect=element=>{const r=element.getBoundingClientRect();return {x:r.x,y:r.y,width:r.width,height:r.height};};
    const selects=[...card.querySelectorAll('.inquiry-room-hierarchy select')];
    const inputs=[...card.querySelectorAll('[aria-label^="Field "]')].filter(e=>e.checkVisibility());
    return {card:rect(card),hierarchy:selects.map(e=>({...rect(e),value:e.value,title:e.title,appearance:getComputedStyle(e).appearance})),fields:inputs.map(e=>({...rect(e),label:e.getAttribute('aria-label')})),pageOverflow:document.documentElement.scrollWidth>innerWidth,cardOverflow:card.scrollWidth>card.clientWidth,baseSelectSupported:CSS.supports('appearance','base-select')};
  });
}
test('responsive RTL room fields — six viewports, light/dark, long names and open menus',async({page})=>{
  await setup(page);
  await longNames(page);
  const measurements=[];
  for(const [width,height] of [[1920,1080],[1600,900],[1366,768],[1280,720],[1024,768],[390,844]]) {
    await page.setViewportSize({width,height});
    const card=page.locator('.inquiry-room-card');await card.scrollIntoViewIfNeeded();
    if(width<768)await card.locator('.inquiry-room-hierarchy select').first().scrollIntoViewIfNeeded();
    for(const dark of [false,true]) {
      await theme(page,dark);
      await card.evaluate(element=>{element.lastElementChild.scrollTop=0;});
      const state=await dimensions(page);measurements.push({width,height,dark,...state});
      if(phase==='after') {
        expect(state.pageOverflow).toBe(false);expect(state.cardOverflow).toBe(false);
        if(width>=1024) {
          expect(Math.max(...state.hierarchy.map(r=>r.y))-Math.min(...state.hierarchy.map(r=>r.y))).toBeLessThan(2);
          expect(Math.min(...state.hierarchy.map(r=>r.width))).toBeGreaterThan(105);
          expect(new Set(state.fields.filter(r=>r.label!=='תיאור נוסף אמיתי').map(r=>Math.round(r.x))).size).toBe(2);
        } else expect(new Set(state.hierarchy.map(r=>Math.round(r.y))).size).toBe(3);
      }
      await shot(page,`${phase}-${width}x${height}-${dark?'dark':'light'}-closed`);
      if([1600,1024,390].includes(width)) {
        const room=card.locator('.inquiry-room-hierarchy select').last();
        await room.click();await shot(page,`${phase}-${width}x${height}-${dark?'dark':'light'}-room-open`);await page.keyboard.press('Escape');
        const custom=page.locator('select[aria-label="Field B"]:visible');await custom.scrollIntoViewIfNeeded();
        await custom.click();await shot(page,`${phase}-${width}x${height}-${dark?'dark':'light'}-custom-open`);await page.keyboard.press('Escape');
      }
    }
  }
  record(`${phase}-layout-measurements`,{measurements,browser:page.context().browser().version()});
});

if(phase==='after') {
  test('native menu geometry, complete option text and keyboard selection',async({page})=>{
    await setup(page);await longNames(page);
    const menus=[];
    for(const [label,selector] of [['environment','.inquiry-room-hierarchy__field:nth-child(1) select'],['sub-environment','.inquiry-room-hierarchy__field:nth-child(2) select'],['custom','select[aria-label="Field B"]']]) {
      const select=page.locator(selector).first();await select.click();
      await expect(select).toHaveJSProperty('disabled',false);
      expect(await select.evaluate(e=>e.matches(':open'))).toBe(true);
      const data=await select.evaluate(e=>{
        const r=e.getBoundingClientRect();const picker=getComputedStyle(e,'::picker(select)');
        return {width:r.width,left:r.left,right:r.right,pickerWidth:parseFloat(picker.width),direction:picker.direction,appearance:getComputedStyle(e).appearance,options:[...e.options].map(o=>{const box=o.getBoundingClientRect();return {text:o.textContent,left:box.left,right:box.right,height:box.height,whiteSpace:getComputedStyle(o).whiteSpace};})};
      });
      expect(data.appearance).toBe('base-select');expect(data.direction).toBe('rtl');
      expect(Math.abs(data.width-data.pickerWidth)).toBeLessThan(2);
      for(const option of data.options) {expect(option.left).toBeGreaterThanOrEqual(data.left);expect(option.right).toBeLessThanOrEqual(data.right);expect(option.whiteSpace).toBe('normal');}
      if(label==='custom') {
        const option=select.getByRole('option',{name:longOption,exact:true});
        const before=await option.evaluate(e=>getComputedStyle(e).backgroundColor);
        await option.hover();
        expect(await option.evaluate(e=>getComputedStyle(e).backgroundColor)).not.toBe(before);
        expect(data.options.find(o=>o.text===longOption).height).toBeGreaterThan(36);
      }
      await shot(page,`after-${label}-menu-full-text`);menus.push({label,...data});await page.keyboard.press('Escape');
    }
    const hierarchy=page.locator('.inquiry-room-hierarchy select');
    await hierarchy.nth(0).focus();await page.keyboard.press('Tab');await expect(hierarchy.nth(1)).toBeFocused();
    await page.keyboard.press('Tab');await expect(hierarchy.nth(2)).toBeFocused();
    const select=page.locator('select[aria-label="Field B"]');
    await select.focus();await page.keyboard.press('Space');await page.keyboard.press('Home');await page.keyboard.press('ArrowDown');await page.keyboard.press('ArrowDown');await page.keyboard.press('Enter');
    await expect(select).toHaveValue(longOption);await expect(select).toBeFocused();
    await select.click();await expect(select.locator('option:checked')).toHaveText(longOption);
    await shot(page,'after-custom-selected-keyboard');await page.keyboard.press('Escape');
    await page.locator('select[aria-label="Field E"]').selectOption('בחירה קצרה');
    await expect(page.locator('select[aria-label="שדה תלוי"]')).toBeEnabled();
    await page.locator('select[aria-label="שדה תלוי"]').selectOption('ערך תלוי');
    await page.locator('select[aria-label="Field E"]').selectOption('בחירה נוספת');
    await expect(page.locator('select[aria-label="שדה תלוי"]')).toBeDisabled();
    record('after-keyboard-menus',{menus,keyboardSelectedValue:await select.inputValue(),dependentFieldDisabled:true});
    await page.setViewportSize({width:1024,height:768});
    const closed=await page.locator('.inquiry-room-hierarchy .inquiry-room-select-value').evaluateAll(spans=>spans.map(span=>({text:span.textContent,overflow:getComputedStyle(span).textOverflow,pointerEvents:getComputedStyle(span).pointerEvents,width:span.clientWidth,scrollWidth:span.scrollWidth})));
    for(const value of closed) {expect(value.overflow).toBe('ellipsis');expect(value.pointerEvents).toBe('none');}
    expect(closed.every(value=>value.scrollWidth>value.width)).toBe(true);
    record('after-closed-values',{closed});
  });

  test('hierarchy changes, per-room drafts, empty fields and submission keep their contracts',async({page})=>{
    await setup(page);
    const request=async(url,body)=>{const r=await api(page,url,'POST',body);expect(r.ok,JSON.stringify(r)).toBe(true);return r.data;};
    const env=await request(`/api/systems/${runtime.ids.system}/environments`,{name:`Layout environment ${Date.now()}`});
    const sub1=await request(`/api/environments/${env.id}/sub-environments`,{name:'Layout first sub'});
    const sub2=await request(`/api/environments/${env.id}/sub-environments`,{name:'Layout second sub'});
    const room1=await request(`/api/sub-environments/${sub1.id}/rooms`,{name:'Layout first room',fieldCopies:[]});
    const room2=await request(`/api/sub-environments/${sub2.id}/rooms`,{name:'Layout second room',fieldCopies:[]});
    await page.evaluate(async()=>{await (await import('/src/store/session.store.js')).useSessionStore.getState().initializeRuntimeContext({force:true,preserveAuthenticatedView:true});});
    const hierarchy=page.locator('.inquiry-room-hierarchy select');
    await page.getByRole('textbox',{name:'Field A',exact:true}).fill('Draft survives room switch');
    await expect.poll(()=>page.evaluate(id=>{const key=Object.keys(localStorage).find(k=>k.startsWith('tamar:new-inquiry-draft:')&&k.endsWith(':'+id));return key?JSON.parse(localStorage.getItem(key)).payload.fields['layout-a']:null;},runtime.ids.roomA)).toBe('Draft survives room switch');
    await hierarchy.nth(0).selectOption(env.id);
    await expect(hierarchy.nth(1)).toHaveValue(sub1.id);await expect(hierarchy.nth(2)).toHaveValue(room1.id);
    await expect(page.locator('.inquiry-room-fields [aria-label^="Field "]')).toHaveCount(0);
    await hierarchy.nth(1).selectOption(sub2.id);await expect(hierarchy.nth(2)).toHaveValue(room2.id);
    expect(await hierarchy.nth(2).locator('option').evaluateAll(os=>os.map(o=>o.value))).toEqual([room2.id]);
    await hierarchy.nth(0).selectOption(runtime.ids.environment);await hierarchy.nth(1).selectOption(runtime.ids.subEnvironment);await hierarchy.nth(2).selectOption(runtime.ids.roomA);
    await expect(page.getByRole('textbox',{name:'Field A',exact:true})).toHaveValue('Draft survives room switch');
    await page.reload();await navigate(page,'פנייה חדשה');
    await expect(page.getByRole('textbox',{name:'Field A',exact:true})).toHaveValue('Draft survives room switch');
    await page.getByRole('textbox',{name:'מספר אישי של הלקוח',exact:true}).fill('990000111');
    await page.getByRole('textbox',{name:'שם הלקוח',exact:true}).fill('Synthetic layout customer');
    await page.getByRole('textbox',{name:'טלפון ליצירת קשר',exact:true}).fill('0500000000');
    await page.getByPlaceholder('לדוגמה: תיאור הפנייה, דרך פתרון...', {exact:true}).fill('Synthetic layout inquiry');
    await page.locator('select[aria-label="Field B"]').selectOption(longOption);
    const pending=page.waitForResponse(r=>r.request().method()==='POST'&&new URL(r.url()).pathname==='/api/tickets');
    page.once('dialog',dialog=>dialog.accept());
    await page.getByRole('button',{name:'פרסם פנייה',exact:true}).click();const response=await pending;expect(response.status()).toBe(201);
    const payload=response.request().postDataJSON();expect(payload.roomId).toBe(runtime.ids.roomA);expect(payload.fieldValues['layout-a']).toBe('Draft survives room switch');expect(payload.fieldValues['layout-b']).toBe(longOption);
    expect(Object.keys(payload.fieldValues).sort()).toEqual(['customerId','customerName','phone','treatment','location',...fields.map(f=>f.id)].sort());
    record('after-behavior-contract',{environmentId:env.id,subEnvironmentIds:[sub1.id,sub2.id],roomIds:[room1.id,room2.id],payload,ticket:(await response.json()).data.id});
  });

  test('touch viewport keeps native controls usable at 390x844',async({browser})=>{
    const context=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true});
    const page=await context.newPage();
    try {
      await setup(page);await longNames(page);await theme(page,false);
      const card=page.locator('.inquiry-room-card');await card.evaluate(e=>{e.lastElementChild.scrollTop=0;});
      await card.locator('.inquiry-room-hierarchy select').first().scrollIntoViewIfNeeded();
      const state=await dimensions(page);expect(state.pageOverflow).toBe(false);expect(state.cardOverflow).toBe(false);
      for(const item of state.hierarchy)expect(item.height).toBe(44);
      const main=await page.locator('main.inquiry-room-form').boundingBox();
      expect(state.hierarchy[0].y).toBeGreaterThanOrEqual(main.y);
      const selector=page.locator('.inquiry-room-hierarchy select').last();await selector.scrollIntoViewIfNeeded();await selector.tap();
      expect(await selector.evaluate(e=>e.matches(':open'))).toBe(true);
      await shot(page,'after-touch-390x844-room-open');await page.keyboard.press('Escape');
      record('after-touch',{...state,coarsePointer:await page.evaluate(()=>matchMedia('(pointer: coarse)').matches)});
    } finally {await context.close();}
  });

  test('room menu styling does not change the shared Settings field preview',async({page})=>{
    await setup(page);await navigate(page,'הגדרות מערכת');
    await page.getByText('שדה תלוי',{exact:true}).first().click();
    await page.getByRole('button',{name:'תצוגה מקדימה',exact:true}).click();
    const preview=page.locator('.tfe-preview-control select[aria-label="Field E"]');
    await expect(preview).toBeVisible();
    expect(await preview.evaluate(e=>getComputedStyle(e).appearance)).toBe('none');
    expect(await preview.locator('+ .inquiry-room-select-value').evaluate(e=>getComputedStyle(e).display)).toBe('none');
    await preview.selectOption('בחירה קצרה');await expect(preview).toHaveValue('בחירה קצרה');
    record('after-settings-preview',{nativeAppearancePreserved:true,decorativeValueHidden:true});
  });
}
