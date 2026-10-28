'use strict';
const fs=require('fs'),path=require('path');
const {runCommand}=require('../system-e2e-remediation/supervision.cjs');
const run=JSON.parse(fs.readFileSync(process.env.TAMAR_E2E_RUN_POINTER));
if(!run.aggregate)throw Error('Freeze candidate before execution');
const root=run.candidate,server=path.join(root,'tamar-server'),stage=process.argv[2],label=process.env.TAMAR_STAGE_LABEL||stage;
function files(dir){return fs.existsSync(dir)?fs.readdirSync(dir,{withFileTypes:true}).flatMap(e=>e.isDirectory()?files(path.join(dir,e.name)):/\.test\.(js|cjs|jsx)$/.test(e.name)?[path.join(dir,e.name)]:[]):[];}
const backend=files(path.join(server,'tests')).filter(f=>!f.endsWith('multi-db-migration.integration.test.js')).sort(),frontend=[...files(path.join(root,'tamar-front/src')),...files(path.join(root, 'tamar-front/tests'))].sort();
const npm='C:/Users/nehor/AppData/Roaming/npm/node_modules/npm/bin/npm-cli.js';
const definitions={
 'backend-all':{cwd:server,args:['--test','--test-concurrency=1',...backend],deadlineMs:1800000},
 'backend-focused':{cwd:server,args:['--test','--test-concurrency=1',...process.argv.slice(3)]},
 'frontend-all':{ cwd: path.join(root, 'tamar-front'),args:['--test','--test-concurrency=1',...frontend]},
 'frontend-package':{args:[npm,'test']},'backend-package':{cwd:server,args:[npm,'test'],deadlineMs:1800000},
 build:{args:[npm,'run','build']}, architecture:{cwd:server,args:['scripts/verify-architecture.js']},
 'production-auth':{args:['scripts/verify-production-auth.cjs']},'real-data':{args:['scripts/verify-real-data-integration.cjs']},'local-auth-matrix':{args:['scripts/verify-local-auth-matrix.cjs']},
 'harness-units':{args:['--test','e2e/system-e2e-remediation/supervision.test.cjs','e2e/system-e2e-remediation/event-collector.test.cjs','e2e/full-system-acceptance/font-cache.test.cjs','e2e/full-system-acceptance/auth-budget.test.cjs']},
 'users-controlled':{args:['--test','--test-concurrency=1','e2e/current-user-integration-verification/controlled.test.cjs']},
 'users-api':{args:['e2e/current-user-integration-verification/api-regressions.cjs']},
 'auth-diagnostic':{args:['e2e/system-users-acceptance/auth-diagnostic.cjs'],deadlineMs:180000,inactivityMs:90000},
 migration:{cwd:server,args:['--test','--test-concurrency=1','tests/multi-db-migration.integration.test.js']},
 browser:{args:['node_modules/@playwright/test/cli.js','test','--config=e2e/system-users-acceptance/browser.config.cjs',...process.argv.slice(3)],deadlineMs:process.argv.includes('--grep')?900000:7200000,inactivityMs:480000}
};
const def=definitions[stage];if(!def)throw Error('Unknown stage '+stage);
const ownerPath=path.join(run.output,'private/runtime-regression.json'),owner=JSON.parse(fs.readFileSync(ownerPath));
const env={...process.env,NODE_ENV:stage==='build'?'production':'test',TEST_MONGODB_URI:owner.uri,MONGODB_URI:owner.uri,MONGODB_DATABASE:'tamar_management',TAMAR_TEST_OWNERSHIP:ownerPath,TAMAR_E2E_APP_ROOT:root,TAMAR_E2E_RUN_POINTER:path.join(run.output,'private/run.json'),TAMAR_FULL_ACCEPTANCE:'1',TAMAR_STAGE_LABEL:label,VITE_TAMAR_LOCAL_PERSONAL_NUMBER_LOGIN:'false',CUSTOMER_EMAIL_MODE:'disabled',LOCALAPPDATA:path.join(owner.temporary,'verification-sessions'),TAMAR_EMAIL_QA_OUTPUT:path.join(run.output,'emails',label)};
fs.mkdirSync(env.TAMAR_EMAIL_QA_OUTPUT,{recursive:true});
if(stage==='migration')env.TAMAR_MIGRATION_TEST_OWNER=path.join(run.output,'private/runtime-migration.json');
if(['browser','users-api'].includes(stage)){
 const runtime=JSON.parse(fs.readFileSync(path.join(run.output,'private/runtime.json')));require('../full-system-acceptance/ownership.cjs')(run,runtime);if(runtime.uri===owner.uri)throw Error('Shared regression replica refused');
 env.TAMAR_ACCEPTANCE_FONT_CACHE=path.join(run.output,'private/fonts/manifest.json');env.TAMAR_ACCEPTANCE_AUTH_BUDGET=path.join(run.output,'network/local-auth-attempts.jsonl');
}
const logPath=path.join(run.output,'logs',label+'.log'),resultPath=path.join(run.output,'results',label+'.json');
if(fs.existsSync(logPath)||fs.existsSync(resultPath))throw Error('Evidence overwrite refused');
fs.writeFileSync(path.join(run.output,'manifests',label+'-selection.json'),JSON.stringify({stage,aggregate:run.aggregate,args:def.args,backend:stage==='backend-all'?backend.map(f=>path.relative(root,f)):undefined,frontend:stage==='frontend-all'?frontend.map(f=>path.relative(root,f)):undefined},null,2));
const started=Date.now();
const progress=()=>{if(stage!=='browser')return null;try{const p=JSON.parse(fs.readFileSync(path.join(run.output,'private/browser-progress.json')));return Date.parse(p.at)>=started?p:null;}catch{return null;}};
runCommand({label,cwd:def.cwd||root,env,args:def.args,logPath,deadlineMs:def.deadlineMs||900000,inactivityMs:def.inactivityMs||180000,getProgress:progress,onProgress:p=>console.log(JSON.stringify(p))}).then(result=>{
 const log=fs.readFileSync(logPath,'utf8').replace(/\x1b\[[0-9;]*[A-Za-z]/g,''),counts={};
 for(const key of ['tests','pass','fail','cancelled','skipped'])counts[key]=Number([...log.matchAll(new RegExp('(?:ℹ |# )'+key+' (\\d+)','g'))].at(-1)?.[1]||0);
 if(stage==='browser'){
  const file=path.join(run.output,'attempts/browser.jsonl'),attempts=fs.existsSync(file)?fs.readFileSync(file,'utf8').trim().split('\n').filter(Boolean).map(JSON.parse).filter(a=>a.stage===label&&Date.parse(a.startedAt)>=started):[];
  Object.assign(counts,{tests:attempts.length,pass:attempts.filter(a=>a.runnerStatus==='passed').length,fail:attempts.filter(a=>['failed','timedOut'].includes(a.runnerStatus)).length,skipped:attempts.filter(a=>a.runnerStatus==='skipped').length,cancelled:attempts.filter(a=>a.runnerStatus==='interrupted').length});
 }
 fs.writeFileSync(resultPath,JSON.stringify({...result,aggregate:run.aggregate,counts},null,2),{flag:'wx'});console.log(JSON.stringify({stage,label,status:result.status,code:result.code,counts}));process.exitCode=result.code||0;
}).catch(e=>{console.error(e);process.exitCode=1;});
