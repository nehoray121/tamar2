const {defineConfig}=require('@playwright/test');
const path=require('node:path');
const base=require('../system-users-acceptance/browser.config.cjs');
module.exports=defineConfig({...base,
 testMatch:[...base.testMatch,/user-audit-remediation\/(qa-connected|qa-additional|creation-layout)\.spec\.cjs$/,/system-socket-qa\/.*\.spec\.cjs$/],
 testIgnore:[...base.testIgnore,'**/customer-email*.spec.cjs','**/customer-email-notifications/**','**/ticket-sections.spec.cjs'],
 workers:1,retries:0,globalTimeout:3600000,
 reporter:[['list'],[path.resolve(__dirname,'../system-e2e-remediation/reporter.cjs')]]
});
