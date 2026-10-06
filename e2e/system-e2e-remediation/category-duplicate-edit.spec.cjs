const fs=require('node:fs');
const path=require('node:path');
const {test,expect,fixture,navigate,api,record,shot,enterRoom,expectDenied,dbRead,ObjectId,runtime}=require('./qa-fixtures.cjs');

test('[RV-CATEGORY-EDIT-DUPLICATE] short and long Unicode duplicate edits must return the documented conflict and preserve stored values',async({page})=>{
    const f=await fixture(page),base=`/api/rooms/${f.room.id}/boards/OPEN/categories`;
    const originalName=('VIS 420 dark 1790852948656 '+'א'.repeat(100)).slice(0,100);
    const duplicateName=originalName.slice(0,95)+' חדש';
    const seeded=[];
    for(const name of [originalName,duplicateName,'ASCII duplicate category']) {const r=await api(page,base,'POST',{name,color:'#F97316'});expect(r.ok,JSON.stringify(r)).toBe(true);seeded.push(r.data);}
    await page.reload();await enterRoom(page,f.room.name);await navigate(page,'פניות פתוחות');
    await page.getByTestId('board-category-menu').click();
    await page.locator(`[data-testid="board-category-option"][data-category-id="${seeded[0].id}"]`).hover();
    await page.locator(`[data-testid="board-category-edit"][data-category-id="${seeded[0].id}"]`).click();
    const dialog=page.getByRole('dialog',{name:'עריכת קטגוריה',exact:true}),url=`${base}/${seeded[0].id}`;
    const read=()=>dbRead('ticketBoardCategories',{_id:new ObjectId(seeded[0].id)},{name:1,normalizedName:1,description:1,version:1,isActive:1});
    const before=await read();
    async function attempt(name,label) {
        await dialog.getByTestId('board-category-name').fill(name);
        expectDenied(page,'PATCH',url,409,`Documented duplicate edit conflict: ${label}`);
        const startedAt=new Date().toISOString(),pending=page.waitForResponse(r=>new URL(r.url()).pathname===url&&r.request().method()==='PATCH');
        await dialog.getByTestId('board-category-submit').click();const response=await pending;
        const body=await response.json(),requestId=response.headers()['x-request-id']||body.error?.requestId||body.requestId;
        await expect(dialog.getByRole('alert')).toBeVisible();
        const db=await read();
        const backend=fs.readFileSync(path.join(runtime.temporary,'backend.log'),'utf8').split(/\r?\n/).filter(Boolean).flatMap(line=>{try{return [JSON.parse(line)];}catch{return [];}}).filter(row=>row.method==='PATCH'&&row.path===url&&row.timestamp>=startedAt).map(row=>({timestamp:row.timestamp,requestId:row.requestId,statusCode:row.statusCode,code:row.code,error:row.error}));
        await shot(page,`RV-CATEGORY-EDIT-DUPLICATE-${label}`);
        return {label,name,characters:name.length,utf8Bytes:Buffer.byteLength(name),startedAt,status:response.status(),body,requestId,db,backend};
    }
    const ascii=await attempt('ASCII duplicate category','ascii');
    const unicode=await attempt(duplicateName,'unicode');
    expect(ascii.db).toEqual(before);expect(unicode.db).toEqual(before);
    await dialog.getByTestId('board-category-name').fill('Unique category after rejected duplicate');
    const saved=page.waitForResponse(r=>new URL(r.url()).pathname===url&&r.request().method()==='PATCH');
    await dialog.getByTestId('board-category-submit').click();const savedResponse=await saved;await expect(dialog).toHaveCount(0);
    const afterUnique=await read();
    record('RV-CATEGORY-EDIT-DUPLICATE',{originalName,originalCharacters:originalName.length,originalUtf8Bytes:Buffer.byteLength(originalName),before,ascii,unicode,unique:{status:savedResponse.status(),db:afterUnique},expected:{duplicateStatus:409,duplicateCode:'BOARD_CATEGORY_DUPLICATE'},productionServerChanged:false});
    expect(savedResponse.status()).toBe(200);expect(afterUnique[0].name).toBe('Unique category after rejected duplicate');
    expect(ascii.status).toBe(409);expect(ascii.body.error.code).toBe('BOARD_CATEGORY_DUPLICATE');
    expect(unicode.status,'Long Unicode duplicate must expose the documented conflict, not a BSON decode500').toBe(409);
    expect(unicode.body.error.code).toBe('BOARD_CATEGORY_DUPLICATE');
});
