'use strict';
const fs=require('node:fs'),path=require('node:path'),{test,expect}=require('@playwright/test'),H=require('../responsive-viewport/helpers.cjs'),A=require('./appearance.cjs'),L=require('./legend.cjs'),fixtures=require('../responsive-viewport/fixtures.cjs'),analytics=require('../responsive-viewport/mock-fixtures/analytics.cjs'),mock=require('../responsive-viewport/mock-harness.cjs');
for(const [width,height]of [[390,740],[420,740],[1208,588]])test(`full legend and donut with three/four digit counts and 100 percent ${width}`,async({page})=>{
 let values=[999,999,999],overrides=[];
 await page.route('http://127.0.0.1:5195/api/dashboard?*',async route=>{
  const request=route.request(),url=new URL(request.url());expect(request.method()).toBe('GET');expect(url.origin).toBe(H.origin);expect(url.pathname).toBe('/api/dashboard');
  // Aggregate-only presentation stress. Existing36 synthetic detail rows remain
  // unchanged; this deliberately does not assert analytics/business consistency.
  const state={options:structuredClone(mock.options),settings:{fields:[]},overrides:[],auth:{capabilities:{}}};fixtures.configure(state,true);const data=analytics.dashboardData({tickets:state.qaTickets,roomId:url.searchParams.get('roomId'),query:url.searchParams,workload:state.qaWorkload});
  data.priorityData=data.priorityData.slice(0,values.length).map((p,i)=>({...p,value:values[i]}));data.metrics.total=values.reduce((a,b)=>a+b,0);overrides.push({url:url.href,values:[...values]});await route.fulfill({status:200,json:{success:true,data}});
 });
 const local=process.env.TAMAR_DASHBOARD_LOCAL_LOGIN==='1',login=local?(async()=>{const field=page.locator('input[name="local-development-personal-number"]');await expect(field).toBeVisible();await field.fill('9090909');await page.locator('form button[type="submit"]').click();})():null,events=local?(await Promise.all([H.open(page,{width,height,theme:'light',populated:true}),login]))[0]:await H.open(page,{width,height,theme:'light',populated:true}),records=[];
 const save=()=>fs.writeFileSync(path.join(H.evidence,`stress-${width}.json`),JSON.stringify({scope:'Synthetic aggregate typography stress, not analytics or persistence verification',records,overrides,events},null,2));
 for(const counts of [[999,999,999],[9999,9999,9999],[9999]]){
  if(counts!==values&&records.length){values=counts;await page.reload({waitUntil:'domcontentloaded'});await expect(page.locator('.tamar-claude-donut__center strong')).toHaveText(String(counts.reduce((a,b)=>a+b,0)));await H.stable(page);}
  const rows=page.locator('.tamar-claude-urgency-legend__row');expect(await rows.count()).toBe(counts.length);await H.reachable(rows.first());const record={counts,glyphs:[],donut:(await page.evaluate(A.measureAppearance)).donutCenters};records.push(record);await H.capture(page,`stress-${width}-${counts.length}-${counts[0]}-before-assertions`,{events});save();
  for(let i=0;i<counts.length;i++){await H.reachable(rows.nth(i));const glyph=await rows.nth(i).evaluate(L.inspectLegendRow);record.glyphs.push(glyph);save();expect(glyph.children.map(c=>c.text)).toEqual([['גבוהה','בינונית','נמוכה'][i],counts.length===1?'100%':'33%',String(counts[i])]);L.assertLegendRow(glyph);}
  const snapshot=await page.evaluate(A.measureAppearance);record.donut=snapshot.donutCenters;await H.capture(page,`stress-${width}-${counts.length}-${counts[0]}`,{events});save();for(const donut of record.donut)for(const t of donut.texts)expect(t.insideInnerRing,JSON.stringify(t)).toBe(true);
 }
 H.assertTransport(events);save();
});
