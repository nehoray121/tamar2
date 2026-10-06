const {defineConfig}=require('@playwright/test');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const run=JSON.parse(fs.readFileSync(process.env.TAMAR_E2E_RUN_POINTER));
module.exports=defineConfig({testDir:__dirname,testMatch:/.*\.spec\.cjs$/,workers:1,retries:0,timeout:120000,expect:{timeout:12000},use:{channel:'chrome',headless:true,viewport:{width:1600,height:900},actionTimeout:12000,screenshot:'off',trace:'off',video:'off'},outputDir:path.join(os.tmpdir(),`tamar-current-users-browser-${run.runId}`),reporter:[['list']]});
