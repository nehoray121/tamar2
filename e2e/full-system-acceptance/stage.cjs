const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {runCommand}=require('../system-e2e-remediation/supervision.cjs');
const run=JSON.parse(fs.readFileSync(process.env.TAMAR_E2E_RUN_POINTER||path.join(os.tmpdir(),'tamar-full-acceptance-current.json')));
const root=run.candidate,server=path.join(root,'tamar-server'),stage=process.argv[2];
const runtime=JSON.parse(fs.readFileSync(path.join(run.output,'private/runtime.json')));
require('./ownership.cjs')(run,runtime);
function files(dir){return fs.readdirSync(dir,{withFileTypes:true}).flatMap(e=>e.isDirectory()?files(path.join(dir,e.name)):/\.test\.(?:js|cjs|jsx)$/.test(e.name)?[path.join(dir,e.name)]:[]);}
const backend=files(path.join(server,'tests')).sort(),frontend=[...files(path.join(root,'tamar-front/src')),...files(path.join(root, 'tamar-front/tests'))].sort();
const npm='C:/Users/nehor/AppData/Roaming/npm/node_modules/npm/bin/npm-cli.js';
const definitions={
 'backend-all':{cwd:server,args:['--test','--test-concurrency=1',...backend]},
 'backend-package':{cwd:server,args:[npm,'test']},
 'frontend-all':{ cwd: path.join(root, 'tamar-front'),args:['--test','--test-concurrency=1',...frontend]},
 'frontend-package':{args:[npm,'test']},
 build:{args:[npm,'run','build']},
 architecture:{cwd:server,args:['scripts/verify-architecture.js']},
 'production-auth':{args:['scripts/verify-production-auth.cjs']},
 'real-data':{args:['scripts/verify-real-data-integration.cjs']},
 'local-auth-matrix':{args:['scripts/verify-local-auth-matrix.cjs']},
 'harness-units':{args:['--test','e2e/system-e2e-remediation/supervision.test.cjs','e2e/system-e2e-remediation/event-collector.test.cjs','e2e/full-system-acceptance/font-cache.test.cjs','e2e/full-system-acceptance/auth-budget.test.cjs']},
 'users-controlled':{args:['--test','--test-concurrency=1','e2e/current-user-integration-verification/controlled.test.cjs']},
 'users-api':{args:['e2e/current-user-integration-verification/api-regressions.cjs']},
 browser:{args:['node_modules/@playwright/test/cli.js','test','--config=e2e/full-system-acceptance/browser.config.cjs',...process.argv.slice(3)],deadlineMs:7200000,inactivityMs:480000}
};
const definition=definitions[stage];if(!definition)throw Error('Unknown stage '+stage);
const label=process.env.TAMAR_STAGE_LABEL||stage,logPath=path.join(run.output,'logs',label+'.log');
if(fs.existsSync(logPath))throw Error('Refuse to overwrite evidence '+logPath);
const env={...process.env,NODE_ENV:stage==='build'?'production':'test',TEST_MONGODB_URI:runtime.uri,MONGODB_URI:runtime.uri,MONGODB_DATABASE:'tamar_test',LOCALAPPDATA:path.join(runtime.temporary,'verification-sessions'),TAMAR_E2E_RUN_POINTER:path.join(run.output,'private/run.json'),TAMAR_E2E_APP_ROOT:root,TAMAR_FULL_ACCEPTANCE:'1',TAMAR_STAGE_LABEL:label,VITE_TAMAR_LOCAL_PERSONAL_NUMBER_LOGIN:'false'};
if(stage==='browser'){
 const fontCache=path.join(run.output,'private/fonts/manifest.json');
 const fontManifest=JSON.parse(fs.readFileSync(fontCache));
 if(fontManifest.runId!==run.runId||fontManifest.aggregate!==run.aggregate)throw Error('Font cache must be fetched for this candidate run');
 env.TAMAR_ACCEPTANCE_FONT_CACHE=fontCache;
 env.TAMAR_ACCEPTANCE_AUTH_BUDGET=path.join(run.output,'network/local-auth-attempts.jsonl');
}
fs.writeFileSync(path.join(run.output,'manifests/discovered-tests.json'),JSON.stringify({backend:backend.map(f=>path.relative(root,f)),frontend:frontend.map(f=>path.relative(root,f))},null,2));
const launchedAt=Date.now();
const getProgress=()=>{if(stage!=='browser')return null;try{const progress=JSON.parse(fs.readFileSync(path.join(run.output,'private/browser-progress.json')));return Date.parse(progress.at)>=launchedAt?progress:null;}catch{return null;}};
runCommand({label,cwd:definition.cwd||root,env,args:definition.args,logPath,deadlineMs:definition.deadlineMs||900000,inactivityMs:definition.inactivityMs||180000,getProgress,onProgress:progress=>console.log(JSON.stringify(progress))}).then(result=>{
 const text=fs.readFileSync(logPath,'utf8').replace(/\x1b\[[0-9;]*[A-Za-z]/g,'');
 const counts=Object.fromEntries(['tests','pass','fail','cancelled','skipped'].map(key=>[key,Number([...text.matchAll(new RegExp(`(?:ℹ |# )${key} (\\d+)`,'g'))].at(-1)?.[1]||0)]));
 if(stage==='browser'){
  const attempts=fs.readFileSync(path.join(run.output,'attempts/browser.jsonl'),'utf8').trim().split('\n').filter(Boolean).map(JSON.parse).filter(a=>a.stage===label&&Date.parse(a.startedAt)>=launchedAt);
  Object.assign(counts,{tests:attempts.length,pass:attempts.filter(a=>a.status==='PASS').length,fail:attempts.filter(a=>a.status==='FAIL').length,skipped:attempts.filter(a=>a.runnerStatus==='skipped').length,cancelled:attempts.filter(a=>a.runnerStatus==='interrupted').length});
 }
 fs.writeFileSync(path.join(run.output,'results',label+'.json'),JSON.stringify({...result,counts},null,2));
 console.log(JSON.stringify({stage,label,status:result.status,code:result.code,counts,logPath}));process.exitCode=result.code||0;
}).catch(error=>{console.error(error);process.exitCode=1;});
