const {defineConfig}=require('@playwright/test');
const fs=require('node:fs');
const path=require('node:path');
const run=JSON.parse(fs.readFileSync(process.env.TAMAR_E2E_RUN_POINTER));
module.exports=defineConfig({testDir:__dirname,testMatch:/correction\.spec\.cjs$/,workers:1,retries:0,timeout:120000,expect:{timeout:12000},use:{channel:'chrome',headless:true,viewport:{width:2048,height:1088},actionTimeout:12000},outputDir:path.join(run.output,'private',`playwright-${Date.now()}`),reporter:[['list']]});
