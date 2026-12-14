const fs=require('fs'),path=require('path'),os=require('os'),assert=require('assert/strict'),{spawnSync}=require('child_process'),crypto=require('crypto');
const root=fs.mkdtempSync(path.join(os.tmpdir(),'תמר typography install ')),repo=path.resolve('.'),script=path.join(repo,'Repair-Tamar-Responsive-Typography.ps1');
const entries=require('../Tamar-Typography-Evidence/installation-payload.json');
const hash=p=>fs.existsSync(p)?crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex'):null;
for(const n of ['tamar-front','tamar-server']){fs.mkdirSync(path.join(root,n),{recursive:true});fs.copyFileSync(path.join(repo,n,'package.json'),path.join(root,n,'package.json'));}
for(const e of entries)if(e.Before){const p=path.join(root,e.Path);fs.mkdirSync(path.dirname(p),{recursive:true});fs.copyFileSync(path.join(repo,'Tamar-Typography-Evidence/source-before',e.Path),p);}
const report={root,checks:[],runs:[]};
const run=(args=[],exit=0)=>{const r=spawnSync('powershell.exe',['-NoProfile','-ExecutionPolicy','Bypass','-File',script,'-Root',root,'-SkipBuild',...args],{encoding:'utf8'});report.runs.push({args,status:r.status,stdout:r.stdout,stderr:r.stderr});assert.equal(r.status,exit,r.stdout+r.stderr);return r;};
try{
 run();entries.forEach(e=>assert.equal(hash(path.join(root,e.Path)),e.After));report.checks.push('PS5.1 apply: all six exact payload hashes');
 const backup=fs.readdirSync(root).find(n=>n.startsWith('.tamar-responsive-typography-backup-'));
 run();assert.equal(fs.readdirSync(root).filter(n=>n.startsWith('.tamar-responsive-typography-backup-')).length,1);report.checks.push('Repeat is a no-op with no new backup');
 const victim=path.join(root,entries[0].Path);fs.appendFileSync(victim,'\n// later user edit\n');const laterHash=hash(victim);
 run(['-Restore',path.join(root,backup)],1);assert.equal(hash(victim),laterHash);report.checks.push('Restore refuses later edits without overwriting');
 fs.copyFileSync(path.join(repo,entries[0].Path),victim);run(['-Restore',path.join(root,backup)]);entries.forEach(e=>assert.equal(hash(path.join(root,e.Path)),e.Before));report.checks.push('Restore exact original bytes; new files removed');
 run(['-Restore',path.join(root,backup)]);report.checks.push('Repeat restore is safe');
 fs.appendFileSync(victim,'\n// incompatible user edit\n');const conflict=entries.map(e=>hash(path.join(root,e.Path)));run([],1);assert.deepEqual(entries.map(e=>hash(path.join(root,e.Path))),conflict);report.checks.push('Version conflict is rejected before any source write');
 console.log(report.checks);
}finally{fs.writeFileSync('Tamar-Typography-Evidence/installer-tests.json',JSON.stringify(report,null,2));}
