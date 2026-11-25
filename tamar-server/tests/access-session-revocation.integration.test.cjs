const { before, after, test } = require('node:test');
const assert = require('node:assert/strict');
const { connectTestDatabase, dropAndDisconnectTestDatabase } = require('./helpers/testDatabase.js');
const { application, createFixture, request, id } = require('../../e2e/itzi/fixture.cjs');
const { signToken } = require('./helpers/authFixture.js');
const IdentityClaimsMapper = require('../src/shared/auth/IdentityClaimsMapper.js');
const { createAuthConfig, createPersonalNumberService } = require('./helpers/authFixture.js');
const { accessSessionKey } = require('../src/shared/auth/AccessSessionRevocation.js');
let runtime, fixture;
before(async()=>{await connectTestDatabase(); runtime=await application(); fixture=await createFixture(runtime);});
after(async()=>{if(runtime?.server.listening) await new Promise(r=>runtime.server.close(r)); await dropAndDisconnectTestDatabase();});
test('logout revokes the credential durably for authentication, protected reads and protected writes',async()=>{
 const token=fixture.users.ordinary.token;
 assert.equal((await request(runtime,'/api/auth/logout',{token,method:'POST'})).status,200);
 for(const [path,method,body] of [['/api/auth/me','GET'],['/api/tickets?roomId='+id(fixture.rooms[0]),'GET'],['/api/tickets/number-reservations','POST',{roomId:id(fixture.rooms[0])}]]) {
  const result=await request(runtime,path,{token,method,body}); assert.equal(result.status,401); assert.equal(result.body.error.code,'ACCOUNT_SESSION_REVOKED');
 }
 const Repository=require('../src/modules/users/repositories/UserRepository.js');
 const {claims}=await runtime.services.auth.accessTokenVerifier.verify(token);
 const mapped=runtime.services.auth.claimsMapper.mapVerifiedClaims(claims,token);
 await assert.rejects(new Repository().assertIdentitySessionCurrent(mapped),{code:'ACCOUNT_SESSION_REVOKED'});
 assert.equal((await request(runtime,'/api/auth/me',{token:fixture.users.manager.token})).status,200);
});
test('logout cannot be anonymous; new organizational credential can establish a new session',async()=>{
 assert.equal((await request(runtime,'/api/auth/logout',{method:'POST'})).status,401);
 const user=fixture.users.ordinary.user;
 const token=await signToken({subject:user.externalIdentity.subject,personalNumber:user.personalNumber,displayName:user.displayName,extraClaims:{jti:'new-session'}});
 const result=await request(runtime,'/api/auth/me',{token}); assert.equal(result.status,200); assert.equal(result.data.status,'AUTHORIZED');
});
test('local session key is stable across refresh and distinct for immediate new login',()=>{
 const config=createAuthConfig({runtimeMode:'local-personal-number'}), mapper=new IdentityClaimsMapper({authConfig:config,personalNumberService:createPersonalNumberService(config)});
 const now=Math.floor(Date.now()/1000), claims={iss:config.issuer,sub:'local-user',personal_number:'9990001',name:'בדיקה',iat:now,exp:now+120,auth_time:now,sid:'a'.repeat(64)};
 const first=mapper.mapVerifiedClaims(claims,'first-token'), refresh=mapper.mapVerifiedClaims({...claims,iat:now+1},'refreshed-token');
 assert.equal(first.sessionRevocationKey,refresh.sessionRevocationKey);
 assert.notEqual(first.sessionRevocationKey,mapper.mapVerifiedClaims({...claims,sid:'b'.repeat(64)},'new-login').sessionRevocationKey);
 assert.equal(first.sessionRevocationKey,accessSessionKey({provider:config.providerKey,subject:claims.sub,sessionId:claims.sid},'local'));
});
test('revoking local session rejects every refreshed credential while a new session is unaffected',async()=>{
 const config=createAuthConfig({runtimeMode:'local-personal-number'}), mapper=new IdentityClaimsMapper({authConfig:config,personalNumberService:createPersonalNumberService(config)});
 const now=Math.floor(Date.now()/1000), claims={iss:config.issuer,sub:'local-user',personal_number:'9990001',name:'בדיקה',iat:now,exp:now+120,auth_time:now,sid:'c'.repeat(64)};
 const repository=runtime.services.userRepository;
 await repository.revokeAccessSession(mapper.mapVerifiedClaims(claims,'first'));
 await assert.rejects(repository.assertIdentitySessionCurrent(mapper.mapVerifiedClaims({...claims,iat:now+1},'refresh')),{code:'ACCOUNT_SESSION_REVOKED'});
 await repository.assertIdentitySessionCurrent(mapper.mapVerifiedClaims({...claims,sid:'d'.repeat(64)},'new-session'));
});
test('real local issuer refuses refresh after durable logout and accepts a new login in the same second',async()=>{
 const {createLocalIdentityProvider}=require('../scripts/local-auth/server.js');
 const path=require('node:path'),fs=require('node:fs'),os=require('node:os');
 const directory=fs.mkdtempSync(path.join(os.tmpdir(),'tamar-auth-back-local-'));
 const source={LOCALAPPDATA:directory,NODE_ENV:'development',TAMAR_AUTH_MODE:'local-personal-number',MONGODB_DATABASE:'tamar_management',MONGODB_URI:process.env.TEST_MONGODB_URI,LOCAL_AUTH_HOST:'127.0.0.1',LOCAL_AUTH_PORT:'4100',LOCAL_AUTH_ISSUER:'http://127.0.0.1:4100/',LOCAL_AUTH_AUDIENCE:'api://tamar-local-development',LOCAL_AUTH_CLIENT_ORIGIN:'http://127.0.0.1:5174',LOCAL_AUTH_TOKEN_TTL_SECONDS:'120',SSO_PROVIDER_KEY:'local-development'};
 const provider=await createLocalIdentityProvider({source}); await new Promise(r=>provider.server.listen(0,'127.0.0.1',r));
 const origin='http://127.0.0.1:'+provider.server.address().port;
 const post=async(action,body)=>{const response=await fetch(origin+'/session/'+action,{method:'POST',headers:{Origin:source.LOCAL_AUTH_CLIENT_ORIGIN,'Content-Type':'application/json'},body:JSON.stringify(body)});return{status:response.status,body:await response.json()};};
 const {jwtVerify,importJWK}=await import('jose'); const key=await importJWK(provider.publicJwk,'RS256');
 const config=createAuthConfig({providerKey:'local-development',runtimeMode:'local-personal-number'}),mapper=new IdentityClaimsMapper({authConfig:config,personalNumberService:createPersonalNumberService(config)});
 const mapped=async token=>mapper.mapVerifiedClaims((await jwtVerify(token,key,{issuer:source.LOCAL_AUTH_ISSUER,audience:source.LOCAL_AUTH_AUDIENCE})).payload,token);
 try {
  const first=await post('login',{personalNumber:'999000001'}); assert.equal(first.status,200);
  const refreshed=await post('refresh',{sessionToken:first.body.sessionToken}); assert.equal(refreshed.status,200);
  const old=await mapped(first.body.accessToken); assert.equal(old.sessionRevocationKey,(await mapped(refreshed.body.accessToken)).sessionRevocationKey);
  await runtime.services.userRepository.revokeAccessSession(old);
  assert.equal((await post('refresh',{sessionToken:first.body.sessionToken})).status,401);
  const next=await post('login',{personalNumber:'999000001'}); assert.equal(next.status,200);
  assert.notEqual((await mapped(next.body.accessToken)).sessionRevocationKey,old.sessionRevocationKey);
  assert.equal((await post('refresh',{sessionToken:next.body.sessionToken})).status,200);
 } finally {
  await new Promise(r=>provider.server.close(r));
  assert.equal(path.dirname(path.resolve(directory)),path.resolve(os.tmpdir()));
  assert.ok(path.basename(directory).startsWith('tamar-auth-back-local-')); fs.rmSync(directory,{recursive:true,force:true});
 }
});
