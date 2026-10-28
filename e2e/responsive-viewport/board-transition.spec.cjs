'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {test,expect}=require('@playwright/test'),H=require('./helpers.cjs'),{state}=require('./board-readiness.cjs');
const observer=function boardObserver(){
 const original=window.fetch;let sequence=0;window.__TAMAR_BOARD_DIAGNOSTICS__=[];
 const send=entry=>window.__TAMAR_BOARD_DIAGNOSTICS__.push({...entry,at:new Date().toISOString(),browserMonotonicMs:performance.now()});
 document.addEventListener('click',event=>{const button=event.target.closest?.('button');if(button&&button.textContent.trim()==='פניות שנשלחו')send({kind:'actual-sent-button-click',text:button.textContent.trim(),ariaPressed:button.getAttribute?.('aria-pressed')||null});},true);
 window.fetch=function(...args){
  const [input,init]=args,url=new URL(input instanceof Request?input.url:String(input),location.href);
  const signal=init&&Object.prototype.hasOwnProperty.call(init,'signal')&&init.signal!==undefined?init.signal:(input instanceof Request?input.signal:undefined);
  if(/\/boards\/EXTERNAL_(RECEIVED|SENT)\/(items|categories)$/.test(url.pathname)){
   const id='board-fetch-'+(++sequence);send({id,kind:'call',url:url.href,method:init?.method||(input instanceof Request?input.method:'GET'),signalPresent:!!signal,alreadyAborted:!!signal?.aborted});
   const aborted=kind=>send({id,kind,url:url.href,reasonType:signal.reason?.name||typeof signal.reason,stack:new Error('Passive boards caller AbortSignal observer').stack});
   if(signal?.aborted)aborted('already-aborted');else signal?.addEventListener('abort',()=>aborted('abort'),{once:true});
  }
  return Reflect.apply(original,this,args);
 };
};
test('board readiness requires current completed bodies and all observed generations drained',()=>{
const prefix='http://127.0.0.1:5195/api/rooms/synthetic/boards/EXTERNAL_RECEIVED/',dom={selected:true,listPresent:true,busy:false,rows:0};
const base={requests:[{id:1,method:'GET',url:prefix+'items?limit=7',monotonicMs:10},{id:2,method:'GET',url:prefix+'categories',monotonicMs:11}],responses:[{id:1,status:200,monotonicMs:20},{id:2,status:200,monotonicMs:21}],finished:[{id:1,monotonicMs:30},{id:2,monotonicMs:31}],failed:[],fixtureTransitions:[{reason:'fixture-selection-end',view:'external'}]};
const check=(events,now=400,view=dom)=>state(events,'EXTERNAL_RECEIVED',now,view).ready;
assert.equal(check(base),true);assert.equal(check({...base,finished:[]}),false);assert.equal(check(base,200),false);assert.equal(check(base,400,{...dom,selected:false}),false);assert.equal(check(base,400,{...dom,busy:true}),false);assert.equal(check({...base,fixtureTransitions:[]}),false);
const later={...base,requests:[...base.requests,{id:3,method:'GET',url:prefix+'items?limit=7',monotonicMs:350}]};assert.equal(check(later),false);assert.equal(check({...later,responses:[...base.responses,{id:3,status:200,monotonicMs:360}],finished:[...base.finished,{id:3,monotonicMs:370}]},700),true);assert.equal(check({...base,failed:[{id:1,monotonicMs:25}]}),false);

});
const received='/api/rooms/aaaaaaaaaaaaaaaaaaaaaaaa/boards/EXTERNAL_RECEIVED/';
const predicate=url=>url.origin===H.origin&&((url.pathname===received+'items'&&url.searchParams.get('limit')==='7')||url.pathname===received+'categories');
test('held synthetic Received responses are cancelled on Sent selection and never commit stale rows',async({page})=>{
 test.setTimeout(30000);
 const sentinel='TAMAR-SYN-99999',held=[],actions=[];let release;const gate=new Promise(resolve=>{release=resolve;});
 let watchdogFired=false;const watchdog=setTimeout(()=>{watchdogFired=true;release();},15000);let events,transportAssertion;
 await page.addInitScript(observer);
 await page.route(predicate,async route=>{
  const url=new URL(route.request().url()),entry={url:url.href,heldAt:new Date().toISOString(),method:route.request().method()};held.push(entry);
  try{
   expect(entry.method).toBe('GET');
   // Explicit timing fixture: get a valid synthetic envelope, then withhold it
   // before browser response headers. No production service is contacted.
   const item=url.pathname.endsWith('/items'),fetchUrl=item?url.href.replace('/EXTERNAL_RECEIVED/','/EXTERNAL_SENT/'):url.href;
   if(new URL(fetchUrl).origin!==H.origin)throw Error('Fixture transport fence');
   const response=await route.fetch({url:fetchUrl,maxRedirects:0,timeout:10000});entry.fixtureStatus=response.status();const body=await response.json();
   if(item){expect(body.data.items).toHaveLength(1);for(const row of body.data.items){row.boardType='EXTERNAL_RECEIVED';row.ticket.ticketNumber=sentinel;row.transfer.destinationRoomId='aaaaaaaaaaaaaaaaaaaaaaaa';}}
   entry.body=body;entry.responsePreparedAt=new Date().toISOString();await gate;
   entry.releaseAttemptAt=new Date().toISOString();await route.fulfill({status:200,contentType:'application/json',body:JSON.stringify(body)});entry.releaseResult='fulfilled';
  }catch(error){entry.releaseResult='rejected';entry.error=error.message;}
  finally{entry.handlerDoneAt=new Date().toISOString();}
 });
 try{
  events=await H.open(page,{width:1208,height:500,theme:'light',populated:true,view:'external'});
  await expect.poll(()=>held.length).toBe(2);await expect.poll(()=>held.every(h=>h.responsePreparedAt)).toBe(true);
  expect(held.every(h=>!h.handlerDoneAt)).toBe(true);
  expect(watchdogFired).toBe(false);
  await expect(page.getByRole('button',{name:'פניות שהתקבלו',exact:true})).toHaveAttribute('aria-pressed','true');
  actions.push({kind:'controlled-held-pair-ready',at:new Date().toISOString(),held:held.map(h=>h.url)});
  events.phase='deliberate-pending-board-switch';
  // This deliberate cancellation case switches while the old load is held.
  // Ordinary layout audits use waitForBoardReady instead.
  await page.getByRole('button',{name:'פניות שנשלחו',exact:true}).click();
  await expect(page.getByTestId('board-item-row').first()).toBeVisible();
  await expect(page.getByRole('button',{name:'פניות שנשלחו',exact:true})).toHaveAttribute('aria-pressed','true');
  await expect.poll(()=>['items','categories'].every(endpoint=>events.finished.some(f=>new URL(f.url).pathname.endsWith('/boards/EXTERNAL_SENT/'+endpoint)&&events.responses.some(r=>r.id===f.id&&r.status===200)))).toBe(true);
  const rows=page.getByTestId('board-item-row');await expect(rows).toHaveCount(1);await expect(rows.first()).toContainText('TAMAR-SYN-00002');await expect(rows.first()).toHaveAttribute('data-board-type','EXTERNAL_SENT');
  const beforeRelease=await rows.allTextContents();actions.push({kind:'sent-current-before-stale-release',at:new Date().toISOString(),rows:beforeRelease});
  release();clearTimeout(watchdog);await expect.poll(()=>held.every(h=>h.handlerDoneAt)).toBe(true);
  expect(watchdogFired).toBe(false);
  await page.waitForTimeout(500);expect(await rows.allTextContents()).toEqual(beforeRelease);await expect(rows.first()).toContainText('TAMAR-SYN-00002');await expect(rows.first()).toHaveAttribute('data-board-type','EXTERNAL_SENT');await expect(page.getByText(sentinel,{exact:false})).toHaveCount(0);
  const browser=await page.evaluate(()=>window.__TAMAR_BOARD_DIAGNOSTICS__||[]),aborts=browser.filter(e=>e.kind==='abort'&&predicate(new URL(e.url)));
  // Each known old-generation abort is asserted exactly on the test side.
  expect(aborts).toHaveLength(2);for(const abort of aborts)expect(abort.stack).toMatch(/useTicketBoard\.js(?:\?t=\d+)?:(179|180):/);
  expect(events.failed).toHaveLength(2);for(const fail of events.failed){expect(predicate(new URL(fail.url))).toBe(true);expect(fail.error).toBe('net::ERR_ABORTED');}
  expect(events.errors).toEqual([]);expect(events.blocked).toEqual([]);expect(events.httpErrors).toEqual([]);
  try{H.assertTransport(events);transportAssertion='unexpectedly passed';}catch(error){transportAssertion={status:'FAILED_AS_EXPECTED_FOR_EXPLICIT_CANCELLATION_MECHANISM',message:error.message};}
  expect(events.sourceAfter).toBe(events.sourceBefore);
  expect(transportAssertion.status).toBe('FAILED_AS_EXPECTED_FOR_EXPLICIT_CANCELLATION_MECHANISM');
 }finally{
  release();clearTimeout(watchdog);await page.unrouteAll({behavior:'wait'}).catch(()=>{});
  const browser=await page.evaluate(()=>window.__TAMAR_BOARD_DIAGNOSTICS__||[]).catch(()=>[]);
  await page.screenshot({path:path.join(H.evidence,'held-response.png')}).catch(()=>{});
  fs.writeFileSync(path.join(H.evidence,'held-response.json'),JSON.stringify({scope:'Controlled pre-header delivery hold, not historical post-header timing reproduction or ordinary acceptance; two expected cancellation failures retained',events,held,actions,browser,transportAssertion,watchdogFired},null,2));
 }
});
