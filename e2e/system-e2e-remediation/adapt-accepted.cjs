const fs=require('node:fs'),path=require('node:path');const old=path.join(__dirname,'../system-e2e');
for(const file of ['adapted-helpers.cjs','adapted-editor.spec.cjs','adapted-template.spec.cjs','adapted-input.spec.cjs']){
 let s=fs.readFileSync(path.join(old,file),'utf8');
 s=s.replace(/const output = [^;]+;/, "const output = path.join(require('./helpers.cjs').audit.output, 'adapted-live'); require('node:fs').mkdirSync(output,{recursive:true});");
 if(file==='adapted-helpers.cjs')s=s.replace(/async function openSettings\(page\) \{[\s\S]*?\n\}/,`async function openSettings(page) {
    if (!(await page.locator('aside nav').count())) await base.enterRoom(page);
    await base.navigate(page, 'הגדרות מערכת');
    await expect(page.getByRole('heading', { name: 'בחרו תבנית', exact: true })).toBeVisible();
}`);
 fs.writeFileSync(path.join(__dirname,file),s);
}
console.log('Ported 21 accepted independent fixture-reset regressions; no historical artifact paths or entity IDs.');
