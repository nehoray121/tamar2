const {test,expect,login,api,runtime,audit,record,shot,enterRoom,navigate}=require('../room-creation-field-contract/helpers.cjs');
const phase=process.env.ROOM_CORRECTION_PHASE||'after';
const longOption='מרכז השירות והתמיכה במערכות ארגוניות ובתשתיות תקשורת — אפשרות ארוכה לבדיקת קריאות מלאה';
const cities=['תל אביב','חיפה','ירושלים',longOption,...Array.from({length:18},(_,i)=>`מרכז שירות אזורי ${i+1}`)];
const fields=[
  {id:'correction-city',name:'עיר',type:'select',options:cities,required:true},
  {id:'correction-neighborhood',name:'שכונה',type:'select',options:['מרכז','צפון','דרום'],parentId:'correction-city',dependencyMap:{'תל אביב':['מרכז','צפון'],'חיפה':[],'ירושלים':['דרום'],[longOption]:['מרכז']},required:true},
  {id:'correction-network',name:'סוג רשת',type:'select',options:['רשת פנימית','רשת חיצונית']},
  {id:'correction-station',name:'עמדת שירות',type:'text'},
  {id:'correction-description',name:'פרטי התקלה',type:'longtext'}
].map(field=>({active:true,visible:true,showInNewInquiry:true,showInDetails:true,showInRow:true,required:false,...field}));
async function setup(page){
  await login(page);
  const prior=await api(page,`/api/settings/rooms/${runtime.ids.roomA}`);
  expect((await api(page,`/api/settings/rooms/${runtime.ids.roomA}`,'PUT',{value:{...prior.data.value,fields,sections:[],tableFields:[],general:{...prior.data.value.general,userAssignmentEnabled:false}}},prior.data.version)).ok).toBe(true);
  await enterRoom(page);await navigate(page,'פנייה חדשה');
  await expect(page.getByRole('combobox',{name:'עיר',exact:true})).toBeVisible();
}
async function dimensions(page){return page.locator('.inquiry-room-card').evaluate(card=>{
  const rect=e=>{const r=e.getBoundingClientRect();return{x:r.x,y:r.y,width:r.width,height:r.height}};
  const grid=card.querySelector('.inquiry-room-fields'),style=getComputedStyle(grid),items=[...grid.children],short=items.filter(e=>e.dataset.fieldType!=='longtext');
  return {viewport:{width:innerWidth,height:innerHeight},card:rect(card),cardContentWidth:card.clientWidth-parseFloat(getComputedStyle(card).paddingLeft)-parseFloat(getComputedStyle(card).paddingRight),gridWidth:grid.clientWidth,columnCount:style.gridTemplateColumns.split(' ').length,columnGap:parseFloat(style.columnGap),shortFields:short.map(e=>({type:e.dataset.fieldType,...rect(e),control:rect(e.querySelector('input,select,button[role="combobox"]'))})),shortRows:new Set(short.map(e=>Math.round(e.getBoundingClientRect().y))).size,totalRows:new Set(items.map(e=>Math.round(e.getBoundingClientRect().y))).size,longtext:rect(items.find(e=>e.dataset.fieldType==='longtext')),pageOverflow:document.documentElement.scrollWidth>innerWidth,cardOverflow:card.scrollWidth>card.clientWidth,hierarchyRows:new Set([...card.querySelectorAll('.inquiry-room-hierarchy__field')].map(e=>Math.round(e.getBoundingClientRect().y))).size,fieldControls:short.map(e=>e.querySelectorAll('input,select,button[role="combobox"]').length)};
});}
test(`${phase}: current screenshot at exactly 2048x1088`,async({page})=>{
  await setup(page);
  await page.locator('.inquiry-room-card').evaluate(e=>{e.lastElementChild.scrollTop=0;});
  const geometry=await dimensions(page);record(`${phase}-current-geometry`,geometry);
  await shot(page,`${phase}-current`);
  expect(geometry.pageOverflow).toBe(false);expect(geometry.cardOverflow).toBe(false);
  expect(geometry.columnCount).toBe(phase==='before'?2:3);
  expect(geometry.shortRows).toBe(phase==='before'?3:2);
});

// The rest of this suite exercises the corrected component on the same real runtime.
async function choose(page,label,value){
  const trigger=page.getByRole('combobox',{name:label,exact:true});
  await trigger.click();
  await page.getByRole('listbox').getByRole('option',{name:value,exact:true}).click();
  await expect(page.getByRole('listbox')).toHaveCount(0);
  // A room change intentionally remounts the whole form during settings load.
  if(label!=='חדר') await expect(trigger).toBeFocused();
}
if(phase==='after') {
  test('responsive container geometry across seven viewports and container-only resize',async({page})=>{
    await setup(page);const measurements=[];
    for(const [width,height] of [[2048,1088],[1920,1080],[1600,900],[1366,768],[1280,720],[1024,768],[390,844]]) {
      await page.setViewportSize({width,height});await page.locator('.inquiry-room-card').scrollIntoViewIfNeeded();
      const data=await dimensions(page);measurements.push(data);
      expect(data.columnCount).toBe(data.cardContentWidth>=720?3:data.cardContentWidth>=520?2:1);
      expect(data.shortRows).toBe(Math.ceil(6/data.columnCount));
      expect(data.pageOverflow||data.cardOverflow).toBe(false);
      expect(data.fieldControls).toEqual([1,1,1,1,1,1]);
      expect(Math.abs(data.longtext.width-data.gridWidth)).toBeLessThan(1);
      if(width>=1024)expect(data.hierarchyRows).toBe(1);
      await shot(page,`responsive-${width}x${height}`);
      const city=page.getByRole('combobox',{name:'עיר',exact:true});await city.scrollIntoViewIfNeeded();await city.click();
      const box=await page.getByRole('listbox').boundingBox(),trigger=await city.boundingBox();
      expect(Math.abs(box.width-trigger.width)).toBeLessThan(2);expect(box.x).toBeGreaterThanOrEqual(0);expect(box.x+box.width).toBeLessThanOrEqual(width);expect(box.y).toBeGreaterThanOrEqual(0);expect(box.y+box.height).toBeLessThanOrEqual(height);
      await page.keyboard.press('Escape');
    }
    await page.setViewportSize({width:2048,height:1088});
    const containerOnly=[];
    for(const contentWidth of [500,600,760]){
      await page.locator('.inquiry-room-card').evaluate((card,width)=>{card.style.flex='0 0 auto';card.style.width=`${width+34}px`;},contentWidth);
      const data=await dimensions(page);containerOnly.push(data);expect(data.columnCount).toBe(contentWidth>=720?3:contentWidth>=520?2:1);
    }
    record('responsive-geometry',{measurements,containerOnly,browser:page.context().browser().version()});
  });

  test('opened hierarchy and custom listboxes: long text, keyboard, selected state and dismissal',async({page})=>{
    await setup(page);
    const stages=[];const checkpoint=async stage=>{stages.push({stage,...await page.evaluate(()=>({active:document.activeElement?.outerHTML.slice(0,180),scrolls:Array.from(document.querySelectorAll('*')).filter(e=>e.scrollLeft).map(e=>({tag:e.tagName,class:e.className,left:e.scrollLeft})),historyHidden:document.querySelector('[aria-label="פניות פתוחות של הלקוח"]')?.getAttribute('aria-hidden')}))});record('dropdown-layout-stages',{stages});};await checkpoint('initial');
    const env=page.getByRole('combobox',{name:'סביבה',exact:true});await env.click();
    await expect(page.getByRole('listbox')).toBeVisible();await shot(page,'hierarchy-open');await page.keyboard.press('Escape');await expect(env).toBeFocused();
    await page.keyboard.press('Tab');await expect(page.getByRole('combobox',{name:'תת-סביבה',exact:true})).toBeFocused();
    await page.keyboard.press('Tab');await expect(page.getByRole('combobox',{name:'חדר',exact:true})).toBeFocused();
    const city=page.getByRole('combobox',{name:'עיר',exact:true});await city.focus();await page.keyboard.press('Space');
    await page.keyboard.press('Home');await page.keyboard.press('ArrowDown');await page.keyboard.press('ArrowDown');await page.keyboard.press('ArrowDown');await page.keyboard.press('ArrowDown');
    const option=page.getByRole('option',{name:longOption,exact:true});
    await expect(option).toHaveAttribute('data-active','true');await expect(city).toHaveAttribute('aria-activedescendant',await option.getAttribute('id'));
    await shot(page,'custom-open-long-keyboard-focus');await page.keyboard.press('Enter');await expect(city).toHaveText(longOption);
    await city.click();await expect(option).toHaveAttribute('aria-selected','true');await shot(page,'custom-open-selected');
    const geometry=await page.getByRole('listbox').evaluate(menu=>({width:menu.getBoundingClientRect().width,maxHeight:parseFloat(getComputedStyle(menu).maxHeight),scrollHeight:menu.scrollHeight,clientHeight:menu.clientHeight,direction:getComputedStyle(menu).direction,portal:menu.parentElement===document.body,zIndex:getComputedStyle(menu).zIndex,legacyPolishApplied:menu.dataset.hierarchyDropdownPolished==='1',background:getComputedStyle(menu).backgroundColor}));
    expect(geometry.scrollHeight).toBeGreaterThan(geometry.clientHeight);expect(geometry.direction).toBe('rtl');expect(geometry.portal).toBe(true);
    expect(geometry.legacyPolishApplied).toBe(false);
    await page.keyboard.press('End');await expect(page.getByRole('listbox').getByRole('option').last()).toHaveAttribute('data-active','true');
    await page.keyboard.press('ArrowUp');await page.keyboard.press('Home');await expect(page.getByRole('listbox').getByRole('option').first()).toHaveAttribute('data-active','true');
    await city.dispatchEvent('keydown',{key:'י',code:'KeyH'});await expect(page.getByRole('listbox').getByRole('option',{name:'ירושלים',exact:true})).toHaveAttribute('data-active','true');
    await page.keyboard.press('Escape');await expect(city).toBeFocused();await expect(city).toHaveText(longOption);
    await city.press('ArrowDown');await page.keyboard.press('Tab');await expect(page.getByRole('listbox')).toHaveCount(0);await expect(city).not.toBeFocused();await checkpoint('after-tab');
    await city.click();const treatment=page.getByRole('textbox',{name:'הכנס/י אופן טיפול',exact:true});await treatment.click();await expect(page.getByRole('listbox')).toHaveCount(0);await expect(treatment).toBeFocused();await checkpoint('outside');
    await city.click();const first=page.getByRole('option',{name:'תל אביב',exact:true});await first.hover();await expect(first).toHaveAttribute('data-active','true');await shot(page,'custom-open-hover');await first.click();
    await checkpoint('after-hover-click');await page.getByRole('button',{name:'מעבר למצב כהה',exact:true}).click();await expect(page.locator('html')).toHaveAttribute('data-theme','dark');await checkpoint('dark');
    await city.click();expect((await dimensions(page)).pageOverflow).toBe(false);await shot(page,'custom-open-dark');await page.keyboard.press('Escape');
    expect(stages.every(stage=>stage.historyHidden==='true'&&stage.scrolls.length===0)).toBe(true);
    record('dropdown-contract',{...geometry,keyboard:true,homeEnd:true,escapeRestoresFocus:true,tabLeavesControl:true,outsidePreservesClickedFocus:true});
  });

  test('dependency empty mapping, drafts, room changes and exact submission values',async({page})=>{
    await setup(page);const child=page.getByRole('combobox',{name:'שכונה',exact:true});await expect(child).toBeDisabled();
    await choose(page,'עיר','תל אביב');await expect(child).toBeEnabled();await expect(child).toHaveAttribute('aria-required','true');await choose(page,'שכונה','צפון');
    await choose(page,'עיר','חיפה');await expect(child).toBeDisabled();await expect(child).toHaveAttribute('aria-required','false');
    await choose(page,'עיר','תל אביב');await expect(child).not.toHaveText('צפון');await choose(page,'שכונה','מרכז');
    await choose(page,'סוג רשת','רשת פנימית');const station=page.getByRole('textbox',{name:'עמדת שירות',exact:true});await station.fill('עמדת בדיקה סינתטית');
    await expect.poll(()=>page.evaluate(id=>{const key=Object.keys(localStorage).find(k=>k.startsWith('tamar:new-inquiry-draft:')&&k.endsWith(':'+id));return key?JSON.parse(localStorage.getItem(key)).payload.fields['correction-station']:null;},runtime.ids.roomA)).toBe('עמדת בדיקה סינתטית');
    await choose(page,'חדר','Room B');await expect(page.getByRole('combobox',{name:'עיר',exact:true})).toHaveCount(0);
    await expect(page.locator('.inquiry-room-fields__item')).toHaveCount(2);
    await choose(page,'חדר','Room A');await expect(station).toHaveValue('עמדת בדיקה סינתטית');
    await page.reload();await navigate(page,'פנייה חדשה');await expect(station).toHaveValue('עמדת בדיקה סינתטית');await expect(page.getByRole('combobox',{name:'שכונה',exact:true})).toHaveText('מרכז');
    await page.getByRole('textbox',{name:'מספר אישי של הלקוח',exact:true}).fill('990000111');await page.getByRole('textbox',{name:'שם הלקוח',exact:true}).fill('Synthetic correction customer');await page.getByRole('textbox',{name:'טלפון ליצירת קשר',exact:true}).fill('0500000000');await page.getByPlaceholder('לדוגמה: תיאור הפנייה, דרך פתרון...', {exact:true}).fill('Synthetic correction inquiry');
    const pending=page.waitForResponse(r=>r.request().method()==='POST'&&new URL(r.url()).pathname==='/api/tickets');page.once('dialog',dialog=>dialog.accept());await page.getByRole('button',{name:'פרסם פנייה',exact:true}).click();const response=await pending;expect(response.status()).toBe(201);
    const payload=response.request().postDataJSON();expect(payload.roomId).toBe(runtime.ids.roomA);expect(payload.fieldValues['correction-city']).toBe('תל אביב');expect(payload.fieldValues['correction-neighborhood']).toBe('מרכז');expect(payload.fieldValues['correction-network']).toBe('רשת פנימית');expect(payload.fieldValues['correction-station']).toBe('עמדת בדיקה סינתטית');
    expect(Object.keys(payload.fieldValues).sort()).toEqual(['customerId','customerName','phone','treatment','location',...fields.map(f=>f.id)].sort());
    record('behavior-contract',{dependencyEmptyClearsStale:true,requiredRecomputed:true,draftRestored:true,roomSelectionPreserved:true,submissionStatus:response.status(),payload});
  });

  test('touch native picker and unchanged Settings preview',async({browser,page})=>{
    const context=await browser.newContext({viewport:{width:390,height:844},hasTouch:true,isMobile:true});const touch=await context.newPage();
    try{await setup(touch);const city=touch.getByRole('combobox',{name:'עיר',exact:true});expect(await city.evaluate(e=>e.tagName)).toBe('SELECT');await expect(city).toHaveCSS('height','44px');await city.selectOption('תל אביב');await expect(touch.getByRole('combobox',{name:'שכונה',exact:true})).toBeEnabled();await shot(touch,'touch-native-390x844');record('touch-contract',{nativeSelect:true,coarsePointer:await touch.evaluate(()=>matchMedia('(pointer: coarse)').matches),...(await dimensions(touch))});}finally{await context.close()}
    await setup(page);await navigate(page,'הגדרות מערכת');await page.getByText('שכונה',{exact:true}).first().click();await page.getByRole('button',{name:'תצוגה מקדימה',exact:true}).click();const preview=page.locator('.tfe-preview-control select[aria-label="עיר"]');await expect(preview).toBeVisible();await expect(preview).toHaveCSS('appearance','none');await preview.selectOption('תל אביב');await expect(preview).toHaveValue('תל אביב');record('settings-preview',{nativePresentationPreserved:true});
  });

  test('customer personal-number placeholder and typed value align right locally',async({page})=>{
    await setup(page);
    const input=page.getByRole('textbox',{name:'מספר אישי של הלקוח',exact:true});
    const metrics=()=>input.evaluate(e=>({textAlign:getComputedStyle(e).textAlign,placeholderAlign:getComputedStyle(e,'::placeholder').textAlign,direction:getComputedStyle(e).direction,regionDirection:getComputedStyle(e.closest('[dir="rtl"]')).direction,placeholder:e.placeholder}));
    await input.fill('');await expect(input).toHaveCSS('text-align','right');const empty=await metrics();expect(empty.placeholderAlign).toBe('right');expect(empty.regionDirection).toBe('rtl');
    const group=input.locator('..').locator('..');
    await group.screenshot({path:require('node:path').join(audit.output,'screenshots/customer-number-empty-right.png')});
    await input.fill('009901103');await expect(input).toHaveValue('009901103');await expect(input).toHaveCSS('text-align','right');const filled=await metrics();
    await group.screenshot({path:require('node:path').join(audit.output,'screenshots/customer-number-filled-right.png')});
    const neighbors=await page.getByRole('textbox',{name:/^(שם הלקוח|טלפון ליצירת קשר)$/}).evaluateAll(es=>es.map(e=>({label:e.getAttribute('aria-label'),alignment:getComputedStyle(e).textAlign,inlineStyle:e.getAttribute('style')})));
    expect(neighbors.every(e=>e.alignment==='right'&&!e.inlineStyle)).toBe(true);
    record('customer-number-alignment',{empty,filled,neighbors,syntheticValuePreserved:true});
  });
}
