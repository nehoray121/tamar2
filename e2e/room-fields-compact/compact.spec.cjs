const { test, expect, login, api, runtime, record, shot, enterRoom, navigate } = require('../room-creation-field-contract/helpers.cjs');
const phase = process.env.ROOM_COMPACT_PHASE || 'after';
const longOption = 'מרכז השירות והתמיכה במערכות ארגוניות ובתשתיות תקשורת — אפשרות ארוכה לבדיקת קריאות מלאה';
const fields = [
  { id: 'compact-city', name: 'עיר', type: 'select', options: ['ירושלים', 'חיפה', longOption], required: true },
  { id: 'compact-details', name: 'פרטי התקלה', type: 'longtext' },
  { id: 'compact-text', name: 'עמדת שירות', type: 'text' },
  { id: 'compact-date', name: 'תאריך', type: 'date' },
  { id: 'compact-time', name: 'שעה', type: 'time' },
  { id: 'compact-number', name: 'מספר עמדה', type: 'number' },
  { id: 'compact-child', name: 'שכונה', type: 'select', options: ['מרכז'], parentId: 'compact-city', dependencyMap: { 'ירושלים': ['מרכז'], 'חיפה': [], [longOption]: ['מרכז'] }, required: true },
  { id: 'compact-check', name: 'ציוד', type: 'checkboxes', options: ['מחשב', 'מסך'] },
].map(f => ({ active: true, visible: true, showInNewInquiry: true, showInDetails: true, showInRow: true, ...f }));
async function setup(page) {
  await login(page);
  const prior = await api(page, `/api/settings/rooms/${runtime.ids.roomA}`);
  expect((await api(page, `/api/settings/rooms/${runtime.ids.roomA}`, 'PUT', { value: { ...prior.data.value, fields, sections: [], tableFields: [], general: { ...prior.data.value.general, userAssignmentEnabled: false } } }, prior.data.version)).ok).toBe(true);
  await enterRoom(page); await navigate(page, 'פנייה חדשה');
  await expect(page.getByRole('combobox', { name: 'עיר', exact: true })).toBeVisible();
}
async function geometry(page) {
  return page.locator('.inquiry-room-card').evaluate(card => {
    const rect = e => { const r = e.getBoundingClientRect(); return { x:r.x, y:r.y, width:r.width, height:r.height }; };
    return { viewport: { width:innerWidth, height:innerHeight }, columns: card.querySelectorAll('.inquiry-room-fields__column').length,
      direction: getComputedStyle(card.querySelector('.inquiry-room-fields')).direction,
      overflow: document.documentElement.scrollWidth > innerWidth || card.scrollWidth > card.clientWidth,
      fields: [...card.querySelectorAll('.inquiry-room-fields__item')].map(e => {
        const label = e.querySelector('label,legend'), control = e.querySelector('input,textarea,select,button[role="combobox"]');
        return { id:e.dataset.fieldId, block:rect(e), label:rect(label), labelSize:getComputedStyle(label).fontSize,
          associated: label.control === control, control:rect(control), gap:e.nextElementSibling ? e.nextElementSibling.getBoundingClientRect().top-e.getBoundingClientRect().bottom : null };
      }) };
  });
}
test(`${phase}: six viewport geometry and screenshots`, async ({ page }) => {
  await setup(page); const measurements=[];
  for (const [width,height] of [[2048,1088],[1920,1080],[1600,900],[1366,768],[1024,768],[390,844]]) {
    await page.setViewportSize({width,height});
    await expect.poll(() => page.locator('.inquiry-room-fields').evaluate(e => e.children.length === Number(getComputedStyle(e).getPropertyValue('--inquiry-room-column-count')))).toBe(true);
    await page.locator('.inquiry-room-card').scrollIntoViewIfNeeded();
    const data=await geometry(page); measurements.push(data);
    expect(data.overflow).toBe(false); expect(data.direction).toBe('rtl');
    if (phase === 'after') for (const f of data.fields.filter(f=>f.id!=='compact-check')) {
      expect(f.control.height).toBe(f.id==='compact-details'?60:width<=767?44:34);
      expect(f.associated).toBe(true); expect(f.labelSize).toBe('11px');
      if(f.gap!==null) expect(f.gap).toBe(8);
    }
    await shot(page, `${phase}-${width}x${height}`);
    if (phase === 'after') {
      const columns=await page.locator('.inquiry-room-fields__column').evaluateAll(es=>es.map(e=>({x:e.getBoundingClientRect().x,ids:[...e.children].map(c=>c.dataset.fieldId)})));
      expect(columns.flatMap(c=>c.ids)).toEqual(['treatmentMode','location',...fields.map(f=>f.id)]);
      for(let i=1;i<columns.length;i++) expect(columns[i].x).toBeLessThan(columns[i-1].x);
      const input=page.locator('[data-field-id="treatmentMode"] input');
      await input.focus(); await input.fill('ערך בדיקה'); await expect(input).toHaveCSS('outline-width','2px');
      await expect(page.locator('[data-field-id="treatmentMode"] label')).toBeVisible();
      await page.keyboard.press('Tab'); await expect(page.locator('[data-field-id="location"] input')).toBeFocused();
      expect((await geometry(page)).fields.map(f=>f.block.height)).toEqual(data.fields.map(f=>f.block.height));
      await input.fill('');
      const city=page.getByRole('combobox',{name:'עיר',exact:true}); await city.click();
      const menu=await page.getByRole('listbox').boundingBox();
      expect(menu.x).toBeGreaterThanOrEqual(0); expect(menu.x+menu.width).toBeLessThanOrEqual(width);
      expect(menu.y).toBeGreaterThanOrEqual(0); expect(menu.y+menu.height).toBeLessThanOrEqual(height);
      await page.keyboard.press('Escape');
      const otherColumns=await page.locator('.inquiry-room-fields__column').evaluateAll(es=>es.slice(1).map(e=>e.getBoundingClientRect().height));
      await page.locator('[data-field-id="treatmentMode"]').evaluate(e=>{const p=document.createElement('p');p.dataset.compactError='true';p.textContent='יש להזין ערך תקין';e.append(p);});
      expect(await page.locator('.inquiry-room-fields__column').evaluateAll(es=>es.slice(1).map(e=>e.getBoundingClientRect().height))).toEqual(otherColumns);
      await page.locator('[data-compact-error]').evaluate(e=>e.remove());
    }
  }
  record(`${phase}-geometry`, { measurements });
});
module.exports = { setup, geometry };

if (phase === 'after') {
  test('labels, focus, Tab, dropdown, resize and local error isolation', async ({ page }) => {
    await setup(page);
    const city=page.getByRole('combobox',{name:'עיר',exact:true});
    const first=page.locator('[data-field-id="treatmentMode"] input');
    await page.getByText('אופן טיפול בפנייה',{exact:true}).click(); await expect(first).toBeFocused();
    await first.fill('טיפול לדוגמה');
    await page.keyboard.press('Tab'); await expect(page.locator('[data-field-id="location"] input')).toBeFocused();
    await page.keyboard.press('Tab'); await expect(city).toBeFocused();
    const before=await geometry(page);
    await city.press('Space'); await page.keyboard.press('End');
    const option=page.getByRole('option',{name:longOption,exact:true});
    await expect(option).toHaveAttribute('data-active','true');
    expect(await option.evaluate(e=>e.scrollWidth<=e.clientWidth)).toBe(true);
    await shot(page,'after-dropdown-long-focus');
    await page.keyboard.press('Enter'); await expect(city).toHaveText(longOption);
    await expect(city).toBeFocused(); await expect(city).toHaveCSS('outline-width','2px');
    await city.click(); await expect(option).toHaveAttribute('aria-selected','true');
    await page.keyboard.press('Escape'); await expect(city).toBeFocused();
    await page.keyboard.press('Tab'); await expect(page.locator('[data-field-id="compact-details"] textarea')).toBeFocused();
    const after=await geometry(page); expect(after.fields.map(f=>f.block.height)).toEqual(before.fields.map(f=>f.block.height));
    await expect(page.locator('[data-field-id="compact-city"] label')).toBeVisible();
    await page.getByRole('checkbox',{name:'מחשב',exact:true}).check();
    await expect(page.getByRole('checkbox',{name:'מחשב',exact:true})).toBeChecked();
    const textarea=page.locator('[data-field-id="compact-details"] textarea');
    await textarea.fill('שורת תיאור ראשונה\nשורת תיאור שנייה');
    await expect(textarea).toHaveCSS('resize','both');
    const siblingsBefore=(await geometry(page)).fields.filter(f=>!['treatmentMode','location','compact-city','compact-details'].includes(f.id));
    // Exercise Chrome's real RTL resize handle; only this column may grow.
    const box=await textarea.boundingBox();
    await page.mouse.move(box.x+4,box.y+box.height-4); await page.mouse.down();
    await page.mouse.move(box.x-80,box.y+box.height+70,{steps:12}); await page.mouse.up();
    const resized=await textarea.boundingBox(); expect(resized.height).toBeGreaterThan(60);
    expect(resized.width).toBeLessThanOrEqual((await textarea.locator('..').boundingBox()).width+1);
    expect((await geometry(page)).fields.filter(f=>siblingsBefore.some(s=>s.id===f.id)).map(f=>f.block)).toEqual(siblingsBefore.map(f=>f.block));
    // The form reports validation globally. This local error fixture verifies
    // the requested layout contract without changing production validation.
    await page.locator('[data-field-id="treatmentMode"]').evaluate(e=>{
      const message=document.createElement('p'); message.id='compact-error'; message.setAttribute('role','alert');
      message.textContent='שדה חובה — יש להזין ערך תקין'; e.append(message);
      e.querySelector('input').setAttribute('aria-invalid','true'); e.querySelector('input').setAttribute('aria-describedby',message.id);
    });
    const errorState=await geometry(page);
    expect(errorState.fields.filter(f=>siblingsBefore.some(s=>s.id===f.id)).map(f=>f.block)).toEqual(siblingsBefore.map(f=>f.block));
    expect(errorState.fields[0].block.height).toBeGreaterThan(before.fields[0].block.height);
    await shot(page,'after-local-error-and-resize');
    record('interaction-contract',{labels:true,tabOrder:true,focusWithoutJump:true,longOptions:true,checkbox:true,resized,localErrorFixture:true,independentColumns:true});
    await page.getByRole('button',{name:'מעבר למצב כהה',exact:true}).click();
    await shot(page,'after-dark-filled');
  });

  test('dependency, room drafts and submission payload',async({page})=>{
    await setup(page);
    const choose=async(label,value)=>{await page.getByRole('combobox',{name:label,exact:true}).click();await page.getByRole('option',{name:value,exact:true}).click();};
    const child=page.getByRole('combobox',{name:'שכונה',exact:true}); await expect(child).toBeDisabled();
    await choose('עיר','ירושלים'); await choose('שכונה','מרכז');
    await choose('עיר','חיפה'); await expect(child).toBeDisabled(); await expect(child).toHaveAttribute('aria-required','false');
    await choose('עיר','ירושלים'); await expect(child).not.toHaveText('מרכז'); await choose('שכונה','מרכז');
    const station=page.getByRole('textbox',{name:'עמדת שירות',exact:true}); await station.fill('עמדה לדוגמה');
    await expect.poll(()=>page.evaluate(id=>{const key=Object.keys(localStorage).find(k=>k.startsWith('tamar:new-inquiry-draft:')&&k.endsWith(':'+id));return key?JSON.parse(localStorage.getItem(key)).payload.fields['compact-text']:null;},runtime.ids.roomA)).toBe('עמדה לדוגמה');
    await choose('חדר','Room B'); await expect(page.locator('.inquiry-room-fields__item')).toHaveCount(2);
    await choose('חדר','Room A'); await expect(station).toHaveValue('עמדה לדוגמה');
    await page.reload(); await navigate(page,'פנייה חדשה'); await expect(station).toHaveValue('עמדה לדוגמה');
    await page.getByRole('textbox',{name:'מספר אישי של הלקוח',exact:true}).fill('990000111');
    await page.getByRole('textbox',{name:'שם הלקוח',exact:true}).fill('Synthetic compact customer');
    await page.getByRole('textbox',{name:'טלפון ליצירת קשר',exact:true}).fill('0500000000');
    await page.getByPlaceholder('לדוגמה: תיאור הפנייה, דרך פתרון...', {exact:true}).fill('Synthetic compact inquiry');
    const pending=page.waitForResponse(r=>r.request().method()==='POST'&&new URL(r.url()).pathname==='/api/tickets');
    page.once('dialog',d=>d.accept()); await page.getByRole('button',{name:'פרסם פנייה',exact:true}).click();
    const response=await pending; expect(response.status()).toBe(201);
    const payload=response.request().postDataJSON(); expect(payload.fieldValues['compact-text']).toBe('עמדה לדוגמה');
    expect(payload.fieldValues['compact-child']).toBe('מרכז'); expect(payload.roomId).toBe(runtime.ids.roomA);
    expect(Object.keys(payload.fieldValues).sort()).toEqual(['customerId','customerName','phone','treatment','location',...fields.map(f=>f.id)].sort());
    record('behavior-contract',{dependencies:true,drafts:true,noFakeFields:true,submissionStatus:response.status(),payload});
  });

  test('coarse pointer native select, label activation and touch targets',async({browser})=>{
    const context=await browser.newContext({viewport:{width:390,height:844},hasTouch:true,isMobile:true}); const page=await context.newPage();
    try {
      await setup(page);
      const city=page.getByRole('combobox',{name:'עיר',exact:true}); expect(await city.evaluate(e=>e.tagName)).toBe('SELECT');
      await city.selectOption('ירושלים'); await expect(city).toHaveValue('ירושלים'); await expect(city).toHaveCSS('height','44px');
      await expect(page.getByRole('combobox',{name:'שכונה',exact:true})).toBeEnabled();
      const labels=await page.locator('[data-field-type="checkboxes"] label').evaluateAll(es=>es.map(e=>({height:e.getBoundingClientRect().height,associated:!!e.control})));
      expect(labels.every(l=>l.height>=44&&l.associated)).toBe(true);
      await city.scrollIntoViewIfNeeded(); await shot(page,'after-touch-390x844');
      record('touch-contract',{...(await geometry(page)),labels});
    } finally {await context.close();}
  });
}
