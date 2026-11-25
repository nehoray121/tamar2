const fs = require('node:fs');
const path = require('node:path');
const { test, expect } = require('@playwright/test');
const { runtime, output } = require('../dashboard-settings-repair/browser-helpers.cjs');
const run = runtime();
if (run.origin !== 'http://127.0.0.1:39423') throw Error('Disposable UI QA runtime required');
const endpoint = '/settings/rooms/' + run.rooms[0].id;
const nativeIds = ['priority','customerId','customerName','phone','description'];
const closedOrTransfer = new Set(['closedBy','closingDate','closureSummary','reopenedBy','reopenedAt','initiatedBy','sourceRoomId','destinationRoomId','acceptedBy','transferStatus']);
const systemIds = [...nativeIds,'treatment','ticketNumber','subject','status','createdBy','openDate','updatedAt','currentRoomId','originalRoomId','environmentId','subEnvironmentId','systemId','activeAssignees',...closedOrTransfer];
const lockedVisibility = new Set([...nativeIds,'treatment']);
const personalNumber = actor => JSON.parse(Buffer.from(run.actors[actor].token.split('.')[1], 'base64url')).personal_number;
async function open(browser, actor, theme) {
  const context = await browser.newContext({ viewport: { width: 1560, height: 1000 }, locale: 'he-IL' });
  await context.addInitScript(({ personalNumber, theme }) => {
    const profile = { load() {}, executeQueryAsync(done) { queueMicrotask(done); }, get_url: () => location.origin };
    window.SP = {
      ClientContext: { get_current: () => profile },
      UserProfiles: { PeopleManager: function () {
        this.getMyProperties = () => ({ get_userProfileProperties: () => ({ UserName: personalNumber }) });
      } }
    };
    localStorage.setItem('tamar-theme-preference', theme);
  }, { personalNumber: personalNumber(actor), theme });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(run.origin + '/?roomId=' + run.rooms[0].id);
  await expect(page.locator('.dashboard-page-v4b')).toBeVisible({ timeout: 30000 });
  return { page, context, errors };
}
async function api(method = 'GET', value, version) {
  const response = await fetch(run.api + '/api' + endpoint, { method, headers: {
    'X-Tamar-Personal-Number': personalNumber('room'), 'Content-Type':'application/json',
    ...(version === undefined ? {} : {'If-Match':String(version)}),
  }, ...(value ? {body:JSON.stringify({value})} : {}) });
  const result = await response.json();
  if (!response.ok) throw Error(JSON.stringify(result));
  return result.data;
}
async function seed() {
  const current = await api();
  const custom = current.value.fields.find(f => f.id === 'persisted-new-name');
  const saved = await api('PUT', {...current.value, fields:[custom], sections:[{id:'room-layout',title:'שדות חדר',fields:[{id:custom.id,visible:true,width:'חצי רוחב'}]}]},current.version);
  if (saved.value.inquiryDetailSections) {
    await api('PUT', {...saved.value, inquiryDetailSections:saved.value.sections}, saved.version);
  }
}
async function saved(predicate) { await expect.poll(async () => predicate((await api()).value)).toBe(true); }
async function stable(page) {
  await page.evaluate(async () => {
    await document.fonts.ready;
    await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
    await Promise.all(document.getAnimations().filter(a => a.effect?.getTiming().iterations !== Infinity).map(a=>a.finished.catch(()=>{})));
  });
}
async function shot(page,name) { await stable(page); await page.screenshot({path:path.join(output,name+'.png')}); }
async function nav(page,name) { await page.getByRole('button',{name,exact:true}).click(); }
async function display(page) {
  await nav(page,'הגדרות מערכת'); await nav(page,'הגדרות תצוגה');
  await expect(page.getByTestId('live-display-preview')).toBeVisible();
}
async function layout(root) {
  return root.locator('[data-inquiry-section]').evaluateAll(sections=>sections.map(s=>({
    id:s.dataset.inquirySection,
    title:s.querySelector('input[aria-label="שם קבוצת שדות"]')?.value ?? s.querySelector('h3')?.textContent,
    fields:[...s.querySelectorAll('[data-inquiry-field]')].map(f=>({id:f.dataset.inquiryField,width:f.dataset.inquiryWidth,span:f.dataset.gridSpan})),
  })).filter(s=>s.fields.length));
}
async function geometry(page) {
  await stable(page);
  return page.evaluate(()=>{
    const box = el=>{const r=el.getBoundingClientRect();return {x:r.x,y:r.y,width:r.width,height:r.height,right:r.right,bottom:r.bottom,clientWidth:el.clientWidth,scrollWidth:el.scrollWidth};};
    return { viewport:{width:innerWidth,height:innerHeight,scale:visualViewport.scale,dpr:devicePixelRatio},
      document:box(document.documentElement),preview:box(document.querySelector('.tamar-live-preview')),editor:box(document.querySelector('.tamar-display-editor')),
      fields:[...document.querySelectorAll('.tamar-display-editor [data-inquiry-field]')].map(el=>({id:el.dataset.inquiryField,...box(el),
        content:box(el.querySelector('[data-inquiry-field-content]')),controls:[...el.querySelectorAll('button')].map(box)})),
    };
  });
}
async function protectedDefaults(editor,preview) {
  for(const id of ['customerEmail','location']) {
    await expect(editor.getByTestId('layout-field-'+id)).toHaveCount(0);
    await expect(preview.locator('[data-inquiry-field="'+id+'"]')).toHaveCount(0);
  }
  for (const id of systemIds) {
    const field=editor.getByTestId('layout-field-'+id);
    await expect(field).toHaveCount(1);
    await expect(field.getByText('שדה מערכת',{exact:true})).toHaveCount(1);
    await expect(field.getByRole('button',{name:/^גרירת/})).toBeEnabled();
    await expect(field.getByRole('button',{name:/^גרירת/})).toHaveAttribute('draggable','true');
    if (lockedVisibility.has(id)) await expect(field.getByTitle('הסתרה בתצוגת משתמש',{exact:true})).toHaveCount(0);
    await expect(field.getByTitle('הסרה מהתצוגה בלבד',{exact:true})).toHaveCount(0);
    await expect(preview.locator('[data-inquiry-field="'+id+'"]')).toHaveCount(1);
    await expect(field.getByTestId('layout-width-'+id+'-12')).toBeEnabled();
  }
  await expect(editor.getByTestId('layout-width-description-6')).toBeDisabled();
}

for (const theme of ['dark','light']) {
  test('60/40 RTL, protected native editing, save/reload and actual ticket: '+theme,async ({browser})=>{
    await seed();
    const before = (await api()).value;
    const {page,context,errors}=await open(browser,'room',theme);
    try {
      await page.setViewportSize({width:1600,height:1000}); await display(page);
      const preview=page.getByTestId('live-display-preview'),editor=page.locator('.tamar-display-editor');
      const initial=await geometry(page);
      expect(initial.viewport).toEqual({width:1600,height:1000,scale:1,dpr:1});
      expect(initial.preview.x).toBeGreaterThan(initial.editor.right);
      expect(initial.preview.width/(initial.preview.width+initial.editor.width)).toBeCloseTo(.6,2);
      await protectedDefaults(editor,preview);
      expect(await layout(preview)).toEqual(await layout(editor));
      await expect(editor.locator('[data-inquiry-section="fixed-critical"]').getByRole('button',{name:'מחיקת קבוצת שדות',exact:true})).toBeDisabled();

      // Native fields retain keyboard reorder, width selection and real drag/drop across groups.
      await editor.getByTestId('layout-field-customerId').getByRole('button',{name:/^גרירת/}).press('ArrowUp');
      await expect(preview.locator('[data-inquiry-section="fixed-critical"] [data-inquiry-field]').first()).toHaveAttribute('data-inquiry-field','customerId');
      await editor.getByTestId('layout-width-customerId-12').click();
      await expect(preview.locator('[data-inquiry-field="customerId"]')).toHaveAttribute('data-grid-span','12');
      for(const id of ['fixed-details','fixed-description']) await editor.locator('[data-inquiry-section="'+id+'"]').getByTitle('כיווץ או הרחבה',{exact:true}).click();
      await saved(value=>value.inquiryDetailSections?.some(s=>s.fields.some(f=>f.id==='customerId'&&f.width==='רוחב מלא')));
      await stable(page);
      await page.evaluate(()=>{
        window.__layoutDragEvents=[];
        for(const type of ['dragstart','drop','dragend']) document.addEventListener(type,event=>window.__layoutDragEvents.push({type,field:event.target.closest('[data-inquiry-field]')?.dataset.inquiryField,section:event.target.closest('[data-inquiry-section]')?.dataset.inquirySection,types:[...event.dataTransfer.types]}),true);
      });
      await editor.getByTestId('layout-field-phone').getByRole('button',{name:/^גרירת/}).dragTo(editor.locator('[data-inquiry-section="room-layout"] > header'));
      fs.writeFileSync(path.join(output,'drag-'+theme+'.json'),JSON.stringify(await page.evaluate(()=>window.__layoutDragEvents),null,2));
      await expect(preview.locator('[data-inquiry-section="room-layout"] [data-inquiry-field="phone"]')).toHaveCount(1);
      for(const id of ['fixed-details','fixed-description']) await editor.locator('[data-inquiry-section="'+id+'"]').getByTitle('כיווץ או הרחבה',{exact:true}).click();
      await expect(editor.locator('[data-inquiry-section="room-layout"]').getByRole('button',{name:'מחיקת קבוצת שדות',exact:true})).toBeDisabled();
      await editor.getByTestId('layout-width-phone-4').click();
      await expect(preview.locator('[data-inquiry-field="phone"]')).toHaveAttribute('data-grid-span','4');
      await editor.locator('[data-inquiry-section="room-layout"]').getByRole('textbox',{name:'שם קבוצת שדות',exact:true}).fill('שדות חדר ויצירת קשר');
      // The dedicated layout can change custom and optional system cards.
      const custom=editor.getByTestId('layout-field-persisted-new-name');
      await custom.getByTitle('הסתרה בתצוגת משתמש',{exact:true}).click();
      await expect(preview.locator('[data-inquiry-field="persisted-new-name"]')).toHaveCount(0);
      await custom.getByTitle('הצגה בתצוגת משתמש',{exact:true}).click();
      const detailLabel = 'נושא בתצוגת הפרטים';
      await editor.getByTestId('layout-field-subject').getByRole('textbox').first().fill(detailLabel);
      await editor.getByTestId('layout-field-openDate').getByTitle('הסתרה בתצוגת משתמש',{exact:true}).click();
      await expect(preview.locator('[data-inquiry-field="openDate"]')).toHaveCount(0);
      await saved(value=>value.inquiryDetailSections?.some(s=>s.id==='room-layout'&&s.title==='שדות חדר ויצירת קשר'&&s.fields.some(f=>f.id==='phone'&&f.width==='שליש רוחב')&&s.fields.some(f=>f.id==='persisted-new-name'&&f.visible)));
      await saved(value=>value.inquiryDetailSections?.flatMap(s=>s.fields).some(f=>f.id==='openDate'&&!f.visible));
      const after = (await api()).value;
      for (const key of ['fields','sections','tableFields','tableColumnSettings','general','dashboardKpiIds']) expect(after[key]).toEqual(before[key]);
      await expect(page.getByText('השינויים נשמרו באופן אוטומטי',{exact:true})).toBeVisible();
      const desired=await layout(preview);

      await page.reload(); await display(page);
      await protectedDefaults(editor,preview);
      expect(await layout(preview)).toEqual(desired);
      await editor.getByRole('textbox',{name:'שם קבוצת שדות',exact:true}).first().scrollIntoViewIfNeeded();
      await shot(page,'configuration-'+theme+'-1600x1000');
      await page.setViewportSize({width:1920,height:1440});
      await page.locator('.tamar-display-workspace').getByRole('heading',{name:'עריכת תצורת פנייה',exact:true}).scrollIntoViewIfNeeded();
      const wide=await geometry(page);
      expect(wide.preview.width/(wide.preview.width+wide.editor.width)).toBeCloseTo(.6,2);
      expect(wide.editor.bottom).toBeLessThanOrEqual(wide.viewport.height);
      await shot(page,'configuration-'+theme+'-1920x1440');
      fs.writeFileSync(path.join(output,'configuration-'+theme+'-evidence.json'),JSON.stringify({initial,wide,savedLayout:desired},null,2));

      await page.setViewportSize({width:1600,height:1000});
      await nav(page,'דשבורד');
      await page.getByRole('button',{name:'פתח פירוט עבור פניות פתוחות',exact:true}).click();
      await page.locator('.dashboard-modal-inquiry-row-v4b').first().click();
      const modal=page.getByTestId('ticket-details-modal'); await expect(modal).toBeVisible();
      const actual = desired.map(section => ({ ...section, fields: section.fields.filter(f => !closedOrTransfer.has(f.id)) })).filter(section => section.fields.length);
      await expect.poll(()=>layout(modal)).toEqual(actual);
      await expect(modal.locator('[data-inquiry-field-content="subject"] dt')).toHaveText(detailLabel);
      for(const id of ['customerEmail','location']) await expect(modal.locator('[data-inquiry-field="'+id+'"]')).toHaveCount(0);
      for (const id of ['phone','customerName']) {
        await expect(modal.locator('[data-inquiry-field-content="'+id+'"] dd')).toHaveText('—');
      }
      await expect(modal.locator('[data-inquiry-field-content="persisted-new-name"] dd')).toContainText('ערך שמור');
      await shot(page,'actual-ticket-'+theme+'-1600x1000');
      const edit = modal.getByRole('button', { name: 'עריכת פנייה', exact: true });
      await edit.click();
      await expect(modal.locator('[data-inquiry-field="subject"]')).toHaveCount(0);
      await expect(modal.locator('[data-inquiry-field="phone"]')).toHaveAttribute('data-grid-span','6');
      expect(errors).toEqual([]);
    } finally {await context.close();}
  });

  test('responsive layout and readable controls without horizontal overflow: '+theme,async ({browser})=>{
    const {page,context,errors}=await open(browser,'room',theme);
    const evidence=[];
    try {
      await display(page);
      for(const [width,height] of [[1366,900],[1100,900],[780,900],[390,844]]) {
        await page.setViewportSize({width,height});
        const g=await geometry(page); evidence.push(g);
        expect(g.viewport).toMatchObject({width,height,scale:1,dpr:1});
        expect(g.document.scrollWidth).toBeLessThanOrEqual(g.document.clientWidth+1);
        expect(g.editor.scrollWidth).toBeLessThanOrEqual(g.editor.clientWidth+1);
        expect(g.preview.scrollWidth).toBeLessThanOrEqual(g.preview.clientWidth+1);
        if(width>1200) expect(g.preview.width/(g.preview.width+g.editor.width)).toBeCloseTo(.6,2);
        else { expect(g.editor.y).toBeGreaterThanOrEqual(g.preview.bottom); expect(g.editor.width).toBeCloseTo(g.preview.width,0); }
        for(const f of g.fields) for(const c of f.controls) {
          expect(c.x,`${width} ${f.id} control left`).toBeGreaterThanOrEqual(f.x-1);
          expect(c.right,`${width} ${f.id} control right`).toBeLessThanOrEqual(f.right+1);
          expect(c.bottom,`${width} ${f.id} controls above content`).toBeLessThanOrEqual(f.content.y+1);
        }
        await page.locator('.tamar-display-workspace').getByRole('heading',{name:'עריכת תצורת פנייה',exact:true}).scrollIntoViewIfNeeded();
        await shot(page,`responsive-${theme}-${width}x${height}`);
        await page.getByTestId('layout-width-description-12').scrollIntoViewIfNeeded();
        await expect(page.getByTestId('layout-width-description-12')).toBeInViewport();
      }
      expect(errors).toEqual([]);
    } finally {fs.writeFileSync(path.join(output,'responsive-'+theme+'-geometry.json'),JSON.stringify(evidence,null,2));await context.close();}
  });
}

test('server save boundary restores missing native references, unhides and deduplicates them',async()=>{
  const current=await api();
  const damaged={...current.value,sections:[{id:'kept',title:'קבוצה שמורה',fields:[{id:'customerId',visible:false,width:'שליש רוחב'},{id:'customerId',visible:true,width:'רוחב מלא'}]}]};
  await api('PUT',damaged,current.version);
  const stored=(await api()).value,refs=stored.sections.flatMap(s=>s.fields);
  expect(nativeIds.every(id=>refs.filter(f=>f.id===id).length===1)).toBe(true);
  expect(refs.filter(f=>nativeIds.includes(f.id)).every(f=>f.visible)).toBe(true);
  expect(stored.sections.find(s=>s.id==='kept')).toEqual({id:'kept',title:'קבוצה שמורה',fields:[{id:'customerId',visible:true,width:'שליש רוחב'}]});
});

test('the room API enforces detail visibility, version and write permissions', async () => {
  const current = await api();
  async function write(actor, sections, version = current.version) {
    return fetch(run.api + '/api' + endpoint, { method:'PUT', headers: {
      'X-Tamar-Personal-Number':personalNumber(actor), 'Content-Type':'application/json', 'If-Match':String(version)
    }, body:JSON.stringify({ value:{ inquiryDetailSections:sections } }) });
  }
  const locked = [{ id:'read', title:'Read', fields:[{ id:'treatment', width:'חצי רוחב', visible:false }] }];
  expect((await write('room', locked)).status).toBe(400);
  expect((await write('user', [])).status).toBe(403);
  expect((await write('otherRoom', [])).status).toBe(403);
  expect((await write('room', [], current.version - 1)).status).toBe(409);
  expect((await api()).version).toBe(current.version);
});

test('room and environment switches never reuse foreign field definitions or create definitions on settings visit',async({browser})=>{
  await seed();
  // A different environment has its own genuinely configured fields.
  const otherEndpoint='/settings/rooms/'+run.rooms[2].id;
  const request=async(method='GET',value,version)=>{
    const response=await fetch(run.api+'/api'+otherEndpoint,{method,headers:{'X-Tamar-Personal-Number':personalNumber('otherEnvironment'),'Content-Type':'application/json',...(version===undefined?{}:{'If-Match':String(version)})},...(value?{body:JSON.stringify({value})}:{})});
    const result=await response.json();if(!response.ok)throw Error(JSON.stringify(result));return result.data;
  };
  const original=await request();
  const definitions=['location','treatment'].map(id=>({id,name:id==='location'?'מיקום מוגדר בחדר האחר':'טיפול מוגדר בחדר האחר',type:'text',active:true,visible:true,showInDetails:true,showInNewInquiry:true,required:false,group:'room'}));
  await request('PUT',{...original.value,fields:definitions,sections:[{id:'configured',title:'שדות החדר האחר',fields:definitions.map(f=>({id:f.id,visible:true,width:'חצי רוחב'}))}]},original.version);
  const beforeMain=await api(),beforeOther=await request();
  const {page,context}=await open(browser,'environment','dark');
  try {
    await display(page);
    await protectedDefaults(page.locator('.tamar-display-editor'),page.getByTestId('live-display-preview'));
    await page.goto(run.origin+'/?roomId='+run.rooms[2].id);
    await expect(page.locator('.dashboard-page-v4b')).toBeVisible();
    // This actor has ordinary access in the other environment, so inspect real ticket details.
    await page.getByRole('button',{name:'פתח פירוט עבור פניות פתוחות',exact:true}).click();
    await page.locator('.dashboard-modal-inquiry-row-v4b').first().click();
    const modal=page.getByTestId('ticket-details-modal');await expect(modal).toBeVisible();
    for(const id of ['location','treatment']) await expect(modal.locator('[data-inquiry-field="'+id+'"]')).toHaveCount(1);
    await expect(modal.locator('[data-inquiry-field-content="subject"] dt')).toHaveText('נושא');
    await expect(modal.locator('[data-inquiry-field-content="persisted-new-name"] dt')).toHaveText('persisted-new-name');
    await expect(modal.locator('[data-inquiry-field="customerEmail"]')).toHaveCount(0);
    await page.goto(run.origin+'/?roomId='+run.rooms[0].id);await expect(page.locator('.dashboard-page-v4b')).toBeVisible();
    await display(page);await page.reload();await display(page);
    await protectedDefaults(page.locator('.tamar-display-editor'),page.getByTestId('live-display-preview'));
    await expect(page.getByTestId('live-display-preview').locator('[data-inquiry-field="persisted-new-name"]')).toHaveCount(1);
    expect((await api()).value.fields).toEqual(beforeMain.value.fields);
    expect((await api()).version).toBe(beforeMain.version);
    expect((await request()).value.fields).toEqual(beforeOther.value.fields);
    expect((await request()).version).toBe(beforeOther.version);
  } finally {await context.close();}
});
