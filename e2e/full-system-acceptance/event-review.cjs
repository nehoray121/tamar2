const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const run=JSON.parse(fs.readFileSync(process.env.TAMAR_E2E_RUN_POINTER||path.join(os.tmpdir(),'tamar-full-acceptance-current.json')));
const dir=path.join(run.output,'assertions');
const files=fs.readdirSync(dir).filter(f=>f.endsWith('event-coverage.json'));
const attempts=fs.readFileSync(path.join(run.output,'attempts/browser.jsonl'),'utf8').trim().split('\n').filter(Boolean).map(JSON.parse);
const caseId=a=>a.caseId||`${a.source}::${a.title}`;
const latest=new Map(attempts.map(a=>[caseId(a),a]));
const reviewPath=path.join(run.output,'network/manual-event-dispositions.json');
const dispositions=fs.existsSync(reviewPath)?JSON.parse(fs.readFileSync(reviewPath)):[];
const observations=[],unresolved=[],coverage=[];
for(const file of files){
 const snapshot=JSON.parse(fs.readFileSync(path.join(dir,file)));
 // Earlier failed/focused attempts remain raw evidence but cannot override a
 // subsequent full-case snapshot. Select by this attempt's real timestamps.
 const at=snapshot.coverage.contexts[0]?.attachedAt;
 const attempt=attempts.filter(a=>a.scenarioId===snapshot.scenarioId&&Date.parse(at)>=Date.parse(a.startedAt)-1000&&Date.parse(at)<=Date.parse(a.startedAt)+a.durationMs+2000).at(-1);
 if(!attempt||latest.get(caseId(attempt)).startedAt!==attempt.startedAt)continue;
 coverage.push({file,caseId:caseId(attempt),scenarioId:snapshot.scenarioId,pages:snapshot.coverage.pages,contexts:snapshot.coverage.contexts,exclusions:snapshot.coverage.exclusions});
 for(const event of snapshot.events){
  if(!['unexpected-or-unreviewed','aborted-cause-unresolved','expected-denied'].includes(event.classification))continue;
  const explicit=dispositions.find(d=>d.file===file&&d.sequences.includes(event.sequence));
  const accepted=attempt.status==='PASS'&&(event.classification==='expected-denied'&&event.reason||explicit?.reason&&explicit?.evidence?.length&&explicit?.classification!=='UNRESOLVED');
  const row={file,scenarioId:snapshot.scenarioId,event,...(explicit?{review:explicit}:{}),status:accepted?'EXPLAINED':'UNRESOLVED'};
  observations.push(row);if(!accepted)unresolved.push(row);
 }
}
const missing=[...latest.values()].filter(a=>!coverage.some(c=>c.caseId===caseId(a))).map(caseId);
const incomplete=coverage.filter(c=>c.contexts.some(x=>!x.attachedBeforeNavigation||!x.closed||x.closeError));
const result={runId:run.runId,aggregate:run.aggregate,recordedAt:new Date().toISOString(),status:unresolved.length||missing.length||incomplete.length?'REVIEW_REQUIRED':'PASS',browserCases:latest.size,coveredCases:new Set(coverage.map(c=>c.caseId)).size,missing,incomplete,eventsRequiringReview:observations.length,unresolvedCount:unresolved.length,coverage,observations};
fs.writeFileSync(path.join(run.output,'network/event-review.json'),JSON.stringify(result,null,2));
fs.writeFileSync(path.join(run.output,'network/unresolved-events.json'),JSON.stringify(unresolved,null,2));
console.log(JSON.stringify({status:result.status,coveredCases:result.coveredCases,browserCases:latest.size,unresolved:unresolved.length,missing,incomplete:incomplete.length}));
if(result.status!=='PASS')process.exitCode=1;
