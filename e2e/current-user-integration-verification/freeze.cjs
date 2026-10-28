const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),crypto=require('node:crypto');
const {DatabaseSync}=require('node:sqlite');
const root=path.resolve(__dirname,'../..'),run=JSON.parse(fs.readFileSync(path.join(__dirname,'active-run.json')));
const hash=file=>crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const initial=JSON.parse(fs.readFileSync(path.join(run.output,'USER-SOURCE-HASHES-START.json')));
const changed=initial.filter(row=>hash(path.join(root,row.file))!==row.sha256);
if(changed.length){fs.writeFileSync(path.join(run.output,'WRITER-CONFLICT.json'),JSON.stringify(changed,null,2));throw Error('User-related source changed during ownership check; stop for conflict');}
const db=new DatabaseSync(path.join(os.homedir(),'.codex/state_5.sqlite'),{readOnly:true});
const threads=db.prepare('SELECT id,title,updated_at FROM threads WHERE cwd LIKE ? AND archived=0 ORDER BY updated_at DESC LIMIT 12').all('%tamar%').map(row=>({id:row.id,lastUpdate:new Date(row.updated_at*1000).toISOString(),scope:/field editor|field temp/i.test(row.title)?'Settings editor':/room creation/i.test(row.title)?'Room creation':/personal-number|identity/i.test(row.title)?'Identity':/user-management/i.test(row.title)?'User management':'Other/unspecified'}));db.close();
fs.writeFileSync(path.join(run.output,'CONCURRENCY-CHECK.json'),JSON.stringify({recordedAt:new Date().toISOString(),userFileCount:initial.length,changedUserFiles:changed,observedConflictingWriter:false,method:'Process inventory, recent project thread scope metadata, and repeated source hashes; not an exclusive filesystem lock',threads},null,2));
const candidate=fs.mkdtempSync(path.join(os.tmpdir(),'tamar-current-users-source-'));
function walk(dir){return fs.readdirSync(path.join(root,dir),{withFileTypes:true}).flatMap(entry=>{const file=path.join(dir,entry.name);if(entry.isDirectory())return /^(node_modules|dist|.vite|__pycache__|test-results|playwright-report)$/.test(entry.name)?[]:walk(file);return [file];});}
const dirs=['tamar-front','tamar-server/src','tamar-server/scripts','tamar-server/tests','tamar-server/migrations','tamar-server/docs','scripts','e2e','tests','docs'];
const rootFiles=fs.readdirSync(root).filter(file=>fs.statSync(path.join(root,file)).isFile()&&/\.(?:json|js|cjs|html|css|md)$/.test(file));
const files=[...new Set([...dirs.flatMap(walk),...rootFiles,'tamar-server/package.json','tamar-server/package-lock.json','tamar-server/README.md'])].filter(file=>!/(^|[/\\])(?:\.env[^/\\]*|active-run\.json|before-run\.json|storageState[^/\\]*|session-state[^/\\]*|[^/\\]+\.(?:pem|key|pyc))$/i.test(file)).sort();
const manifest=files.map(file=>{const bytes=fs.readFileSync(path.join(root,file)),dest=path.join(candidate,file);fs.mkdirSync(path.dirname(dest),{recursive:true});fs.writeFileSync(dest,bytes);return {path:file.replaceAll('\\','/'),size:bytes.length,sha256:hash(dest)};});
fs.symlinkSync(path.join(root,'node_modules'),path.join(candidate,'node_modules'),'junction');fs.symlinkSync(path.join(root,'tamar-server/node_modules'),path.join(candidate,'tamar-server/node_modules'),'junction');
const candidateId=crypto.createHash('sha256').update(JSON.stringify(manifest)).digest('hex');
fs.writeFileSync(path.join(run.output,'CANDIDATE.json'),JSON.stringify({runId:run.runId,frozenAt:new Date().toISOString(),candidateId,path:candidate,files:manifest},null,2));
console.log(JSON.stringify({candidateId,path:candidate,files:manifest.length}));

fs.symlinkSync(path.join(root, 'tamar-front/node_modules'), path.join(candidate, 'tamar-front/node_modules'), 'junction');
