'use strict';
// Real, isolated local-provider HTTP diagnostic. Never consumes app login quota.
const fs=require('fs'),path=require('path'),os=require('os'),assert=require('assert/strict');
const run=JSON.parse(fs.readFileSync(process.env.TAMAR_E2E_RUN_POINTER));
const {createLocalIdentityProvider}=require(path.join(run.candidate,'tamar-server/scripts/local-auth/server.js'));
const {pathToFileURL}=require('url');
const output=path.join(run.output,'assertions/isolated-local-auth-diagnostic.json');
if(fs.existsSync(output))throw Error('Evidence overwrite refused');
const source={NODE_ENV:'development',TAMAR_AUTH_MODE:'local-personal-number',MONGODB_DATABASE:'tamar_management',LOCAL_AUTH_HOST:'127.0.0.1',LOCAL_AUTH_PORT:'38528',LOCAL_AUTH_ISSUER:'http://127.0.0.1:38528/',LOCAL_AUTH_AUDIENCE:'api://tamar-isolated-auth-diagnostic',LOCAL_AUTH_CLIENT_ORIGIN:'http://127.0.0.1:38529',LOCAL_AUTH_TOKEN_TTL_SECONDS:'60',LOCALAPPDATA:fs.mkdtempSync(path.join(os.tmpdir(),'tamar-isolated-auth-diagnostic-'))};
const result={at:new Date().toISOString(),runId:run.runId,aggregate:run.aggregate,port:38528,mainAppQuotaTouched:false,productionChanged:false,configuration:{tokenTtlSeconds:60,ttlPurpose:'Minimum supported TTL only in isolated diagnostic; main runtime remains1800 seconds',sessionTimeout:null,rateLimit:30,windowMs:60000,mongoConnection:false,temporary:source.LOCALAPPDATA},requests:[],status:'RUNNING'};
let provider,timer;const persist=()=>fs.writeFileSync(output,JSON.stringify(result,null,2));
const post=async(endpoint,body)=>{const response=await fetch('http://127.0.0.1:38528'+endpoint,{method:'POST',headers:{'content-type':'application/json',origin:source.LOCAL_AUTH_CLIENT_ORIGIN},body:JSON.stringify(body),signal:AbortSignal.timeout(5000)});const data=await response.json();result.requests.push({at:new Date().toISOString(),endpoint,status:response.status,error:data.error||null});return{status:response.status,data};};
(async()=>{
 provider=await createLocalIdentityProvider({source});
 await new Promise((resolve,reject)=>{provider.server.once('error',reject);provider.server.listen(provider.config.port,provider.config.host,resolve);});
 const jose=await import(pathToFileURL(path.join(run.candidate,'tamar-server/node_modules/jose/dist/webapi/index.js')).href);
 const publicKey=await jose.importJWK(provider.publicJwk,'RS256');const verify=token=>jose.jwtVerify(token,publicKey,{issuer:provider.config.issuer,audience:provider.config.audience});
 const firstAt=Date.now(),first=await post('/session/login',{personalNumber:'009140001'});assert.equal(first.status,200);assert.equal(first.data.sessionExpiresAt,null);
 const claims=(await verify(first.data.accessToken)).payload;assert.equal(claims.exp-claims.iat,60);
 for(let i=2;i<=30;i++){const r=await post('/session/login',{personalNumber:'00914'+String(i).padStart(4,'0')});assert.equal(r.status,200);}
 const limited=await post('/session/login',{personalNumber:'009140031'});assert.equal(limited.status,429);assert.equal(limited.data.error,'RATE_LIMITED');
 result.rateLimit={accepted:30,rejectedAttempt:31,status:429,windowUnmodified:true};persist();
 const deadline=Math.max(firstAt+60100,claims.exp*1000+100);
 const progress=()=>console.log(JSON.stringify({at:new Date().toISOString(),event:'isolated-auth-boundary-wait',until:new Date(deadline).toISOString(),remainingMs:Math.max(0,deadline-Date.now()),completed:2,remaining:3,total:5}));
 progress();timer=setInterval(progress,15000);await new Promise(resolve=>setTimeout(resolve,Math.max(0,deadline-Date.now())));clearInterval(timer);timer=null;
 await assert.rejects(()=>verify(first.data.accessToken),error=>error.code==='ERR_JWT_EXPIRED');result.expiry={actualWallClock:true,error:'ERR_JWT_EXPIRED',expiryAt:new Date(claims.exp*1000).toISOString()};
 const refreshed=await post('/session/refresh',{sessionToken:first.data.sessionToken});assert.equal(refreshed.status,200);await verify(refreshed.data.accessToken);result.refreshAfterAccessExpiry={status:200,signatureVerified:true,persistentSessionStillValid:true};
 const recovered=await post('/session/login',{personalNumber:'009140031'});assert.equal(recovered.status,200);result.windowRecovery={status:200,elapsedMs:Date.now()-firstAt};
 const logout=await post('/session/logout',{sessionToken:first.data.sessionToken});assert.equal(logout.status,200);const revoked=await post('/session/refresh',{sessionToken:first.data.sessionToken});assert.equal(revoked.status,401);result.logout={status:200,subsequentRefresh:401};
 result.status='PASS';result.boundary='Real isolated normal local-provider HTTP and signed JWT expiry; no Tamar browser thirty-minute expiry claim and no external SSO.';
})().catch(error=>{result.status='FAIL';result.error={name:error.name,message:error.message};process.exitCode=1;}).finally(async()=>{
 if(timer)clearInterval(timer);if(provider?.server.listening)await new Promise(resolve=>provider.server.close(resolve));result.serverStopped=Boolean(!provider?.server.listening);result.completedAt=new Date().toISOString();persist();console.log(JSON.stringify({status:result.status,completed:5,remaining:0,total:5,evidence:output,serverStopped:result.serverStopped}));
});
