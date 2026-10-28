'use strict';
const fs=require('node:fs'),path=require('node:path'),{test,expect}=require('@playwright/test'),H=require('./helpers.cjs'),{measureSvgText}=require('./svg-text-geometry.cjs');
for(const [width,height]of [[390,740],[1208,500]])for(const theme of ['light','dark'])test(`control date axis full glyph bounds and readability ${width}x${height} ${theme}`,async({page})=>{
 const id=`control-axis-${width}x${height}-${theme}`,events=await H.open(page,{width,height,theme,populated:true,view:'super_admin'}),observations=[];
 const persist=()=>fs.writeFileSync(path.join(H.evidence,id+'.json'),JSON.stringify({id,scope:'Actual Control SVG full date glyph bounds, completed fonts, real scroll reachability and effective font scale; no geometry/style/data changes',events,observations},null,2));
 try{
  await expect(page.getByRole('heading',{name:'מגמת פעילות לאורך זמן',exact:true})).toBeVisible();
  await expect.poll(()=>{const requests=events.requests.filter(r=>new URL(r.url).pathname==='/api/control-center');return requests.length>0&&requests.every(r=>events.finished.some(f=>f.id===r.id)&&events.responses.some(s=>s.id===r.id&&s.status===200));}).toBe(true);
  events.phase='ready';await page.getByRole('button',{name:'טווח מותאם',exact:true}).click();await page.getByLabel('מתאריך',{exact:true}).fill('2026-09-01');await page.getByLabel('עד תאריך',{exact:true}).fill('2026-10-12');
  const requestStart=events.requests.length;await page.getByRole('button',{name:'החל',exact:true}).click();
  await expect.poll(()=>events.requests.slice(requestStart).some(r=>new URL(r.url).pathname==='/api/control-center'&&events.finished.some(f=>f.id===r.id)&&events.responses.some(s=>s.id===r.id&&s.status===200))).toBe(true);
  const svg=page.locator('main svg').filter({has:page.locator('text').filter({hasText:'2026-09-01'})});await expect(svg).toHaveCount(1);
  await page.evaluate(()=>document.fonts.ready);await expect.poll(()=>page.evaluate(()=>document.fonts.status)).toBe('loaded');
  const before=await measureSvgText(svg);observations.push({stage:'before-axis-scroll',geometry:before});
  await svg.locator('text').first().evaluate(e=>e.scrollIntoView({block:'center',inline:'nearest',behavior:'instant'}));
  await svg.evaluate(async e=>{let previous='',stable=0;for(let i=0;i<90;i++){await new Promise(requestAnimationFrame);const value=JSON.stringify([e.getBoundingClientRect().toJSON(),...[...e.querySelectorAll('text')].map(t=>t.getBoundingClientRect().toJSON())]);if(value===previous)stable++;else stable=0;if(stable>=5)return;previous=value;}throw Error('Actual SVG glyph geometry did not stabilize');});
  const geometry=await measureSvgText(svg);observations.push({stage:'after-real-axis-scroll',geometry});await page.screenshot({path:path.join(H.evidence,id+'.png')});persist();
  expect(geometry.fonts.status).toBe('loaded');expect(geometry.fonts.faces.some(f=>/Rubik|Assistant/.test(f.family)&&f.status==='loaded')).toBe(true);
  expect(geometry.labels.map(l=>l.text)).toEqual(['2026-09-01','2026-10-12']);expect(geometry.markerTitles).toHaveLength(2);for(const date of ['2026-09-01','2026-10-12'])expect(geometry.markerTitles.some(t=>t.startsWith(date+':'))).toBe(true);
  expect(Math.abs(geometry.svg.height-Math.max(250,geometry.svg.width/3))).toBeLessThanOrEqual(1);expect(geometry.failures).toEqual([]);H.assertTransport(events);
 }finally{persist();}
});

for(const count of [7,14,30])for(const theme of ['light','dark'])test(`control date axis ${count} points keeps every tooltip across narrow wide resize ${theme}`,async({page})=>{
 const id=`control-axis-dense-${count}-${theme}`,events=await H.open(page,{width:390,height:740,theme,populated:true,view:'super_admin',fixtureVariant:'axis'+count}),observations=[];
 const points=Array.from({length:count},(_,i)=>({label:new Date(Date.UTC(2026,8,1+i)).toISOString().slice(0,10),opened:i+1,closed:i%3}));
 const persist=()=>fs.writeFileSync(path.join(H.evidence,id+'.json'),JSON.stringify({id,scope:'Synthetic GET-only7/14/30-point trends; every datum remains accessible through its actual marker tooltip; density may reduce axis ticks but preserves endpoints',events,points,observations},null,2));
 try{
  const heading=page.getByRole('heading',{name:'מגמת פעילות לאורך זמן',exact:true});await expect(heading).toBeVisible();
  await expect.poll(()=>{const requests=events.requests.filter(r=>new URL(r.url).pathname==='/api/control-center');return requests.length>0&&requests.every(r=>events.finished.some(f=>f.id===r.id)&&events.responses.some(s=>s.id===r.id&&s.status===200));}).toBe(true);events.phase='ready';
  const svg=page.locator('main svg').filter({has:page.locator('circle title').filter({hasText:points[0].label})});await expect(svg).toHaveCount(1);
  let previousTickCount=0;
  for(const size of [{width:390,height:740},{width:1208,height:500}]){
   await page.setViewportSize(size);await page.evaluate(()=>document.fonts.ready);
   await svg.evaluate(async e=>{let previous='',stable=0;for(let i=0;i<90;i++){await new Promise(requestAnimationFrame);const value=JSON.stringify([e.getBoundingClientRect().toJSON(),e.getAttribute('viewBox'),...[...e.querySelectorAll('text')].map(t=>[t.textContent,t.getBoundingClientRect().toJSON()])]);if(value===previous)stable++;else stable=0;if(stable>=5)return;previous=value;}throw Error('Responsive SVG did not settle after ResizeObserver');});
   const markers=svg.locator('circle').filter({has:page.locator('title')});await expect(markers).toHaveCount(count);
   const expectedTitles=points.map(p=>`${p.label}: נסגרו ${p.closed}, נפתחו ${p.opened}`);expect(await markers.locator('title').allTextContents()).toEqual(expectedTitles);
   const tooltips=[],markerHover=[],observation={size,markerTitles:expectedTitles,tooltips,markerHover};observations.push(observation);persist();const card=heading.locator('xpath=../../..'),tooltip=card.locator('div.pointer-events-none.absolute.right-4.top-4');
   for(let index=0;index<count;index++){
    const marker=markers.nth(index);const before=await marker.evaluate(e=>({rect:e.getBoundingClientRect().toJSON(),title:e.querySelector('title')?.textContent,r:e.getAttribute('r')}));const hover={index,before};markerHover.push(hover);persist();await marker.hover();hover.after=await marker.evaluate(e=>{const r=e.getBoundingClientRect(),hit=document.elementFromPoint(r.left+r.width/2,r.top+r.height/2);return{rect:r.toJSON(),r:e.getAttribute('r'),hit:{tag:hit?.tagName,cx:hit?.getAttribute('cx'),cy:hit?.getAttribute('cy'),r:hit?.getAttribute('r'),title:hit?.querySelector('title')?.textContent}};});hover.tooltipCount=await tooltip.count();persist();await expect(tooltip).toBeVisible();const text=await tooltip.locator(':scope > div').allTextContents();
    expect(text.map(t=>t.replace(/\s/g,''))).toEqual([points[index].label,`נסגרו${points[index].closed}`,`נפתחו${points[index].opened}`]);
    hover.dwell=await marker.evaluate(async e=>{await new Promise(requestAnimationFrame);await new Promise(requestAnimationFrame);await new Promise(r=>setTimeout(r,100));const r=e.getBoundingClientRect(),hit=document.elementFromPoint(r.left+r.width/2,r.top+r.height/2);return{at:new Date().toISOString(),rect:r.toJSON(),hitIsClosedMarker:hit===e||e.contains(hit),hit:{tag:hit?.tagName,title:hit?.querySelector('title')?.textContent,pointerEvents:hit?getComputedStyle(hit).pointerEvents:null},guidePointerEvents:[...e.closest('svg').querySelectorAll('line')].map(g=>getComputedStyle(g).pointerEvents)};});persist();
    await expect(tooltip).toBeVisible();const settledText=await tooltip.locator(':scope > div').allTextContents();expect(settledText.map(t=>t.replace(/\s/g,''))).toEqual([points[index].label,`נסגרו${points[index].closed}`,`נפתחו${points[index].opened}`]);expect(hover.dwell.hitIsClosedMarker).toBe(true);tooltips.push({index,text,settledText});
   }
   await page.mouse.move(0,0);await svg.locator('text').first().evaluate(e=>e.scrollIntoView({block:'center',inline:'nearest',behavior:'instant'}));
   await svg.evaluate(async()=>{for(let i=0;i<5;i++)await new Promise(requestAnimationFrame);});
   const geometry=await measureSvgText(svg),labels=geometry.labels.map(l=>l.text);observation.geometry=geometry;await page.screenshot({path:path.join(H.evidence,id+'-'+size.width+'x'+size.height+'.png')});persist();
   expect(geometry.fonts.status).toBe('loaded');expect(geometry.fonts.faces.some(f=>/Rubik|Assistant/.test(f.family)&&f.status==='loaded')).toBe(true);expect(geometry.markerTitles).toEqual(expectedTitles);expect(Math.abs(geometry.svg.height-Math.max(250,geometry.svg.width/3))).toBeLessThanOrEqual(1);expect(geometry.failures).toEqual([]);
   expect(labels[0]).toBe(points[0].label);expect(labels.at(-1)).toBe(points.at(-1).label);expect(new Set(labels).size).toBe(labels.length);for(const label of labels)expect(points.some(p=>p.label===label)).toBe(true);
   expect(labels.length).toBeGreaterThanOrEqual(2);expect(labels.length).toBeLessThanOrEqual(count);if(size.width===390)expect(labels.length).toBeLessThan(count);else expect(labels.length).toBeGreaterThan(previousTickCount);previousTickCount=labels.length;
  }
  expect(events.requests.filter(r=>!['GET','HEAD'].includes(r.method))).toEqual([]);H.assertTransport(events);
 }finally{persist();}
});
