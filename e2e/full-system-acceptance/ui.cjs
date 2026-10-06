const {expect}=require('@playwright/test');
async function chooseOption(locator,selection,options){
 await expect(locator).toBeVisible();
 if(await locator.evaluate(node=>node.tagName)==='SELECT')return locator.selectOption(selection,options);
 if(Array.isArray(selection))throw Error('Custom single-select cannot accept multiple options');
 const label=typeof selection==='string'?selection:selection.label;
 if(typeof label!=='string')throw Error('Custom combobox requires the visible option label');
 await locator.click();const menu=locator.page().getByRole('listbox');await expect(menu).toBeVisible();
 await menu.getByRole('option',{name:label,exact:true}).click();await expect(menu).toHaveCount(0);await expect(locator).toHaveAttribute('title',label);
}
async function expectValue(locator,value,options){
 await expect(locator).toBeAttached();
 if(await locator.evaluate(node=>node.tagName)!=='BUTTON')return expect(locator).toHaveValue(value,options);
 if(value!=='')return expect(locator).toHaveAttribute('title',value,options);
 if(await locator.isEnabled()){
  // The first option is the actual empty value, even with a custom placeholder.
  await locator.click();const menu=locator.page().getByRole('listbox');
  await expect(menu.getByRole('option').first()).toHaveAttribute('aria-selected','true',options);
  await locator.press('Escape');await expect(menu).toHaveCount(0);return;
 }
 // An unavailable custom selector renders an explicit empty-state label.
 // Persistence assertions in callers separately prove the stale value is gone.
 const label=await locator.getAttribute('aria-label');
 await expect.poll(()=>locator.getAttribute('title'),options).toMatch(new RegExp(`^(?:בחר/י קודם .+|השדה אינו חל על הבחירה הנוכחית|השדה המשפיע אינו זמין|${String(label).replace(/[.*+?^${}()|[\]\\]/g,'\\$&')})$`));
}
module.exports={chooseOption,expectValue};
