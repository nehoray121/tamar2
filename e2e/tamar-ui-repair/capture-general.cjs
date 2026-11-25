const fs=require('node:fs'),path=require('node:path');
process.env.TAMAR_REPAIR_OUTPUT=path.resolve(__dirname,'../../artifacts/tamar-ui-repair-20261101');
const {chromium,expect}=require('@playwright/test'),H=require('../dashboard-settings-repair/browser-helpers.cjs');
(async()=>{const browser=await chromium.launch({channel:'chrome',headless:true});try{
  for(const theme of ['light','dark']){
    const {page,context,errors}=await H.open(browser,'room',theme);
    await page.getByRole('button',{name:'הגדרות מערכת',exact:true}).click();
    await page.getByRole('button',{name:'הגדרות כלליות',exact:true}).click();
    await expect(page.getByTestId('sla-policy-version')).toBeVisible();
    for(const [width,height] of [[1366,768],[1920,1080],[2560,1440]]){
      await page.setViewportSize({width,height});
      await page.evaluate(async()=>{await document.fonts.ready;await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));});
      expect(await page.locator('.tamar-settings-content').evaluate(el=>el.scrollWidth-el.clientWidth)).toBeLessThanOrEqual(2);
      await page.screenshot({path:path.join(H.output,`settings-general-${theme}-${width}x${height}.png`)});
      console.log(`PASS loaded general settings ${theme} ${width}x${height}`);
    }
    expect(errors).toEqual([]);await context.close();
  }
}finally{await browser.close();}})().catch(e=>{console.error(e);process.exitCode=1;});
