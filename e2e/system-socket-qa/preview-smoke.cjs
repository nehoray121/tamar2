'use strict';
const fs=require('node:fs'),path=require('node:path'),net=require('node:net'),{spawn}=require('node:child_process');
const {stopOwnedChild}=require('../system-e2e-remediation/supervision.cjs');
const run=require('./active-run.json');
const out=path.join(run.output,'results/preview-static-smoke.json');
if(fs.existsSync(out))throw Error('Evidence overwrite refused');
const result={startedAt:new Date().toISOString(),status:'RUNNING',scope:'Production preview HTTP and built JS/CSS assets only; no authenticated application UI, API, Socket or DB verification',customerEmailTested:false,requests:[]};
let child,log;
(async()=>{
 await new Promise((resolve,reject)=>{const server=net.createServer();server.once('error',reject);server.listen(38327,'127.0.0.1',()=>server.close(resolve));});
 log=fs.createWriteStream(path.join(run.output,'logs/preview-static-smoke.log'),{flags:'wx'});
 child=spawn(process.execPath,[path.join(run.root,'tamar-front/node_modules/vite/bin/vite.js'),'preview', path.join(run.root, 'tamar-front'),'--host','127.0.0.1','--port','38327','--strictPort'],{cwd:run.root,windowsHide:true,stdio:['ignore','pipe','pipe']});
 child._tamarOwnedStartMs=Date.now();child.stdout.pipe(log,{end:false});child.stderr.pipe(log,{end:false});result.pid=child.pid;
 let html;const deadline=Date.now()+15000;
 while(Date.now()<deadline){try{const response=await fetch('http://127.0.0.1:38327/',{signal:AbortSignal.timeout(1500)});if(response.status!==200)throw Error('HTML status '+response.status);html=await response.text();result.requests.push({path:'/',status:response.status,bytes:Buffer.byteLength(html)});break;}catch(error){if(child.exitCode!==null)throw Error('Preview exited '+child.exitCode);await new Promise(r=>setTimeout(r,200));}}
 if(!html)throw Error('Preview not ready within15000ms');
 const assets=[...new Set([...html.matchAll(/(?:src|href)="(\/assets\/[^"?#]+\.(?:js|css))"/g)].map(m=>m[1]))];
 if(!assets.some(a=>a.endsWith('.js'))||!assets.some(a=>a.endsWith('.css')))throw Error('Expected built JS and CSS');
 for(const asset of assets){const response=await fetch('http://127.0.0.1:38327'+asset,{signal:AbortSignal.timeout(3000)});const bytes=await response.arrayBuffer();result.requests.push({path:asset,status:response.status,bytes:bytes.byteLength});if(response.status!==200||!bytes.byteLength)throw Error('Invalid asset '+asset);}
 result.status='PASS';result.exitCode=0;
})().catch(error=>{result.status='FAIL';result.exitCode=1;result.error=error.message;process.exitCode=1;}).finally(async()=>{
 if(child)result.stop=await stopOwnedChild(child,{graceMs:2000});log?.end();result.endedAt=new Date().toISOString();fs.writeFileSync(out,JSON.stringify(result,null,2),{flag:'wx'});console.log(JSON.stringify(result));
});
