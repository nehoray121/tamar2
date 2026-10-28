'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {runCommand}=require('../system-e2e-remediation/supervision.cjs');
const run=JSON.parse(fs.readFileSync(process.env.TAMAR_E2E_RUN_POINTER||path.join(__dirname,'active-run.json')));
const root=run.candidate||run.root,server=path.join(root,'tamar-server'),stage=process.argv[2],label=process.env.TAMAR_STAGE_LABEL||stage;
function files(dir){return fs.existsSync(dir)?fs.readdirSync(dir,{withFileTypes:true}).flatMap(e=>e.isDirectory()?files(path.join(dir,e.name)):/\.test\.(js|cjs|jsx)$/.test(e.name)?[path.join(dir,e.name)]:[]):[];}
const excluded=file=>/customer-notification|customerNotifications\.test/.test(file);
const allBackend=files(path.join(server,'tests')).sort(),allFrontend=[...files(path.join(root,'tamar-front/src')),...files(path.join(root, 'tamar-front/tests'))].sort();
const backend=allBackend.filter(f=>!excluded(f)&&!f.endsWith('multi-db-migration.integration.test.js')),frontend=allFrontend.filter(f=>!excluded(f));
const offline=backend.filter(f=>/\.unit\.test\.(js|cjs)$|architecture\.test\.js$|phase4-contract\.test\.js$|no-routes\.test\.js$|role-policy\.test\.js$/.test(f));
const npm='C:/Users/nehor/AppData/Roaming/npm/node_modules/npm/bin/npm-cli.js';
const guard=path.join(root,'e2e/system-socket-qa/no-regular-db.cjs');
const nodeTests=list=>['--require',guard,'--test','--test-concurrency=1',...list];
const diagnostics=['socket/client-lifecycle.unit.test.cjs','users/environment-request-contract.test.cjs','workflows/field-copy-operation-count.test.cjs'].map(f=>path.join(root,'e2e/system-socket-qa',f));
const definitions={
 'new-diagnostics':{args:nodeTests(diagnostics),selection:diagnostics},
 'frontend-applicable':{ cwd: path.join(root, 'tamar-front'),args:nodeTests(frontend),selection:frontend},
 'backend-offline':{cwd:server,args:nodeTests(offline),selection:offline},
 'backend-applicable':{cwd:server,args:nodeTests(backend),selection:backend,database:true,deadlineMs:1800000},
 'socket-focused':{cwd:server,args:nodeTests(['p1-socket-authorization.unit.test.js','phase11-socket.unit.test.js','real-data-access-realtime.unit.test.js'].map(f=>path.join(server,'tests',f)))},
 build:{args:[npm,'run','build']},architecture:{cwd:server,args:['scripts/verify-architecture.js']},
 'production-auth':{args:['scripts/verify-production-auth.cjs']},'real-data':{args:['scripts/verify-real-data-integration.cjs']},'local-auth-matrix':{args:['scripts/verify-local-auth-matrix.cjs']},
 'harness-units':{args:nodeTests(['e2e/system-e2e-remediation/supervision.test.cjs','e2e/system-e2e-remediation/event-collector.test.cjs','e2e/full-system-acceptance/font-cache.test.cjs','e2e/full-system-acceptance/auth-budget.test.cjs'])},
 browser:{args:['node_modules/@playwright/test/cli.js','test','--config=e2e/system-socket-qa/browser.config.cjs',...process.argv.slice(3)],database:true,deadlineMs:3600000,inactivityMs:480000}
};
const def=definitions[stage];if(!def)throw Error('Unknown stage '+stage);
const start=JSON.parse(fs.readFileSync(path.join(run.output,'manifests/starting-source.json')));
const hash=file=>crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const prod=start.files.filter(f=>/^(tamar-front\/src|tamar-server\/src|scripts|tamar-server\/scripts)\//.test(f.path)&&!f.path.includes('/__tests__/'));
const drift=prod.filter(f=>!fs.existsSync(path.join(run.root,f.path))||hash(path.join(run.root,f.path))!==f.sha256);
if(drift.length)throw Error('Production source changed during read-only QA: '+drift.map(f=>f.path).join(','));
const blockedUri='mongodb://127.0.0.1:1/qa_unavailable?serverSelectionTimeoutMS=100';
const env={...process.env,NODE_ENV:stage==='build'?'production':'test',MONGODB_URI:blockedUri,TEST_MONGODB_URI:blockedUri,MONGODB_DATABASE:'tamar_management',TAMAR_E2E_APP_ROOT:root,TAMAR_E2E_RUN_POINTER:path.join(run.output,'private/run.json'),TAMAR_STAGE_LABEL:label,TAMAR_FULL_ACCEPTANCE:'1',VITE_TAMAR_LOCAL_PERSONAL_NUMBER_LOGIN:'false',LOCALAPPDATA:path.join(run.output,'private/offline-local-app-data')};
for(const key of Object.keys(env))if(key.startsWith('SMTP_')||key.startsWith('CUSTOMER_EMAIL_'))delete env[key];env.CUSTOMER_EMAIL_MODE='disabled';
if(def.database){
 const ownerPath=path.join(run.output,'private/runtime-regression.json');if(!fs.existsSync(ownerPath))throw Error('BLOCKED: no approved owned isolated replica; regular DB forbidden');
 const owner=JSON.parse(fs.readFileSync(ownerPath));if(owner.runId!==run.runId||owner.port!==38523)throw Error('Foreign owner');
 Object.assign(env,{MONGODB_URI:owner.uri,TEST_MONGODB_URI:owner.uri,TAMAR_TEST_OWNERSHIP:ownerPath});
 if(stage==='browser'){const runtime=JSON.parse(fs.readFileSync(path.join(run.output,'private/runtime.json')));require('../full-system-acceptance/ownership.cjs')(run,runtime);Object.assign(env,{TAMAR_ACCEPTANCE_FONT_CACHE:path.join(run.output,'private/fonts/manifest.json'),TAMAR_ACCEPTANCE_AUTH_BUDGET:path.join(run.output,'network/local-auth-attempts.jsonl')});}
}
const logPath=path.join(run.output,'logs',label+'.log'),resultPath=path.join(run.output,'results',label+'.json');
if(fs.existsSync(logPath)||fs.existsSync(resultPath))throw Error('Evidence overwrite refused');
fs.writeFileSync(path.join(run.output,'manifests',label+'-selection.json'),JSON.stringify({stage,sourceAggregate:run.aggregate||start.aggregate,sourceRoot:root,productionHashesVerified:prod.length,customerEmailExcluded:true,excludedCustomerEmail:[...allBackend,...allFrontend].filter(excluded).map(f=>path.relative(root,f)),selected:def.selection?.map(f=>({file:path.relative(root,f),sha256:hash(f)})),args:def.args},null,2));
runCommand({label,cwd:def.cwd||root,env,args:def.args,logPath,deadlineMs:def.deadlineMs||900000,inactivityMs:def.inactivityMs||180000,onProgress:p=>console.log(JSON.stringify(p))}).then(result=>{
 const text=fs.readFileSync(logPath,'utf8').replace(/\x1b\[[0-9;]*[A-Za-z]/g,''),counts={};
 for(const key of ['tests','pass','fail','cancelled','skipped'])counts[key]=Number([...text.matchAll(new RegExp('(?:ℹ |# )'+key+' (\\d+)','g'))].at(-1)?.[1]||0);
 const record={...result,sourceAggregate:run.aggregate||start.aggregate,sourceRoot:root,counts,customerEmailExcluded:true,actualDatabaseIntegration:!!def.database};
 fs.writeFileSync(resultPath,JSON.stringify(record,null,2),{flag:'wx'});console.log(JSON.stringify({stage,label,status:result.status,code:result.code,counts}));process.exitCode=result.code||0;
}).catch(error=>{console.error(error);process.exitCode=1;});
