const path=require('node:path');
const {readDashboardDownload}=require('../system-e2e-remediation/dashboard-export-assertions.cjs');
const {test,expect,audit,fixture,api,enterRoom,navigate,record,shot}=require('../system-e2e-remediation/qa-fixtures.cjs');
async function layout(chart){return chart.evaluate(el=>{
 const r=n=>{const x=n.getBoundingClientRect();return{left:x.left,right:x.right,width:x.width,top:x.top,bottom:x.bottom,center:x.left+x.width/2};};
 return{chart:r(el),plot:r(el.querySelector('.dashboard-chart-v4a__bars')),bars:[...el.querySelectorAll('button.dashboard-chart-v4a__bar-slot')].map(r),labels:[...el.querySelectorAll('.dashboard-chart-v4a__label')].map(n=>n.textContent),axis:[...el.querySelectorAll('.dashboard-chart-v4a__axis-tick')].map(n=>n.textContent),scrollbars:[el,...el.querySelectorAll('*')].filter(n=>['auto','scroll'].includes(getComputedStyle(n).overflowY)&&n.scrollHeight>n.clientHeight+1).map(n=>n.className),pageOverflow:document.documentElement.scrollWidth>innerWidth};
});}
for(const width of [1600,390])test(`[CURRENT-CHARTS-${width}] empty one two and many bars, pagination, ten-category distribution and empty export`,async({page})=>{
 test.setTimeout(180000);await page.setViewportSize({width,height:900});const f=await fixture(page,{fields:[{id:'chart-category',name:'סיווג לבדיקת תרשים',type:'text'}]});
 const card=page.locator('.tamar-period-trend-v2'),chart=card.locator('.dashboard-chart-v4a');await expect(chart).toHaveAttribute('data-chart-empty','true');
 await card.getByRole('button',{name:'הרחב',exact:true}).click();const download=page.waitForEvent('download');await page.getByRole('button',{name:'ייצוא ל־Excel',exact:true}).click();const emptyFile=path.join(audit.output,'assertions',`CURRENT-CHARTS-${width}-empty.xlsx`);const emptyExport=await readDashboardDownload(await download,emptyFile,[]);expect(emptyExport.rows).toHaveLength(0);
 await card.getByRole('button',{name:'מזער',exact:true}).click();
 const ids=[],observations=[];
 for(const total of [1,2,14]){
  await navigate(page,'פניות פתוחות');
  while(ids.length<total){const index=ids.length+1,value=`קטגוריה ${String(index).padStart(2,'0')}`;const r=await api(page,'/api/tickets','POST',{roomId:f.room.id,subject:value,description:'מידע סינתטי לבדיקת תרשים',priority:'LOW',fieldValues:{'chart-category':value}});expect(r.ok).toBe(true);ids.push(r.data.id);}
  await navigate(page,'דשבורד');await card.getByRole('button',{name:'הרחב',exact:true}).click();await card.getByRole('combobox',{name:'קטגוריה',exact:true}).selectOption('chart-category');
  await expect(page.locator('.dashboard-gate-v4b')).toHaveCount(0);await expect(chart.locator('button.dashboard-chart-v4a__bar-slot').first()).toBeVisible();
  const allLabels=[];let pages=0;
  while(true){const g=await layout(chart);expect(g.scrollbars).toEqual([]);expect(g.pageOverflow).toBe(false);expect(g.axis).toContain('0');expect(g.axis.some(v=>Number(v)>0)).toBe(true);allLabels.push(...g.labels);observations.push({total,page:pages++,geometry:g});
   if(total<=2){expect(g.bars).toHaveLength(total);if(total===1)expect(Math.abs(g.bars[0].center-g.plot.center)).toBeLessThan(2);else expect(Math.abs((g.bars[0].center+g.bars[1].center)/2-g.plot.center)).toBeLessThan(2);}
   const next=chart.getByRole('button',{name:'הבא',exact:true});if(!(await next.count())||await next.isDisabled())break;expect(pages).toBeLessThan(20);const old=await chart.locator('.dashboard-chart-v4a__label').allTextContents();await next.click();await expect.poll(()=>chart.locator('.dashboard-chart-v4a__label').allTextContents()).not.toEqual(old);
  }
  expect(allLabels.sort()).toEqual(ids.map((_,i)=>`קטגוריה ${String(i+1).padStart(2,'0')}`).sort());if(total===14)expect(pages).toBeGreaterThan(1);await shot(page,`CURRENT-CHARTS-${width}-${total}`);await card.getByRole('button',{name:'מזער',exact:true}).click();
 }
 const distribution=page.locator('.tamar-claude-dashboard-card').filter({has:page.getByRole('heading',{name:'התפלגות פניות',exact:true})});await distribution.getByRole('button',{name:'הרחב',exact:true}).click();await distribution.getByRole('combobox',{name:'קטגוריה',exact:true}).selectOption('chart-category');
 await expect(distribution.getByLabel('מתאריך',{exact:true})).toHaveAttribute('type','date');await expect(distribution.getByLabel('עד',{exact:true})).toHaveAttribute('type','date');
 await distribution.getByRole('combobox',{name:'קטגוריה',exact:true}).focus();await expect(distribution.getByRole('combobox',{name:'קטגוריה',exact:true})).toBeFocused();
 await expect(distribution.locator('.tamar-claude-donut__segment')).toHaveCount(10);await expect(distribution.locator('.tamar-claude-donut__center strong')).toHaveText('14');
 const categoryPanel=distribution.locator('.tamar-claude-category-panel');await expect(categoryPanel.locator('.tamar-claude-category')).toHaveCount(6);await categoryPanel.getByRole('button',{name:'הבא',exact:true}).click();await expect(categoryPanel.locator('.tamar-claude-category')).toHaveCount(4);await categoryPanel.locator('.tamar-claude-category').last().click();await expect(distribution.locator('.tamar-claude-drilldown')).toContainText('קטגוריה');
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);await shot(page,`CURRENT-CHARTS-${width}-distribution`);
 const fresh=await api(page,`/api/dashboard?roomId=${f.room.id}&groupField=chart-category`);expect(fresh.data.metrics.total).toBe(14);
 record(`CURRENT-CHARTS-${width}`,{roomId:f.room.id,ticketIds:ids,observations,emptyExport:{...emptyExport,file:`assertions/CURRENT-CHARTS-${width}-empty.xlsx`},distribution:{visibleSegments:10,total:14,categoryPages:[6,4],contract:'Current integrated maximum is ten visible categories, with total across all categories; historical threshold of eight is not the current implementation.'},dashboard:fresh.data});
});
