const {test,expect,fixture,fill,navigate,api,record,shot}=require('../system-e2e-remediation/qa-fixtures.cjs');

test('[CURRENT-MOBILE-NATIVE] coarse-pointer mobile uses the supported native selector and saves exact values',async({browser})=>{
 const context=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true});
 try{
  const page=await context.newPage(),f=await fixture(page,{fields:[{id:'mobile-choice',name:'בחירה במגע',type:'select',options:['אפשרות ראשונה','אפשרות שנייה ארוכה לבדיקה במכשיר נייד']}]});await fill(page,f);
  const selector=page.getByRole('combobox',{name:'בחירה במגע',exact:true});await expect(selector).toBeVisible();expect(await selector.evaluate(n=>n.tagName)).toBe('SELECT');
  await selector.selectOption({label:'אפשרות שנייה ארוכה לבדיקה במכשיר נייד'});await expect(selector).toHaveValue('אפשרות שנייה ארוכה לבדיקה במכשיר נייד');
  const response=page.waitForResponse(r=>new URL(r.url()).pathname==='/api/tickets'&&r.request().method()==='POST');await page.getByRole('button',{name:'פרסם פנייה',exact:true}).click();const created=await response;expect(created.status()).toBe(201);const ticket=(await created.json()).data;
  const fresh=await api(page,`/api/tickets/${ticket.id}`);expect(fresh.data.fieldValues['mobile-choice']).toBe('אפשרות שנייה ארוכה לבדיקה במכשיר נייד');
  record('CURRENT-MOBILE-NATIVE',{ticketId:ticket.id,pointerCoarse:await page.evaluate(()=>matchMedia('(pointer: coarse)').matches),nativeSelect:true,persistedValue:fresh.data.fieldValues['mobile-choice']});await shot(page,'CURRENT-MOBILE-NATIVE');
 }finally{await context.close();}
});

for(const count of [30,50])test(`[VIS-04-${count}] bounded form navigation retains all configured fields without request or heap growth`,async({page})=>{
 const fields=Array.from({length:count},(_,i)=>({id:`bounded-${i}`,name:`שדה עומס ${i+1}`,type:i%7===0?'longtext':'text'}));
 const f=await fixture(page,{fields}),session=await page.context().newCDPSession(page);await session.send('Performance.enable');
 const metrics=async()=>Object.fromEntries((await session.send('Performance.getMetrics')).metrics.map(m=>[m.name,m.value]));
 const samples=[],requests=[];page.on('request',r=>{if(new URL(r.url()).pathname.startsWith('/api/'))requests.push({at:Date.now(),method:r.method(),path:new URL(r.url()).pathname});});
 for(let i=0;i<4;i++){
  const started=Date.now();await fill(page,f);await expect(page.locator('.inquiry-room-fields [data-field-id]')).toHaveCount(count+2);
  const last=page.getByRole('textbox',{name:`שדה עומס ${count}`,exact:true});await last.fill(`טיוטה מחזור ${i}`);await expect(last).toHaveValue(`טיוטה מחזור ${i}`);await expect(page.getByRole('button',{name:'פרסם פנייה',exact:true})).toBeVisible();
  samples.push({cycle:i,renderAndEditMs:Date.now()-started,...await metrics()});await navigate(page,'דשבורד');await expect(page.locator('.dashboard-gate-v4b')).toHaveCount(0);
 }
 expect(samples.every(s=>s.renderAndEditMs<15000)).toBe(true);expect(requests.length).toBeLessThan(150);
 expect(samples.at(-1).JSHeapUsedSize).toBeLessThan(512*1024*1024);expect(samples.at(-1).JSHeapUsedSize-samples[0].JSHeapUsedSize).toBeLessThan(128*1024*1024);
 record(`VIS-04-${count}`,{roomId:f.room.id,fieldCount:count,cycles:4,samples,requestCount:requests.length,requests,scope:'Bounded responsiveness and memory/request sanity, not a benchmark'});await shot(page,`VIS-04-${count}`);await session.detach();
});
