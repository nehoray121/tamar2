const {test,expect,fixture,navigate,record,shot}=require('../system-e2e-remediation/qa-fixtures.cjs');

for(const width of [1100,390])for(const theme of ['light','dark']){
 test(`[P-01-${width}-${theme}] short viewport keeps Settings and sidebar footer independently reachable`,async({page})=>{
  await page.setViewportSize({width,height:430});const f=await fixture(page);
  const open=async()=>{if(width<901)await page.getByRole('button',{name:'פתיחת תפריט ניווט',exact:true}).click();};
  await open();
  if(theme==='dark')await page.getByRole('button',{name:'מעבר למצב כהה',exact:true}).click();
  const nav=page.locator('aside:visible nav'),settings=nav.getByRole('button',{name:'הגדרות מערכת',exact:true});
  await settings.scrollIntoViewIfNeeded();
  const geometry=await settings.evaluate(button=>{const r=button.getBoundingClientRect(),footer=button.closest('aside').querySelector('.tamar-v22-sidebar-footer').getBoundingClientRect(),hit=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2);return{button:{top:r.top,bottom:r.bottom},footer:{top:footer.top,bottom:footer.bottom},pointerReachable:button.contains(hit),viewport:innerHeight};});
  expect(geometry.pointerReachable).toBe(true);expect(geometry.button.bottom).toBeLessThanOrEqual(geometry.footer.top);expect(geometry.footer.bottom).toBeLessThanOrEqual(geometry.viewport);
  await settings.click();await expect(page.getByRole('heading',{name:`הגדרות - ${f.room.name}`,exact:true})).toBeVisible();
  await shot(page,`P-01-${width}-${theme}-settings`);
  await open();const toggle=page.getByRole('button',{name:theme==='dark'?'מעבר למצב בהיר':'מעבר למצב כהה',exact:true});await expect(toggle).toBeInViewport({ratio:1});await toggle.click();
  await page.getByRole('button',{name:'חזרה לבחירת חדרים',exact:true}).click();await expect(page.getByTestId('organization-entity-open').first()).toBeVisible();
  record(`P-01-${width}-${theme}`,{geometry,ordinarySettingsClick:true,footerThemeClick:true,returnToHierarchy:true});
 });
}
