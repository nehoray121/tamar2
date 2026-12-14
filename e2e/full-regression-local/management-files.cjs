const api=require('../itzi/acceptance-browser-runtime.cjs');
const {seed}=require('./management-v2.cjs');
const {modelForEnvironment,connectionFor}=require('../../tamar-server/src/infrastructure/database/modelFactory.js');
const Excel=require('../../tamar-front/node_modules/exceljs');
const assert=require('node:assert/strict'),fs=require('node:fs'),crypto=require('node:crypto');
const dir=process.env.TAMAR_ITZI_TEST_OUTPUT;
const report={pageErrors:[]},proof=[];
const evidence=r=>{proof.push(r);console.log(JSON.stringify(r).slice(0,240))};
const clean=s=>String(s??'').replace(/\s+/gu,' ').trim();
const digest=b=>crypto.createHash('sha256').update(b).digest('hex');
(async()=>{
 const env=await api.startAcceptanceBrowser({loginMode:'LOCAL',configure:false,report});
 let page;
 try{
 const f=env.fixture;
 await seed(f);
 const roomId=api.id(f.rooms[0]);
 const call=async(name,body,actor='super')=>api.ok(await api.request(env.runtime,'/api/control-center/'+name,{personalNumber:f.users[actor].personalNumber,method:'POST',body}));
 await call('pulse',{roomId,tab:'twelveletters',active:'1'},'ordinary');
 const table=(await modelForEnvironment('Ticket',f.environment._id)).collection;
 const seedRows=await table.find({}).toArray();
 ({page}=await env.createPage({actor:'super',roomId,theme:'light',viewport:{width:1600,height:950}}));
 page.setDefaultTimeout(25000);
 const btn=name=>page.getByRole('button',{name,exact:true}).first();
 const shot=async name=>page.screenshot({path:dir+'/'+name+'.png'});
 const dlg=page.locator('dialog.mc-dialog');
 const grid=async()=>dlg.locator('tbody tr').evaluateAll(rows=>rows.map(r=>Array.from(r.cells,c=>c.innerText.trim())));
 await page.locator('[data-learning-anchor="nav-super_admin"]').first().click();
 await page.waitForSelector('[data-metric=open]');
 await page.evaluate(()=>{
 window.canvasQA={lines:[],pages:[]};
 const raw=CanvasRenderingContext2D.prototype.fillText, image=HTMLCanvasElement.prototype.toDataURL;
 CanvasRenderingContext2D.prototype.fillText=function(s,...args){if(this.canvas.height===1754)window.canvasQA.lines.push(String(s));return raw.call(this,s,...args)};
 HTMLCanvasElement.prototype.toDataURL=function(...args){const x=image.apply(this,args);if(this.height===1754)window.canvasQA.pages.push(crypto.subtle.digest('SHA-256',Uint8Array.from(atob(x.split(',')[1]),v=>v.charCodeAt(0))).then(a=>Array.from(new Uint8Array(a),b=>b.toString(16).padStart(2,'0')).join('')));return x};
 });
 const view=await call('view',{});
 const dots=await page.locator('.mc svg circle title').allTextContents();
 assert.deepEqual(dots,['opened','closed'].flatMap(k=>view.trend.map(d=>d.date+' · '+(k==='opened'?'נפתחו':'נסגרו')+' '+d[k])));
 const bars=await page.locator('.mc-bar b').allTextContents();
 assert.deepEqual(bars.map(Number),[2,1,4]);
 await btn('נוכחות ופעילות').click();await page.waitForSelector('.mc-heat span[title]');
 const heat=await page.locator('.mc-heat span[title]').evaluateAll(c=>c.map(x=>x.title));
 assert.deepEqual(heat,view.heat.flatMap(r=>r.map((n,i)=>i+':00 · '+n+' פניות')));
 evidence({dots:dots.length,heat:heat.length});
 await page.locator('[data-metric=openersToday]').click(); await dlg.locator('tbody').waitFor();
 const opened=await grid();
 assert.equal(opened[0][1],'2');assert.ok(opened[0][2].includes(f.rooms[0].name+' (2)'));
 await shot('openers');await page.keyboard.press('Escape');
 await btn('דוחות מפקדים').click();await page.waitForSelector('.mc-catalog button');
 const capture=async(label,key,trigger)=>{
 await page.evaluate(()=>{window.canvasQA={lines:[],pages:[]}});
 const promise=page.waitForEvent('download',{timeout:100000});await trigger();
 const download=await promise,path=dir+'/'+key+(label==='Excel'?'.xlsx':'.pdf');await download.saveAs(path);
 const bytes=fs.readFileSync(path);
 if(label==='Excel'){
 const book=new Excel.Workbook();await book.xlsx.load(bytes);const sheet=book.worksheets[0];
 const result=sheet.getSheetValues().slice(2).map(r=>r.slice(1).map(clean));
 evidence({key,label,rows:result.length,bytes:bytes.length,digest:digest(bytes)});
 return result;
 }
 const {lines,pages}=await page.evaluate(async()=>({lines:window.canvasQA.lines,pages:await Promise.all(window.canvasQA.pages)}));
 const img=[];
 for(const match of bytes.toString('latin1').matchAll(/DCTDecode \/Length (\d+) >>\nstream\n/g)){
 const start=match.index+match[0].length;img.push(digest(bytes.subarray(start,start+Number(match[1]))))}
 assert.ok(img.length);assert.deepEqual(img,pages);
 const text=clean(lines.join(' '));fs.writeFileSync(dir+'/'+key+'-pdf.txt',text);
 evidence({key,label,pages:pages.length,bytes:bytes.length,digest:digest(bytes)});
 return text;
 };
 const totals={summary:36,visited:1,openers:1,assigned:3,customers:2,sla:4,issues:1,loads:2,activity:4};
 for(const [i,[list,count]] of Object.entries(Object.entries(totals))){
 await page.locator('.mc-catalog button').nth(+i).click();
 const response=page.waitForResponse(r=>r.url().endsWith('/control-center/reports')&&r.request().postDataJSON()?.action==='preview');
 await btn('תצוגה מקדימה').click();await page.waitForSelector('.mc-print');
 const preview=(await (await response).json()).data;
 const ui=await grid();
 assert.equal(ui.length,count,list);assert.equal(preview.rows.total,count,list);
 const x=await capture('Excel',list,()=>btn('Excel').click());
 assert.deepEqual(x,ui.map(r=>r.map(clean)),list);
 const pdf=await capture('PDF',list,()=>btn('PDF').click());
 for(const row of ui)for(const v of row)assert.ok(pdf.includes(clean(v)),list+' missing '+clean(v));
 const headings=(await dlg.locator('thead th').allInnerTexts()).map(clean);
 if(list==='summary'){
    const active=seedRows.filter(t=>t.status==='OPEN'),done=seedRows.filter(t=>t.status==='CLOSED');
    const today=t=>new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Jerusalem'}).format(t);
    const opened=seedRows.filter(t=>today(t.createdAt)===today(Date.now())).length;
    const people=new Set(seedRows.map(t=>t.fieldValues.customerId));
    const expected={open:active.length,openedToday:opened,closedToday:done.length,
       unassigned:active.filter(t=>!t.activeAssigneeIds?.length).length,overdue:0,pending:0,near:active.filter(t=>t.sla.dueAt>Date.now()).length,
       received:0,itzi:0,average:done[0].closedAt-done[0].createdAt,median:done[0].closedAt-done[0].createdAt,slaRate:100,
       customers:people.size,served:people.size,withOpen:people.size,returning:1,repeat:1,multiple:1,assigned:3,loginToday:1,online:1,
       active:1,openersToday:1,closersToday:1,treatedToday:0,inactive:2,opened:seedRows.length,closed:done.length,openers:1,
       visited:1,noActions:2,breached:active.filter(t=>t.sla.dueAt<Date.now()).length,sla:seedRows.length,reopened:0,
       activity:seedRows.length,inProgress:0};
    assert.deepEqual(preview.metrics,expected);
    const audit=[];
    for(const [index,row] of preview.rows.items.entries()){
       assert.equal(row.value,expected[row.metric]);
       const formatted=['average','median'].includes(row.metric)?(row.value/3600000)+' ש׳ 0 דק׳':row.metric==='slaRate'?row.value+'%':String(row.value);
       assert.equal(ui[index][1],formatted,row.metric);
       audit.push({metric:row.metric,expected:expected[row.metric],api:row.value,preview:ui[index][1],excel:x[index][1],pdf:formatted});
    }
    fs.writeFileSync(dir+'/summary-cells.json',JSON.stringify(audit,null,2));
 }
 if(list==='assigned'||list==='visited'||list==='openers'){
    const actor=ui.find(r=>r[0]===f.users.ordinary.user.displayName);
    assert.ok(actor);
    if(list==='openers')assert.deepEqual(actor.slice(1,5),['3',f.rooms[0].name+' (3)','2',f.rooms[0].name+' (2)']);
    else assert.deepEqual(actor.slice(1,12),['כן','כן','כן','3','1','0','0','0','0','0','100%']);
 }
 if(list==='issues')assert.deepEqual(ui[0].slice(0,6),['מדפסת','4','2','כן','0','לא']);
 if(list==='customers')for(const [name,id,count,open,closed] of ui){
    const rows=seedRows.filter(t=>t.fieldValues.customerId===id);
    assert.deepEqual([+count,+open,+closed],[rows.length,rows.filter(t=>!t.closedAt).length,rows.filter(t=>t.closedAt).length],name);
 }
 if(list==='loads')for(const [name,opened,closed,open] of ui){
    const room=f.rooms.find(r=>r.name===name),rows=seedRows.filter(t=>String(t.currentRoomId)===api.id(room));
    assert.deepEqual([+opened,+closed,+open],[rows.length,rows.filter(t=>t.closedAt).length,rows.filter(t=>!t.closedAt).length]);
 }
 if(['sla','activity'].includes(list))assert.deepEqual(ui.map(r=>r[0]).sort(),seedRows.map(t=>t.ticketNumber).sort());
 for(const row of ui){
    const line=clean(row.map((v,j)=>headings[j]+' · '+v).join(' | '));
    assert.ok(pdf.includes(line),list+' missing ordered PDF row '+line);
 }

 if(list==='summary')await shot('summary');
 await api.expect(btn('PDF')).toBeEnabled({timeout:20000});await page.keyboard.press('Escape');await dlg.waitFor({state:'hidden'});
 }
 // 5001 additional tickets from the isolated large-board fixture, unique numbers.
 const {Types}=require('../../tamar-server/node_modules/mongoose');
 const ticket=seedRows.find(t=>!t.closedAt);
 const directory=connectionFor('management').db.collection('ticketDirectory');
 const d=await directory.findOne({_id:ticket._id});
 for(let start=0;start<5001;start+=500){
 const batch=Array.from({length:Math.min(500,5001-start)},(_,i)=>({...ticket,_id:new Types.ObjectId(),sequenceNumber:10000+i+start,
 ticketNumber:'R-'+(10000+i+start),fieldValues:{customerId:'QAX'},createdAt:new Date(+ticket.createdAt-i-start)}));
 await table.insertMany(batch);
 await directory.insertMany(batch.map(({_id,ticketNumber,sequenceNumber,createdAt})=>({...d,_id,ticketNumber,sequenceNumber,createdAt})));
 }
 const numbers=(await table.find({}).sort({createdAt:-1,_id:1}).toArray()).map(t=>t.ticketNumber);
 const config={list:'activity',name:'5000+',columns:['number'],metrics:['opened'],filters:{},frequency:'',chart:'none'};
 const preview=await call('reports',{config,action:'preview'});
 const end=await call('reports',{config,action:'preview',page:51});
 assert.equal(preview.rows.total,5005);assert.equal(end.rows.total,5005);
 assert.deepEqual(preview.rows.items.map(t=>t.number),numbers.slice(0,100));
 assert.deepEqual(end.rows.items.map(t=>t.number),numbers.slice(5000));
 const run=action=>page.evaluate(async({action,config})=>{
 const {call}=await import('/src/features/superAdmin/management.js');
 const {output}=await import('/src/features/superAdmin/managementExport.js');
 const data=await call('reports',{action,config});await output(action,config,data);
 },{action,config});
 const all=await capture('Excel','large',()=>run('excel'));
 assert.deepEqual(all.flat(),numbers);
 const text=await capture('PDF','large',()=>run('pdf'));
 assert.deepEqual(text.match(/(?:R|CC)-\d+/g),numbers);
 evidence({matched:all.length,preview:preview.rows.items.length,tail:end.rows.items.length});
 assert.deepEqual(report.pageErrors,[]);
 }finally{
 if(page)await page.screenshot({path:dir+'/end.png'}).catch(()=>{});
 fs.writeFileSync(dir+'/files.json',JSON.stringify(proof,null,2));await env.close();}
})().catch(e=>{console.error(e);process.exitCode=1});