const { pickTime } = require('../time-picker.cjs');
const ui=require('../full-system-acceptance/ui.cjs');
const path=require('node:path');
const {test,expect,audit,runtime,login,api,shot,inspect,record,enterRoom,navigate,dbRead}=require('./helpers.cjs');
const h=require('./adapted-helpers.cjs');const ObjectId=require('../../tamar-server/node_modules/mongoose').Types.ObjectId;
const types=[['time','שעה'],['checkboxes','קבוצת תיבות סימון'],['longtext','טקסט חופשי'],['select','בחירת אפשרות'],['text','טקסט קצר'],['date','תאריך']];
test('[SET-02] configure every exposed field template through explicit Save and verify saved identities and fresh inquiry controls',async({page})=>{
    await page.clock.install();await login(page);await h.resetFixture(page);await h.openSettings(page);const rows=[];
    for(const [type,label] of types){
        // Advance the documented duplicate-create guard with the test clock;
        // the actual interaction remains an ordinary pointer click.
        await page.clock.runFor(400);
        await page.getByRole('button',{name:new RegExp(`^${label} `)}).click();await ui.expectValue(h.name(page), 'שדה חדש');const name=`בדיקת ${type}`;await h.name(page).fill(name);
        await h.editor(page).getByLabel('טקסט מנחה',{exact:true}).fill(`הזן ${type}`);
        if(type==='time')await h.editor(page).getByRole('checkbox',{name:'שדה חובה',exact:true}).check();
        await h.save(page).click();const saved=await h.committed(page);const field=saved.value.fields.find(f=>f.name===name);expect(field.type).toBe(type);rows.push(field);
    }
    const fresh=(await h.api(page)).data;const db=await h.databaseSnapshot();expect(db.value).toEqual(fresh.value);
    await page.reload();await h.openSettings(page);for(const f of rows){await h.choose(page,f.name);await ui.expectValue(h.name(page), f.name);}
    await navigate(page,'פנייה חדשה');await expect(page.getByRole('heading',{name:'פנייה חדשה - Room A',exact:true})).toBeVisible();
    for(const f of rows)await expect(page.getByRole(f.type==='checkboxes'?'group':f.type==='select'?'combobox':'textbox',{name:f.name,exact:true})).toBeVisible();
    record('SET-02',{fields:rows,realUiCreation:true,dbEqual:true,availableTemplateTypes:types.map(x=>x[0]),notExposedForCreation:['multiselect','link'],source:'tamar-front/src/pages/SettingsPage/SettingsPage.jsx compactFieldTemplates'});await inspect(page,'FORM-all-types');await shot(page,'SET-02-all-created-in-form');
});
test('[FORM-02] all six created types submit through real inquiry UI and survive API database and details',async({page})=>{
    await login(page); await h.resetFixture(page); const settings=(await h.api(page)).data;
    const fields=types.map(([type])=>({id:'independent-'+type,name:'בדיקת '+type,type,options:['אפשרות 1','אפשרות 2'],active:true,visible:true,required:type==='time'}));
    settings.value.fields.push(...fields); settings.value.sections.find(s=>s.id==='room').fields.push(...fields.map(f=>({id:f.id,visible:true,width:'חצי רוחב'})));expect((await h.api(page,'PUT',settings.value,settings.version)).ok).toBe(true);
    await page.getByRole('button',{name:'איפוס התחברות מקומית',exact:true}).click();
    await login(page,'990000001');await enterRoom(page);await navigate(page,'פנייה חדשה');
    await page.getByRole('textbox',{name:'מספר אישי של הלקוח',exact:true}).fill('S0000123');await page.getByRole('textbox',{name:'שם הלקוח',exact:true}).fill('בדיקת כל הסוגים');await page.getByRole('textbox',{name:'טלפון ליצירת קשר',exact:true}).fill('0500000000');
    await page.locator('textarea').first().fill(`מסע כל הסוגים ${Date.now()}`);await page.getByRole('textbox',{name:'אופן טיפול בפנייה',exact:true}).fill('טלפוני');
    await pickTime(page, 'בדיקת time', '00:00');await page.getByRole('textbox',{name:'בדיקת text',exact:true}).fill('0');await page.getByRole('textbox',{name:'בדיקת longtext',exact:true}).fill('עברית English\nשורה שנייה');
    await page.getByRole('textbox',{name:'בדיקת date',exact:true}).fill('2026-10-01');await ui.chooseOption(page.getByRole('combobox',{name:'בדיקת select',exact:true}), 'אפשרות 2');await page.getByRole('checkbox',{name:'אפשרות 2',exact:true}).check();await page.getByRole('checkbox',{name:'אפשרות 1',exact:true}).check();
    page.on('dialog',d=>d.accept());const pending=page.waitForResponse(r=>new URL(r.url()).pathname==='/api/tickets'&&r.request().method()==='POST');await page.getByRole('button',{name:'פרסם וסגור',exact:true}).click();await page.getByRole('textbox',{name:'סיכום טיפול פנימי',exact:true}).fill('סיכום טיפול לבדיקת כל סוגי השדות');await page.getByRole('combobox',{name:'אופן טיפול לסגירה',exact:true}).selectOption({label:'טופל במקום'});await page.getByRole('button',{name:'אישור',exact:true}).click();const response=await pending;expect(response.status()).toBe(201);const created=(await response.json()).data;
    const expected=Object.fromEntries(fields.map(f=>[f.id,{time:'00:00',date:'2026-10-01',text:'0',longtext:'עברית English\nשורה שנייה',select:'אפשרות 2',checkboxes:['אפשרות 1','אפשרות 2']}[f.type]]));expect(created.fieldValues).toMatchObject(expected);expect(created.fieldValues.customerId).toBe('s0000123');expect(created.status).toBe('CLOSED');
    const fresh=(await api(page,`/api/tickets/${created.id}`)).data;const db=await dbRead('tickets',{_id:new ObjectId(created.id)},{fieldValues:1,status:1});expect(db[0].fieldValues).toMatchObject(expected);expect(fresh.status).toBe('CLOSED');expect(db[0].status).toBe('CLOSED');
    await page.reload();await enterRoom(page);await navigate(page,'היסטוריית פניות');await page.getByPlaceholder('חיפוש לפי מספר פנייה, נושא או תיאור...').fill(created.ticketNumber);
    const row=page.getByTestId('board-item-row').filter({hasText:created.ticketNumber});await expect(row).toBeVisible();await row.getByRole('button',{name:'צפה בפנייה',exact:true}).click();await expect(page.getByTestId('ticket-details-modal')).toContainText('עברית English');record('FORM-02',{created,fresh,db,expected,publishAndCloseCommitsClosed:true});await shot(page,'FORM-02-saved-details');
});
test('[SET-04] parent tabs cover every configured identity in complete groups for 0 1 5 6 10 11 13',async({page})=>{
    await login(page);const cases=[];
    for(const count of [0,1,5,6,10,11,13]){
        await h.resetFixture(page);const current=(await h.api(page)).data;const parent=current.value.fields.find(f=>f.id==='city'),child=current.value.fields.find(f=>f.id==='neighborhood');
        parent.options=Array.from({length:count},(_,i)=>`ערך ${i+1}`);child.dependencyMap=Object.fromEntries(parent.options.map((value,i)=>[value,[child.options[i%child.options.length]]]));expect((await h.api(page,'PUT',current.value,current.version)).ok).toBe(true);
        await page.reload();await h.openSettings(page);await h.choose(page,'שכונה');const writes=h.track(page),e=h.editor(page),seen=[];
        await expect(e.getByRole('searchbox',{name:'חיפוש ערכי שדה האב'})).toHaveCount(0);
        const pages=Math.max(1,Math.ceil(count/5));for(let group=0;group<pages;group++){
            const values=await e.getByRole('tab').allTextContents();expect(values).toEqual(parent.options.slice(group*5,group*5+5));seen.push(...values);
            if(values.length){await expect(e.getByRole('tab',{name:values[0],exact:true})).toHaveAttribute('aria-selected','true');await expect(e.getByRole('checkbox',{name:child.options[(group*5)%child.options.length],exact:true})).toBeChecked();}
            if(count>5){if(group===0)await expect(e.getByRole('button',{name:'קבוצת ערכי האב הקודמת',exact:true})).toBeDisabled();else await expect(e.getByRole('button',{name:'קבוצת ערכי האב הקודמת',exact:true})).toBeEnabled();
                if(group===pages-1)await expect(e.getByRole('button',{name:'קבוצת ערכי האב הבאה',exact:true})).toBeDisabled();else await e.getByRole('button',{name:'קבוצת ערכי האב הבאה',exact:true}).click();}
            else await expect(e.getByRole('button',{name:/קבוצת ערכי האב/})).toHaveCount(0);
            if(count===13)await shot(page,`SET-04-thirteen-group-${group+1}`);
        }
        expect(seen).toEqual(parent.options);expect(writes).toEqual([]);await expect(h.save(page)).toBeDisabled();cases.push({count,seen,pages,navigationWrites:0});
    }record('SET-04',cases);
});
