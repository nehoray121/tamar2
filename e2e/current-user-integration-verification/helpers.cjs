const shared=require('../final-plaintext-identity/helpers.cjs');
const {expect}=shared;
async function enterRoom(page,roomName='Room A'){
  const sub=page.locator('article').filter({has:page.getByRole('heading',{name:'SubEnvironment SE1',exact:true})});
  const cards=page.locator('article').filter({has:page.getByRole('heading',{name:roomName,exact:true})});
  const dashboard=page.getByRole('heading',{name:'דשבורד',exact:true});
  await expect(sub.or(cards).or(dashboard).first()).toBeVisible();
  if(await sub.isVisible())await sub.getByTestId('organization-entity-open').click();
  if(!(await dashboard.isVisible()))await cards.getByRole('button',{name:'פתח חדר',exact:true}).click();
  await expect(dashboard).toBeVisible();
}
async function navigate(page,name){
  const menu=page.getByRole('button',{name:'פתיחת תפריט ניווט',exact:true});if(await menu.isVisible())await menu.click();
  await page.locator('aside nav').getByRole('button',{name,exact:true}).click();
}
module.exports={...shared,enterRoom,navigate};
