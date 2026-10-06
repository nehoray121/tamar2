const {test,expect}=require('../room-creation-field-contract/helpers.cjs');
const {login,api,runtime,enterRoom,navigate}=require('../room-creation-field-contract/helpers.cjs');
const fs=require('node:fs'),path=require('node:path');
const run=JSON.parse(fs.readFileSync(process.env.TAMAR_E2E_RUN_POINTER || path.join(__dirname,'active-run.json'))),stage=process.env.SETTINGS_REPAIR_STAGE||'after';
fs.mkdirSync(path.join(run.output,'screenshots'),{recursive:true});fs.mkdirSync(path.join(run.output,'assertions'),{recursive:true});
const record=(name,value)=>fs.writeFileSync(path.join(run.output,'assertions',name+'.json'),JSON.stringify(value,null,2));
const shot=(page,name)=>page.screenshot({path:path.join(run.output,'screenshots',name+'.png')});
const fields=[
  {id:'repair-parent',name:'סוג פנייה לבדיקה',type:'select',options:['א','ב','ג','ד','ה','ו','ז'],required:true},
  {id:'repair-child',name:'אזור לטיפול',type:'select',options:['מרכז','צפון','דרום'],parentId:'repair-parent',dependencyMap:{'א':['מרכז'],'ב':['צפון'],'ג':[],'ד':[],'ה':[],'ו':[],'ז':[]}},
  {id:'repair-other',name:'שדה נפרד לבדיקה',type:'text'},
].map(field=>({active:true,visible:true,showInNewInquiry:true,showInDetails:true,showInRow:true,locked:false,required:false,
  group:'room',scope:'system',width:'חצי רוחב',helpText:'',options:[],dependencyMap:{},linkConfig:{},
  typeLabel:field.type==='select'?'בחירה':'טקסט קצר',
  placeholder:field.type==='select'?'בחירת אפשרות אחת מתוך רשימה.':'שדה להזנת תשובה קצרה.',...field}));
const editor=page=>page.locator('.tamar-central-field-editor');
const save=page=>editor(page).getByRole('button',{name:'שמירה',exact:true});
const choose=(page,name)=>page.locator('.tamar-settings-fields-grid-v4ao > div').first().getByText(name,{exact:true}).click();
const template=(page,name)=>page.locator('.tamar-settings-fields-grid-v4ao > div').last().getByRole('button',{name:new RegExp(`^${name} `)});
const persisted=async page=>(await api(page,`/api/settings/rooms/${runtime.ids.roomA}`)).data;
async function setup(page){
  await login(page);const prior=await persisted(page);
  expect((await api(page,`/api/settings/rooms/${runtime.ids.roomA}`,'PUT',{value:{...prior.value,fields,sections:[],tableFields:[],general:{...prior.value.general,userAssignmentEnabled:false}}},prior.version)).ok).toBe(true);
  await enterRoom(page);await navigate(page,'הגדרות מערכת');await expect(page.locator('.tamar-settings-editor-empty-v1')).toBeVisible();
  return persisted(page);
}
test('same parent selection preserves the existing mapping',async({page})=>{
  const before=await setup(page);await choose(page,'אזור לטיפול');
  const mapping=editor(page).getByRole('group',{name:'אפשרויות למיפוי'});
  await expect(mapping.getByRole('checkbox',{name:'מרכז',exact:true})).toBeChecked();
  await editor(page).locator('.tfe-parent-field select').selectOption('repair-parent');
  const retained=await mapping.getByRole('checkbox',{name:'מרכז',exact:true}).isChecked();
  record(`same-parent-${stage}`,{retained,persistedUnchanged:JSON.stringify((await persisted(page)).value.fields)===JSON.stringify(before.value.fields)});await shot(page,`same-parent-${stage}`);
  expect(retained).toBe(true);await expect(save(page)).toBeDisabled();
});
if(stage==='after'){
  test('initial selection, explicit save, create mode and unsaved template guard',async({page})=>{
    const before=await setup(page),writes=[];page.on('request',r=>{if(r.method()==='PUT'&&new URL(r.url()).pathname.includes('/api/settings/rooms/'))writes.push(r.postDataJSON())});
    await expect(page.getByText('בחר תבנית',{exact:true})).toBeVisible();await expect(editor(page)).toHaveCount(0);await expect(page.locator('.tfe-footer')).toHaveCount(0);await shot(page,'01-initial-empty');
    await choose(page,'שדה נפרד לבדיקה');await expect(editor(page)).toHaveAttribute('data-field-id','repair-other');await expect(save(page)).toBeDisabled();expect(writes).toHaveLength(0);
    await editor(page).getByLabel('שם השדה',{exact:true}).fill('שדה מעודכן לבדיקה');await expect(save(page)).toBeEnabled();expect((await persisted(page)).value.fields).toEqual(before.value.fields);
    await template(page,'תאריך').click();await expect(page.getByRole('dialog')).toBeVisible();expect(writes).toHaveLength(0);await shot(page,'02-unsaved-draft-guard');await page.getByRole('dialog').getByRole('button',{name:'המשך עריכה',exact:true}).click();
    const saved=page.waitForResponse(r=>r.request().method()==='PUT'&&new URL(r.url()).pathname.includes('/api/settings/rooms/'));await save(page).click();expect((await saved).status()).toBe(200);await expect(save(page)).toBeDisabled();expect(writes).toHaveLength(1);expect((await persisted(page)).value.fields.find(f=>f.id==='repair-other').name).toBe('שדה מעודכן לבדיקה');
    const stableId=await editor(page).getAttribute('data-field-id');await shot(page,'03-existing-saved');
    await template(page,'טקסט קצר').click();await expect(editor(page)).toHaveAttribute('data-editor-mode','create');await expect(editor(page).getByRole('button',{name:'ביטול יצירת שדה',exact:true})).toBeVisible();await expect(page.locator('[data-template-type][aria-pressed="true"]')).toHaveCount(1);expect(writes).toHaveLength(1);expect((await persisted(page)).value.fields).toHaveLength(before.value.fields.length);await shot(page,'04-create-mode');
    await editor(page).getByRole('button',{name:'ביטול יצירת שדה',exact:true}).click();await expect(page.locator('.tamar-settings-editor-empty-v1')).toBeVisible();expect(writes).toHaveLength(1);
    record('editor-states',{initialNoSelection:true,explicitSaveWrites:1,stableExistingId:stableId,newTemplateNoWrite:true,cancelCreatesNoField:true,guardPreservedDraft:true});
  });
  test('room switch clears selection and delete preserves unrelated fields',async({page})=>{
    const before=await setup(page);await choose(page,'שדה נפרד לבדיקה');
    await page.getByRole('button',{name:'חזרה לבחירת חדרים',exact:true}).click();
    const room=page.locator('article').filter({has:page.getByRole('heading',{name:'Room B',exact:true})});await room.getByRole('button',{name:'פתח חדר',exact:true}).click();await navigate(page,'הגדרות מערכת');await expect(page.locator('.tamar-settings-editor-empty-v1')).toBeVisible();expect((await persisted(page)).value.fields).toEqual(before.value.fields);await shot(page,'05-room-switch-empty');
    await page.getByRole('button',{name:'חזרה לבחירת חדרים',exact:true}).click();await page.locator('article').filter({has:page.getByRole('heading',{name:'Room A',exact:true})}).getByRole('button',{name:'פתח חדר',exact:true}).click();await navigate(page,'הגדרות מערכת');await choose(page,'שדה נפרד לבדיקה');
    page.once('dialog',d=>d.accept());const deleted=page.waitForResponse(r=>r.request().method()==='PUT'&&new URL(r.url()).pathname.includes('/api/settings/rooms/'));await editor(page).getByRole('button',{name:'מחיקת שדה',exact:true}).click();expect((await deleted).status()).toBe(200);await expect(page.locator('.tamar-settings-editor-empty-v1')).toBeVisible();expect((await persisted(page)).value.fields).toEqual(before.value.fields.filter(f=>f.id!=='repair-other'));await shot(page,'06-deleted-empty');record('room-delete',{roomSwitchClearedSelection:true,switchDidNotMutate:true,deleteOnlySelected:true});
  });
  test('dependency tabs, add/remove, empty mapping, interactive preview and persistence',async({page})=>{
    const before=await setup(page);await choose(page,'אזור לטיפול');const tabs=editor(page).getByRole('tablist',{name:'ערכי שדה האב למיפוי'});await expect(tabs.getByRole('tab')).toHaveCount(5);
    await editor(page).getByRole('button',{name:'קבוצת ערכי האב הבאה',exact:true}).click();await expect(tabs.getByRole('tab')).toHaveCount(2);await editor(page).getByRole('button',{name:'קבוצת ערכי האב הקודמת',exact:true}).click();await tabs.getByRole('tab',{name:'ב',exact:true}).click();
    const mapping=editor(page).getByRole('group',{name:'אפשרויות למיפוי'});await mapping.getByRole('checkbox',{name:'דרום',exact:true}).check();await expect(tabs.getByRole('tab',{name:'ב',exact:true})).toHaveAttribute('aria-selected','true');await mapping.getByRole('checkbox',{name:'צפון',exact:true}).uncheck();
    await tabs.getByRole('tab',{name:'א',exact:true}).click();await expect(mapping.getByRole('checkbox',{name:'מרכז',exact:true})).toBeChecked();await tabs.getByRole('tab',{name:'ג',exact:true}).click();await expect(mapping.locator('input:checked')).toHaveCount(0);await shot(page,'07-dependency-empty-mapping');
    await editor(page).getByRole('button',{name:'תצוגה מקדימה',exact:true}).click();const parent=editor(page).locator('.tfe-preview-control select[aria-label="סוג פנייה לבדיקה"]');await parent.selectOption('ב');const child=editor(page).locator('.tfe-preview-control select[aria-label="אזור לטיפול"]');await expect(child.locator('option')).toHaveText(['בחירת אפשרות אחת מתוך רשימה.','דרום']);await parent.selectOption('ג');await expect(child).toBeDisabled();await shot(page,'08-interactive-preview');
    const saved=page.waitForResponse(r=>r.request().method()==='PUT'&&new URL(r.url()).pathname.includes('/api/settings/rooms/'));await save(page).click();expect((await saved).status()).toBe(200);await expect(save(page)).toBeDisabled();const after=await persisted(page),updated=after.value.fields.find(f=>f.id==='repair-child');expect(updated.parentId).toBe('repair-parent');expect(updated.dependencyMap['ב']).toEqual(['דרום']);expect(updated.dependencyMap['א']).toEqual(['מרכז']);expect(updated.dependencyMap['ג']).toEqual([]);expect(after.value.fields.filter(f=>f.id!=='repair-child')).toEqual(before.value.fields.filter(f=>f.id!=='repair-child'));record('dependency',{tabsPerPage:[5,2],mapping:updated.dependencyMap,otherFieldsUnchanged:true,previewUnavailableOnEmpty:true});
  });
  test('dashboard toolbar remains responsive with 40px controls and no chart scrolling',async({page})=>{
    await login(page);await enterRoom(page);const card=page.locator('.tamar-period-trend-v2');await expect(card).toBeVisible();
    await card.getByRole('button',{name:'הרחב',exact:true}).click();await expect(card).toHaveAttribute('data-period-expanded','true');
    const toolbar=card.locator('.tamar-period-toolbar-v1'),row=toolbar.locator('.tamar-period-toolbar-v1__row');
    await expect(row.locator(':scope > *')).toHaveCount(7);
    const sla=toolbar.getByRole('combobox',{name:'SLA',exact:true});await expect(sla.locator('option')).toHaveCount(8);expect(await sla.locator('option').evaluateAll(nodes=>nodes.map(n=>n.value))).toEqual(['all','within','near','breached','closed_met','closed_breached','missing','none']);
    await sla.selectOption('breached');await expect(sla).toHaveValue('breached');await sla.selectOption('all');
    const geometry=[];
    for(const [width,height] of [[2048,1088],[1366,768],[1024,768],[390,844]]){
      await page.setViewportSize({width,height});
      await expect.poll(()=>row.evaluate(el=>Array.from(el.children).every(c=>Math.abs(c.getBoundingClientRect().height-40)<1))).toBe(true);
      const value=await card.evaluate(el=>{
        const row=el.querySelector('.tamar-period-toolbar-v1__row');const nodes=Array.from(row.children);const chart=el.querySelector('.dashboard-chart-v4a');
        const rect=row.getBoundingClientRect();return {viewport:innerWidth,rowWidth:rect.width,controls:nodes.map(n=>{const r=n.getBoundingClientRect();return {height:r.height,width:r.width,x:r.x,y:r.y}}),rowOverflow:row.scrollWidth-row.clientWidth,pageOverflow:document.documentElement.scrollWidth-innerWidth,chartOverflowX:chart.scrollWidth-chart.clientWidth,chartOverflowY:chart.scrollHeight-chart.clientHeight,chartOverflowStyle:getComputedStyle(chart).overflow};
      });
      expect(value.rowOverflow).toBeLessThanOrEqual(1);expect(value.pageOverflow).toBeLessThanOrEqual(1);expect(value.chartOverflowX).toBeLessThanOrEqual(1);expect(value.chartOverflowY).toBeLessThanOrEqual(1);expect(value.chartOverflowStyle).not.toMatch(/auto|scroll/);geometry.push(value);await shot(page,`09-dashboard-${width}`);
    }
    await card.getByRole('button',{name:'מזער',exact:true}).click();await expect(card).toHaveAttribute('data-period-expanded','false');await expect(toolbar).toHaveCount(0);record('dashboard-geometry',{geometry,expandedAndCollapsed:true,slaOptionsPreserved:true});
  });
}
