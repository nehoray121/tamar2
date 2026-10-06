const {defineConfig}=require('@playwright/test');
const fs=require('node:fs'),path=require('node:path');
const run=JSON.parse(fs.readFileSync(path.join(__dirname,'active-run.json')));
module.exports=defineConfig({testDir:__dirname,testMatch:/repair\.spec\.cjs$/,workers:1,retries:0,timeout:120000,expect:{timeout:10000},use:{channel:'chrome',headless:true,viewport:{width:1600,height:900},actionTimeout:12000},outputDir:path.join(run.output,'private',`browser-${Date.now()}`),reporter:[['list']]});
