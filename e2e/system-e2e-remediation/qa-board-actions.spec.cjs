const fs=require('node:fs'),path=require('node:path');const {test,expect,audit,login,api,shot,record,enterRoom,navigate}=require('./helpers.cjs');
const { fixture } = require('./qa-fixtures.cjs'); let roomB, base, roomName, userNumber;
async function setupBoard(page){const f = await fixture(page, { users: ['ROOM_USER'] }); roomB=f.room.id;roomName=f.room.name;userNumber=f.users[0].number;base=`/api/rooms/${roomB}/boards/OPEN`;const tickets=[];const key=`BOARD ${Date.now()}`;
    for(let i=0;i<3;i++){const r=await api(page,'/api/tickets','POST',{roomId:roomB,subject:`${key} ${i}`,description:`סינתטי ${audit.runId}`,priority:i===0?'HIGH':'LOW',fieldValues:{customerId:`00880${i}`}});expect(r.ok).toBe(true);tickets.push(r.data);}
    await navigate(page,'פניות פתוחות');await page.getByPlaceholder('חיפוש לפי מספר פנייה, נושא או תיאור...').fill(key);await expect(page.getByTestId('board-item-row')).toHaveCount(3);return{tickets,key};}
test('[BOARD-06] create rename color assign remove and archive room-board category through visible UI',async({page})=>{
    const {tickets,key}=await setupBoard(page);const name=`קטגוריה ${Date.now()}`;await page.getByTestId('board-category-menu').click();await page.getByTestId('board-category-create').click();
    const dialog=page.getByRole('dialog',{name:'יצירת קטגוריה',exact:true});await expect(dialog.getByTestId('board-category-submit')).toBeDisabled();await dialog.getByTestId('board-category-name').fill(name);await dialog.getByRole('button',{name:/^בחירת צבע #/}).nth(1).click();
    const pending=page.waitForResponse(r=>new URL(r.url()).pathname===`${base}/categories`&&r.request().method()==='POST');await dialog.getByTestId('board-category-submit').click();const response=await pending;expect(response.status()).toBe(201);const category=(await response.json()).data;
    await page.keyboard.press('Escape');const row=page.getByTestId('board-item-row').filter({hasText:tickets[0].ticketNumber});await row.getByTestId('board-item-category').click();await page.getByTestId('board-item-category-option').filter({hasText:name}).click();await expect(row).toContainText(name);
    const state=(await api(page,`${base}/items/${tickets[0].id}/state`)).data;expect(state.category?.id).toBe(category.id);
    await page.getByTestId('board-category-menu').click();const edit=page.getByRole('button',{name:`עריכת קטגוריה ${name}`,exact:true});await edit.locator('..').hover();await edit.click();
    await page.getByTestId('board-category-name').fill(`${name} מעודכנת`);await page.getByTestId('board-category-submit').click();await page.keyboard.press('Escape');await expect(row).toContainText(`${name} מעודכנת`);
    await row.getByTestId('board-item-category').click();await page.getByTestId('board-item-category-remove').click();await expect.poll(async()=> (await api(page,`${base}/items/${tickets[0].id}/state`)).data.category).toBe(null);
    await page.getByTestId('board-category-menu').click();const editAgain=page.getByRole('button',{name:`עריכת קטגוריה ${name} מעודכנת`,exact:true});await editAgain.locator('..').hover();await editAgain.click();page.once('dialog',d=>d.accept());await page.getByTestId('board-category-archive').click();
    const fresh=await api(page,`${base}/categories?includeArchived=true`);record('BOARD-06',{tickets:tickets.map(t=>t.id),category,state,fresh,setup:'3 tickets created by authorized API, all category actions real UI'});await page.reload();await enterRoom(page,roomName);await navigate(page,'פניות פתוחות');await page.getByTestId('board-category-menu').click();await expect(page.getByTestId('board-category-option').filter({hasText:name})).toHaveCount(0);await shot(page,'BOARD-06-archived');
});
test('[BOARD-07] room-shared pin reaches ordinary user who may change shared state but cannot manage categories',async({page,browser})=>{
    const {tickets}=await setupBoard(page);const row=page.getByTestId('board-item-row').filter({hasText:tickets[0].ticketNumber});await row.getByRole('button',{name:'נעץ פנייה בלוח החדר',exact:true}).click();await expect(row.getByRole('button',{name:'בטל נעיצה משותפת',exact:true})).toHaveAttribute('aria-pressed','true');
    const state=(await api(page,`${base}/items/${tickets[0].id}/state`)).data;expect(state.isPinned).toBe(true);
    const context=await browser.newContext(),user=await context.newPage();try{await login(user,userNumber);await enterRoom(user,roomName);await navigate(user,'פניות פתוחות');await user.getByPlaceholder('חיפוש לפי מספר פנייה, נושא או תיאור...').fill(tickets[0].ticketNumber);
        const pin=user.getByTestId('board-item-row').filter({hasText:tickets[0].ticketNumber}).getByRole('button',{name:'בטל נעיצה משותפת',exact:true});await expect(pin).toHaveAttribute('aria-pressed','true');await expect(pin).toBeEnabled();
        const denied=await api(user,`${base}/categories`,'POST',{name:'אסור לסינתטי'});expect(denied.status).toBe(403);await shot(user,'BOARD-07-shared-readonly');
        await pin.click();await expect(row.getByRole('button',{name:'נעץ פנייה בלוח החדר',exact:true})).toHaveAttribute('aria-pressed','false');expect((await api(user,`${base}/items/${tickets[0].id}/state`)).data.isPinned).toBe(false);record('BOARD-07',{ticketId:tickets[0].id,state,denied,scope:'ROOM shared, not personal',source:'InquiryPinButton.jsx and current board contract'});
    }finally{await context.close();}
});
test('[BOARD-08] select all filtered rows and bulk pin/unpin preserves the filtered set',async({page})=>{
    const {tickets,key}=await setupBoard(page);await page.getByTestId('board-bulk-toggle').click();await page.getByRole('button',{name:'בחר הכל בעמוד',exact:true}).click();await expect(page.getByText('נבחרו 3 פניות',{exact:true})).toBeVisible();
    await page.getByRole('button',{name:'נעץ בלוח',exact:true}).click();await expect(page.getByText('נבחרו 3 פניות',{exact:true})).toHaveCount(0);
    const pinned=[];for(const t of tickets){const s=(await api(page,`${base}/items/${t.id}/state`)).data;expect(s.isPinned).toBe(true);pinned.push(s);}
    await page.getByTestId('board-bulk-toggle').click();await page.getByRole('button',{name:'בחר הכל בעמוד',exact:true}).click();await page.getByRole('button',{name:'הסר נעיצה',exact:true}).click();for(const t of tickets)await expect.poll(async()=> (await api(page,`${base}/items/${t.id}/state`)).data.isPinned).toBe(false);
    await shot(page,'BOARD-08-bulk-result');record('BOARD-08',{key,ids:tickets.map(t=>t.id),pinned,finalUnpinned:true,sample:3});
});
