const path=require('node:path');
const {test,expect,audit,runtime,login,api,shot,inspect,record,enterRoom,openUsers,dbRead}=require('./helpers.cjs');
const ObjectId=require('../../tamar-server/node_modules/mongoose').Types.ObjectId;
async function createUser(page,role='ROOM_USER',room='Room A') {
    await login(page,'990000005');await openUsers(page);await page.getByRole('button',{name:'צור משתמש חדש',exact:true}).click();
    const number=`77${String(Date.now()).slice(-7)}`,name=`משתמש ביקורת ${number}`;
    await page.getByRole('textbox',{name:'שם מלא',exact:true}).fill(name);await page.getByRole('form',{name:'יצירת משתמש חדש',exact:true}).getByRole('textbox',{name:/^מספר אישי/}).fill(number);
    await page.getByRole('combobox',{name:'רמת הרשאה',exact:true}).selectOption(role);
    const select=page.getByRole('combobox',{name:/^חדר/});if(await select.count())await select.selectOption({label:room});
    const pending=page.waitForResponse(r=>new URL(r.url()).pathname==='/api/users'&&r.request().method()==='POST');
    await page.getByRole('button',{name:'צור משתמש',exact:true}).click();const response=await pending;expect(response.status()).toBe(201);const created=(await response.json()).data;
    await expect(page.getByRole('button',{name:'שמור פרטי משתמש',exact:true})).toBeVisible();return {...created,number,name};
}
test('[USER-02] clear and replace profile name with failed request then real persistence and fresh login',async({page,browser})=>{
    const user=await createUser(page);const input=page.getByRole('textbox',{name:'שם מלא',exact:true});await input.fill('');await input.blur();await expect(input).toHaveValue('');
    await page.getByRole('button',{name:'שמור פרטי משתמש',exact:true}).click();await expect(input).toHaveValue('');expect((await api(page,`/api/users/${user.id}`)).data.displayName).toBe(user.name);
    let fail=true;await page.route(url=>url.pathname===`/api/users/${user.id}`,route=>route.request().method()==='PATCH'&&fail?route.fulfill({status:503,json:{success:false,error:{code:'AUDIT_INJECTED_503',message:'כשל בדיקה זמני'}}}):route.fallback());
    const name='שם חלופי בעברית English';await input.fill(name);await page.getByRole('button',{name:'שמור פרטי משתמש',exact:true}).click();await expect(page.getByRole('alert')).toContainText('שירות ניהול המשתמשים');await expect(input).toHaveValue(name);
    expect((await api(page,`/api/users/${user.id}`)).data.displayName).toBe(user.name);fail=false;
    await page.getByRole('button',{name:'שמור פרטי משתמש',exact:true}).click();await expect(page.getByText('פרטי המשתמש נשמרו בהצלחה.',{exact:true})).toBeVisible();
    const fresh=await api(page,`/api/users/${user.id}`);expect(fresh.data.displayName).toBe(name);const db=await dbRead('users',{_id:new ObjectId(user.id)},{displayName:1,isActive:1});expect(db[0].displayName).toBe(name);
    const context=await browser.newContext(),other=await context.newPage();try{await login(other,user.number);expect((await api(other,'/api/auth/me')).data.user.id).toBe(user.id);}finally{await context.close();}
    record('USER-02',{id:user.id,number:user.number,fresh:fresh.data,db,sameIdentityAfterNameChange:true,emptyAndFailedDraftPreserved:true});await shot(page,'USER-02-profile-saved');
});
test('[USER-03] grant then revoke second room membership via UI and verify authorized scope in another session',async({page,browser})=>{
    const user=await createUser(page);await page.getByRole('combobox',{name:'רמת הרשאה',exact:true}).selectOption('ROOM_USER');await page.getByRole('combobox',{name:/^חדר/}).selectOption({label:'Room B'});
    await page.getByRole('button',{name:'הוסף שיוך משתמש',exact:true}).click();await expect(page.getByText('השיוך נוסף למשתמש. שיוכים קיימים נשמרו.',{exact:true})).toBeVisible();
    const context=await browser.newContext(),other=await context.newPage();try{
        await login(other,user.number);const before=(await api(other,'/api/auth/me')).data;expect(before.memberships.filter(m=>m.role==='ROOM_USER')).toHaveLength(2);
        const target=runtime.ids.roomB;expect((await api(other,`/api/rooms/${target}/boards/OPEN/items`)).ok).toBe(true);
        const article=page.locator('article').filter({hasText:'Room B'});page.once('dialog',d=>d.accept());await article.getByRole('button',{name:'הסר שיוך',exact:true}).click();
        await expect(page.getByText('השיוך הוסר בהצלחה.',{exact:true})).toBeVisible();const denied=await api(other,`/api/rooms/${target}/boards/OPEN/items`);expect(denied.status).toBe(403);
        await other.reload();await enterRoom(other);const after=(await api(other,'/api/auth/me')).data;expect(after.memberships).toHaveLength(1);
        const db=await dbRead('organizationMemberships',{userId:new ObjectId(user.id)},{userId:1,role:1,scopeId:1,isActive:1});expect(db.filter(m=>m.isActive)).toHaveLength(1);
        record('USER-03',{user,granted:before.memberships,revoked:after.memberships,denied,db});await shot(other,'USER-03-revoked-room');
    }finally{await context.close();}
});
test('[USER-04] current deletion UI and supported API deactivation/reactivation retain identity and enforce access',async({page,browser})=>{
    const user=await createUser(page);const context=await browser.newContext(),other=await context.newPage();try{
        await login(other,user.number);await enterRoom(other);
        await expect(page.getByRole('button',{name:'מחק משתמש לצמיתות',exact:true})).toBeVisible();
        await expect(page.getByRole('button',{name:/^(השבת משתמש|הפעל משתמש)$/})).toHaveCount(0);
        const before=(await api(page,`/api/users/${user.id}`)).data;
        const deactivated=await api(page,`/api/users/${user.id}`,'PATCH',{isActive:false},before.version);
        expect(deactivated.ok,JSON.stringify(deactivated)).toBe(true);
        const denied=await api(other,`/api/rooms/${runtime.ids.roomA}/boards/OPEN/items`);expect(denied.status).toBe(403);
        expect((await dbRead('users',{_id:new ObjectId(user.id)},{isActive:1}))[0].isActive).toBe(false);
        const reactivated=await api(page,`/api/users/${user.id}`,'PATCH',{isActive:true},deactivated.data.version);
        expect(reactivated.ok,JSON.stringify(reactivated)).toBe(true);
        await other.context().clearCookies();await other.evaluate(()=>localStorage.clear());await login(other,user.number);await enterRoom(other);expect((await api(other,'/api/auth/me')).data.user.id).toBe(user.id);
        record('USER-04',{id:user.id,denied,reactivated:true,mutationChannel:'Real authorized API; the current UI exposes permanent deletion and no legacy deactivate/reactivate buttons',freshBrowserLogin:true,db:await dbRead('users',{_id:new ObjectId(user.id)},{isActive:1})});await shot(page,'USER-04-reactivated');
    }finally{await context.close();}
});
