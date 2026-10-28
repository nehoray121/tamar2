const {defineConfig}=require('@playwright/test');
const fs=require('fs'),path=require('path');
const run=JSON.parse(fs.readFileSync(process.env.TAMAR_E2E_RUN_POINTER));
const original=require('../full-system-acceptance/browser.config.cjs');
const selection=process.env.TAMAR_BROWSER_SELECTION?JSON.parse(fs.readFileSync(process.env.TAMAR_BROWSER_SELECTION)):null;
const escape=value=>value.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
if(selection&&(!selection.tests?.length||selection.runId!==run.runId))throw Error('Invalid explicit browser continuation selection');
module.exports=defineConfig({...original,testDir:path.resolve(__dirname,'..'),testMatch:[...original.testMatch,/system-users-acceptance\/.*\.spec\.cjs$/],...(selection?{grep:new RegExp('(?:'+[...new Set(selection.tests.map(t=>escape(t.title)))].join('|')+')$')}:{}),globalTimeout:7200000,workers:1,retries:0,outputDir:path.join(run.output,'private/playwright'),reporter:[['list'],[path.resolve(__dirname,'../system-e2e-remediation/reporter.cjs')]]});
