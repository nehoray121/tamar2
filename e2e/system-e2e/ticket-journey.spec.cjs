const path=require('node:path');
const {test,expect,audit,runtime,login,api,shot,inspect,record,enterRoom,navigate,dbRead}=require('./helpers.cjs');
const journey=()=>require(path.join(audit.output,'assertions/JOURNEY-01.json')).created;
const ObjectId=require('../../tamar-server/node_modules/mongoose').Types.ObjectId;
async function openTicket(page,ticket,view='פניות פתוחות') {
    await navigate(page,view); const search=page.getByPlaceholder('חיפוש לפי מספר פנייה, נושא או תיאור...');
    await search.fill(ticket.ticketNumber);
    const row=page.getByTestId('board-item-row').filter({hasText:ticket.ticketNumber});await expect(row).toBeVisible();
    await row.getByRole('button',{name:'צפה בפנייה',exact:true}).click();const modal=page.getByTestId('ticket-details-modal');
    await expect(modal.getByRole('button',{name:'הפנייה הנוכחית',exact:true})).toBeVisible();return modal;
}
async function chat(page, ticket) {const modal=await openTicket(page,ticket);await modal.getByRole('button',{name:/צ׳אט|צ'אט/}).click();await expect(page.getByTestId('ticket-chat-composer')).toBeVisible();}
async function persistedTicket(id){const rows=await dbRead('tickets',{_id:new ObjectId(id)},{status:1,currentRoomId:1,originalRoomId:1,visibleRoomIds:1,activeTransferId:1,activeAssigneeIds:1,creatorId:1,closure:1,version:1});expect(rows).toHaveLength(1);return rows[0];}

test('[CHAT-01] connected inquiry message reaches another authorized session and real database then reload',async({page,browser})=>{
    await login(page,'990000001');await enterRoom(page);const created=await api(page,'/api/tickets','POST',{roomId:runtime.roomId,subject:'CHAT '+Date.now(),description:'Synthetic independent downstream chat fixture',priority:'LOW',fieldValues:{...require(path.join(audit.output,'assertions/FORM-02.json')).created.fieldValues,customerId:'00998866'}});record('CHAT-setup-response',created);expect(created.ok).toBe(true);const ticket=created.data;record('CHAT-fixture',{ticket,setup:'authorized API, chat actions real UI; separate from connected transferred inquiry'});await chat(page,ticket);
    const context=await browser.newContext();const other=await context.newPage();
    try{await login(other);await enterRoom(other);await chat(other,ticket);
        const content=`שיחה מחוברת ${audit.runId} ${Date.now()}`;await page.getByTestId('ticket-chat-composer').fill(content);
        const pending=page.waitForResponse(r=>new URL(r.url()).pathname===`/api/tickets/${ticket.id}/messages`&&r.request().method()==='POST');
        await page.getByTestId('ticket-chat-send').click();const response=await pending;expect(response.ok()).toBe(true);const payload=(await response.json()).data;
        await expect(other.getByTestId('ticket-chat-message').filter({hasText:content})).toBeVisible();
        const fresh=await api(page,`/api/tickets/${ticket.id}/messages`);expect(fresh.ok).toBe(true);
        const rows=await dbRead('ticketmessages',{ticketId:new ObjectId(ticket.id),content},{ticketId:1,content:1,authorUserId:1,version:1,isDeleted:1});expect(rows).toHaveLength(1);
        await shot(other,'CHAT-01-live-second-session');await page.reload();await enterRoom(page);await chat(page,ticket);await expect(page.getByTestId('ticket-chat-message').filter({hasText:content})).toBeVisible();
        record('CHAT-01',{ticketId:ticket.id,payload,rows,content,freshRead:true,reload:true,secondSessionRealtime:true});
    }finally{await context.close();}
});
test('[CHAT-02] author edit/delete propagates and manager cannot override another author',async({page,browser})=>{
    const ticket=require(path.join(audit.output,'assertions/CHAT-fixture.json')).ticket,previous=require(path.join(audit.output,'assertions/CHAT-01.json'));await login(page,'990000001');await enterRoom(page);await chat(page,ticket);
    const message=page.getByTestId('ticket-chat-message').filter({hasText:previous.content});const id=await message.getAttribute('data-message-id');
    const context=await browser.newContext();const other=await context.newPage();
    try{await login(other);await enterRoom(other);await chat(other,ticket);const foreign=other.locator(`[data-message-id="${id}"]`);
        await expect(foreign.getByRole('button',{name:'עריכת הודעה',exact:true})).toHaveCount(0);
        const denied=await api(other,`/api/tickets/${ticket.id}/messages/${id}`,'PATCH',{content:'החלפה אסורה'},Number(await message.getAttribute('data-message-version')));expect(denied.status).toBe(403);
        await message.getByRole('button',{name:'עריכת הודעה',exact:true}).click();await message.locator('textarea').fill('תוכן ערוך של המחבר');
        await page.locator(`[data-message-id="${id}"]`).getByRole('button',{name:'שמור',exact:true}).click();await expect(foreign).toContainText('תוכן ערוך של המחבר');
        const owned=page.locator(`[data-message-id="${id}"]`);await owned.getByRole('button',{name:'מחיקת הודעה',exact:true}).click();
        await page.getByTestId('ticket-chat-delete-confirm').click();await expect(foreign).toContainText('הודעה זו נמחקה');
        const rows=await dbRead('ticketmessages',{_id:new ObjectId(id)},{content:1,isDeleted:1,deletedAt:1,version:1});record('CHAT-02',{ticketId:ticket.id,messageId:id,denied,rows});await shot(other,'CHAT-02-tombstone');
    }finally{await context.close();}
});
test('[XFER-01] connected A to B pending transfer and destination manager acceptance with source read-only',async({page,browser})=>{
    const ticket=journey();await login(page);await enterRoom(page);const modal=await openTicket(page,ticket);
    await modal.getByRole('button',{name:'שליחת פנייה',exact:true}).click();await modal.getByRole('combobox',{name:'חדר יעד *',exact:true}).selectOption({label:'Environment E1 / SubEnvironment SE1 / Room B'});
    await modal.getByPlaceholder('הסיבה להעברת הפנייה').fill('מסע מחובר A אל B');const pending=page.waitForResponse(r=>new URL(r.url()).pathname===`/api/tickets/${ticket.id}/transfers`&&r.request().method()==='POST');
    await modal.getByRole('button',{name:'שליחת הפנייה',exact:true}).click();const response=await pending;expect(response.ok()).toBe(true);
    const sent=(await response.json()).data;record('XFER-01-sent',{sent,ticket});
    const source=(await api(page,`/api/tickets/${ticket.id}`)).data;expect(source.activeTransferId).toBeTruthy();expect(source.capabilities.canEdit).toBe(false);expect(source.activeAssigneeIds).toEqual([]);
    const context=await browser.newContext();const dest=await context.newPage();
    try{await login(dest,'990000004');await enterRoom(dest,'Room B');
        const detail=await openTicket(dest,ticket,/פניות חיצוניות$/);await expect(detail.getByRole('button',{name:'קבלת פנייה',exact:true})).toBeVisible();
        await shot(dest,'XFER-01-pending-destination');const accept=dest.waitForResponse(r=>new URL(r.url()).pathname.endsWith(`/${source.activeTransferId}/accept`)&&r.request().method()==='POST');
        await detail.getByRole('button',{name:'קבלת פנייה',exact:true}).click();expect((await accept).ok()).toBe(true);
        const fresh=(await api(dest,`/api/tickets/${ticket.id}`)).data;expect(fresh.currentRoomId).toBe('6ab808917877f1e54dc99f37');expect(fresh.activeTransferId).toBe(null);
        const db=await persistedTicket(ticket.id);expect(String(db.currentRoomId)).toBe(fresh.currentRoomId);expect(db.activeTransferId).toBe(null);
        await dest.reload();await enterRoom(dest,'Room B');await openTicket(dest,ticket);await shot(dest,'XFER-01-accepted');record('XFER-01',{sent,source,fresh,db,realReload:true});
    }finally{await context.close();}
});
test('[XFER-03] connected B to C chain auto-acceptance by eligible manager preserves creator and prior room history',async({page})=>{
    const ticket=journey();await login(page,'990000004');await enterRoom(page,'Room B');const modal=await openTicket(page,ticket);
    const before=(await api(page,`/api/tickets/${ticket.id}`)).data;
    await modal.getByRole('button',{name:'שליחת פנייה',exact:true}).click();await modal.getByRole('combobox',{name:'חדר יעד *',exact:true}).selectOption({label:'Environment E1 / SubEnvironment SE1 / Room C'});
    await modal.getByPlaceholder('הסיבה להעברת הפנייה').fill('המשך מסע B אל C');const pending=page.waitForResponse(r=>new URL(r.url()).pathname===`/api/tickets/${ticket.id}/transfers`&&r.request().method()==='POST');
    await modal.getByRole('button',{name:'שליחת הפנייה',exact:true}).click();const response=await pending;expect(response.ok()).toBe(true);const transfer=(await response.json()).data;
    const fresh=(await api(page,`/api/tickets/${ticket.id}`)).data;expect(fresh.currentRoomId).toBe('6ab808917877f1e54dc99f38');expect(fresh.activeTransferId).toBe(null);expect(fresh.creator).toEqual(before.creator);expect(fresh.visibleRoomIds).toEqual(expect.arrayContaining([runtime.roomId,'6ab808917877f1e54dc99f37','6ab808917877f1e54dc99f38']));
    const db=await persistedTicket(ticket.id);if(await page.getByTestId('ticket-details-close').count())await page.getByTestId('ticket-details-close').click();await page.getByRole('button',{name:'חזרה לבחירת חדרים',exact:true}).click();await enterRoom(page,'Room C');
    const detail=await openTicket(page,ticket);await detail.getByRole('button',{name:'היסטוריית שינויים',exact:true}).click();await expect(detail.getByText(/^העברת הפנייה התקבלה/).first()).toBeVisible();
    await shot(page,'XFER-03-chain-history');record('XFER-03',{before,transfer,fresh,db});
});
test('[TICKET-03] destination closes connected inquiry with summary validation and history persistence',async({page})=>{
    const ticket=journey();await login(page,'990000004');await enterRoom(page,'Room C');const modal=await openTicket(page,ticket);
    await modal.getByRole('button',{name:'סגירת פנייה',exact:true}).click();const dialog=page.locator('[data-tamar-inquiry-layer="close"]');await dialog.getByRole('button',{name:'סגור פנייה',exact:true}).click();await expect(dialog.getByRole('alert')).toBeVisible();
    const summary=`סיכום טיפול במסע ${audit.runId}`;await dialog.getByRole('textbox').fill(summary);const pending=page.waitForResponse(r=>new URL(r.url()).pathname===`/api/tickets/${ticket.id}/close`&&r.request().method()==='POST');
    await dialog.getByRole('button',{name:'סגור פנייה',exact:true}).click();expect((await pending).ok()).toBe(true);await expect(dialog).toHaveCount(0);
    const fresh=(await api(page,`/api/tickets/${ticket.id}`)).data;expect(fresh.status).toBe('CLOSED');expect(fresh.closure.summary).toBe(summary);expect(fresh.activeAssigneeIds).toEqual([]);
    await page.reload();await enterRoom(page,'Room C');await openTicket(page,ticket,'היסטוריית פניות');await shot(page,'TICKET-03-closed-history');record('TICKET-03',{fresh,db:await persistedTicket(ticket.id),summary});
});
test('[TICKET-04] reopen closed connected inquiry through confirmation and preserve prior closure history',async({page})=>{
    const ticket=journey();await login(page,'990000004');await enterRoom(page,'Room C');const modal=await openTicket(page,ticket,'היסטוריית פניות');
    await modal.getByRole('button',{name:'החזרה לפתוחות',exact:true}).click();const confirm=page.getByRole('dialog',{name:'החזרת פנייה לפתוחות',exact:true});
    const pending=page.waitForResponse(r=>new URL(r.url()).pathname===`/api/tickets/${ticket.id}/reopen`&&r.request().method()==='POST');await confirm.getByTestId('confirm-reopen-inquiry').click();expect((await pending).ok()).toBe(true);
    const fresh=(await api(page,`/api/tickets/${ticket.id}`)).data;expect(fresh.status).toBe('OPEN');expect(fresh.closure).toBe(null);expect(fresh.activeAssigneeIds).toEqual([]);
    await page.reload();await enterRoom(page,'Room C');const reopened=await openTicket(page,ticket);await reopened.getByRole('button',{name:'היסטוריית שינויים',exact:true}).click();await expect(reopened.getByText(/^הפנייה נסגרה ·/).first()).toBeVisible();await expect(reopened.getByText(/^הפנייה נפתחה מחדש ·/).first()).toBeVisible();
    record('TICKET-04',{fresh,db:await persistedTicket(ticket.id)});await shot(page,'TICKET-04-reopened-history');
});
