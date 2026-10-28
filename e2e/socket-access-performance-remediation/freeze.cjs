'use strict';
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),crypto=require('node:crypto');
const pointer=path.join(__dirname,'run.json'),run=JSON.parse(fs.readFileSync(pointer));
if(run.candidate)throw Error('Candidate already frozen; preserve it and create an explicit revision for further source changes');
const baseline=JSON.parse(fs.readFileSync(path.join(run.output,'manifests/baseline.json'))),byPath=new Map(baseline.files.map(f=>[f.path,f]));
const sha=b=>crypto.createHash('sha256').update(b).digest('hex');
function walk(root,rel){if(!fs.existsSync(path.join(root,rel)))return[];return fs.readdirSync(path.join(root,rel),{withFileTypes:true}).flatMap(e=>/^(node_modules|dist|.vite|__pycache__|test-results|playwright-report|\.cache)$/.test(e.name)?[]:e.isDirectory()?walk(root,path.join(rel,e.name)):[path.join(rel,e.name).replaceAll('\\','/')]);}
// Include lead-owned runner files in the candidate before its one final freeze.
for(const f of fs.readdirSync(__dirname).filter(f=>f.endsWith('.cjs')))fs.copyFileSync(path.join(__dirname,f),path.join(run.workspace,'e2e/socket-access-performance-remediation',f));
const files=[...new Set([...baseline.files.map(f=>f.path),...['tamar-front','tamar-server/src','tamar-server/tests','e2e/socket-access-performance-remediation'].flatMap(d=>walk(run.workspace,d))])].filter(f=>!/(^|\/)(run\.json|active-run\.json|before-run\.json)$/.test(f)).sort();
const manifest=files.map(file=>{const bytes=fs.readFileSync(path.join(run.workspace,file));return{path:file,size:bytes.length,sha256:sha(bytes)};});
const changes=manifest.filter(f=>byPath.get(f.path)?.sha256!==f.sha256);
// Validate every pre-existing application input, not just files we will replace.
const externalDrift=baseline.files.filter(f=>!fs.existsSync(path.join(run.root,f.path))||sha(fs.readFileSync(path.join(run.root,f.path)))!==f.sha256);
if(externalDrift.length)throw Error('Shared source changed after baseline; reconcile before integration: '+externalDrift.map(f=>f.path));
for(const f of changes){const target=path.join(run.root,f.path),old=byPath.get(f.path);if(!old&&fs.existsSync(target)&&sha(fs.readFileSync(target))!==f.sha256)throw Error('New-file conflict: '+f.path);}
const integratedAt=new Date().toISOString();
for(const f of changes){const target=path.join(run.root,f.path);if(byPath.has(f.path)){const backup=path.join(run.output,'evidence/before-source',f.path);fs.mkdirSync(path.dirname(backup),{recursive:true});fs.copyFileSync(target,backup);}fs.mkdirSync(path.dirname(target),{recursive:true});fs.copyFileSync(path.join(run.workspace,f.path),target);}
const candidate=fs.mkdtempSync(path.join(os.tmpdir(),'tamar-remediation-final-'));
for(const f of manifest){const target=path.join(candidate,f.path);fs.mkdirSync(path.dirname(target),{recursive:true});fs.copyFileSync(path.join(run.root,f.path),target);if(sha(fs.readFileSync(target))!==f.sha256)throw Error('Freeze copy mismatch '+f.path);}
for(const rel of ['node_modules', 'tamar-front/node_modules', 'tamar-server/node_modules'])fs.symlinkSync(path.join(run.root,rel),path.join(candidate,rel),'junction');
Object.assign(run,{candidate,candidateHash:sha(JSON.stringify(manifest)),integratedAt,frozenAt:new Date().toISOString()});
fs.writeFileSync(path.join(run.output,'manifests/candidate.json'),JSON.stringify({...run,files:manifest},null,2),{flag:'wx'});
fs.writeFileSync(path.join(run.output,'manifests/changes.json'),JSON.stringify({integratedAt,files:changes.map(f=>({...f,beforeSha256:byPath.get(f.path)?.sha256||null})),existingLegitimateChangesPreserved:true,emailFilesUnchanged:true},null,2),{flag:'wx'});
for(const p of [pointer,path.join(run.output,'run.json')])fs.writeFileSync(p,JSON.stringify(run,null,2));
console.log(JSON.stringify({...run,changedFiles:changes.map(f=>f.path),frozenFiles:manifest.length}));
