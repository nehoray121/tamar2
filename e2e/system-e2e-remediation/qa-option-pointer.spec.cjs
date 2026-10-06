// DRAFT: integrate beside qa-fixtures.cjs only after the running candidate ends.
const {test,expect,fixture,api,navigate,responseFor,dbRead,ObjectId,enterRoom,record,shot}=require('./qa-fixtures.cjs');
test('[SET-03-pointer] whole-tile pointer drag and independent X deletion stay draft-only until Save, preserve mappings and reload',async({page})=>{
    const f=await fixture(page,{fields:[
        {id:'qa-pointer-parent',name:'QA pointer parent',type:'select',options:['Alpha','Beta','Gamma']},
        {id:'qa-pointer-child',name:'QA pointer child',type:'select',options:['One','Two','Three'],parentId:'qa-pointer-parent',dependencyMap:{Alpha:['One'],Beta:['Two'],Gamma:['Three']}}
    ]});
    const url=`/api/settings/rooms/${f.room.id}`,before=(await api(page,url)).data,writes=[];page.on('request',request=>{if(new URL(request.url()).pathname===url&&request.method()==='PUT')writes.push(request.postDataJSON());});
    const choose=()=>page.locator('.tamar-settings-fields-grid-v4ao > div').first().getByRole('button').filter({has:page.locator('span[title]',{hasText:'QA pointer parent'})}).first().click();
    await navigate(page,'הגדרות מערכת');await choose();const editor=page.locator('.tamar-central-field-editor');await editor.getByRole('button',{name:/אפשרויות בחירה/}).click();
    const tiles=editor.locator('.tfe-option'),labels=editor.locator('.tfe-option-label');await expect(labels).toHaveText(['Alpha','Beta','Gamma']);
    const first=await labels.first().boundingBox(),last=await tiles.last().boundingBox();expect(first).toBeTruthy();expect(last).toBeTruthy();
    // Real mouse drag starts inside the full tile, not a hidden drag handle.
    await page.mouse.move(first.x+first.width/2,first.y+first.height/2);await page.mouse.down();await page.mouse.move(last.x+2,last.y+last.height/2,{steps:10});await page.mouse.up();
    await expect(labels).toHaveText(['Beta','Gamma','Alpha']);await editor.getByRole('button',{name:'מחיקת האפשרות Gamma',exact:true}).click();await expect(labels).toHaveText(['Beta','Alpha']);
    expect(writes).toHaveLength(0);expect((await api(page,url)).data).toEqual(before);const beforeDb=await dbRead('organizationSettings',{scopeId:new ObjectId(f.room.id),namespace:'room-settings'},{value:1,version:1});expect(beforeDb[0].value).toEqual(before.value);
    const pending=responseFor(page,url,'PUT');await editor.getByRole('button',{name:'שמירה',exact:true}).click();expect((await pending).ok()).toBe(true);await expect(editor.getByRole('button',{name:'שמירה',exact:true})).toBeDisabled();expect(writes).toHaveLength(1);
    const saved=(await api(page,url)).data,parent=saved.value.fields.find(field=>field.id==='qa-pointer-parent'),child=saved.value.fields.find(field=>field.id==='qa-pointer-child');expect(parent.options).toEqual(['Beta','Alpha']);expect(child.dependencyMap).toEqual({Alpha:['One'],Beta:['Two']});
    const db=await dbRead('organizationSettings',{scopeId:new ObjectId(f.room.id),namespace:'room-settings'},{value:1,version:1});expect(db[0].value).toEqual(saved.value);expect(db[0].version).toBe(saved.version);
    await page.reload();await enterRoom(page,f.room.name);await navigate(page,'הגדרות מערכת');await choose();await editor.getByRole('button',{name:/אפשרויות בחירה/}).click();await expect(labels).toHaveText(['Beta','Alpha']);
    record(`SET-03-pointer-${f.room.id}`,{roomId:f.room.id,beforeVersion:before.version,savedVersion:saved.version,parent,child,db,explicitSaveCount:writes.length,pointerStart:first,pointerEnd:last,independentDelete:true,reload:true});await shot(page,`SET-03-pointer-${f.room.id}`);
});
