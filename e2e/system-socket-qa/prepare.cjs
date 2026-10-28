'use strict';
const fs=require('fs'),path=require('path'),os=require('os'),crypto=require('crypto'),{execFileSync}=require('child_process');
const root=path.resolve(__dirname,'../..');
const hash=b=>crypto.createHash('sha256').update(b).digest('hex');
function walk(rel){if(!fs.existsSync(path.join(root,rel)))return[];return fs.readdirSync(path.join(root,rel),{withFileTypes:true}).flatMap(e=>/^(node_modules|dist|.vite|__pycache__|test-results|playwright-report|\.cache)$/.test(e.name)?[]:e.isDirectory()?walk(path.join(rel,e.name)):[path.join(rel,e.name)]);}
function inventory(){return [...new Set([...['tamar-front','tamar-server/src','tamar-server/scripts','tamar-server/tests','tamar-server/migrations','tamar-server/docs','scripts','e2e','tests','docs'].flatMap(walk),...fs.readdirSync(root).filter(f=>fs.statSync(path.join(root,f)).isFile()&&/\.(json|js|cjs|html|css|md)$/.test(f)),...fs.readdirSync(path.join(root,'tamar-server')).filter(f=>fs.statSync(path.join(root,'tamar-server',f)).isFile()&&/\.(json|js|cjs|md)$/.test(f)).map(f=>path.join('tamar-server',f))])].filter(f=>!/(^|[\\/])(\.env[^\\/]*|active-run\.json|before-run\.json|[^\\/]+\.(pem|key|pyc))$/i.test(f)).sort();}
const pointer=path.join(root,'e2e/system-socket-qa/active-run.json');
if(process.argv[2]==='freeze'){
 const run=JSON.parse(fs.readFileSync(pointer));if(run.aggregate)throw Error('Already frozen; create explicit revision instead of overwriting');
 const files=inventory();const candidate=fs.mkdtempSync(path.join(os.tmpdir(),'tamar-socket-candidate-'));
 const manifest=files.map(file=>{const bytes=fs.readFileSync(path.join(root,file)),target=path.join(candidate,file);fs.mkdirSync(path.dirname(target),{recursive:true});fs.writeFileSync(target,bytes);return{path:file.replaceAll('\\','/'),size:bytes.length,sha256:hash(bytes)};});
 for(const rel of ['node_modules', 'tamar-front/node_modules', 'tamar-server/node_modules'])fs.symlinkSync(path.join(root,rel),path.join(candidate,rel),'junction');
 Object.assign(run,{candidate,aggregate:hash(JSON.stringify(manifest)),frozenAt:new Date().toISOString()});
 fs.writeFileSync(path.join(run.output,'manifests/candidate.json'),JSON.stringify({...run,files:manifest},null,2));
 for(const p of [pointer,path.join(run.output,'private/run.json')])fs.writeFileSync(p,JSON.stringify(run,null,2));console.log(JSON.stringify(run));
}else{
 if(fs.existsSync(pointer))throw Error('New run must not overwrite existing pointer');
 const runId=new Date().toISOString().replace(/[-:.]/g,'')+'-'+crypto.randomUUID().slice(0,8),output=path.join(root,'artifacts/system-socket-qa',runId);
 for(const d of ['logs','results','screenshots','assertions','database','network','diffs','manifests','attempts','private','evidence','emails','agents'])fs.mkdirSync(path.join(output,d),{recursive:true});
 const git=args=>execFileSync('git',args,{cwd:root,encoding:'utf8',maxBuffer:20*1024*1024});
 const run={runId,output,root,customerEmailExcluded:true,productionReadOnly:true};
 const initial=inventory().map(file=>({path:file.replaceAll('\\','/'),sha256:hash(fs.readFileSync(path.join(root,file)))}));
 fs.writeFileSync(path.join(output,'manifests/starting-source.json'),JSON.stringify({at:new Date().toISOString(),aggregate:hash(JSON.stringify(initial)),files:initial},null,2));
 fs.writeFileSync(path.join(output,'manifests/git-before.json'),JSON.stringify({at:new Date().toISOString(),head:git(['rev-parse','HEAD']).trim(),branch:git(['branch','--show-current']).trim(),status:git(['status','--porcelain=v1']),diff:git(['diff','--stat'])},null,2));
 fs.writeFileSync(path.join(output,'manifests/production-before.json'),JSON.stringify(inventory().filter(f=>!f.includes('__tests__')&&/^(tamar-front[\\/]src|tamar-server[\\/]src|tamar-server[\\/]scripts|scripts)[\\/]/.test(f)).map(file=>({path:file.replaceAll('\\','/'),sha256:hash(fs.readFileSync(path.join(root,file)))})),null,2));
 fs.writeFileSync(path.join(output,'manifests/budgets.json'),JSON.stringify({preparationMinutes:35,focusedMinutes:15,regressionsMinutes:30,buildMinutes:15,browserMinutes:120,diagnosticsMinutes:30,independentReviewMinutes:20,workers:1,browserRetries:0,slaCadenceMs:300000,authLimitPerMinute:30},null,2));
 fs.writeFileSync(path.join(output,'manifests/versions.json'),JSON.stringify({node:process.version,os:os.version(),arch:process.arch,playwright:require('../../node_modules/@playwright/test/package.json').version,mongoose:require('../../tamar-server/node_modules/mongoose/package.json').version,mongo:execFileSync('C:/Program Files/MongoDB/Server/8.3/bin/mongod.exe',['--version'],{encoding:'utf8'}),frontendLock:hash(fs.readFileSync(path.join(root,'tamar-front/package-lock.json'))),backendLock:hash(fs.readFileSync(path.join(root,'tamar-server/package-lock.json')))},null,2));
 for(const p of [pointer,path.join(output,'private/run.json')])fs.writeFileSync(p,JSON.stringify(run,null,2));console.log(JSON.stringify(run));
}
