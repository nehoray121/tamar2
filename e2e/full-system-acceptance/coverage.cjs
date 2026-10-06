const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),assert=require('node:assert/strict');
const run=JSON.parse(fs.readFileSync(process.env.TAMAR_E2E_RUN_POINTER||path.join(os.tmpdir(),'tamar-full-acceptance-current.json')));
const inventory=require('./historical-inventory.json');
const attempts=fs.readFileSync(path.join(run.output,'attempts/browser.jsonl'),'utf8').trim().split('\n').filter(Boolean).map(JSON.parse);
const current=[...new Map(attempts.map(a=>[a.caseId||`${a.source}::${a.title}`,a])).values()];
const aliases={
 'FORM-04':['REM-F04','REM-F07','JOURNEY-02'],
 'SLA-01':['SLA-F03'],'SLA-02':['SLA-F03'],'SLA-03':['SLA-F03'],
 'CHAT-05':['JOURNEY-02'],
 'VIS-04':['VIS-04-30','VIS-04-50'],
};
const obsolete={
 'USER-07':'The current supported identity contract is a string containing seven or nine digits. The historical positive alphanumeric provisioning requirement is obsolete. Its current rejection and leading-zero cases are executed afresh.',
 'CHAT-07':'The current application exposes no attachment upload capability. The fresh browser capability test verifies the absence of an upload control; no nonexistent upload flow is claimed.',
 'HIER-07':'Hierarchy edit/deactivate/delete actions are not exposed in the current application. A fresh capability test verifies the actual available UI and does not invent mutation endpoints.'
};
const rows=inventory.groups.map(group=>{
 const regex=new RegExp('(?:^|[^A-Z0-9])'+group.id+'(?![0-9])');
 const matched=current.filter(t=>regex.test(t.title)||(aliases[group.id]||[]).includes(t.scenarioId));
 const status=!matched.length?'NOT_RERUN':matched.some(t=>t.status!=='PASS')?'FAIL':obsolete[group.id]?'NOT_APPLICABLE_WITH_JUSTIFICATION':'PASS';
 return{...group,status,justification:obsolete[group.id]||null,evidence:matched.map(t=>({scenarioId:t.scenarioId,source:t.source,status:t.status,startedAt:t.startedAt,durationMs:t.durationMs,attempt:t.attempt,record:'attempts/browser.jsonl'}))};
});
const historicalIds=new Set(rows.flatMap(r=>r.evidence.map(e=>e.scenarioId)));
const additions=current.filter(t=>!historicalIds.has(t.scenarioId)).map(t=>({group:t.scenarioId,scope:t.title,status:t.status,evidence:{source:t.source,startedAt:t.startedAt,attempt:t.attempt,record:'attempts/browser.jsonl'}}));
const result={runId:run.runId,aggregate:run.aggregate,recordedAt:new Date().toISOString(),historicalCount:rows.length,currentBrowserCases:current.length,attemptCount:attempts.length,note:'Every status is calculated solely from this candidate run. Historical inventory supplies IDs and scope only. Individual test sources/assertions define the exact sampled cases; PASS does not claim every combinatorial permutation.',rows,additions};
fs.writeFileSync(path.join(run.output,'results/coverage.json'),JSON.stringify(result,null,2));
assert.equal(rows.length,107);assert.equal(current.filter(t=>t.status!=='PASS').length,0,'Current browser case failed or was skipped');
assert.equal(rows.filter(r=>!['PASS','NOT_APPLICABLE_WITH_JUSTIFICATION'].includes(r.status)).length,0,'Historical scope unmapped or failed');
console.log(JSON.stringify({historicalGroups:rows.length,currentCases:current.length,notApplicable:rows.filter(r=>r.status!=='PASS').map(r=>r.id),status:'PASS'}));
