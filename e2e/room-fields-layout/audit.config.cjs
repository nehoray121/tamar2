const {defineConfig}=require('@playwright/test');
const fs=require('node:fs');
const path=require('node:path');
const audit=JSON.parse(fs.readFileSync(process.env.TAMAR_E2E_RUN_POINTER));
module.exports=defineConfig({testDir:__dirname,testMatch:/layout\.spec\.cjs$/,workers:1,retries:0,timeout:180000,expect:{timeout:12000},use:{channel:'chrome',headless:true,viewport:{width:1600,height:900},actionTimeout:15000,navigationTimeout:30000},outputDir:path.join(audit.output,`private/playwright-${Date.now()}`),reporter:[['list']]});
