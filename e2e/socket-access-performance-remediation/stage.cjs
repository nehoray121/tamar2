'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const run=JSON.parse(fs.readFileSync(path.join(__dirname,'run.json'))),root=run.candidate||run.workspace;
const {runCommand}=require(path.join(root,'e2e/system-e2e-remediation/supervision.cjs'));
const stage=process.argv[2],label=process.env.TAMAR_STAGE_LABEL||stage;
function walk(dir){return fs.existsSync(dir)?fs.readdirSync(dir,{withFileTypes:true}).flatMap(e=>e.isDirectory()?walk(path.join(dir,e.name)):/\.test\.(js|cjs|jsx)$/.test(e.name)?[path.join(dir,e.name)]:[]):[];}
const email=f=>/customer[-]?email|customer[-]?notification/i.test(f);
const frontend=[...walk(path.join(root,'tamar-front/src')),...walk(path.join(root,'tests'))].filter(f=>!email(f)).sort();
const allBackend=walk(path.join(root,'tamar-server/tests')).filter(f=>!email(f)).sort();
const backend=allBackend.filter(f=>!f.includes('.integration.'));
const safety=path.join(__dirname,'safety.cjs').replaceAll('\\','/');
const testArgs=selection=>['--require',safety,'--test','--test-reporter=tap','--test-reporter-destination=stdout','--test-reporter='+require('node:url').pathToFileURL(path.join(__dirname,'reporter.cjs')).href,'--test-reporter-destination='+path.join(run.output,'results',label+'-tests.jsonl'),'--test-concurrency=1',...selection];
const definitions={
 diagnostics:{selection:['e2e/system-socket-qa/users/environment-request-contract.test.cjs','e2e/system-socket-qa/independent/schema-boundary.unit.test.cjs','e2e/system-socket-qa/workflows/field-copy-operation-count.test.cjs'].map(f=>path.join(root,f))},
 frontend:{selection:frontend,args:testArgs(frontend)},backend:{selection:backend,args:testArgs(backend),cwd:path.join(root,'tamar-server')},
 harness:{selection:['e2e/system-e2e-remediation/supervision.test.cjs','e2e/system-e2e-remediation/event-collector.test.cjs','e2e/full-system-acceptance/font-cache.test.cjs','e2e/full-system-acceptance/auth-budget.test.cjs'].map(f=>path.join(root,f))},
 build:{args:[path.join(root,'tamar-front/node_modules/vite/bin/vite.js'), 'build',path.join(root, 'tamar-front')]},
 architecture:{args:['scripts/verify-architecture.js'],cwd:path.join(root,'tamar-server')},
 'production-auth':{args:['scripts/verify-production-auth.cjs']},'real-data':{args:['scripts/verify-real-data-integration.cjs']},'local-auth-matrix':{args:['scripts/verify-local-auth-matrix.cjs']},
 discovery:{args:['node_modules/@playwright/test/cli.js','test','--config=e2e/system-socket-qa/browser.config.cjs','--list','--reporter=json']}
};
const def=definitions[stage];if(!def)throw Error('Unknown stage');if(!def.args)def.args=testArgs(def.selection);
const sha=file=>crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const env={...process.env,NODE_ENV:stage==='build'?'production':'test',MONGODB_URI:'mongodb://127.0.0.1:1/qa_unavailable?serverSelectionTimeoutMS=100',TEST_MONGODB_URI:'mongodb://127.0.0.1:1/qa_unavailable?serverSelectionTimeoutMS=100',MONGODB_DATABASE:'tamar_management',TAMAR_E2E_APP_ROOT:root,TAMAR_E2E_RUN_POINTER:path.join(run.output,'run.json'),TAMAR_FULL_ACCEPTANCE:'1',VITE_TAMAR_LOCAL_PERSONAL_NUMBER_LOGIN:'false',LOCALAPPDATA:path.join(run.output,'offline-local-app-data'),NODE_OPTIONS:'--require="'+safety+'"'};
for(const key of Object.keys(env))if(key.startsWith('SMTP_')||key.startsWith('CUSTOMER_EMAIL_')||key==='TAMAR_TEST_OWNERSHIP')delete env[key];env.CUSTOMER_EMAIL_MODE='disabled';
fs.writeFileSync(path.join(run.output,'manifests',label+'-selection.json'),JSON.stringify({root,sourceHash:run.candidateHash||null,customerEmailExcluded:true,excludedEmail:[...walk(path.join(root,'tamar-front/src')),...walk(path.join(root,'tamar-server/tests'))].filter(email).map(f=>path.relative(root,f)),blockedDatabaseFiles:allBackend.filter(f=>!backend.includes(f)).map(f=>path.relative(root,f)),selected:def.selection?.map(file=>({path:path.relative(root,file),sha256:sha(file)})),args:def.args},null,2),{flag:'wx'});
(async()=>{const logPath=path.join(run.output,'logs',label+'.log');const r=await runCommand({label,args:def.args,cwd:def.cwd||root,env,logPath,deadlineMs:900000,inactivityMs:120000,onProgress:p=>console.log(JSON.stringify(p))});const log=fs.readFileSync(logPath,'utf8'),counts={};for(const key of ['tests','pass','fail','cancelled','skipped'])counts[key]=Number([...log.matchAll(new RegExp('# '+key+' (\\d+)','g'))].at(-1)?.[1]||0);const out={...r,stageId:stage,counts,sourceHash:run.candidateHash||null,sourceRoot:root,databaseConnected:false,customerEmailExcluded:true};fs.writeFileSync(path.join(run.output,'results',label+'.json'),JSON.stringify(out,null,2),{flag:'wx'});console.log(JSON.stringify({label,status:r.status,code:r.code,counts}));process.exitCode=r.code||0;})().catch(e=>{console.error(e);process.exitCode=1;});

