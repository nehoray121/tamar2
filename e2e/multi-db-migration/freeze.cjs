const fs=require('fs'),path=require('path'),os=require('os'),crypto=require('crypto');
const {execFileSync}=require('child_process');
const migration=JSON.parse(fs.readFileSync(path.join(os.tmpdir(),'tamar-multi-db-current.json')));
const root=migration.root,label=process.argv[2];
if(!/^[a-z0-9-]+$/.test(label||''))throw Error('Explicit unique integrated candidate label required');
const output=path.join(migration.output,'private',label);
if(fs.existsSync(output))throw Error('Never overwrite a candidate or its evidence');
for(const dir of ['private','logs','results','screenshots','assertions','database','network','diffs','manifests','attempts'])fs.mkdirSync(path.join(output,dir),{recursive:true});
const candidate=fs.mkdtempSync(path.join(os.tmpdir(),'tamar-multi-db-candidate-'));
const hash=buffer=>crypto.createHash('sha256').update(buffer).digest('hex');
function walk(relative){const full=path.join(root,relative);if(!fs.existsSync(full))return[];return fs.readdirSync(full,{withFileTypes:true}).flatMap(entry=>{
 if(/^(node_modules|dist|.vite|__pycache__|test-results|playwright-report|\.cache)$/.test(entry.name))return[];
 const file=path.join(relative,entry.name);return entry.isDirectory()?walk(file):[file];
});}
const directories=['tamar-front','tamar-server/src','tamar-server/scripts','tamar-server/tests','tamar-server/migrations','tamar-server/docs','scripts','e2e','tests','docs'];
const individual=fs.readdirSync(root).filter(file=>fs.statSync(path.join(root,file)).isFile()&&/\.(?:json|js|cjs|html|css|md)$/.test(file)).concat(['tamar-server/package.json','tamar-server/package-lock.json','tamar-server/README.md','.gitignore','.editorconfig']);
const files=[...new Set([...directories.flatMap(walk),...individual,'tamar-server/.env.example'])].filter(file=>fs.existsSync(path.join(root,file))&&(file.endsWith('.env.example')||!/(^|[/\\])(?:\.env[^/\\]*|active-run\.json|before-run\.json|storageState[^/\\]*|session-state[^/\\]*|[^/\\]+\.(?:pem|key|pyc))$/i.test(file))).sort();
const manifest=[];
for(const relative of files){const content=fs.readFileSync(path.join(root,relative));const destination=path.join(candidate,relative);fs.mkdirSync(path.dirname(destination),{recursive:true});fs.writeFileSync(destination,content,{flag:'wx'});manifest.push({path:relative.replaceAll('\\','/'),size:content.length,sha256:hash(content)});}
// The source candidate is independent; dependencies are read-only shared installs.
for(const relative of ['node_modules', 'tamar-front/node_modules', 'tamar-server/node_modules'])fs.symlinkSync(path.join(root,relative),path.join(candidate,relative),'junction');
for(const file of manifest)if(hash(fs.readFileSync(path.join(root,file.path)))!==file.sha256)throw Error('Working tree changed during candidate capture: '+file.path);
const aggregate=hash(JSON.stringify(manifest));
const git=args=>execFileSync('git',args,{cwd:root,encoding:'utf8',maxBuffer:20*1024*1024});
const run={runId:migration.runId+'-'+label,output,candidate,aggregate,root,parentRunId:migration.runId,architecture:'multi-db-v1'};
fs.writeFileSync(path.join(output,'manifests/candidate.json'),JSON.stringify({capturedAt:new Date().toISOString(),aggregate,files:manifest},null,2));
fs.writeFileSync(path.join(output,'manifests/git-state.json'),JSON.stringify({branch:git(['branch','--show-current']).trim(),head:git(['rev-parse','HEAD']).trim(),status:git(['status','--porcelain=v1']),useCompleteWorkingTree:true},null,2));
fs.writeFileSync(path.join(output,'private/run.json'),JSON.stringify(run,null,2));
fs.writeFileSync(path.join(os.tmpdir(),'tamar-multi-db-integrated-current.json'),JSON.stringify(run,null,2));
console.log(JSON.stringify({...run,files:manifest.length}));
