// Evidence packaging only. No source, database, credential store or previous archive is modified.
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),crypto=require('node:crypto'),assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process');
const run=JSON.parse(fs.readFileSync(process.env.TAMAR_E2E_RUN_POINTER||path.join(os.tmpdir(),'tamar-full-acceptance-current.json')));
const sha=bytes=>crypto.createHash('sha256').update(bytes).digest('hex');
const mode=process.argv[2]||'prepare';
const packageRoot=path.join(run.output,'private','filtered-package');fs.mkdirSync(packageRoot,{recursive:true});
const redactions={token:0,secretProperty:0,syntheticIdentifier:0,privateKey:0,userProfile:0};
const sensitive=/^(?:accessToken|refreshToken|sessionToken|sessionId|confirmationToken|previewToken|authorization|cookie|set-cookie|password|secret|privateKey|jwt)$/i;
const redactId=value=>{redactions.syntheticIdentifier++;return `[SYNTHETIC_ID length=${value.length} leadingZero=${value.startsWith('0')} digest=${sha(value).slice(0,12)}]`;};
function text(value){return value
 .replace(/-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----[\s\S]*?-----END (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/g,()=>{redactions.privateKey++;return '[REDACTED_PRIVATE_KEY]';})
 .replace(/\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b/g,()=>{redactions.token++;return '[REDACTED_TOKEN]';})
 .replace(/Bearer\s+(?!\[)[A-Za-z0-9._~+\/-]{16,}/gi,()=>{redactions.token++;return 'Bearer [REDACTED_TOKEN]';})
 .replace(/([?&]sid=)[A-Za-z0-9_-]+/gi,(_,prefix)=>{redactions.secretProperty++;return prefix+'[REDACTED_SESSION_ID]';})
 .replace(/(?<![A-Za-z0-9])(?:\d{10}|\d{9}|\d{7})(?![A-Za-z0-9])/g,redactId)
 .replace(/C:[\\/]Users[\\/]nehor(?=[\\/])/gi,()=>{redactions.userProfile++;return '<USERPROFILE>';});}
function json(value,key=''){
 if(sensitive.test(key)&&typeof value==='string'&&value){redactions.secretProperty++;return '[REDACTED_SECRET]';}
 if(/^(?:personalNumber|personal_number|phone|phoneNumber|customerId|customerPersonalNumber)$/i.test(key)&&typeof value==='number')return redactId(String(value));
 if(typeof value==='string')return text(value);if(Array.isArray(value))return value.map(v=>json(v));
 if(value&&typeof value==='object')return Object.fromEntries(Object.entries(value).map(([k,v])=>[k,json(v,k)]));return value;
}
const ignoredTop=new Set(['private']);
function walk(dir,relative=''){return fs.readdirSync(dir,{withFileTypes:true}).flatMap(e=>{const rel=path.posix.join(relative,e.name);if(!relative&&ignoredTop.has(e.name))return[];if(e.isSymbolicLink())return[];return e.isDirectory()?walk(path.join(dir,e.name),rel):[rel];});}
const files=walk(run.output).filter(f=>/\.(?:json|jsonl|log|txt|md|diff|patch|csv|png)$/.test(f)&&!/(^|\/)(?:\.env[^/]*|storageState[^/]*|session-state[^/]*|SHA256SUMS\.json|PACKAGE-VERIFICATION\.json)$/.test(f));
const masked=new Set();for(const f of files.filter(f=>f.endsWith('event-coverage.json'))){const data=JSON.parse(fs.readFileSync(path.join(run.output,f)));for(const e of data.events||[])if(e.kind==='privacy-masked-screenshot'&&e.file)masked.add(e.file);}
const included=[],excluded=[];
for(const relative of files){
 if(relative.endsWith('.png')&&!masked.has(path.basename(relative))){excluded.push({path:relative,reason:'No current-run screenshot privacy-mask observation; omitted from shareable package.'});continue;}
 const source=fs.readFileSync(path.join(run.output,relative));let sanitized=source;
 if(!relative.endsWith('.png')){
  const raw=source.toString('utf8');
  if(relative.endsWith('.json'))sanitized=Buffer.from(JSON.stringify(json(JSON.parse(raw)),null,2)+'\n');
  else if(relative.endsWith('.jsonl'))sanitized=Buffer.from(raw.trim().split(/\r?\n/).filter(Boolean).map(line=>JSON.stringify(json(JSON.parse(line)))).join('\n')+'\n');
  else sanitized=Buffer.from(text(relative==='full-system-e2e-acceptance.md'?raw.replaceAll(`../artifacts/full-system-e2e-acceptance/${run.runId}/`,'./'):raw));
 }
 const target=path.join(packageRoot,relative);fs.mkdirSync(path.dirname(target),{recursive:true});fs.writeFileSync(target,sanitized);
 included.push({path:relative,sourceSha256:sha(source),size:sanitized.length,sha256:sha(sanitized)});
}
const leaks=[];for(const row of included.filter(f=>!f.path.endsWith('.png'))){const value=fs.readFileSync(path.join(packageRoot,row.path),'utf8');for(const [kind,pattern]of Object.entries({jwt:/\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b/,bearer:/Bearer\s+(?!\[)[A-Za-z0-9._~+\/-]{16,}/i,privateKey:/-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/})){if(pattern.test(value))leaks.push({path:row.path,kind});}}
const privacy={runId:run.runId,aggregate:run.aggregate,at:new Date().toISOString(),status:leaks.length?'FAIL':'PASS',filesScanned:included.length,imagesWithRecordedMask:included.filter(f=>f.path.endsWith('.png')).length,redactions,excluded,unresolved:leaks,policy:'Synthetic identifiers are pseudonymized with length, leading-zero state and a stable digest. Object IDs and nonsecret correlation IDs remain for reconciliation. All auth credentials and sensitive properties are removed. Native images are included only with a matching current-run screenshot mask event. Private directories, dependencies, environment files, raw MongoDB, keys and unrelated historical files are excluded. This is a scan of the filtered shareable package; private local diagnostic evidence is not distributed.'};
fs.writeFileSync(path.join(run.output,'results/privacy-scan.json'),JSON.stringify(privacy,null,2));assert.equal(leaks.length,0,'Shareable package secret scan failed');
if(mode==='prepare'){console.log(JSON.stringify({status:privacy.status,files:included.length,images:privacy.imagesWithRecordedMask,excluded:excluded.length}));process.exit(0);}
assert.equal(mode,'zip');
for(const file of ['manifests/final-integrity.json','manifests/final-freeze.json','database/final-reconciliation.json','network/event-review.json','results/final-acceptance.json'])assert.equal(JSON.parse(fs.readFileSync(path.join(run.output,file))).status,'PASS',file);
const frozen=JSON.parse(fs.readFileSync(path.join(run.output,'manifests/candidate.json'))),sealed=JSON.parse(fs.readFileSync(path.join(run.output,'manifests/final-freeze.json')));
for(const file of frozen.files)for(const base of [run.root,run.candidate,sealed.baselinePath])assert.equal(sha(fs.readFileSync(path.join(base,file.path))),file.sha256,'Source changed before ZIP: '+file.path);
assert.ok(fs.existsSync(path.join(run.output,'full-system-e2e-acceptance.md')),'Final report missing');
// The current scan itself is evidence and must be included after its generation.
const privacyRelative='results/privacy-scan.json',privacyBytes=Buffer.from(JSON.stringify(json(privacy),null,2)+'\n');fs.writeFileSync(path.join(packageRoot,privacyRelative),privacyBytes);
const prior= included.findIndex(f=>f.path===privacyRelative);if(prior>=0)included.splice(prior,1);
included.push({path:privacyRelative,sourceSha256:sha(fs.readFileSync(path.join(run.output,privacyRelative))),size:privacyBytes.length,sha256:sha(privacyBytes)});
// A prepare pass may have contained a file deliberately removed before finalization.
const retained=new Set(included.map(f=>f.path));for(const relative of walk(packageRoot))if(relative!=='SHA256SUMS.json'&&!retained.has(relative))throw Error('Unexpected stale package file '+relative);
const manifest={runId:run.runId,candidateAggregate:run.aggregate,format:1,note:'Hashes cover packaged sanitized bytes. sourceSha256 identifies the private original. SHA256SUMS.json excludes itself; its hash is verified separately in PACKAGE-VERIFICATION.json.',files:included.sort((a,b)=>a.path.localeCompare(b.path))};
const manifestBytes=Buffer.from(JSON.stringify(manifest,null,2)+'\n');fs.writeFileSync(path.join(packageRoot,'SHA256SUMS.json'),manifestBytes);
const zip=path.join(path.dirname(run.output),`tamar-full-system-acceptance-${run.runId}.zip`);assert.equal(fs.existsSync(zip),false,'Never overwrite an archive');
execFileSync('powershell.exe',['-NoProfile','-NonInteractive','-File',path.join(__dirname,'verify-zip.ps1'),'-Source',packageRoot,'-Zip',zip,'-ManifestSha',sha(manifestBytes),'-Result',path.join(run.output,'PACKAGE-VERIFICATION.json')],{windowsHide:true,stdio:'inherit'});
