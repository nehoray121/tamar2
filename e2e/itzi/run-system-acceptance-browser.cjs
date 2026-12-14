'use strict';
const { selectTransferDestination } = require('../inquiry-ui/transfer-destination.cjs');
// Current multi-database application, real HTTP and browser. No normal-runtime writes.
const fs = require('node:fs'), path = require('node:path');
const {startAcceptanceBrowser, navigateThroughSidebar: navigate, ok, expect, request, id} = require('./acceptance-browser-runtime.cjs');
const customerFields = require('../../tamar-server/tests/helpers/ticketCustomerFields.js');
const Ticket = require('../../tamar-server/src/modules/tickets/models/Ticket.js');
const report = {kind:'Actual Tamar LOCAL UI with synthetic users and owned Mongo', scenarios:[], pageErrors:[], screenshots:[], createdTickets:[]};
const output = process.env.TAMAR_ITZI_TEST_OUTPUT;
if (!output) throw Error('Use run-isolated.cjs');
let env, page;
const save = () => fs.writeFileSync(path.join(output,'system-browser-report.json'), JSON.stringify(report,null,2));
async function scenario(name, fn) {
  try { const evidence = await fn(); report.scenarios.push({name,status:'PASS',evidence}); console.log('PASS '+name); }
  catch(error) { report.scenarios.push({name,status:'FAIL',error:error.stack}); console.error('FAIL '+name+': '+error.message); await page?.screenshot({path:path.join(output,name+'-failure.png')}).catch(()=>{}); if(page) fs.writeFileSync(path.join(output,name+'-failure.txt'),await page.locator('body').ariaSnapshot().catch(()=>'')); }
  save();
}
async function openTicket(ticket) {
  const modal=page.getByTestId('ticket-details-modal');
  if (new URLSearchParams(new URL(page.url()).hash.split('?')[1]).get('ticketId') === ticket.id) {
    await expect(modal).toBeVisible();
    return modal;
  }
  await navigate(page,'open'); const search=page.getByPlaceholder('חיפוש לפי מספר פנייה, נושא או תיאור...'); await search.fill(ticket.ticketNumber);
  const row=page.getByTestId('board-item-row').filter({hasText:ticket.ticketNumber}); await expect(row).toHaveCount(1); await row.getByRole('button',{name:'צפה בפנייה',exact:true}).click();
  await expect(modal).toBeVisible(); return modal;
}
async function reloadPreservingRoute(target) {
  const route = url => {
    const [pathname, query] = new URL(url).hash.split('?');
    return { pathname, query: [...new URLSearchParams(query)].sort() };
  };
  const expected = route(target.url());
  await target.reload({waitUntil:'domcontentloaded',timeout:60000});
  await expect(target.locator('aside nav')).toBeVisible();
  await expect.poll(() => route(target.url()), { timeout: 50000 }).toEqual(expected);
}
(async()=>{
  env=await startAcceptanceBrowser({report,loginMode:'LOCAL',fixtureOptions:{foreign:true}}); const {runtime,fixture}=env, token=fixture.users.manager.token;
  for(let index=0;index<12;index++) {
    const ticket=ok(await request(runtime,'/api/tickets',{token,method:'POST',body:{roomId:id(fixture.rooms[0]),subject:'קבלת מערכת '+index,description:index===0?'מחטייחודית בדיקה בעברית <tag> & "טקסט" '+ 'תיאור ארוך '.repeat(25):'פניית בדיקה סינתטית '+index,priority:'LOW',fieldValues:customerFields({customerId:String(90000000+index),customerName:'לקוח סינתטי '+index})}}));
    report.createdTickets.push({id:ticket.id,ticketNumber:ticket.ticketNumber});
  }
  ({page}=await env.createPage());
  await scenario('SYS01-search-beyond-first-page',async()=>{
    await navigate(page,'open'); await expect(page.getByTestId('board-item-row')).toHaveCount(7);
    await expect(page.getByTestId('board-item-row').filter({hasText:report.createdTickets[0].ticketNumber})).toHaveCount(0);
    await page.getByPlaceholder('חיפוש לפי מספר פנייה, נושא או תיאור...').fill('מחטייחודית');
    await expect(page.getByTestId('board-item-row')).toHaveCount(1); await expect(page.getByTestId('board-item-row')).toContainText(report.createdTickets[0].ticketNumber);
    await page.screenshot({path:path.join(output,'search-beyond-page-one.png')});
    const mongoTickets=await Ticket.countDocuments({currentRoomId:fixture.rooms[0]._id}); expect(mongoTickets).toBe(12);
    return {seeded:12,pageSize:7,matched:report.createdTickets[0],mongoTickets};
  });
  await scenario('SYS02-board-pin-persists-reload',async()=>{
    const row=page.getByTestId('board-item-row'); const pin=row.getByTestId('board-item-pin'); await pin.click();
    await expect(pin).toHaveAttribute('aria-pressed','true'); await reloadPreservingRoute(page);
    await openTicket(report.createdTickets[0]); await page.getByTestId('ticket-details-close').click(); await expect(page.getByTestId('board-item-row').getByTestId('board-item-pin')).toHaveAttribute('aria-pressed','true');
    return {pinRetained:true};
  });
  await scenario('SYS03-chat-send-edit-and-reload',async()=>{
    let modal=await openTicket(report.createdTickets[0]); await modal.getByRole('button',{name:'צ׳אט הפנייה',exact:true}).click();
    const text='הודעת קבלה סינתטית בעברית & <ללא HTML>'; await page.getByTestId('ticket-chat-composer').fill(text); await page.getByTestId('ticket-chat-send').click();
    await expect(page.getByText(text,{exact:true})).toBeVisible();
    await page.getByRole('button',{name:'עריכת הודעה',exact:true}).click();
    const editing=page.getByRole('textbox',{name:'עריכת תוכן ההודעה',exact:true}); await expect(editing).toBeVisible(); await editing.fill(text+' נערכה');
    await page.locator('[data-testid^="chat-message-edit-save-"]').click(); await expect(page.getByText(text+' נערכה',{exact:true})).toBeVisible();
    await reloadPreservingRoute(page); modal=page.getByTestId('ticket-details-modal'); await expect(modal).toBeVisible(); await modal.getByRole('button',{name:'צ׳אט הפנייה',exact:true}).click(); await expect(page.getByText(text+' נערכה',{exact:true})).toBeVisible();
    await page.getByTestId('ticket-chat-close').click(); await page.getByTestId('ticket-details-close').click(); return {persisted:true};
  });
  await scenario('SYS04-dashboard-export-real-workbook',async()=>{
    await navigate(page,'dashboard'); await expect(page.locator('.dashboard-page-v4b')).toBeVisible();
    await page.getByRole('button',{name:'הרחב',exact:true}).first().click();
    const button=page.getByRole('button',{name:'הורדת הנתונים ל־Excel',exact:true}).first(); await expect(button).toBeEnabled();
    const downloaded=page.waitForEvent('download'); await button.click(); const download=await downloaded; const file=path.join(output,'synthetic-dashboard.xlsx'); await download.saveAs(file);
    const ExcelJS=require('../../tamar-front/node_modules/exceljs'), book=new ExcelJS.Workbook(); await book.xlsx.readFile(file);
    const sheets=book.worksheets.map(sheet=>({name:sheet.name,rowCount:sheet.rowCount,values:sheet.getSheetValues()})); const serialized=JSON.stringify(sheets);
    for(const ticket of report.createdTickets) expect(serialized).toContain(ticket.ticketNumber);
    expect(sheets.length).toBeGreaterThanOrEqual(2); fs.writeFileSync(path.join(output,'workbook-inspection.json'),JSON.stringify(sheets,null,2));
    return {file,openedWith:'ExcelJS XLSX reader; no desktop Excel visual inspection',ticketNumbersMatched:12,sheets:sheets.map(({name,rowCount})=>({name,rowCount}))};
  });
  await scenario('SYS05-ordinary-user-cannot-edit-dashboard-settings',async()=>{
    const other=await env.createPage({actor:'ordinary'}); await expect(other.page.getByRole('button',{name:'הוסף מדד לדשבורד',exact:true})).toHaveCount(0);
    await expect(other.page.getByRole('button',{name:'הגדרות מערכת',exact:true})).toHaveCount(0);
    await expect(other.page.getByRole('button',{name:'עריכת מדדים',exact:true})).toHaveCount(0);
    const current=ok(await request(runtime,'/api/settings/rooms/'+id(fixture.rooms[0]),{token}));
    const denied=await request(runtime,'/api/settings/rooms/'+id(fixture.rooms[0]),{token:fixture.users.ordinary.token,method:'PUT',headers:{'If-Match':'"'+current.version+'"'},body:{value:current.value}}); expect(denied.status).toBe(403); await other.context.close(); return {settingsMutationStatus:denied.status};
  });
  await scenario('SYS06-cross-identity-room-denial',async()=>{
    const other=await env.createPage({actor:'destinationManager',roomId:id(fixture.rooms[1])}); await other.page.goto(env.origin+'/#/dashboard?roomId='+id(fixture.rooms[0]));
    await expect(other.page.getByTestId('board-item-row')).toHaveCount(0);
    const denied=await request(runtime,'/api/tickets/'+report.createdTickets[0].id,{token:fixture.users.destinationManager.token}); expect([403,404]).toContain(denied.status);
    await other.context.close(); return {ticketReadStatus:denied.status,noRowsInOtherBrowser:true};
  });
  await scenario('SYS07-concurrent-edit-preserves-draft-and-rejects-stale-save',async()=>{
    const target=report.createdTickets[1], before=ok(await request(runtime,'/api/tickets/'+target.id,{token}));
    const modal=await openTicket(target); await modal.getByRole('button',{name:'עריכת פנייה',exact:true}).click();
    const description=modal.locator('textarea').first(); const draft='טיוטה מקומית שלא תדרוס שינוי נציג אחר'; await description.fill(draft);
    const refresh=page.waitForResponse(async res=>new URL(res.url()).pathname==='/api/tickets/'+target.id&&res.request().method()==='GET'&&res.status()===200&&(await res.json()).data.version===before.version+1);
    const other=ok(await request(runtime,'/api/tickets/'+target.id,{token:fixture.users.super.token,method:'PATCH',headers:{'If-Match':'"'+before.version+'"'},body:{priority:'HIGH'}}));
    await refresh; await expect(description).toHaveValue(draft);
    const saving=page.waitForResponse(res=>new URL(res.url()).pathname==='/api/tickets/'+target.id&&res.request().method()==='PATCH');
    await modal.getByRole('button',{name:'שמור שינויים',exact:true}).click(); const response=await saving;
    const stored=await Ticket.findById(target.id).lean(); const evidence={expectedVersion:before.version,otherVersion:other.version,responseStatus:response.status(),sentVersion:response.request().headers()['if-match'],storedPriority:stored.priority,storedDescription:stored.description};
    fs.writeFileSync(path.join(output,'concurrent-edit-evidence.json'),JSON.stringify(evidence,null,2));
    expect(response.status()).toBe(409); expect(stored.priority).toBe('HIGH'); expect(stored.description).toBe(before.description); await expect(description).toHaveValue(draft);
    await page.getByTestId('ticket-details-close').click(); return evidence;
  });
  await scenario('SYS08-transfer-request-and-destination-accept',async()=>{
    const target=report.createdTickets[2], modal=await openTicket(target);
    await selectTransferDestination(modal, id(fixture.rooms[1]));
    await modal.getByPlaceholder('הסיבה להעברת הפנייה').fill('העברת בדיקה סינתטית לחדר המורשה');
    const sent=page.waitForResponse(res=>new URL(res.url()).pathname==='/api/tickets/'+target.id+'/transfers'&&res.request().method()==='POST');
    await modal.getByRole('button',{name:'שליחת הפנייה',exact:true}).click();
    const sentResponse = await sent;
    expect(sentResponse.status()).toBe(201);
    const { transfer } = (await sentResponse.json()).data;
    expect(transfer.status).toBe('PENDING_ACCEPTANCE');
    await page.getByTestId('ticket-details-close').click();
    await expect(modal).not.toBeVisible();
    const destination=await env.createPage({actor:'destinationManager',roomId:id(fixture.rooms[1])}); await navigate(destination.page,'external');
    const row=destination.page.getByTestId('board-item-row').filter({hasText:target.ticketNumber}); await expect(row).toBeVisible();
    const accepted=destination.page.waitForResponse(res=>new URL(res.url()).pathname===`/api/ticket-transfers/${transfer.id}/accept`&&res.request().method()==='POST');
    await row.getByRole('button',{name:'קבלת פנייה',exact:true}).click(); expect((await accepted).status()).toBe(200);
    await reloadPreservingRoute(destination.page); await navigate(destination.page,'open');
    await expect(destination.page.getByTestId('board-item-row').filter({hasText:target.ticketNumber})).toBeVisible();
    const stored=await Ticket.findById(target.id).lean(); expect(String(stored.currentRoomId)).toBe(id(fixture.rooms[1])); expect(stored.activeTransferId).toBeNull();
    await destination.page.screenshot({path:path.join(output,'transfer-accepted-destination.png')}); await destination.context.close();
    return {ticketId:target.id,roomId:String(stored.currentRoomId),activeTransferId:stored.activeTransferId,version:stored.version};
  });
  await scenario('SYS09-sla-policy-ui-and-canonical-priority-edit',async()=>{
    await navigate(page,'settings'); await page.getByRole('button',{name:'הגדרות כלליות',exact:true}).click();
    const card=page.getByTestId('sla-settings-card'); await expect(card).toBeVisible(); await card.getByTestId('sla-field-choice').selectOption('priority');
    const durations=card.getByRole('spinbutton'); await expect(durations).toHaveCount(4);
    for(let i=0;i<4;i++) { await durations.nth(i).fill(String([24,12,6,1][i])); await card.getByRole('combobox',{name:/יחידת זמן/}).nth(i).selectOption('hours'); }
    await card.getByRole('button',{name:'תצוגה מקדימה',exact:true}).click(); await expect(card.getByTestId('sla-policy-preview')).toBeVisible();
    await card.getByRole('checkbox').check();
    const activation=page.waitForResponse(res=>new URL(res.url()).pathname==='/api/sla/rooms/'+id(fixture.rooms[0])&&res.request().method()==='PUT');
    await card.getByRole('button',{name:'הפעלת מדיניות',exact:true}).click(); expect((await activation).status()).toBe(200);
    await reloadPreservingRoute(page);
    const target=report.createdTickets[3], before=ok(await request(runtime,'/api/tickets/'+target.id,{token}));
    expect(new Date(before.sla.dueAt)-new Date(before.createdAt)).toBe(24*3600000);
    const modal=await openTicket(target); await modal.getByRole('button',{name:'עריכת פנייה',exact:true}).click();
    const priority=modal.getByRole('combobox').first(); await expect(priority).toHaveValue('LOW'); await priority.selectOption('CRITICAL');
    const edited=page.waitForResponse(res=>new URL(res.url()).pathname==='/api/tickets/'+target.id&&res.request().method()==='PATCH');
    await modal.getByRole('button',{name:'שמור שינויים',exact:true}).click(); expect((await edited).status()).toBe(200);
    await reloadPreservingRoute(page); await expect(page.getByTestId('ticket-details-modal')).toBeVisible();
    const after=ok(await request(runtime,'/api/tickets/'+target.id,{token})); expect(after.priority).toBe('CRITICAL'); expect(after.createdAt).toBe(before.createdAt); expect(new Date(after.sla.dueAt)-new Date(after.createdAt)).toBe(3600000);
    const stored=await Ticket.findById(target.id).lean(); expect(stored.priority).toBe('CRITICAL'); expect(stored.sla.dueAt.toISOString()).toBe(after.sla.dueAt);
    await page.screenshot({path:path.join(output,'priority-sla-after-reload.png')}); await page.getByTestId('ticket-details-close').click();
    return {ticketId:target.id,createdAt:after.createdAt,oldDueAt:before.sla.dueAt,newDueAt:after.sla.dueAt,priority:after.priority};
  });
  report.finishedAt=new Date().toISOString(); report.pass=report.scenarios.filter(s=>s.status==='PASS').length; report.fail=report.scenarios.length-report.pass;
  if(report.fail||report.pageErrors.length) process.exitCode=1;
})().catch(error=>{report.fatal=error.stack; console.error(error);process.exitCode=1;}).finally(async()=>{save();await env?.close();});
