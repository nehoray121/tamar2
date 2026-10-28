'use strict';
function matchesBoardRequest(url,boardType){const parsed=new URL(url);return new RegExp('/boards/'+boardType+'/(items|categories)$').test(parsed.pathname)&&!(parsed.pathname.endsWith('/items')&&parsed.searchParams.get('limit')==='1');}
function state(events,boardType,now,dom){
 const requests=events.requests.filter(r=>r.method==='GET'&&matchesBoardRequest(r.url,boardType)),ids=new Set(requests.map(r=>r.id)),finished=events.finished.filter(r=>ids.has(r.id)),failed=events.failed.filter(r=>ids.has(r.id)),responses=events.responses.filter(r=>ids.has(r.id));
 const pending=requests.filter(r=>!finished.some(f=>f.id===r.id)&&!failed.some(f=>f.id===r.id)),latest={};for(const request of requests)latest[new URL(request.url).pathname.split('/').pop()]=request;
 const currentBodiesComplete=['items','categories'].every(endpoint=>latest[endpoint]&&finished.some(f=>f.id===latest[endpoint].id)&&responses.some(r=>r.id===latest[endpoint].id&&r.status===200));
 const lastActivity=Math.max(0,...requests.map(r=>r.monotonicMs),...finished.map(r=>r.monotonicMs),...failed.map(r=>r.monotonicMs),...responses.map(r=>r.monotonicMs)),quietMs=now-lastActivity;
 const fixtureSelected=events.fixtureTransitions.some(e=>e.reason==='fixture-selection-end'&&e.view==='external');
 return{boardType,requestIds:requests.map(r=>r.id),latestIds:Object.fromEntries(Object.entries(latest).map(([k,v])=>[k,v.id])),pendingIds:pending.map(r=>r.id),failedIds:failed.map(r=>r.id),currentBodiesComplete,quietMs,fixtureSelected,dom,ready:fixtureSelected&&dom.selected&&dom.listPresent&&!dom.busy&&currentBodiesComplete&&!pending.length&&!failed.length&&quietMs>=250};
}
async function waitForBoardReady(page,events,boardType,expect){
 let latest;const label=boardType==='EXTERNAL_RECEIVED'?'פניות שהתקבלו':'פניות שנשלחו';
 await expect.poll(async()=>{const dom=await page.evaluate(label=>{const button=[...document.querySelectorAll('main button')].find(e=>e.textContent.trim()===label),list=document.querySelector('main [aria-busy]');return{selected:button?.getAttribute('aria-pressed')==='true',listPresent:!!list,busy:list?.getAttribute('aria-busy')!=='false',rows:document.querySelectorAll('[data-testid="board-item-row"]').length};},label);latest=state(events,boardType,performance.now(),dom);return latest.ready;},{message:'Wait for the selected board and every observed request generation to finish',timeout:15000}).toBe(true);
 events.boardTransitions??=[];events.boardTransitions.push({kind:'settled-board',at:new Date().toISOString(),...latest,contract:'Explicit250ms fixture quiescence, not a guarantee that no future refresh can occur'});return latest;
}
module.exports={matchesBoardRequest,state,waitForBoardReady};
