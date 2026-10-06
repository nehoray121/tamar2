const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),assert=require('node:assert/strict');
const run=JSON.parse(fs.readFileSync(process.env.TAMAR_E2E_RUN_POINTER||path.join(os.tmpdir(),'tamar-full-acceptance-current.json')));
const manifest=JSON.parse(fs.readFileSync(path.join(run.output,'manifests/candidate.json')));
const legacy=/personalNumberLookupHash|personalNumberLast4|personalNumberMigrationState|LegacyPersonalNumberCompatibility|legacy_missing|uniq_user_personal_number_lookup|PersonalNumberService\.protect/;
const fake=/שדה חדר נוסף \(אופציונלי\)|שדה חדר נוסף 2 \(אופציונלי\)/;
const findings=[];
for(const row of manifest.files){
 if(!/\.(?:js|jsx|cjs|mjs|json|md|py|ps1|css)$/.test(row.path))continue;
 const lines=fs.readFileSync(path.join(run.candidate,row.path),'utf8').split(/\r?\n/);
 for(let i=0;i<lines.length;i++)for(const [kind,pattern] of [['identity',legacy],['fake-room-fields',fake]])if(pattern.test(lines[i])){
  const file=row.path;
  let classification;
  if(/(?:^|\/)(?:__tests__|tests|e2e)\//.test(file)||/\.test\./.test(file))classification='test-or-negative-regression';
  else if(/(?:^|\/)docs\//.test(file)||file.endsWith('.md'))classification='historical-or-contract-documentation';
  else if(/(?:migration|migrat|backfill|rollback)/i.test(file))classification='explicit-offline-migration-tool';
  else if(file==='scripts/package-user-management-delete-create.py')classification='artifact-redaction-rule';
  else classification='UNEXPLAINED_RUNTIME_REFERENCE';
  findings.push({kind,file,line:i+1,classification,text:lines[i].trim().slice(0,700)});
 }
}
const unresolved=findings.filter(row=>row.classification==='UNEXPLAINED_RUNTIME_REFERENCE');
const result={recordedAt:new Date().toISOString(),candidate:run.aggregate,scope:'All text source, test, configuration, migration and documentation files in the frozen candidate; generated historical artifacts and dependencies are excluded because they are not runtime inputs.',scannedFiles:manifest.fileCount,findings,unexplained:unresolved.length,activeRuntimeDependencies:unresolved.length,status:unresolved.length?'FAIL':'PASS'};
fs.writeFileSync(path.join(run.output,'results/runtime-legacy-scan.json'),JSON.stringify(result,null,2));
assert.equal(unresolved.length,0,JSON.stringify(unresolved));console.log(JSON.stringify({status:result.status,references:findings.length,unexplained:unresolved.length}));
