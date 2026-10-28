const fs=require('fs'),path=require('path'),os=require('os');
const {runCommand}=require('../system-e2e-remediation/supervision.cjs');
const migration=JSON.parse(fs.readFileSync(path.join(os.tmpdir(),'tamar-multi-db-current.json')));
const run=JSON.parse(fs.readFileSync(process.env.TAMAR_E2E_RUN_POINTER||path.join(migration.output,'private/run.json')));
const root=run.candidate||run.root,server=path.join(root,'tamar-server'),stage=process.argv[2];
function files(dir){if(!fs.existsSync(dir))return[];return fs.readdirSync(dir,{withFileTypes:true}).flatMap(e=>e.isDirectory()?files(path.join(dir,e.name)):/\.test\.(?:js|cjs|jsx)$/.test(e.name)?[path.join(dir,e.name)]:[]);}
const backend=files(path.join(server,'tests')).filter(file=>!file.endsWith('multi-db-migration.integration.test.js')).sort();
const frontend=[...files(path.join(root,'tamar-front/src')),...files(path.join(root, 'tamar-front/tests'))].sort();
const npm='C:/Users/nehor/AppData/Roaming/npm/node_modules/npm/bin/npm-cli.js';
const definitions={
 'backend-all':{cwd:server,args:['--test','--test-concurrency=1',...backend]},
 'backend-focused':{cwd:server,args:['--test','--test-concurrency=1',...process.argv.slice(3)]},
 'backend-package':{cwd:server,args:[npm,'test']},
 smoke:{cwd:server,args:['scripts/smoke-test.js']},
 migration:{cwd:server,args:['--test','--test-concurrency=1','tests/multi-db-migration.integration.test.js']},
 'frontend-all':{ cwd: path.join(root, 'tamar-front'),args:['--test','--test-concurrency=1',...frontend]},
 'frontend-package':{args:[npm,'test']}, build:{args:[npm,'run','build']},
 architecture:{cwd:server,args:['scripts/verify-architecture.js']},
 'production-auth':{args:['scripts/verify-production-auth.cjs']},
 'real-data':{args:['scripts/verify-real-data-integration.cjs']},
 'local-auth-matrix':{args:['scripts/verify-local-auth-matrix.cjs']},
 'harness-units':{args:['--test','e2e/system-e2e-remediation/supervision.test.cjs','e2e/system-e2e-remediation/event-collector.test.cjs','e2e/full-system-acceptance/font-cache.test.cjs','e2e/full-system-acceptance/auth-budget.test.cjs']},
 'users-controlled':{args:['--test','--test-concurrency=1','e2e/current-user-integration-verification/controlled.test.cjs']},
 'users-api':{args:['e2e/current-user-integration-verification/api-regressions.cjs']},
 browser:{args:['node_modules/@playwright/test/cli.js','test','--config=e2e/full-system-acceptance/browser.config.cjs',...process.argv.slice(3)],deadlineMs:7200000,inactivityMs:480000}
};
const definition=definitions[stage];if(!definition)throw Error('Unknown stage');
if(stage==='backend-focused')for(const file of process.argv.slice(3))if(!fs.existsSync(path.resolve(server,file)))throw Error('Selected test file does not exist: '+file);
const label=process.env.TAMAR_STAGE_LABEL||stage,logPath=path.join(run.output,'logs',label+'.log');
for(const name of ['logs','results','manifests'])fs.mkdirSync(path.join(run.output,name),{recursive:true});
if(fs.existsSync(logPath)||fs.existsSync(path.join(run.output,'results',label+'.json')))throw Error('Refuse to overwrite stage evidence');
// Server regression fixtures must never share the application service replica:
// both now use the exact fixed central database names.
const ownerPath=path.join(migration.output,'private/runtime-application.json');
const owner=JSON.parse(fs.readFileSync(ownerPath));
const env={...process.env,NODE_ENV:stage==='build'?'production':'test',TEST_MONGODB_URI:owner.uri,MONGODB_URI:owner.uri,MONGODB_DATABASE:'tamar_management',TAMAR_TEST_OWNERSHIP:ownerPath,TAMAR_E2E_APP_ROOT:root,TAMAR_E2E_RUN_POINTER:path.join(run.output,'private/run.json'),TAMAR_FULL_ACCEPTANCE:'1',TAMAR_STAGE_LABEL:label,VITE_TAMAR_LOCAL_PERSONAL_NUMBER_LOGIN:'false'};
if(stage==='migration') {
 if(!process.env.TAMAR_MIGRATION_TEST_OWNER)throw Error('Fresh migration rehearsal ownership manifest required');
 env.TAMAR_MIGRATION_TEST_OWNER=process.env.TAMAR_MIGRATION_TEST_OWNER;
}
if(['browser','users-api'].includes(stage)) {
 const runtime=JSON.parse(fs.readFileSync(path.join(run.output,'private/runtime.json')));
 require('../full-system-acceptance/ownership.cjs')(run,runtime);
 if(runtime.architecture!=='multi-db-v1'||runtime.uri===owner.uri)throw Error('New architecture and separate fixture replica required');
}
if(stage==='browser') {
 const font=path.join(run.output,'private/fonts/manifest.json'),manifest=JSON.parse(fs.readFileSync(font));
 if(manifest.runId!==run.runId||manifest.aggregate!==run.aggregate)throw Error('Current candidate font evidence required');
 env.TAMAR_ACCEPTANCE_FONT_CACHE=font;
 env.TAMAR_ACCEPTANCE_AUTH_BUDGET=path.join(run.output,'network/local-auth-attempts.jsonl');
}
fs.writeFileSync(path.join(run.output,'manifests',label+'-selection.json'),JSON.stringify({backend:stage==='backend-all'?backend.map(f=>path.relative(root,f)):undefined,excludedStandaloneRehearsal:stage==='backend-all'?'multi-db-migration.integration.test.js (separate fresh owned replica required)':undefined,args:definition.args},null,2));
const launchedAt=Date.now();
const getProgress=()=>{if(stage!=='browser')return null;try{const p=JSON.parse(fs.readFileSync(path.join(run.output,'private/browser-progress.json')));return Date.parse(p.at)>=launchedAt?p:null;}catch{return null;}};
runCommand({label,cwd:definition.cwd||root,env,args:definition.args,logPath,deadlineMs:definition.deadlineMs||900000,inactivityMs:definition.inactivityMs||180000,getProgress,onProgress:progress=>console.log(JSON.stringify(progress))}).then(result=>{
 const content=fs.readFileSync(logPath,'utf8').replace(/\x1b\[[0-9;]*[A-Za-z]/g,'');
 const counts=Object.fromEntries(['tests','pass','fail','cancelled','skipped'].map(key=>[key,Number([...content.matchAll(new RegExp('(?:ℹ |# )'+key+' (\\d+)','g'))].at(-1)?.[1]||0)]));
 const runnerSummaryPresent=/(?:ℹ |# )tests \d+/.test(content);
 if(!runnerSummaryPresent&&stage!=='browser') {
  counts.pass=(content.match(/^✔ /gm)||[]).length;
  counts.fail=(content.match(/^✖ (?!failing tests:)/gm)||[]).length;
  counts.tests=counts.pass+counts.fail;
 }
 if(stage==='browser') {
  const attempts=fs.readFileSync(path.join(run.output,'attempts/browser.jsonl'),'utf8').trim().split('\n').filter(Boolean).map(JSON.parse).filter(a=>a.stage===label&&Date.parse(a.startedAt)>=launchedAt);
  Object.assign(counts,{tests:attempts.length,pass:attempts.filter(a=>a.status==='PASS').length,fail:attempts.filter(a=>a.status==='FAIL').length,skipped:attempts.filter(a=>a.runnerStatus==='skipped').length,cancelled:attempts.filter(a=>a.runnerStatus==='interrupted').length});
 }
 fs.writeFileSync(path.join(run.output,'results',label+'.json'),JSON.stringify({...result,counts,runnerSummaryPresent,countsScope:stage==='browser'?'recorded attempts':runnerSummaryPresent?'complete runner summary':'observed completion lines only; remaining tests unknown'},null,2),{flag:'wx'});
 console.log(JSON.stringify({stage,label,status:result.status,code:result.code,counts,logPath}));process.exitCode=result.code||0;
}).catch(error=>{console.error(error);process.exitCode=1;});
