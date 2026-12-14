/* Read-only UI audit against the repository's isolated synthetic fixtures. */
'use strict';
const fs = require('node:fs'), path = require('node:path');
const { chromium, expect } = require('@playwright/test');
const phase = process.argv[2] || 'after';
const output = path.resolve('Tamar-Typography-Evidence', phase);
fs.mkdirSync(output, {recursive:true});
process.env.TAMAR_RESPONSIVE_OUTPUT = output;
if(process.env.TAMAR_TYPOGRAPHY_BASELINE==='1'){
 process.env.TAMAR_FIXTURE_ORIGIN='http://127.0.0.1:5196';
 require('./responsive-viewport/settings.cjs').origin=process.env.TAMAR_FIXTURE_ORIGIN;
}
const H = require('./responsive-viewport/helpers.cjs');
const {surface, inspect} = require('./responsive-viewport/surface-audit.cjs');
const sizes = [[1366,768],[1440,900],[1920,1080],[2560,1440],[3840,2160],[1366,600]];
const surfaces = [['dashboard','dashboard'],['open-inquiries','open_complaints'],['history','history'],['my-tasks','my_tasks'],['new-inquiry','new_complaint'],['settings','settings'],['field-editor','settings'],['control','super_admin'],['access','access_requests'],['boards','external'],['intake','intake_requests'],['inquiry-details','open_complaints']];
const report = {phase, synthetic:true, cases:[]};
async function metrics(page) {
 return page.evaluate(() => {
  const selectors = ['h1','h2','.tamar-claude-kpi-value','.tamar-claude-card-title','.inquiry-primary-text','.inquiry-secondary-text','.tamar-v22-sidebar-item','label','input','button'];
  const fonts = Object.fromEntries(selectors.map(s => [s,[...document.querySelectorAll(s)].filter(e=>e.checkVisibility()).slice(0,6).map(e=>({text:e.textContent.slice(0,60),size:getComputedStyle(e).fontSize,line:getComputedStyle(e).lineHeight,classes:e.className}))]));
  return {width:innerWidth,height:innerHeight,dpr:devicePixelRatio,documentWidth:document.documentElement.scrollWidth,fonts,rows:[...document.querySelectorAll('article.tamar-configured-inquiry-row')].map(e=>({height:e.getBoundingClientRect().height,columns:[...e.querySelectorAll('[data-column-id]')].map(c=>c.dataset.columnId)})),sidebar:document.querySelector('aside')?.getBoundingClientRect().width};
 });
}
(async()=>{
 const browser = await chromium.launch({channel:'chrome',headless:true});
 report.browser = browser.version();
 try {
  for(const [key,view] of surfaces.filter(([key])=>!process.env.TAMAR_TYPOGRAPHY_SURFACES||process.env.TAMAR_TYPOGRAPHY_SURFACES.split(',').includes(key))) for(const theme of ['light','dark']) {
   const context = await browser.newContext({locale:'he-IL',serviceWorkers:'block'}), page=await context.newPage();
   let events, root;
   try {
    events=await H.open(page,{width:1366,height:768,theme,populated:true,view});
    root=key==='dashboard'?page.locator('main').first():await surface(page,key,events);
    if(key==='intake')await page.getByTestId('board-item-row').first().waitFor({timeout:10000});
    for(const [width,height] of sizes){
     const id=`${key}-${width}x${height}-${theme}`;
     await page.setViewportSize({width,height}); await H.stable(page);
     const data=await metrics(page), audit=await inspect(root);
     await page.screenshot({path:path.join(output,id+'.png')});
     const entry={id,...data,failures:audit.failures};
     report.cases.push(entry); fs.writeFileSync(path.join(output,'report.json'),JSON.stringify(report,null,2));
     console.log(id+' '+audit.failures.length+' geometry findings');
    }
    report.cases.push({id:`${key}-${theme}-transport`,errors:events.errors,httpErrors:events.httpErrors,blocked:events.blocked});
   }catch(error){report.cases.push({id:`${key}-${theme}`,error:error.stack}); console.log(key,theme,error.message.slice(0,180));}
   finally{await context.close();}
  }
  if(process.env.TAMAR_TYPOGRAPHY_BASELINE==='1') return;
  const page=await browser.newPage();
  await page.goto('http://127.0.0.1:5197/approval-preview');
  const frame=page.frameLocator('iframe');await frame.locator('#fb .num').waitFor();
  for(const [width,height] of sizes){
   await page.setViewportSize({width,height}); await page.waitForTimeout(400);
   const data=await frame.locator('body').evaluate(()=>{
    const rect=e=>{const r=e.getBoundingClientRect();return {x:r.x,y:r.y,width:r.width,height:r.height,bottom:r.bottom,right:r.right}};
    return {width:innerWidth,height:innerHeight,documentWidth:document.documentElement.scrollWidth,documentHeight:document.documentElement.scrollHeight,rootFont:getComputedStyle(document.documentElement).fontSize,parts:Object.fromEntries(['#app','#kpi','#main','#sw','.ft','.num','.sub','.ib','.tgs'].map(s=>[s,{...rect(document.querySelector(s)),font:getComputedStyle(document.querySelector(s)).fontSize}]))};
   });
   const id=`live-${width}x${height}`;await page.screenshot({path:path.join(output,id+'.png')});report.cases.push({id,...data});
  }
 }finally{await browser.close();fs.writeFileSync(path.join(output,'report.json'),JSON.stringify(report,null,2));}
})().catch(e=>{console.error(e);process.exitCode=1});
