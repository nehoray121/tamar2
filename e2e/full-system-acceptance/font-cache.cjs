// Acceptance environment only: replay exact, freshly fetched public font bytes.
// Never route business APIs, alter CSS/font contents, or bypass font readiness.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),assert=require('node:assert/strict');
const fontUrl=/^https:\/\/fonts\.(?:googleapis|gstatic)\.com\//;
const sha=bytes=>crypto.createHash('sha256').update(bytes).digest('hex');
function readCache(file){
 const manifest=JSON.parse(fs.readFileSync(file)),root=path.dirname(file),entries=new Map();
 for(const entry of manifest.entries){
  assert.match(entry.url,fontUrl,'Only public font origins may be replayed');
  assert.match(entry.file,/^[a-f0-9]{64}\.bin$/,'Flat content-addressed files only');
  assert.equal(entries.has(entry.url),false,'Duplicate font URL');
  const bytes=fs.readFileSync(path.join(root,entry.file));
  assert.equal(bytes.length,entry.size);assert.equal(sha(bytes),entry.sha256,'Font bytes changed');
  entries.set(entry.url,{...entry,bytes});
 }
 return {manifest,entries};
}
async function installFontCache(context,file,record=()=>{}){
 const {manifest,entries}=readCache(file);
 await context.route(fontUrl,async route=>{
  const url=route.request().url(),entry=entries.get(url);
  if(!entry){record({kind:'font-cache-miss',url});return route.continue();}
  record({kind:'verified-public-font-cache',url,sha256:entry.sha256,size:entry.size,fetchedAt:manifest.fetchedAt});
  await route.fulfill({status:200,body:entry.bytes,contentType:entry.contentType,headers:{'access-control-allow-origin':'*','cache-control':'no-store'}});
 });
}
async function prepare(run){
 const {chromium}=require(path.join(run.root,'node_modules/playwright'));
 const folder=path.join(run.output,'private/fonts');assert.equal(fs.existsSync(folder),false,'Do not overwrite font evidence');fs.mkdirSync(folder);
 const css=fs.readFileSync(path.join(run.candidate,'tamar-front/src/styles.css'),'utf8');
 const url=css.match(/@import url\(['"](https:\/\/fonts\.googleapis\.com\/[^'"]+)['"]\)/)?.[1];assert.ok(url,'Current production font import required');
 const browser=await chromium.launch({channel:'chrome',headless:true,chromiumSandbox:true}),entries=[];
 try{
  const context=await browser.newContext(),page=await context.newPage();const userAgent=await page.evaluate(()=>navigator.userAgent);
  async function fetchFont(url){
   assert.match(url,fontUrl);const startedAt=Date.now();const response=await context.request.get(url,{headers:{'user-agent':userAgent},timeout:60000});assert.equal(response.status(),200,url);
   const bytes=await response.body(),digest=sha(bytes),file=digest+'.bin';
   if(!fs.existsSync(path.join(folder,file)))fs.writeFileSync(path.join(folder,file),bytes,{flag:'wx'});
   entries.push({url,file,sha256:digest,size:bytes.length,contentType:response.headers()['content-type'],durationMs:Date.now()-startedAt});return bytes;
  }
  const stylesheet=(await fetchFont(url)).toString('utf8');
  const urls=[...new Set([...stylesheet.matchAll(/url\((https:\/\/fonts\.gstatic\.com\/[^)]+)\)/g)].map(m=>m[1]))];assert.ok(urls.length>0);
  for(const font of urls)await fetchFont(font);
  const manifest={runId:run.runId,aggregate:run.aggregate,fetchedAt:new Date().toISOString(),source:'Current production CSS import; exact live Google responses fetched for this run',userAgent,entries};
  fs.writeFileSync(path.join(folder,'manifest.json'),JSON.stringify(manifest,null,2));
  fs.writeFileSync(path.join(run.output,'manifests/public-font-cache.json'),JSON.stringify({...manifest,scope:'Nonbusiness font resources only. Original font/CSS bytes and every screenshot/layout assertion retained. CDN timing is diagnosed separately; business APIs are never served from this cache.'},null,2));
  readCache(path.join(folder,'manifest.json'));console.log(JSON.stringify({status:'PASS',fontResources:entries.length,bytes:entries.reduce((n,e)=>n+e.size,0)}));
 }finally{await browser.close();}
}
module.exports={fontUrl,readCache,installFontCache,prepare};
if(require.main===module){const run=JSON.parse(fs.readFileSync(process.env.TAMAR_E2E_RUN_POINTER||path.join(require('node:os').tmpdir(),'tamar-full-acceptance-current.json')));prepare(run).catch(error=>{console.error(error);process.exitCode=1;});}
