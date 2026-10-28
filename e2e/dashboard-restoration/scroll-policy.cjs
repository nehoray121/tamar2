'use strict';
const assert=require('node:assert/strict'),{expect}=require('@playwright/test');
const bounds=e=>{const r=e.getBoundingClientRect();return{left:r.left,top:r.top,right:r.right,bottom:r.bottom,width:r.width,height:r.height}};
function assertSameRects(before,after,label){expect(after.length,label).toBe(before.length);for(let i=0;i<before.length;i++)for(const k of ['left','top','right','bottom'])expect(Math.abs(before[i][k]-after[i][k]),label+' '+i+' '+k).toBeLessThanOrEqual(1);}
async function proveChartScroll(page){
 const shell=page.locator('.tamar-period-trend-v2 > .tamar-claude-chart-shell');await shell.scrollIntoViewIfNeeded();
 const measure=()=>shell.evaluate(e=>{const r=e.getBoundingClientRect(),card=e.closest('.tamar-claude-dashboard-card'),c=card.getBoundingClientRect(),chart=e.querySelector('.dashboard-chart-v4a'),g=chart.getBoundingClientRect(),s=getComputedStyle(e);return{rect:{left:r.left,top:r.top,right:r.right,bottom:r.bottom},card:{left:c.left,top:c.top,right:c.right,bottom:c.bottom},chart:{left:g.left,right:g.right},height:e.clientHeight,extent:e.scrollHeight,top:e.scrollTop,overflowY:s.overflowY,overflowX:s.overflowX};});
 const before=await measure();expect(['auto','scroll']).toContain(before.overflowY);expect(before.height).toBeGreaterThan(20);expect(before.rect.left).toBeGreaterThanOrEqual(before.card.left-1);expect(before.rect.right).toBeLessThanOrEqual(before.card.right+1);expect(before.rect.top).toBeGreaterThanOrEqual(before.card.top-1);expect(before.rect.bottom).toBeLessThanOrEqual(before.card.bottom+1);expect(before.chart.left).toBeGreaterThanOrEqual(before.rect.left-1);expect(before.chart.right).toBeLessThanOrEqual(before.rect.right+1);
 const header=page.locator('.tamar-period-trend-v2 > .tamar-claude-card-header'),card=page.locator('.tamar-period-trend-v2'),fixedBefore=[await header.evaluate(bounds),await card.evaluate(bounds)],outerSnapshot=()=>page.locator('html,body,.dashboard-page-v4b,.dashboard-main-v4b,.dashboard-stage-v4b').evaluateAll(es=>es.map(e=>({tag:e.tagName,className:e.className,top:e.scrollTop,left:e.scrollLeft}))),outerBefore=await outerSnapshot(),targets=page.locator('.dashboard-chart-v4a__axis-tick,.dashboard-chart-v4a__label,.dashboard-chart-v4a__value-chip,.dashboard-chart-v4a__pager-summary,.dashboard-chart-v4a__pager-btn'),observations=[];
 expect(await targets.count()).toBeGreaterThanOrEqual(8);
 for(let i=0;i<await targets.count();i++){
  const target=targets.nth(i);
  for(let attempt=0;attempt<3;attempt++){
   const rect=await target.evaluate(e=>{const r=document.createRange();r.selectNodeContents(e);const b=e.tagName==='BUTTON'?e.getBoundingClientRect():r.getBoundingClientRect();return{left:b.left,right:b.right,top:b.top,bottom:b.bottom}}),owner=await measure();
   if(rect.top>=owner.rect.top-1&&rect.bottom<=owner.rect.bottom+1)break;
   const box=await shell.boundingBox();await page.mouse.move(box.x+box.width/2,box.y+box.height/2);await page.mouse.wheel(0,(rect.top+rect.bottom-owner.rect.top-owner.rect.bottom)/2);await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
  }
  await expect.poll(async()=>target.evaluate(e=>{const owner=e.closest('.tamar-claude-chart-shell'),o=owner.getBoundingClientRect(),range=document.createRange();range.selectNodeContents(e);const r=e.tagName==='BUTTON'?e.getBoundingClientRect():range.getBoundingClientRect();return r.top>=o.top-1&&r.bottom<=o.bottom+1&&r.left>=o.left-1&&r.right<=o.right+1&&r.top>=-1&&r.bottom<=innerHeight+1;}),'Every chart label/chip/pager must actually reach its visible scrollport').toBe(true);
  const observed=await target.evaluate(e=>{const range=document.createRange();range.selectNodeContents(e);const r=range.getBoundingClientRect(),box=e.getBoundingClientRect(),o=e.closest('.tamar-claude-chart-shell'),x=box.left+box.width/2,y=box.top+box.height/2,points=e.tagName==='BUTTON'?[[x,y],[x,box.top+2],[x,box.bottom-2],[box.left+2,y],[box.right-2,y]].map(([px,py])=>{const hit=document.elementFromPoint(px,py);return{x:px,y:py,hit:!!hit&&(hit===e||e.contains(hit)),target:hit?.tagName}}):[];return{text:e.textContent.trim(),className:e.className,tag:e.tagName,rect:{left:r.left,top:r.top,right:r.right,bottom:r.bottom},ownerScrollTop:o.scrollTop,hitPoints:points}});observations.push(observed);expect(observed.hitPoints.every(p=>p.hit),'Actual pager center and edges unoccluded after wheel').toBe(true);
  assertSameRects(fixedBefore,[await header.evaluate(bounds),await card.evaluate(bounds)],'Chart header/card fixed during internal wheel');
  expect(await outerSnapshot(),'Only the chart body may scroll during its wheel interaction').toEqual(outerBefore);
 }
 const after=await measure();if(before.extent>before.height+1)expect(observations.some(x=>x.ownerScrollTop>0)).toBe(true);
 return{verified:true,scrollable:before.extent>before.height+1,before,after,targets:observations,outerBefore,outerAfter:await outerSnapshot(),headerAndCardBefore:fixedBefore,headerAndCardAfter:[await header.evaluate(bounds),await card.evaluate(bounds)]};
}
function assertRestorationGeometry(geometry,proof){
 assert.equal(geometry.cards.length,4);assert.equal(geometry.charts.length,1);assert.equal(geometry.donuts.length,1);
 assertRestorationFailures(geometry,proof);
}
function assertRestorationFailures(geometry,proof){
 // These exact legacy rules assert content-box containment, while the explicit
 // restoration contract permits taller content inside a real internal scrollport.
 // Every descendant is still measured/reached above; all other clipping fails.
 for(const failure of geometry.failures){if(['period-chart-contained-in-card','period-control-contained-in-card'].includes(failure.rule)){assert.ok(proof?.verified&&proof.scrollable,'Legacy overflow is allowed only after real chart-scroll ownership proof');}else assert.fail(JSON.stringify(failure));}
}
module.exports={proveChartScroll,assertRestorationGeometry,assertRestorationFailures,assertSameRects,bounds};
async function proveStageScroll(page,reference){
 const stage=page.locator('.dashboard-stage-v4b'),viewport=page.viewportSize();if(viewport.width<1081)return{desktop:false};
 const measure=()=>stage.evaluate(e=>{const r=e.getBoundingClientRect();return{rect:{left:r.left,top:r.top,right:r.right,bottom:r.bottom},height:e.clientHeight,extent:e.scrollHeight,top:e.scrollTop,overflowY:getComputedStyle(e).overflowY}}),before=await measure(),baseline=reference.outer.find(x=>x.className==='dashboard-stage-v4b');
 expect(Math.max(0,before.extent-before.height),'Stage scroll may not exceed the original minimum-content budget').toBeLessThanOrEqual(Math.max(0,baseline.scrollHeight-baseline.clientHeight)+1);
 const fixed=page.locator('.dashboard-page-v4b > .tamar-claude-page-header,.tamar-claude-kpi-row'),snapshotFixed=()=>fixed.evaluateAll(es=>es.map(e=>{const r=e.getBoundingClientRect();return{left:r.left,top:r.top,right:r.right,bottom:r.bottom}})),fixedBefore=await snapshotFixed(),cards=page.locator('.tamar-claude-dashboard-card'),rows=[];
 expect(fixedBefore.length).toBeGreaterThanOrEqual(2);expect(await cards.count()).toBe(4);if(before.extent>before.height+1)expect(['auto','scroll']).toContain(before.overflowY);
 for(let i=0;i<4;i++){
  const card=cards.nth(i);for(let n=0;n<3;n++){const c=await card.evaluate(bounds),s=await measure();if(c.top>=s.rect.top-1&&c.bottom<=s.rect.bottom+1)break;const b=await stage.boundingBox();await page.mouse.move(b.x+b.width/2,b.y+b.height/2);await page.mouse.wheel(0,(c.top+c.bottom-s.rect.top-s.rect.bottom)/2);await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));}
  await expect.poll(async()=>{const c=await card.evaluate(bounds),s=await measure();return c.top>=s.rect.top-1&&c.bottom<=s.rect.bottom+1&&c.top>=-1&&c.bottom<=viewport.height+1;},'Every desktop card reachable through only its bounded stage').toBe(true);
  assertSameRects(fixedBefore,await snapshotFixed(),'Page header and KPI fixed during stage wheel');const outer=await page.locator('html,body,.dashboard-page-v4b,.dashboard-main-v4b').evaluateAll(es=>es.map(e=>({name:e.className||e.tagName,top:e.scrollTop,height:e.clientHeight,extent:e.scrollHeight})));expect(outer.every(e=>e.top===0&&e.extent-e.height<=1),'Stage wheel must not scroll document/page/main').toBe(true);rows.push({index:i,card:await card.evaluate(bounds),stage:await measure(),outer});
 }
 return{verified:true,desktop:true,before,after:await measure(),baselineBudget:Math.max(0,baseline.scrollHeight-baseline.clientHeight),fixedBefore,fixedAfter:await snapshotFixed(),cards:rows};
}
module.exports.proveStageScroll=proveStageScroll;
async function assertChartShellSpacing(page,expectedBottom){
 const rows=await page.locator('.tamar-period-trend-v2 > .tamar-claude-chart-shell').evaluateAll(elements=>elements.map(element=>{const css=getComputedStyle(element);return{expanded:element.parentElement.dataset.periodExpanded,withinDashboardMain:!!element.closest('.dashboard-main-v4b'),paddingTop:css.paddingTop,paddingRight:css.paddingRight,paddingBottom:css.paddingBottom,paddingLeft:css.paddingLeft};}));
 expect(rows).toHaveLength(1);expect(rows[0].withinDashboardMain).toBe(expectedBottom===0);expect(rows[0].paddingTop).toBe('0px');expect(rows[0].paddingRight).toBe('5px');expect(rows[0].paddingLeft).toBe('5px');expect(rows[0].paddingBottom).toBe(expectedBottom+'px');
 return{reference:'Unmodified dashboardPeriodLayout.css chart-shell padding:0px 5px 5px; compact scoped correction removes bottom5 only',expectedBottom,rows};
}
module.exports.assertChartShellSpacing=assertChartShellSpacing;
