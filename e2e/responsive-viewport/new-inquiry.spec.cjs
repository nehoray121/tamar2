'use strict';
const fs=require('node:fs'),path=require('node:path'),{test,expect}=require('@playwright/test'),H=require('./helpers.cjs'),{inspect}=require('./surface-audit.cjs');
for(const height of [588,500])for(const theme of ['light','dark'])test(`new inquiry single outer form scrolling and local edits 1208x${height} ${theme}`,async({page})=>{
 const id=`new-inquiry-system-1208x${height}-${theme}`,events=await H.open(page,{width:1208,height,theme,populated:true,view:'new_complaint'});
 const evidence={id,events,scope:'Synthetic in-memory local edits; publish never clicked',reach:[],templateOptions:[]};
 const body=page.locator('.system-fields-card__body'),owner=page.locator('.inquiry-workspace__scroll'),footer=page.locator('.inquiry-publish-actions'),root=page.locator('main').first();
 const scrollState=e=>({top:e.scrollTop,left:e.scrollLeft,clientHeight:e.clientHeight,scrollHeight:e.scrollHeight,overflowY:getComputedStyle(e).overflowY});
 try{
  await expect(body).toBeVisible();events.phase='ready';
  const mutationsBefore=events.requests.filter(r=>!['GET','HEAD'].includes(r.method));evidence.mutationsBefore=mutationsBefore;
  const reservations=mutationsBefore.filter(r=>r.method==='POST'&&new URL(r.url).pathname==='/api/tickets/number-reservations');
  expect(mutationsBefore).toEqual(reservations);expect(reservations).toHaveLength(1);
  await expect.poll(()=>events.finished.some(r=>r.id===reservations[0].id)).toBe(true);
  await expect.poll(()=>events.responseBodies.some(r=>r.id===reservations[0].id)).toBe(true);
  evidence.reservationBodies=events.responseBodies.filter(r=>r.id===reservations[0].id);
  expect(evidence.reservationBodies).toHaveLength(1);
  expect(evidence.reservationBodies[0].body).toEqual({success:true,data:{ticketNumber:'SYNTHETIC-0001',reservationId:'synthetic-reservation'}});
  evidence.reservationResponses=events.responses.filter(r=>r.id===reservations[0].id);
  expect(evidence.reservationResponses).toHaveLength(1);expect(evidence.reservationResponses[0].status).toBe(200);
  evidence.before=await inspect(root);
  await expect(owner).toHaveCount(1);evidence.footerBefore=await footer.boundingBox();
  evidence.bodyBefore=await body.evaluate(scrollState);expect(evidence.bodyBefore.overflowY).toBe('visible');expect(evidence.bodyBefore.top).toBe(0);
  evidence.scrollBefore=await owner.evaluate(scrollState);
  await page.screenshot({path:path.join(H.evidence,id+'-initial.png')});
  expect(['auto','scroll']).toContain(evidence.scrollBefore.overflowY);expect(evidence.scrollBefore.scrollHeight).toBeGreaterThan(evidence.scrollBefore.clientHeight);
  const box=await owner.boundingBox();await page.mouse.move(box.x+box.width/2,box.y+Math.min(box.height/2,100));await page.mouse.wheel(0,900);
  await expect.poll(()=>owner.evaluate(e=>e.scrollTop)).toBeGreaterThan(evidence.scrollBefore.top);
  evidence.wheelAfter=await owner.evaluate(scrollState);expect(await body.evaluate(e=>e.scrollTop)).toBe(0);expect(await footer.boundingBox()).toEqual(evidence.footerBefore);
  const priority=body.locator('select'),description=body.locator('textarea'),template=body.getByRole('button',{name:'הוספת תבנית',exact:true});
  evidence.reach.push(await H.reachable(priority));const choices=await priority.locator('option').allTextContents();expect(choices.length).toBeGreaterThanOrEqual(3);
  await priority.selectOption({label:choices[1]});await expect(priority).toHaveValue(choices[1]);evidence.selectedPriority=choices[1];
  evidence.reach.push(await H.reachable(description));
  evidence.descriptionMetrics=await description.evaluate(e=>{const s=getComputedStyle(e);return{clientHeight:e.clientHeight,lineHeight:parseFloat(s.lineHeight),paddingTop:parseFloat(s.paddingTop),paddingBottom:parseFloat(s.paddingBottom)};});
  const metrics=evidence.descriptionMetrics;expect(metrics.clientHeight-metrics.paddingTop-metrics.paddingBottom).toBeGreaterThanOrEqual(4*metrics.lineHeight);
  const value='תיאור סינתטי לבדיקת שדה נגיש וגלילה בלבד';await description.fill(value);await expect(description).toHaveValue(value);evidence.descriptionValue=value;
  await page.screenshot({path:path.join(H.evidence,id+'-description.png')});
  // Reach the template from the user-requested single outer form scrollport.
  const ownerBox=await owner.boundingBox();await page.mouse.move(ownerBox.x+ownerBox.width/2,ownerBox.y+Math.min(ownerBox.height/2,100));await page.mouse.wheel(0,1500);await expect.poll(()=>owner.evaluate(e=>Math.abs(e.scrollHeight-e.clientHeight-e.scrollTop))).toBeLessThanOrEqual(1);await expect(template).toBeVisible();evidence.templateAnchor=await template.evaluate(e=>{const r=e.getBoundingClientRect(),x=r.left+r.width/2,y=r.top+r.height/2;return{left:r.left,top:r.top,right:r.right,bottom:r.bottom,x,y,spaceAbove:r.top-24,spaceBelow:innerHeight-r.bottom-24,points:[[x,y],[x,r.top+2],[x,r.bottom-2],[r.left+2,y],[r.right-2,y]].map(([x,y])=>{const hit=document.elementFromPoint(x,y);return!!hit&&(hit===e||e.contains(hit));})};});expect(evidence.templateAnchor.points.every(Boolean)).toBe(true);if(height===500){expect(evidence.templateAnchor.spaceAbove).toBeLessThan(320);expect(evidence.templateAnchor.spaceBelow).toBeLessThan(320);}await page.mouse.click(evidence.templateAnchor.x,evidence.templateAnchor.y);await expect(template).toHaveAttribute('aria-expanded','true');expect(Math.abs((await template.boundingBox()).y-evidence.templateAnchor.top)).toBeLessThanOrEqual(1);
  const dialog=page.getByRole('dialog',{name:'בחירת תבנית',exact:true});await expect(dialog).toBeVisible();
  await dialog.evaluate(async()=>{await new Promise(requestAnimationFrame);await new Promise(requestAnimationFrame)});
  evidence.templateBounds=await dialog.evaluate(e=>{const r=e.getBoundingClientRect();return{left:r.left,top:r.top,right:r.right,bottom:r.bottom,viewport:{width:innerWidth,height:innerHeight},scrollTop:e.scrollTop,clientHeight:e.clientHeight,scrollHeight:e.scrollHeight};});
  await page.screenshot({path:path.join(H.evidence,id+'-template-initial.png')});
  const bounds=evidence.templateBounds;expect(bounds.left).toBeGreaterThanOrEqual(-1);expect(bounds.top).toBeGreaterThanOrEqual(-1);expect(bounds.right).toBeLessThanOrEqual(bounds.viewport.width+1);expect(bounds.bottom).toBeLessThanOrEqual(bounds.viewport.height+1);
  const options=dialog.locator('button:not([aria-label="סגור בחירת תבנית"])');expect(await options.count()).toBeGreaterThan(0);
  for(let i=0;i<await options.count();i++){
   const option=options.nth(i),reach=await H.reachable(option);evidence.templateOptions.push({index:i,text:await option.textContent(),reach,scroll:await dialog.evaluate(e=>({top:e.scrollTop,clientHeight:e.clientHeight,scrollHeight:e.scrollHeight}))});
   if(i===0||i===await options.count()-1)await page.screenshot({path:path.join(H.evidence,id+'-template-option-'+i+'.png')});
  }
  const close=dialog.getByRole('button',{name:'סגור בחירת תבנית',exact:true});evidence.reach.push(await H.reachable(close));await close.click();
  await expect(template).toHaveAttribute('aria-expanded','false');await expect(description).toHaveValue(value);await expect(priority).toHaveValue(choices[1]);
  await template.click();const last=dialog.locator('button:not([aria-label="סגור בחירת תבנית"])').last();evidence.lastTemplateContent=await last.locator('span').last().textContent();await H.reachable(last);await last.click();await expect(dialog).toHaveCount(0);await expect(description).toHaveValue(value+'\n'+evidence.lastTemplateContent);await expect(priority).toHaveValue(choices[1]);
  evidence.after=await inspect(root);expect(evidence.before.failures).toEqual([]);expect(evidence.after.failures).toEqual([]);
  evidence.footerAfter=await footer.boundingBox();expect(evidence.footerAfter).toEqual(evidence.footerBefore);expect(await body.evaluate(e=>e.scrollTop)).toBe(0);expect(await root.evaluate(e=>e.scrollTop)).toBe(0);expect(await page.evaluate(()=>[document.documentElement.scrollTop,document.body.scrollTop])).toEqual([0,0]);
  expect(events.requests.filter(r=>!['GET','HEAD'].includes(r.method))).toEqual(mutationsBefore);
  expect(events.requests.some(r=>r.method==='POST'&&new URL(r.url).pathname==='/api/tickets')).toBe(false);
  H.assertTransport(events);
 }finally{fs.writeFileSync(path.join(H.evidence,id+'.json'),JSON.stringify(evidence,null,2));}
});
