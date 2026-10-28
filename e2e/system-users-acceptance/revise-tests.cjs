'use strict';
// Explicit test-only revisions retain original hashes and invalidate named cases.
const fs=require('fs'),path=require('path'),crypto=require('crypto');
const pointer=process.env.TAMAR_E2E_RUN_POINTER,run=JSON.parse(fs.readFileSync(pointer));
const request=JSON.parse(fs.readFileSync(process.argv[2]));
if(!request.reason||!request.files?.length||!request.invalidate?.length)throw Error('Reason, changed test files and affected case IDs required');
const manifestPath=path.join(run.output,'manifests/candidate.json'),manifest=JSON.parse(fs.readFileSync(manifestPath));
const hash=b=>crypto.createHash('sha256').update(b).digest('hex'),changes=[];
for(const file of request.files){
 if(!/^e2e\/[A-Za-z0-9_./-]+\.(cjs|json)$/.test(file)||file.includes('..'))throw Error('Only repository test harness files allowed');
 const row=manifest.files.find(r=>r.path===file);if(!row)throw Error('New files require a new freeze: '+file);
 const bytes=fs.readFileSync(path.join(run.root,file)),sha256=hash(bytes);if(sha256===row.sha256)continue;
 changes.push({file,before:row.sha256,after:sha256});fs.copyFileSync(path.join(run.root,file),path.join(run.candidate,file));Object.assign(row,{sha256,size:bytes.length});
}
if(!changes.length)throw Error('No changed tests');
const before=run.aggregate;run.aggregate=hash(JSON.stringify(manifest.files));run.revision=(run.revision||1)+1;
const record={at:new Date().toISOString(),revision:run.revision,before,after:run.aggregate,productionChanged:false,reason:request.reason,changes,invalidate:request.invalidate};
fs.appendFileSync(path.join(run.output,'manifests/revisions.jsonl'),JSON.stringify(record)+'\n');
Object.assign(manifest,run);fs.writeFileSync(manifestPath,JSON.stringify(manifest,null,2));
for(const file of [pointer,path.join(run.root,'e2e/system-users-acceptance/active-run.json'),path.join(run.output,'private/run.json')])fs.writeFileSync(file,JSON.stringify(run,null,2));
console.log(JSON.stringify(record));
