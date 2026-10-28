// Final immutable source copy, made only after tests and reconciliation pass.
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),crypto=require('node:crypto'),assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process');
const run=JSON.parse(fs.readFileSync(process.env.TAMAR_E2E_RUN_POINTER||path.join(os.tmpdir(),'tamar-full-acceptance-current.json')));
const read=f=>JSON.parse(fs.readFileSync(path.join(run.output,f)));
for(const file of ['results/backend-all.json','results/frontend-all.json','results/build.json','results/browser-full.json','results/users-api.json','network/event-review.json','database/final-reconciliation.json','manifests/final-integrity.json'])assert.equal(read(file).status,'PASS',file);
const manifest=read('manifests/candidate.json'),hash=bytes=>crypto.createHash('sha256').update(bytes).digest('hex');
function walk(dir){if(!fs.existsSync(path.join(run.root,dir)))return[];return fs.readdirSync(path.join(run.root,dir),{withFileTypes:true}).flatMap(e=>{if(/^(node_modules|__pycache__|test-results|playwright-report|\.cache)$/.test(e.name))return[];const file=path.join(dir,e.name);return e.isDirectory()?walk(file):[file];});}
const dirs=['tamar-front/src','tamar-server/src','tamar-server/scripts','tamar-server/tests','tamar-server/migrations','tamar-server/docs','scripts','e2e','tests','docs'];
const individual=fs.readdirSync(run.root).filter(f=>fs.statSync(path.join(run.root,f)).isFile()&&/\.(?:json|js|cjs|html|css|md)$/.test(f)).concat(['tamar-server/package.json','tamar-server/package-lock.json','tamar-server/README.md','.gitignore','.editorconfig']);
const current=[...new Set([...dirs.flatMap(walk),...individual])].filter(f=>!/(^|[/\\])(?:\.env[^/\\]*|active-run\.json|before-run\.json|storageState[^/\\]*|session-state[^/\\]*|[^/\\]+\.(?:pem|key|pyc))$/i.test(f)).map(f=>f.replaceAll('\\','/')).sort();
const expected=new Set(manifest.files.map(f=>f.path));
const additions=current.filter(f=>!expected.has(f)&&f!=='docs/full-system-e2e-acceptance.md');assert.deepEqual(additions,[],'New relevant files appeared after the tested freeze');
const destination=path.join(run.output,'private/final-candidate');assert.equal(fs.existsSync(destination),false,'Never overwrite a sealed baseline');
for(const file of manifest.files){
 const bytes=fs.readFileSync(path.join(run.candidate,file.path)),working=fs.readFileSync(path.join(run.root,file.path));
 assert.equal(bytes.length,file.size,file.path);assert.equal(hash(bytes),file.sha256,file.path);assert.equal(hash(working),file.sha256,'Working tree '+file.path);
 const target=path.join(destination,file.path);fs.mkdirSync(path.dirname(target),{recursive:true});fs.writeFileSync(target,bytes);assert.equal(hash(fs.readFileSync(target)),file.sha256,'Sealed copy '+file.path);
}
const aggregate=hash(JSON.stringify(manifest.files));assert.equal(aggregate,manifest.aggregate);
const head=execFileSync('git',['rev-parse','HEAD'],{cwd:run.root,encoding:'utf8'}).trim(),branch=execFileSync('git',['branch','--show-current'],{cwd:run.root,encoding:'utf8'}).trim();assert.equal(head,manifest.head);assert.equal(branch,manifest.branch);
const result={status:'PASS',sealedAt:new Date().toISOString(),runId:run.runId,branch,head,fileCount:manifest.fileCount,aggregate,originalCandidate:run.candidate,baselinePath:destination,allCandidateAndWorkingAndSealedHashesMatch:true,newUnaccountedRelevantFiles:[],productionFiles:manifest.files.filter(f=>f.path.startsWith('tamar-front/src/')||f.path.startsWith('tamar-server/src/')),testFiles:manifest.files.filter(f=>/^(e2e\/|tests\/|tamar-server\/tests\/)|\/__tests__\//.test(f.path)),note:'Exact bytes of the tested candidate copied to the retained local artifact directory, without dependencies or environment secrets. The generated final report is a separately hashed acceptance artifact.'};
fs.writeFileSync(path.join(run.output,'manifests/final-freeze.json'),JSON.stringify(result,null,2));console.log(JSON.stringify({status:'PASS',sealedAt:result.sealedAt,fileCount:result.fileCount,aggregate,baselinePath:destination}));
