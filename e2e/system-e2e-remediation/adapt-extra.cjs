const fs=require('node:fs'),path=require('node:path');const old=path.join(__dirname,'../system-e2e');
for(const file of ['field-types.spec.cjs','settings-extended.spec.cjs','remaining-settings.spec.cjs','visual-guard.spec.cjs']){
 let s=fs.readFileSync(path.join(old,file),'utf8').replaceAll('http://127.0.0.1:38226/','http://127.0.0.1:38326/');
 if(file==='field-types.spec.cjs'){
 s=s.replace("const fields=require(path.join(audit.output,'assertions/SET-02.json')).fields;",`await login(page); await h.resetFixture(page); const settings=(await h.api(page)).data;
    const fields=types.map(([type])=>({id:'independent-'+type,name:'בדיקת '+type,type,options:['אפשרות 1','אפשרות 2'],active:true,visible:true,required:type==='time'}));
    settings.value.fields.push(...fields); expect((await h.api(page,'PUT',settings.value,settings.version)).ok).toBe(true);
    await page.getByRole('button',{name:'איפוס התחברות מקומית',exact:true}).click();`);
 }
 if(['settings-extended.spec.cjs','remaining-settings.spec.cjs'].includes(file)){
 s=s.replace('expect,audit,login','expect,audit,runtime,login').replace('expect,login','expect,runtime,login').replaceAll("'6ab808917877f1e54dc99f37'",'runtime.ids.roomB');
 const start=/async function start\(page\)\{[^\n]+\}/;
 const openSettings=file==='remaining-settings.spec.cjs'?"await navigate(page,'הגדרות מערכת');":'';
 s=s.replace(start,`async function start(page){
 await login(page,'990000004');
 const current=(await api(page,url)).data;
 const value=await page.evaluate(async()=>{const{createDefaultSettings}=await import('/src/features/settings/constants/settingsDefaults.js');return createDefaultSettings();});
 value.fields.push({id:'audit-chain-a',name:'אב ביקורת',type:'select',options:['A1','A2'],active:true,visible:true},{id:'audit-link',name:'קישור ביקורת',type:'link',linkConfig:{url:runtime.origin+'/',label:'קישור מקומי',targetType:'external',displayStyle:'button',openInNewTab:true},active:true,visible:true});
 expect((await api(page,url,'PUT',{value},current.version)).ok).toBe(true);
 expect((await api(page,'/api/tickets','POST',{roomId:runtime.ids.roomB,subject:'Layout fixture '+Date.now(),description:'Fresh independent layout test fixture',priority:'LOW',fieldValues:{phone:'0500000000'}})).ok).toBe(true);
 await enterRoom(page,'Room B');${openSettings}
}`);
 }
 fs.writeFileSync(path.join(__dirname,file),s);
}
console.log('Ported standalone field-type, parent-page, layout and active-toast checks; eliminated old IDs and order prerequisite.');
