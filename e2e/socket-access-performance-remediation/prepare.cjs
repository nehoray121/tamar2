'use strict';
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),crypto=require('node:crypto'),{execFileSync}=require('node:child_process');
const root=path.resolve(__dirname,'../..');
const sha=b=>crypto.createHash('sha256').update(b).digest('hex');
function walk(rel){if(!fs.existsSync(path.join(root,rel)))return[];return fs.readdirSync(path.join(root,rel),{withFileTypes:true}).flatMap(e=>/^(node_modules|dist|.vite|__pycache__|test-results|playwright-report|\.cache)$/.test(e.name)?[]:e.isDirectory()?walk(path.join(rel,e.name)):[path.join(rel,e.name)]);}
const files=[...new Set([...['tamar-front','tamar-server/src','tamar-server/scripts','tamar-server/tests','tamar-server/migrations','tamar-server/docs','scripts','e2e','tests','docs'].flatMap(walk),...['','tamar-server'].flatMap(d=>fs.readdirSync(path.join(root,d)).filter(f=>fs.statSync(path.join(root,d,f)).isFile()&&/\.(json|js|cjs|html|css|md)$/.test(f)).map(f=>path.join(d,f)))])].filter(f=>!/(^|[\\/])(\.env[^\\/]*|active-run\.json|before-run\.json|run\.json|[^\\/]+\.(pem|key|pyc))$/i.test(f)).sort();
const runId=new Date().toISOString().replace(/[-:.]/g,'')+'-'+crypto.randomUUID().slice(0,8),output=path.join(root,'artifacts/socket-access-performance-remediation',runId),workspace=fs.mkdtempSync(path.join(os.tmpdir(),'tamar-remediation-'));
for(const dir of ['logs','results','evidence','manifests','agents'])fs.mkdirSync(path.join(output,dir),{recursive:true});
const manifest=files.map(file=>{const bytes=fs.readFileSync(path.join(root,file)),target=path.join(workspace,file);fs.mkdirSync(path.dirname(target),{recursive:true});fs.writeFileSync(target,bytes);return{path:file.replaceAll('\\','/'),size:bytes.length,sha256:sha(bytes)};});
const drift=manifest.filter(f=>sha(fs.readFileSync(path.join(root,f.path)))!==f.sha256);if(drift.length)throw Error('Unstable source during copy: '+JSON.stringify(drift));
for(const rel of ['node_modules', 'tamar-front/node_modules', 'tamar-server/node_modules'])fs.symlinkSync(path.join(root,rel),path.join(workspace,rel),'junction');
const git=args=>execFileSync('git',args,{cwd:root,encoding:'utf8',maxBuffer:20*1024*1024});
const run={runId,root,workspace,output,startedAt:new Date().toISOString(),baselineHash:sha(JSON.stringify(manifest)),customerEmailExcluded:true};
fs.writeFileSync(path.join(output,'manifests/baseline.json'),JSON.stringify({...run,files:manifest},null,2));
fs.writeFileSync(path.join(output,'manifests/git-before.json'),JSON.stringify({head:git(['rev-parse','HEAD']).trim(),branch:git(['branch','--show-current']).trim(),status:git(['status','--porcelain=v1']),diff:git(['diff','--stat'])},null,2));
fs.writeFileSync(path.join(__dirname,'run.json'),JSON.stringify(run,null,2));
fs.writeFileSync(path.join(output,'run.json'),JSON.stringify(run,null,2));
console.log(JSON.stringify({...run,files:manifest.length}));
