const api=require('../itzi/acceptance-browser-runtime.cjs');
const {seed}=require('./management-v2.cjs');
const {modelForEnvironment}=require('../../tamar-server/src/infrastructure/database/modelFactory.js');
const assert=require('node:assert/strict'),fs=require('node:fs');
const dir=process.env.TAMAR_ITZI_TEST_OUTPUT;
(async()=>{
 const report={pageErrors:[]},env=await api.startAcceptanceBrowser({loginMode:'LOCAL',configure:false,report});
 let page;
 try{
 const f=env.fixture;await seed(f);
 const tickets=(await modelForEnvironment('Ticket',f.environment._id)).collection;
 const rows=await tickets.find({currentRoomId:f.rooms[0]._id}).toArray();
 const day=t=>new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Jerusalem'}).format(t);
 const open=rows.filter(t=>t.status==='OPEN'),opened=rows.filter(t=>day(t.createdAt)===day(Date.now())),closed=rows.filter(t=>t.closedAt&&day(t.closedAt)===day(Date.now()));
 ({page}=await env.createPage({actor:'manager',theme:'dark',viewport:{width:1920,height:1080}}));
 page.setDefaultTimeout(24000);
 await page.waitForSelector('.tamar-claude-kpi strong');
 const cards=await page.locator('.tamar-claude-kpi').evaluateAll(els=>els.map(e=>[e.querySelector('.tamar-claude-kpi__title').innerText,e.querySelector('strong').innerText]));
 console.log(JSON.stringify(cards));await page.screenshot({path:dir+'/room.png'});
 assert.deepEqual(cards.map(c=>Number(c[1])),[open.length,open.filter(t=>Date.now()-t.createdAt>172800000).length,open.filter(t=>t.priority!=='LOW').length,open.filter(t=>!t.activeAssigneeIds.length).length,(closed[0].closedAt-closed[0].createdAt)/3600000,closed.length]);
 const Excel=require('../../tamar-front/node_modules/exceljs');
 for(const [name,selector] of [['period','[data-learning-anchor="dashboard-export"]:visible'],['priority','[aria-label="הורדת נתוני ההתפלגות ל־Excel"]:visible']]){
 console.log('export',name);
 const card=page.locator('.tamar-claude-dashboard-card:visible').filter({hasText:name==='period'?'פניות לפי תקופה':'התפלגות פניות'}).first();
 await card.locator('.tamar-claude-card-header button').last().click();
 const [dl]=await Promise.all([page.waitForEvent('download',{timeout:40000}),page.locator(selector).first().click()]);
 const file=dir+'/'+name+'.xlsx';await dl.saveAs(file);
 const book=new Excel.Workbook();await book.xlsx.readFile(file);
 const details=book.getWorksheet('פרטי פניות');
 const actual=details.getSheetValues().slice(6).map(r=>r[1]).filter(Boolean).sort();
 assert.deepEqual(actual,rows.map(t=>t.ticketNumber).sort());
 console.log(name,JSON.stringify(actual));
 await page.locator('.tamar-claude-dashboard-card--expanded:visible .tamar-claude-card-header button').last().click();
 }
 await page.locator('.tamar-dashboard-mode-switch:visible button:visible').last().click();
 const tv=page.frameLocator('iframe.tamar-live-board-frame');
 await api.expect(tv.locator('#kpi strong').first()).toHaveText(String(open.length),{timeout:25000});
 const data=await tv.locator('#kpi .k').evaluateAll(els=>els.map(e=>[e.querySelector('b').innerText.replace('●','').trim(),Number(e.querySelector('strong').innerText)]));
 console.log(JSON.stringify(data));
 assert.equal(data[0][1],open.length);assert.equal(data.at(-2)[1],opened.length);assert.equal(data.at(-1)[1],closed.length);
 if(data.length===4)assert.equal(data[1][1],0);
 const attention=await tv.locator('#ad .id bdi').allTextContents();
 assert.deepEqual(attention.sort(),open.filter(t=>!t.activeAssigneeIds.length).map(t=>t.ticketNumber).sort());
 await page.screenshot({path:dir+'/tv.png'});
 fs.writeFileSync(dir+'/tv.json',JSON.stringify({data,cards,attention},null,2));assert.deepEqual(report.pageErrors,[]);
 }finally{if(page)await page.screenshot({path:dir+'/end.png'}).catch(()=>{});await env.close()}
})().catch(e=>{console.error(e);process.exitCode=1});