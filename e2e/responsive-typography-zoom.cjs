'use strict';
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),assert=require('node:assert/strict');
const {chromium,expect}=require('@playwright/test');
const output=path.resolve('Tamar-Typography-Evidence/zoom');fs.mkdirSync(output,{recursive:true});
process.env.TAMAR_RESPONSIVE_OUTPUT=output;
const H=require('./responsive-viewport/helpers.cjs'),{surface,inspect}=require('./responsive-viewport/surface-audit.cjs');
(async()=>{
 const profile=fs.mkdtempSync(path.join(os.tmpdir(),'tamar-type-zoom-'));
 const context=await chromium.launchPersistentContext(profile,{channel:'chrome',headless:false,viewport:null,locale:'he-IL',serviceWorkers:'block',args:['--window-size=1500,1000']});
 const report={method:'Real Chrome Appearance page zoom in a disposable profile. No CSS zoom or DPR simulation.',profile,cases:[]};
 const prefs=await context.newPage();await prefs.goto('chrome://settings/appearance');
 try{
  for(const [key,view]of [['dashboard','dashboard'],['open-inquiries','open_complaints'],['new-inquiry','new_complaint'],['inquiry-details','open_complaints'],['settings','settings']])for(const theme of ['light','dark']){
   // H.open exposes a binding once per page, so use a fresh page per surface.
   const p=await context.newPage();await prefs.locator('#zoomLevel').selectOption('1');
   const events=await H.open(p,{theme,populated:true,view});
   const root=key==='dashboard'?p.locator('main').first():await surface(p,key,events);
   const base=await p.evaluate(()=>({width:innerWidth,height:innerHeight,dpr:devicePixelRatio,outerWidth,outerHeight}));
   for(const zoom of [1,1.25,1.5,2]){
    await prefs.locator('#zoomLevel').selectOption(String(zoom));await p.bringToFront();
    await expect.poll(async()=>await p.evaluate(()=>devicePixelRatio)/base.dpr).toBeCloseTo(zoom,2);
    await H.stable(p);
    const m=await p.evaluate(()=>({width:innerWidth,height:innerHeight,dpr:devicePixelRatio,outerWidth,outerHeight,docWidth:document.documentElement.scrollWidth,rootFont:getComputedStyle(document.documentElement).fontSize}));
    assert.equal(m.outerWidth,base.outerWidth);assert.ok(m.docWidth<=m.width+1);
    const audit=await inspect(root),id=`${key}-${theme}-${zoom}`;
    await p.screenshot({path:path.join(output,id+'.png')});report.cases.push({id,zoom,base,...m,failures:audit.failures});
    fs.writeFileSync(path.join(output,'report.json'),JSON.stringify(report,null,2));console.log(id,audit.failures.length);
   }
   await p.close();
  }
 }finally{await prefs.locator('#zoomLevel').selectOption('1').catch(()=>{});await context.close();fs.writeFileSync(path.join(output,'report.json'),JSON.stringify(report,null,2));}
})().catch(e=>{console.error(e);process.exitCode=1});
