const {test,expect,fixture,fill,api,settings,record,shot}=require('../system-e2e-remediation/qa-fixtures.cjs');
const mixed=[
 {id:'accept-long',name:'טקסט ארוך לבדיקה',type:'longtext'},
 {id:'accept-short',name:'טקסט קצר לבדיקה',type:'text'},
 {id:'accept-parent',name:'סוג בדיקה',type:'select',options:['זמין','לא זמין']},
 {id:'accept-child',name:'פריט תלוי',type:'select',options:['אפשרות א','אפשרות ב'],parentId:'accept-parent',dependencyMap:{'זמין':['אפשרות א','אפשרות ב'],'לא זמין':[]},required:true},
 {id:'accept-date',name:'תאריך בדיקה',type:'date'},
 {id:'accept-time',name:'שעת בדיקה',type:'time'},
 {id:'accept-check',name:'אפשרויות בדיקה',type:'checkboxes',options:['אפשרות ראשונה','אפשרות שנייה']},
 {id:'accept-last-a',name:'טקסט סיום א',type:'text'},
 {id:'accept-last-b',name:'טקסט סיום ב',type:'text'}
];
async function geometry(page){return page.locator('.inquiry-room-card').evaluate(card=>{
 const rect=n=>{const r=n.getBoundingClientRect();return{x:r.x,y:r.y,width:r.width,height:r.height,bottom:r.bottom,right:r.right};};
 const flow=card.querySelector('.inquiry-room-fields'),style=getComputedStyle(flow);
 return{viewport:{width:innerWidth,height:innerHeight},card:rect(card),contentWidth:card.clientWidth-parseFloat(getComputedStyle(card).paddingLeft)-parseFloat(getComputedStyle(card).paddingRight),columnCount:flow.children.length,declaredCount:Number(style.getPropertyValue('--inquiry-room-column-count')),columns:[...flow.children].map(column=>({rect:rect(column),items:[...column.children].map(item=>({id:item.dataset.fieldId,rect:rect(item)}))})),pageOverflow:document.documentElement.scrollWidth>innerWidth,cardOverflow:card.scrollWidth>card.clientWidth,title:rect(card.querySelector('h2')),hierarchy:rect(card.querySelector('.inquiry-room-hierarchy')),hierarchyControls:[...card.querySelectorAll('.inquiry-room-hierarchy__control')].map(rect),inlineLabels:[...card.querySelectorAll('.inquiry-room-hierarchy__field')].map(field=>{const label=field.querySelector('label'),control=field.querySelector('[role="combobox"],select');return{label:rect(label),control:rect(control),associated:label.control===control,fontSize:getComputedStyle(label).fontSize};})};
 });}
for(const [width,height] of [[2048,1088],[1920,1080],[1600,900],[1366,768],[1280,720],[1024,768],[390,844]])for(const theme of ['light','dark'])test(`[CURRENT-LAYOUT-${width}-${theme}] independent columns RTL header keyboard and reachable actions`,async({page})=>{
 await page.setViewportSize({width,height});const f=await fixture(page,{fields:mixed});await fill(page,f);
 const current=await page.locator('html').getAttribute('data-theme');if((current==='dark')!==(theme==='dark')){
  const menu=page.getByRole('button',{name:'פתיחת תפריט ניווט',exact:true});if(await menu.isVisible())await menu.click();
  await page.getByRole('button',{name:theme==='dark'?'מעבר למצב כהה':'מעבר למצב בהיר',exact:true}).click();
  const close=page.getByRole('button',{name:'סגירת תפריט',exact:true});if(await close.isVisible())await close.click();
 }
 await expect.poll(async()=>{const g=await geometry(page);return g.columnCount===g.declaredCount}).toBe(true);
 const g=await geometry(page),expected=g.contentWidth>=720?3:g.contentWidth>=520?2:1;
 expect(g.columnCount).toBe(expected);expect(g.pageOverflow).toBe(false);expect(g.cardOverflow).toBe(false);
 expect(g.columns.flatMap(c=>c.items.map(i=>i.id))).toEqual(['treatmentMode','location',...mixed.map(f=>f.id)]);
 for(let c=0;c<g.columns.length;c++){if(c)expect(g.columns[c-1].rect.x).toBeGreaterThan(g.columns[c].rect.x);const items=g.columns[c].items;for(let i=1;i<items.length;i++)expect(items[i].rect.y).toBeGreaterThanOrEqual(items[i-1].rect.bottom);}
 if(width>=1024){expect(new Set(g.hierarchyControls.map(r=>Math.round(r.y))).size).toBe(1);expect(g.hierarchy.y).toBeLessThan(g.title.bottom);}
 for(const item of g.inlineLabels){expect(item.associated).toBe(true);expect(item.label.y).toBeGreaterThanOrEqual(item.control.y);expect(item.label.bottom).toBeLessThanOrEqual(item.control.bottom);expect(item.control.height).toBeGreaterThanOrEqual(34);expect(item.control.height).toBeLessThanOrEqual(44);}
 await page.getByText('אופן טיפול בפנייה',{exact:true}).click();await expect(page.getByRole('textbox',{name:'אופן טיפול בפנייה',exact:true})).toBeFocused();await page.keyboard.press('Tab');await expect(page.getByRole('textbox',{name:'מיקום',exact:true})).toBeFocused();
 const personal=page.getByRole('textbox',{name:'מספר אישי של הלקוח',exact:true});expect(await personal.evaluate(n=>getComputedStyle(n).textAlign)).toBe('right');
 await personal.fill('001234567');await expect(personal).toHaveValue('001234567');
 const select=page.getByRole('combobox',{name:'סוג בדיקה',exact:true});await select.scrollIntoViewIfNeeded();await select.focus();await select.press('Enter');await expect(page.getByRole('listbox')).toBeVisible();await select.press('ArrowDown');await select.press('Enter');await expect(page.getByRole('listbox')).toHaveCount(0);
 await select.press('Enter');await select.press('Escape');await expect(page.getByRole('listbox')).toHaveCount(0);await expect(select).toBeFocused();await select.press('Tab');await page.keyboard.press('Shift+Tab');await expect(select).toBeFocused();
 const publish=page.getByRole('button',{name:'פרסם פנייה',exact:true});await publish.scrollIntoViewIfNeeded();await expect(publish).toBeVisible();
 expect(await publish.evaluate(n=>{const r=n.getBoundingClientRect();return r.x>=0&&r.right<=innerWidth&&r.y>=0&&r.bottom<=innerHeight&&n.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));})).toBe(true);
 record(`CURRENT-LAYOUT-${width}-${theme}`,{roomId:f.room.id,geometry:g,keyboard:true,footerReachable:true,personalNumberAlignment:'right'});await shot(page,`CURRENT-LAYOUT-${width}-${theme}`);
});
test('[CURRENT-LONGTEXT] native textarea resize moves only its own column and persists all field values',async({page})=>{
 await page.setViewportSize({width:1920,height:1080});const f=await fixture(page,{fields:mixed});await fill(page,f);
 const text=page.getByRole('textbox',{name:'טקסט ארוך לבדיקה',exact:true});await text.fill('טיוטה עם כמה שורות\nבדיקת שינוי גודל');await text.scrollIntoViewIfNeeded();
 const before=await geometry(page),box=await text.boundingBox();expect(before.columnCount).toBe(3);expect(box.height).toBeGreaterThanOrEqual(58);expect(box.height).toBeLessThanOrEqual(64);expect(await text.evaluate(n=>getComputedStyle(n).resize)).toBe('both');
 const targetColumn=before.columns.findIndex(c=>c.items.some(i=>i.id==='accept-long')),nextBefore=before.columns[targetColumn].items.find(i=>i.id==='accept-short');expect(nextBefore).toBeTruthy();
 await page.mouse.move(box.x+3,box.y+box.height-3);await page.mouse.down();await page.mouse.move(box.x+3,box.y+box.height+118,{steps:12});await page.mouse.up();
 await expect.poll(async()=>(await text.boundingBox()).height).toBeGreaterThanOrEqual(170);
 const after=await geometry(page),nextAfter=after.columns[targetColumn].items.find(i=>i.id==='accept-short');expect(nextAfter.rect.y-nextBefore.rect.y).toBeGreaterThan(90);
 for(let i=0;i<before.columns.length;i++)if(i!==targetColumn)for(let j=0;j<before.columns[i].items.length;j++)expect(Math.abs(after.columns[i].items[j].rect.y-before.columns[i].items[j].rect.y)).toBeLessThan(1);
 expect(after.pageOverflow).toBe(false);expect(after.cardOverflow).toBe(false);await shot(page,'CURRENT-LONGTEXT-grown');
 const grown=await text.boundingBox();await page.mouse.move(grown.x+3,grown.y+grown.height-3);await page.mouse.down();await page.mouse.move(grown.x+3,grown.y+58,{steps:12});await page.mouse.up();await expect.poll(async()=>(await text.boundingBox()).height).toBeLessThan(65);await expect(text).toHaveValue('טיוטה עם כמה שורות\nבדיקת שינוי גודל');
 record('CURRENT-LONGTEXT',{roomId:f.room.id,before,after,shrunk:await geometry(page),nativePointerResize:true});
});
