import test from 'node:test';
import assert from 'node:assert/strict';
import { hasApplicationAccess, mayRequestApplicationAccess } from '../applicationAccess.js';
import { createOrganizationalAuthentication } from '../organizationalAuthentication.js';
import { configureAccessTokenProvider, getAccessToken, suspendAccessTokenProvider, createAuthenticatedHttpClient, revokeCurrentAccessSession } from '../../tickets/boards/api/authenticatedHttpClient.js';

test('identity authentication alone never admits the application shell',()=>{
 for(const authorizationStatus of ['CHECKING','ACCESS_REQUIRED','ACCESS_REQUEST_PENDING',undefined]) {
  assert.equal(hasApplicationAccess({authStatus:'authenticated',authorizationStatus}),false);
 }
 assert.equal(hasApplicationAccess({authStatus:'authenticated',authorizationStatus:'AUTHORIZED'}),true);
 assert.equal(hasApplicationAccess({authStatus:'expired',authorizationStatus:'AUTHORIZED'}),false);
 assert.equal(mayRequestApplicationAccess({authStatus:'authenticated',authorizationStatus:'ACCESS_REQUEST_PENDING'}),true);
});
test('global API denial requests authorization recheck; resource denial and auth discovery cannot loop',async()=>{
 const previous=globalThis.window; globalThis.window=new EventTarget(); let checks=0;
 window.addEventListener('tamar:authorization-recheck',()=>checks++);
 configureAccessTokenProvider(async()=>'test-token');
 try {
  for(const [status,code,message,path,total] of [
   [401,'INVALID_ACCESS_TOKEN','invalid','/api/tickets',1],
   [403,'USER_DISABLED','disabled','/api/tickets',2],
   [403,'FORBIDDEN','Effective Tamar access is required','/api/users',3],
   [403,'FORBIDDEN','Room permission required','/api/users',3],
   [401,'INVALID_ACCESS_TOKEN','invalid','/api/auth/me',3]
  ]) {
   const client=createAuthenticatedHttpClient({fetchImpl:async()=>new Response(JSON.stringify({success:false,error:{code,message}}),{status})});
   await assert.rejects(client(path,{notifyOnError:false})); assert.equal(checks,total);
  }
 } finally {configureAccessTokenProvider(null); globalThis.window=previous;}
});
test('explicit legacy bearer logout captures the used credential for revocation only, while immediately fencing all regular requests',async()=>{
 const previous=globalThis.fetch; const requests=[];
 globalThis.fetch=async(url,options)=>{requests.push({url,options}); return new Response(JSON.stringify({success:true,data:{loggedOut:true}}),{status:200});};
 configureAccessTokenProvider(async()=>'old-session-token');
 try {
  await getAccessToken(); const revoking=revokeCurrentAccessSession(); suspendAccessTokenProvider();
  await assert.rejects(getAccessToken(),{code:'AUTH_TOKEN_UNAVAILABLE'});
  assert.equal((await revoking).serverSessionEnded,true); assert.equal(requests.length,1);
  assert.equal(requests[0].url,'https://api.tamar.invalid/api/auth/logout'); assert.equal(requests[0].options.method,'POST');
  assert.equal(requests[0].options.headers.Authorization,'Bearer old-session-token');
 } finally {configureAccessTokenProvider(null); globalThis.fetch=previous;}
});
test('explicit legacy bearer revocation server failure is not reported as successful logout',async()=>{
 const previous=globalThis.fetch; globalThis.fetch=async()=>new Response('{}',{status:503});
 configureAccessTokenProvider(async()=>'old-session-token');
 try {await getAccessToken(); assert.equal((await revokeCurrentAccessSession()).serverSessionEnded,false);}
 finally {configureAccessTokenProvider(null); globalThis.fetch=previous;}
});
test('organizational logout remains suspended across page recreation until explicit restore',async()=>{
 const values=new Map(),storage={getItem:k=>values.get(k),setItem:(k,v)=>values.set(k,v),removeItem:k=>values.delete(k)};
 const options={getStorage:()=>storage,sharePoint:{clear(){},load:async()=>{},getState:()=>({})}};
 const first=createOrganizationalAuthentication(options); assert.equal(first.hasAccessToken(),true); first.clear();
 const reload=createOrganizationalAuthentication(options); assert.equal(reload.hasAccessToken(),false);
 await reload.restore(); assert.equal(reload.hasAccessToken(),true); assert.equal(values.size,0);
});
