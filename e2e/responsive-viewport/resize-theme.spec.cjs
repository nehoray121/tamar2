'use strict';
const R=require('../dashboard-restoration/affected-geometry.cjs');
const {test,expect}=require('@playwright/test'),H=require('./helpers.cjs');
test('repeated resize and real theme button preserve populated chart data and geometry',async({page})=>{
 const events=await H.open(page,{width:1208,height:588,theme:'light',populated:true}),initial=await page.locator('.tamar-claude-donut__center strong').innerText();
 for(const [index,[width,height]]of [[390,740],[1208,500],[1920,1080],[768,600],[1208,588]].entries()){
  await page.setViewportSize({width,height});await H.stable(page);const theme=await page.locator('html').getAttribute('data-theme'),toggle=page.getByRole('button',{name:theme==='light'?'מעבר למצב כהה':'מעבר למצב בהיר',exact:true});
  let drawer=false;if(!await toggle.isVisible()){await page.getByRole('button',{name:'פתיחת תפריט ניווט',exact:true}).click();drawer=true;}
  await H.reachable(toggle);await toggle.click();await expect(page.locator('html')).toHaveAttribute('data-theme',theme==='light'?'dark':'light');if(drawer)await page.getByRole('button',{name:'סגירת תפריט',exact:true}).click();await H.stable(page);
  expect(await page.locator('.tamar-claude-donut__center strong').innerText()).toBe(initial);await R.assertAffectedGeometry(page,await H.capture(page,`resize-theme-${index}-${width}x${height}`,{events}));
 }
 H.assertTransport(events);
});
