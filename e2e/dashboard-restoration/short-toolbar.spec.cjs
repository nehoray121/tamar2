'use strict';
const fs=require('node:fs'),path=require('node:path'),{test,expect}=require('@playwright/test'),H=require('../responsive-viewport/helpers.cjs'),A=require('./appearance.cjs'),P=require('./scroll-policy.cjs');
for(const theme of ['light','dark'])test(`restoration short toolbar 1208x500 ${theme} empty`,async({page})=>{
 const login=(async()=>{const field=page.locator('input[name="local-development-personal-number"]');await expect(field).toBeVisible();await field.fill('9090909');await page.locator('form button[type="submit"]').click();await expect(page.getByTestId('local-development-toolbar')).toBeVisible();})();
 const [events]=await Promise.all([H.open(page,{width:1208,height:500,theme,populated:false}),login]),id=`short-toolbar-1208x500-${theme}-empty`,geometry=await H.capture(page,id),appearance=await page.evaluate(A.measureAppearance),record={id,scope:'Additional short-height geometry and actual scroll ownership; no same-size appearance baseline exists',events,geometry,appearance};
 const save=()=>fs.writeFileSync(path.join(H.evidence,id+'.json'),JSON.stringify(record,null,2));save();
 record.chartShellSpacing=await P.assertChartShellSpacing(page,0);save();
 expect(appearance.groups.toolbar).toHaveLength(1);expect(Math.abs(appearance.groups.toolbar[0].rect.height-49)).toBeLessThanOrEqual(1);expect(events.requests.filter(r=>r.method==='POST'&&new URL(r.url).pathname==='/session/login')).toHaveLength(1);expect(geometry.cards).toHaveLength(4);expect(geometry.charts[0].ticks.map(t=>t.text)).toEqual(['10','8','6','4','2','0']);
 const ticks=[...geometry.charts[0].ticks].sort((a,b)=>a.rect.top-b.rect.top);for(let i=1;i<ticks.length;i++)expect(ticks[i].rect.top).toBeGreaterThanOrEqual(ticks[i-1].rect.bottom-0.02);
 for(const row of appearance.outer){if(row.className==='dashboard-stage-v4b')continue;expect(row.scrollHeight-row.clientHeight).toBeLessThanOrEqual(1);expect(row.scrollWidth-row.clientWidth).toBeLessThanOrEqual(1);expect(row.scrollTop).toBe(0);}
 for(const donut of appearance.donutCenters)for(const text of donut.texts)expect(text.insideInnerRing).toBe(true);
 // Original global CSS empty column minimum420px plus stage vertical padding12px.
 // This independent original-layout budget bounds necessary stage scrolling.
 const stage=appearance.outer.find(x=>x.className==='dashboard-stage-v4b');record.stageBudget={originalEmptyMinimum:420,stagePadding:12,available:stage.clientHeight};
 record.stageScroll=await P.proveStageScroll(page,{outer:[{className:'dashboard-stage-v4b',scrollHeight:432,clientHeight:stage.clientHeight}]});save();
 record.chartScroll=await P.proveChartScroll(page);save();P.assertRestorationGeometry(geometry,record.chartScroll);H.assertTransport(events);save();
});
