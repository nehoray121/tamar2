'use strict';
// Explicit correction for omitted documentation/manual test inputs. Never edits
// application files, accepts secrets, or replaces evidence from prior attempts.
const fs=require('fs'),path=require('path'),crypto=require('crypto');
const pointer=process.env.TAMAR_E2E_RUN_POINTER,run=JSON.parse(fs.readFileSync(pointer));
const request=JSON.parse(fs.readFileSync(process.argv[2]));
if(!request.reason||!request.files?.length||!request.invalidate?.length)throw Error('Explicit reason/files/invalidation required');
const manifestPath=path.join(run.output,'manifests/candidate.json'),manifest=JSON.parse(fs.readFileSync(manifestPath));
const hash=b=>crypto.createHash('sha256').update(b).digest('hex'),changes=[];
for(const file of request.files){
 if(file.includes('..')||!(/^(e2e\/[A-Za-z0-9_./-]+\.(cjs|json|ps1)|tamar-server\/docs\/[A-Za-z0-9_./-]+\.(md|yaml)|tamar-server\/README\.md|tamar-server\/test-[A-Za-z0-9_-]+\.js|tamar-server\/tests\/phase4-contract\.test\.js)$/.test(file)))throw Error('Input outside test/document allowance: '+file);
 const bytes=fs.readFileSync(path.join(run.root,file)),sha256=hash(bytes),row=manifest.files.find(r=>r.path===file);
 if(row?.sha256===sha256)continue;
 changes.push({file,before:row?.sha256||null,after:sha256,operation:row?'TEST_REVISION':file.startsWith('e2e/')?'NEW_TEST_INPUT_ADDED':'PREEXISTING_INPUT_ADDED'});
 const destination=path.join(run.candidate,file);fs.mkdirSync(path.dirname(destination),{recursive:true});fs.writeFileSync(destination,bytes);
 if(row)Object.assign(row,{sha256,size:bytes.length});else manifest.files.push({path:file,size:bytes.length,sha256});
}
if(!changes.length)throw Error('No change');
manifest.files.sort((a,b)=>a.path.localeCompare(b.path));
const before=run.aggregate;run.aggregate=hash(JSON.stringify(manifest.files));run.revision=(run.revision||1)+1;
const record={at:new Date().toISOString(),revision:run.revision,before,after:run.aggregate,productionChanged:false,executor:{file:__filename,sha256:hash(fs.readFileSync(__filename))},reason:request.reason,changes,invalidate:request.invalidate};
fs.appendFileSync(path.join(run.output,'manifests/revisions.jsonl'),JSON.stringify(record)+'\n');
Object.assign(manifest,run);fs.writeFileSync(manifestPath,JSON.stringify(manifest,null,2));
for(const file of [pointer,path.join(run.root,'e2e/system-users-acceptance/active-run.json'),path.join(run.output,'private/run.json')])fs.writeFileSync(file,JSON.stringify(run,null,2));
console.log(JSON.stringify(record));
