const {defineConfig}=require('@playwright/test');
const fs=require('node:fs'),path=require('node:path');
const run=JSON.parse(fs.readFileSync(process.env.TAMAR_E2E_RUN_POINTER));
module.exports=defineConfig({
 testDir:path.resolve(__dirname,'..'),
 testMatch:[/system-e2e-remediation\/.*\.spec\.cjs$/, /current-user-integration-verification\/.*\.spec\.cjs$/, /final-plaintext-identity\/acceptance\.spec\.cjs$/, /room-creation-field-contract\/.*\.spec\.cjs$/, /settings-dashboard-test-repair\/repair\.spec\.cjs$/, /full-system-acceptance\/.*\.spec\.cjs$/],
 testIgnore:['**/before-reproduction.spec.cjs'],workers:1,retries:0,timeout:120000,expect:{timeout:12000},
 use:{baseURL:'http://127.0.0.1:38326',channel:'chrome',headless:true,launchOptions:{chromiumSandbox:true},viewport:{width:1600,height:900},actionTimeout:15000,navigationTimeout:30000,trace:'off',video:'off',screenshot:'off'},
 outputDir:path.join(run.output,'private/playwright'),reporter:[['list'],[path.resolve(__dirname,'../system-e2e-remediation/reporter.cjs')]]
});
