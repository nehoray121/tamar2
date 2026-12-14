const fs=require('fs'),path=require('path'),os=require('os'),assert=require('assert/strict');
const {chromium,expect}=require('@playwright/test');
const output=path.resolve('Tamar-Typography-Evidence/preferences');fs.mkdirSync(output,{recursive:true});process.env.TAMAR_RESPONSIVE_OUTPUT=output;
const H=require('./responsive-viewport/helpers.cjs');
(async()=>{
 const context=await chromium.launchPersistentContext(fs.mkdtempSync(path.join(os.tmpdir(),'tamar-type-prefs-')),{channel:'chrome',headless:false,viewport:null,args:['--window-size=1500,1000']});
 const report={method:'Actual Chrome Appearance default font size and native page zoom, in a temporary profile',cases:[]};
 const prefs=await context.newPage();await prefs.goto('chrome://settings/appearance');
 const fonts=prefs.locator('select').filter({has:prefs.locator('option[value="24"]')});
 try{
  const p=await context.newPage();await H.open(p,{theme:'light',populated:true,view:'open_complaints'});await p.getByTestId('board-item-row').first().waitFor();
  for(const size of [16,20,24]){
   await fonts.selectOption(String(size));await expect.poll(()=>p.evaluate(()=>parseFloat(getComputedStyle(document.documentElement).fontSize))).toBe(size);await H.stable(p);
   const m=await p.evaluate(()=>({root:getComputedStyle(document.documentElement).fontSize,rows:[...document.querySelectorAll('article.tamar-configured-inquiry-row')].map(r=>({height:r.getBoundingClientRect().height,font:getComputedStyle(r.querySelector('.inquiry-secondary-text')).fontSize})),overflow:document.documentElement.scrollWidth>innerWidth}));
   assert.ok(m.rows.every(r=>r.height>=size*3.5));assert.equal(m.overflow,false);report.cases.push({id:'default-font-'+size,...m});await p.screenshot({path:path.join(output,'default-font-'+size+'.png')});
  }
  await fonts.selectOption('16');await p.close();
  const live=await context.newPage();await live.route('http://127.0.0.1:5197/**',route=>route.continue());await live.goto('http://127.0.0.1:5197/approval-preview');await live.frameLocator('iframe').locator('#fb .num').waitFor();const base=await live.evaluate(()=>devicePixelRatio);
  for(const zoom of [1,1.25,1.5,2]){
   await prefs.locator('#zoomLevel').selectOption(String(zoom));await expect.poll(async()=>await live.evaluate(()=>devicePixelRatio)/base).toBeCloseTo(zoom,2);
   await live.waitForTimeout(400);const data=await live.frameLocator('iframe').locator('body').evaluate(()=>{const b=document.querySelector('#fb'),r=b.getBoundingClientRect();return {width:innerWidth,height:innerHeight,font:getComputedStyle(document.querySelector('.sub')).fontSize,scrollX:document.documentElement.scrollWidth>innerWidth,scrollY:document.documentElement.scrollHeight>innerHeight,clipped:[...b.children].some(e=>e.getBoundingClientRect().bottom>r.bottom+1)}});
   assert.equal(data.scrollX,false);assert.equal(data.clipped,false);report.cases.push({id:'live-native-zoom-'+zoom,...data});await live.screenshot({path:path.join(output,'live-zoom-'+zoom+'.png')});
  }
 }finally{await fonts.selectOption('16').catch(()=>{});await prefs.locator('#zoomLevel').selectOption('1').catch(()=>{});await context.close();fs.writeFileSync(path.join(output,'report.json'),JSON.stringify(report,null,2));}
})().catch(e=>{console.error(e);process.exitCode=1});
