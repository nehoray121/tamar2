const path=require('node:path');
const {defineConfig}=require('@playwright/test');
if(!process.env.TAMAR_RESPONSIVE_OUTPUT)throw Error('TAMAR_RESPONSIVE_OUTPUT required');
module.exports=defineConfig({testDir:'./e2e/responsive-viewport',timeout:60000,expect:{timeout:15000},fullyParallel:false,workers:1,retries:0,forbidOnly:true,reporter:[['list'],['json',{outputFile:path.join(process.env.TAMAR_RESPONSIVE_OUTPUT,'playwright-results.json')}]],outputDir:path.join(process.env.TAMAR_RESPONSIVE_OUTPUT,'test-results'),use:{channel:'chrome',headless:true,locale:'he-IL',serviceWorkers:'block',trace:'retain-on-failure',screenshot:'only-on-failure'}});
