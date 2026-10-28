'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const run=JSON.parse(fs.readFileSync(path.join(__dirname,'run.json'))),root=run.workspace;
const file=path.join(root,'tamar-server/tests/phase7av-ticket-messages-contract.test.js');
const {runCommand}=require(path.join(root,'e2e/system-e2e-remediation/supervision.cjs'));
const env={...process.env,NODE_ENV:'test',TEST_MONGODB_URI:'mongodb://127.0.0.1:1/qa_unavailable?serverSelectionTimeoutMS=100',MONGODB_URI:'mongodb://127.0.0.1:1/qa_unavailable?serverSelectionTimeoutMS=100',CUSTOMER_EMAIL_MODE:'disabled'};delete env.TAMAR_TEST_OWNERSHIP;
const label=process.argv[2]||'guard-before';
const sourceSha256=crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
runCommand({label,args:['--require',path.join(__dirname,'safety.cjs'),'--test','--test-reporter=tap','--test-name-pattern=test database helper hard-fails',file],cwd:root,env,logPath:path.join(run.output,'logs',label+'.log'),deadlineMs:60000,inactivityMs:30000}).then(r=>{fs.writeFileSync(path.join(run.output,'results',label+'.json'),JSON.stringify({...r,sourceSha256,classification:'TEST_HARNESS_COUPLING',databaseConnected:false},null,2),{flag:'wx'});console.log(JSON.stringify({label,status:r.status,code:r.code}));process.exitCode=r.code;});
