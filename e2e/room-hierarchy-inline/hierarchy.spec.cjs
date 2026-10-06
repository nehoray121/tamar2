const {test,expect,login,api,runtime,record,shot,enterRoom,navigate}=require('../room-creation-field-contract/helpers.cjs');
const phase=process.env.HIERARCHY_INLINE_PHASE||'after';
const fields=[{id:'inline-city',name:'עיר',type:'select',options:['ירושלים','חיפה']},{id:'inline-text',name:'עמדת שירות',type:'text'},{id:'inline-details',name:'פרטי התקלה',type:'longtext'}].map(f=>({...f,active:true,visible:true,showInNewInquiry:true}));
async function setup(page){
  await login(page);
  const prior=await api(page,`/api/settings/rooms/${runtime.ids.roomA}`);
  expect((await api(page,`/api/settings/rooms/${runtime.ids.roomA}`,'PUT',{value:{...prior.data.value,fields,sections:[],tableFields:[],general:{...prior.data.value.general,userAssignmentEnabled:false}}},prior.data.version)).ok).toBe(true);
  await enterRoom(page); await navigate(page,'פנייה חדשה');
  await expect(page.locator('.inquiry-room-hierarchy')).toBeVisible();
}
async function geometry(page){return page.locator('.inquiry-room-card').evaluate(card=>{
  const rect=e=>{const r=e.getBoundingClientRect();return {x:r.x,y:r.y,width:r.width,height:r.height,right:r.right,bottom:r.bottom};};
  return {viewport:{width:innerWidth,height:innerHeight},header:rect(card.querySelector('.inquiry-room-card__header')),hierarchy:rect(card.querySelector('.inquiry-room-hierarchy')),
    overflow:card.scrollWidth>card.clientWidth||document.documentElement.scrollWidth>innerWidth,columns:card.querySelectorAll('.inquiry-room-fields__column').length,
    selectors:[...card.querySelectorAll('.inquiry-room-hierarchy__field')].map(field=>{
      const label=field.querySelector('label'),control=field.querySelector('button,select'),value=control.querySelector('.inquiry-room-select__label');
      const a=rect(label),b=rect(control),cs=getComputedStyle(control);
      return {label:label.textContent,labelBox:a,control:b,externalLabelHeight:Math.max(0,b.y-a.y),associated:label.control===control,
        labelFont:getComputedStyle(label).fontSize,valueFont:cs.fontSize,paddingStart:parseFloat(cs.paddingInlineStart),
        value:value?rect(value):null,ellipsis:value?getComputedStyle(value).textOverflow:cs.textOverflow};
    }),fields:[...card.querySelectorAll('.inquiry-room-fields__item')].map(e=>({id:e.dataset.fieldId,block:rect(e),control:rect(e.querySelector('input,textarea,button,select'))}))};
});}
test(`${phase}: header geometry at five viewport sizes`,async({page})=>{
  await setup(page);const measurements=[];
  for(const [width,height] of [[2048,1088],[1600,900],[1366,768],[1024,768],[390,844]]){
    await page.setViewportSize({width,height});
    await expect.poll(()=>page.locator('.inquiry-room-fields').evaluate(e=>e.children.length===Number(getComputedStyle(e).getPropertyValue('--inquiry-room-column-count')))).toBe(true);
    await page.locator('.inquiry-room-card').scrollIntoViewIfNeeded();
    const data=await geometry(page); measurements.push(data); expect(data.overflow).toBe(false);
    for(const f of data.fields)expect(f.control.height).toBe(f.id==='inline-details'?60:width<=767?44:34);
    if(phase==='after')for(const s of data.selectors){
      expect(s.externalLabelHeight).toBe(0);expect(s.associated).toBe(true);expect(s.control.height).toBe(36);
      expect(s.labelBox.y).toBeGreaterThanOrEqual(s.control.y);expect(s.labelBox.bottom).toBeLessThanOrEqual(s.control.bottom);
      expect(s.labelBox.x).toBeGreaterThanOrEqual(s.value.right+3);expect(s.value.width).toBeGreaterThan(12);
      expect(s.ellipsis).toBe('ellipsis');expect(parseFloat(s.labelFont)).toBeLessThan(parseFloat(s.valueFont));
    }
    if(width>=1366)expect(new Set(data.selectors.map(s=>s.control.y)).size).toBe(1);
    await shot(page,`${phase}-${width}x${height}`);
  }
  record(`${phase}-geometry`,{measurements});
});
if(phase==='after'){
  test('inline labels activate existing styled menus; keyboard and drafts remain intact',async({page})=>{
    await setup(page);
    const labels=['סביבה','תת-סביבה','חדר'];
    for(const label of labels){
      const box=await page.locator('.inquiry-room-hierarchy__label').filter({hasText:new RegExp(`^${label}$`)}).boundingBox();
      await page.mouse.click(box.x+box.width/2,box.y+box.height/2);
      const trigger=page.getByRole('combobox',{name:label,exact:true});await expect(trigger).toBeFocused();
      await expect(page.getByRole('listbox')).toBeVisible();await expect(page.getByRole('listbox').getByRole('option',{selected:true})).toHaveCount(1);
      await page.mouse.click(box.x+box.width/2,box.y+box.height/2);await expect(page.getByRole('listbox')).toHaveCount(0);
      await trigger.press('Space');await page.keyboard.press('Escape');await expect(trigger).toBeFocused();
    }
    await page.getByRole('combobox',{name:'סביבה',exact:true}).focus();await page.keyboard.press('Tab');await expect(page.getByRole('combobox',{name:'תת-סביבה',exact:true})).toBeFocused();
    await page.keyboard.press('Tab');const room=page.getByRole('combobox',{name:'חדר',exact:true});await expect(room).toBeFocused();await expect(room).toHaveCSS('outline-width','2px');
    const input=page.getByRole('textbox',{name:'עמדת שירות',exact:true});await input.fill('טיוטה לבדיקה');
    await expect.poll(()=>page.evaluate(id=>{const key=Object.keys(localStorage).find(k=>k.startsWith('tamar:new-inquiry-draft:')&&k.endsWith(':'+id));return key?JSON.parse(localStorage.getItem(key)).payload.fields['inline-text']:null;},runtime.ids.roomA)).toBe('טיוטה לבדיקה');
    await room.press('Space');await page.keyboard.press('Home');await page.keyboard.press('ArrowDown');await page.keyboard.press('Enter');
    await expect(room).toHaveText('Room B');await expect(page.locator('.inquiry-room-fields__item')).toHaveCount(2);
    await room.click();await page.getByRole('option',{name:'Room A',exact:true}).click();await expect(input).toHaveValue('טיוטה לבדיקה');
    await page.reload();await navigate(page,'פנייה חדשה');await expect(input).toHaveValue('טיוטה לבדיקה');
    record('behavior',{labelActivation:true,keyboard:true,selectedState:true,roomDrafts:true});
  });
  test('long hierarchy names, full option text, hover, dark mode and touch fallback',async({browser,page})=>{
    await setup(page);
    // Presentation-only response fixture: keep real IDs and production selection logic.
    const longName='סביבה ארגונית עם שם ארוך במיוחד לצורך בדיקת קריאות ומניעת חפיפה';
    await page.route('**/api/access-request-options**',async route=>{
      const response=await route.fetch(); const body=await response.json();
      const rename=value=>{if(Array.isArray(value)){value.forEach(rename);return;}if(value&&typeof value==='object'){if(value.name&&[runtime.ids.environment,runtime.ids.subEnvironment,runtime.ids.roomA].includes(value.id||value._id))value.name=longName;Object.values(value).forEach(rename);}};
      rename(body);await route.fulfill({response,json:body});
    });
    await page.reload();await navigate(page,'פנייה חדשה');
    const env=page.getByRole('combobox',{name:'סביבה',exact:true});
    await expect(env).toHaveText(longName);await env.click();
    const option=page.getByRole('option',{name:longName,exact:true});await expect(option).toBeVisible();await option.hover();
    await expect(option).toHaveAttribute('data-active','true');expect(await option.evaluate(e=>e.scrollWidth<=e.clientWidth)).toBe(true);
    await shot(page,'after-long-option');await page.keyboard.press('Escape');
    await page.getByRole('button',{name:'מעבר למצב כהה',exact:true}).click();await shot(page,'after-dark-inline');
    for(const [width,height] of [[1600,900],[1366,768],[1024,768],[390,844]]){
      await page.setViewportSize({width,height});await page.locator('.inquiry-room-card').scrollIntoViewIfNeeded();
      const data=await geometry(page);for(const s of data.selectors){expect(s.labelBox.x).toBeGreaterThanOrEqual(s.value.right+3);expect(s.externalLabelHeight).toBe(0);}
      await env.click();await expect(option).toBeVisible();expect(await option.evaluate(e=>e.scrollWidth<=e.clientWidth)).toBe(true);
      await page.keyboard.press('Escape');
    }
    const context=await browser.newContext({viewport:{width:390,height:844},hasTouch:true,isMobile:true});const touch=await context.newPage();
    try{
      await setup(touch);const room=touch.getByRole('combobox',{name:'חדר',exact:true});expect(await room.evaluate(e=>e.tagName)).toBe('SELECT');
      const data=await geometry(touch);for(const s of data.selectors){expect(s.control.height).toBe(44);expect(s.externalLabelHeight).toBe(0);expect(s.associated).toBe(true);expect(s.control.right-s.paddingStart).toBeLessThanOrEqual(s.labelBox.x-3);}
      await room.selectOption(runtime.ids.roomB);await expect(room).toHaveValue(runtime.ids.roomB);await room.selectOption(runtime.ids.roomA);
      await touch.locator('.inquiry-room-card').scrollIntoViewIfNeeded();await shot(touch,'after-touch-390x844');record('touch-geometry',data);
    }finally{await context.close();}
  });
}
