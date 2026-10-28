const fs = require('node:fs'), path = require('node:path'), os = require('node:os'), crypto = require('node:crypto');
const { execFileSync } = require('node:child_process');
const { DatabaseSync } = require('node:sqlite');
const root = path.resolve(__dirname, '../..');
const runId = process.argv[2] || new Date().toISOString().replace(/[-:.]/g, '') + '-' + crypto.randomUUID().slice(0, 8);
const output = path.join(root, 'artifacts/full-system-e2e-acceptance', runId);
if (fs.existsSync(output)) throw Error('Never overwrite an acceptance run');
for (const dir of ['logs','results','screenshots','assertions','database','network','diffs','manifests','attempts','private']) fs.mkdirSync(path.join(output,dir),{recursive:true});
const write = (file,value) => fs.writeFileSync(path.join(output,file),JSON.stringify(value,null,2));
const hash = file => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const git = args => execFileSync('git',args,{cwd:root,encoding:'utf8',maxBuffer:20*1024*1024});
const preflight = JSON.parse(fs.readFileSync(path.join(os.tmpdir(),'tamar-acceptance-preflight-01a10af7.json')));
const changed = preflight.filter(row=>!fs.existsSync(path.join(root,row.path))||hash(path.join(root,row.path)).toUpperCase()!==row.sha256);
const fixesFile=path.join(__dirname,'production-fixes.json');
const documentedFixes=fs.existsSync(fixesFile)?JSON.parse(fs.readFileSync(fixesFile)):[];
const integrationFile=path.join(__dirname,'completed-integration.json');
const integration=fs.existsSync(integrationFile)?JSON.parse(fs.readFileSync(integrationFile)):null;
const allowedIntegration=integration?.lifecycle?.at(-1)?.type==='task_complete'&&fs.existsSync(path.join(root,integration.evidence))?integration.files:[];
const approvedChanges=[...documentedFixes,...allowedIntegration.map(file=>({...file,beforeEvidence:[integration.evidence]}))];
const unexpected=changed.filter(row=>!approvedChanges.some(fix=>fix.path===row.path.replaceAll('\\','/')&&fix.beforeSha256.toUpperCase()===row.sha256&&fix.afterSha256===hash(path.join(root,row.path))&&fix.beforeEvidence.every(file=>fs.existsSync(path.join(root,file)))));
if(unexpected.length){write('WRITER-CONFLICT.json',unexpected);throw Error('Undocumented production change; stop before freezing');}
write('manifests/production-fixes.json',documentedFixes);
write('manifests/completed-external-integration.json',integration);
const db = new DatabaseSync(path.join(os.homedir(),'.codex/state_5.sqlite'),{readOnly:true});
const threads=db.prepare("SELECT id,rollout_path,updated_at FROM threads WHERE cwd LIKE '%tamar%' ORDER BY updated_at DESC LIMIT 20").all().map(t=>{
 let lifecycle=[];try{lifecycle=fs.readFileSync(t.rollout_path,'utf8').split('\n').flatMap(line=>{try{return[JSON.parse(line)]}catch{return[]}}).filter(e=>e.type==='event_msg'&&['task_started','task_complete','task_aborted','turn_aborted'].includes(e.payload?.type)).map(e=>({at:e.timestamp,type:e.payload.type}));}catch{}
 return{id:t.id,updatedAt:new Date(t.updated_at*1000).toISOString(),lastLifecycle:lifecycle.at(-1)||null};
});db.close();
const activeOtherThreads=threads.filter(t=>t.id!=='01a10af7-3f5f-79a1-908f-38ba1171344a'&&t.lastLifecycle?.type==='task_started');
if(activeOtherThreads.length){write('WRITER-CONFLICT.json',activeOtherThreads);throw Error('Another repository workstream is active; verify it finishes before freezing');}
write('manifests/concurrency.json',{recordedAt:new Date().toISOString(),productionFilesChecked:preflight.length,changed,threads,method:'Read-only process inventory, thread lifecycle metadata and repeated source SHA-256; no conflicting writer observed. Ongoing source verification remains mandatory.'});
const state={branch:git(['branch','--show-current']).trim(),head:git(['rev-parse','HEAD']).trim(),status:git(['status','--porcelain=v1']),trackedDirty:git(['diff','--name-status','HEAD']),untracked:git(['ls-files','--others','--exclude-standard']).trim().split('\n')};
write('manifests/git-state.json',state);
function walk(dir){if(!fs.existsSync(path.join(root,dir)))return[];return fs.readdirSync(path.join(root,dir),{withFileTypes:true}).flatMap(e=>{if(/^(node_modules|dist|.vite|__pycache__|test-results|playwright-report|\.cache)$/.test(e.name))return[];const file=path.join(dir,e.name);return e.isDirectory()?walk(file):[file];});}
const dirs=['tamar-front','tamar-server/src','tamar-server/scripts','tamar-server/tests','tamar-server/migrations','tamar-server/docs','scripts','e2e','tests','docs'];
const individual=fs.readdirSync(root).filter(f=>fs.statSync(path.join(root,f)).isFile()&&/\.(?:json|js|cjs|html|css|md)$/.test(f)).concat(['tamar-server/package.json','tamar-server/package-lock.json','tamar-server/README.md','.gitignore','.editorconfig']);
const files=[...new Set([...dirs.flatMap(walk),...individual])].filter(f=>!/(^|[/\\])(?:\.env[^/\\]*|active-run\.json|before-run\.json|storageState[^/\\]*|session-state[^/\\]*|[^/\\]+\.(?:pem|key|pyc))$/i.test(f)).sort();
const candidate=fs.mkdtempSync(path.join(os.tmpdir(),'tamar-full-candidate-'));
const manifest=files.map(file=>{const bytes=fs.readFileSync(path.join(root,file)),dest=path.join(candidate,file);fs.mkdirSync(path.dirname(dest),{recursive:true});fs.writeFileSync(dest,bytes);return{path:file.replaceAll('\\','/'),size:bytes.length,sha256:hash(dest)};});
for(const rel of ['node_modules', 'tamar-front/node_modules', 'tamar-server/node_modules'])fs.symlinkSync(path.join(root,rel),path.join(candidate,rel),'junction');
const aggregate=crypto.createHash('sha256').update(JSON.stringify(manifest)).digest('hex');
write('manifests/candidate.json',{runId,frozenAt:new Date().toISOString(),aggregate,fileCount:manifest.length,candidate,branch:state.branch,head:state.head,files:manifest});
const versions={node:process.version,platform:process.platform,architecture:process.arch,osVersion:os.version(),osRelease:os.release(),mongoDriver:require('../../tamar-server/node_modules/mongodb/package.json').version,packages:{}};
for(const base of ['', 'tamar-front', 'tamar-server']){const pkg=JSON.parse(fs.readFileSync(path.join(root,base,'package.json')));versions.packages[base||'shared']=Object.fromEntries(Object.keys({...pkg.dependencies,...pkg.devDependencies}).map(name=>[name,JSON.parse(fs.readFileSync(path.join(root,base,'node_modules',name,'package.json'))).version]));}
versions.mongo=execFileSync('C:/Program Files/MongoDB/Server/8.3/bin/mongod.exe',['--version'],{encoding:'utf8'}).trim();write('manifests/versions.json',versions);
const run={runId,output,candidate,aggregate,root};write('private/run.json',run);fs.writeFileSync(path.join(os.tmpdir(),'tamar-full-acceptance-current.json'),JSON.stringify(run,null,2));
console.log(JSON.stringify({runId,output,candidate,aggregate,files:manifest.length}));
