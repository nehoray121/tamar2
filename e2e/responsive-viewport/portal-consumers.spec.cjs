'use strict';
const fs=require('node:fs'),path=require('node:path'),{test,expect}=require('@playwright/test'),H=require('./helpers.cjs');
for(const [width,height]of [[390,740],[1208,500]])for(const theme of ['light','dark'])test(`shared portal consumers ${width}x${height} ${theme}`,async({page})=>{
 const id=`portal-consumers-${width}x${height}-${theme}`,events=await H.open(page,{width,height,theme,populated:true,view:'open_complaints',fixtureVariant:'portal'}),evidence={id,events,menus:[],scope:'Local sort/filter state only; category assignment and business mutations never selected'};
 const portal=()=>page.locator('body > div[style*="z-index: 9999"]');
 async function inspectMenu(name,optionSelector='button:not(:disabled)'){
  const wrapper=portal();await expect(wrapper).toHaveCount(1);const menu=wrapper.locator(':scope > div');await expect(menu).toBeVisible();
  await menu.evaluate(async()=>{await new Promise(requestAnimationFrame);await new Promise(requestAnimationFrame)});
  const bounds=await menu.evaluate(e=>{const r=e.getBoundingClientRect();return{left:r.left,top:r.top,right:r.right,bottom:r.bottom,viewport:{width:innerWidth,height:innerHeight},scrollTop:e.scrollTop,clientHeight:e.clientHeight,scrollHeight:e.scrollHeight}}),row={name,bounds,options:[]};evidence.menus.push(row);
  await page.screenshot({path:path.join(H.evidence,id+'-'+name+'-initial.png')});
  expect(bounds.left).toBeGreaterThanOrEqual(-1);expect(bounds.top).toBeGreaterThanOrEqual(-1);expect(bounds.right).toBeLessThanOrEqual(width+1);expect(bounds.bottom).toBeLessThanOrEqual(height+1);
  const options=menu.locator(optionSelector);expect(await options.count()).toBeGreaterThan(0);
  for(let i=0;i<await options.count();i++){const option=options.nth(i);row.options.push({text:await option.textContent(),reach:await H.reachable(option)});}
  await page.screenshot({path:path.join(H.evidence,id+'-'+name+'-last.png')});return menu;
 }
 try{
  await expect(page.getByTestId('board-item-row').first()).toBeVisible();events.phase='ready';
  expect(await page.evaluate(()=>window.__TAMAR_RESPONSIVE_FIXTURE__.variant)).toBe('portal');
  const sort=page.getByRole('button',{name:'מספר פנייה',exact:true});await H.reachable(sort);await sort.click();await inspectMenu('sort');await portal().getByRole('button',{name:'ישן יותר',exact:true}).click();await expect(portal()).toHaveCount(0);await expect(page.getByRole('button',{name:'ישן יותר',exact:true})).toBeVisible();
  const priority=page.getByTestId('inquiry-priority-filter');await H.reachable(priority);await priority.click();await inspectMenu('priority');await portal().getByRole('button',{name:'דחיפות גבוהה',exact:true}).click();await expect(priority).toContainText('דחיפות גבוהה');await expect(priority).toHaveAttribute('aria-expanded','false');await priority.click();await portal().getByRole('button',{name:'בחר דחיפות',exact:true}).click();await expect(priority).toContainText('בחר דחיפות');
  const categories=page.getByTestId('board-category-menu');await H.reachable(categories);await categories.click();const categoryMenu=await inspectMenu('categories','[data-testid="board-category-option"]');
  const categoryOptions=categoryMenu.getByTestId('board-category-option');expect(await categoryOptions.count()).toBeGreaterThanOrEqual(12);evidence.categoryScroll=await categoryMenu.getByTestId('board-category-list').evaluate(e=>({top:e.scrollTop,clientHeight:e.clientHeight,scrollHeight:e.scrollHeight}));
  await categoryOptions.last().click();await expect(portal()).toHaveCount(0);await expect(categories).toContainText('קטגוריה סינתטית 12');
  await categories.click();await categoryMenu.getByTestId('board-category-option').first().click();await expect(portal()).toHaveCount(0);
  const rowTrigger=page.getByTestId('board-item-row').first().getByTestId('board-item-category');await H.reachable(rowTrigger);await rowTrigger.click();await inspectMenu('row-categories','[data-testid="board-item-category-option"]');await page.keyboard.press('Escape');await expect(portal()).toHaveCount(0);await expect(rowTrigger).toHaveAttribute('aria-expanded','false');await expect(rowTrigger).toBeFocused();
  await rowTrigger.click();await expect(portal()).toHaveCount(1);await page.mouse.click(2,2);await expect(portal()).toHaveCount(0);await expect(rowTrigger).toHaveAttribute('aria-expanded','false');await expect(rowTrigger).toBeFocused();
  // The current production component deliberately sets showPinFilter=false.
  // Assert its absence instead of fabricating an unreachable interaction.
  await expect(page.getByRole('button',{name:'נעוצות',exact:true})).toHaveCount(0);await expect(page.getByRole('button',{name:'לא נעוצות',exact:true})).toHaveCount(0);
  evidence.pinDropdown={status:'NOT_RENDERED_BY_CURRENT_SOURCE',source:'tamar-front/src/pages/TicketListPage/TicketListPage.jsx',reason:'showPinFilter=false'};
  expect(events.requests.filter(r=>!['GET','HEAD'].includes(r.method))).toEqual([]);H.assertTransport(events);
 }finally{fs.writeFileSync(path.join(H.evidence,id+'.json'),JSON.stringify(evidence,null,2));}
});
