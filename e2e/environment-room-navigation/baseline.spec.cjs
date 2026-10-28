'use strict';
const {candidate}=require('./settings.cjs'),{test,expect}=require(require('node:path').join(candidate,'node_modules/@playwright/test')),H=require('./helpers.cjs');
test('before explicit single-room environment stays at room directory',async({page})=>{
 const events=await H.open(page),data=await page.evaluate(()=>window.__TAMAR_ENV_FIXTURE__);await H.choose(page,data.options.environments[0].id);
 const record={state:await H.state(page),geometry:await H.geometry(page),events};H.save('before-single-auto-entry',record);await H.screenshot(page,'before-single-auto-entry');expect(record.state.view).toBe('hierarchy');expect(record.state.roomId).toBe(null);await expect(page.getByRole('heading',{name:'בחירת חדר',exact:true})).toBeVisible();
});
for(const [width,height]of[[1653,855],[1713,896],[1208,588]])for(const theme of['light','dark'])for(const surface of['environments','subenvironments','rooms'])test(`before ${surface} ${width}x${height} ${theme} long`,async({page})=>{
 const name=`before-${surface}-${width}x${height}-${theme}-long`,events=await H.open(page,{surface,dataset:'long',width,height,theme}),data=await page.evaluate(()=>window.__TAMAR_ENV_FIXTURE__);
 if(surface!=='environments'){await H.choose(page,data.targetEnvironment);if(surface==='rooms'){const parent=data.options.subEnvironments.find(s=>s.environmentId===data.targetEnvironment);await page.locator(`[data-entity-id="${parent.id}"]`).getByTestId('organization-entity-open').click();}}
 const initial=await H.geometry(page);await H.screenshot(page,name+'-initial');const cards=page.getByTestId(surface==='environments'?'organization-environment-option':'organization-entity-card');if(await cards.count()){await cards.last().scrollIntoViewIfNeeded();await H.screenshot(page,name+'-last');}H.save(name,{state:await H.state(page),initial,after:await H.geometry(page),events,captureOnly:true});H.assertTransport(events);
});
